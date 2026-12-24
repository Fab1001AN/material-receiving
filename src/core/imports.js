import { date, fail, id, quantity, text } from './util.js';
import { change, log } from './app.js';
import { projectNumber } from './project-number.js';
import { saveLine } from './purchase-orders.js';
import { projectAndUnit, supplierId } from './projects.js';
import { tidyLocation } from './racks.js';

const HEADERS = {
  po_number: ['po', 'po number', 'po no', 'po #', 'purchase order', 'purchase order number', 'order number'],
  supplier: ['supplier', 'supplier name', 'vendor', 'vendor name'],
  order_date: ['order date', 'po date', 'date ordered'], expected_date: ['expected date', 'expected delivery date', 'expected delivery', 'delivery date', 'due date', 'eta'],
  line_no: ['line', 'line number', 'line no', 'line #', 'item no'],
  category: ['category', 'material category', 'type'], subcategory: ['subcategory', 'sub category', 'sub-category'],
  description: ['description', 'component', 'component name', 'component description', 'item', 'item description', 'material'],
  manufacturer: ['manufacturer', 'make', 'brand'], model: ['model', 'model number', 'part number', 'part no', 'model or part number', 'model/part number', 'sku'],
  job_number: ['job', 'job number', 'job no', 'job #', 'project', 'project number', 'project or job number'], unit_number: ['unit', 'unit number', 'hvac unit', 'unit no', 'unit #', 'tag', 'unit tag'],
  qty: ['quantity', 'qty', 'ordered', 'ordered quantity', 'qty ordered', 'order qty', 'on hand', 'quantity on hand'], uom: ['uom', 'unit of measure', 'units', 'measure'],
  location: ['location', 'storage location', 'rack', 'bin'], received_date: ['received', 'received date', 'date received', 'receiving date'],
  photo: ['photo', 'photo file', 'photo file name', 'picture'], notes: ['notes', 'note', 'comments', 'remarks'],
};
const norm = s => String(s ?? '').toLowerCase().replace(/[_\s]+/g, ' ').replace(/[.:]/g, '').trim();
const LOOK = new Map(Object.entries(HEADERS).flatMap(([k, names]) => [k.replace(/_/g, ' '), ...names].map(n => [norm(n), k])));

/** Turns spreadsheet rows (first row = headings) into records. */
export function readTable(rows, required) {
  if (!Array.isArray(rows) || rows.length < 2) fail(400, 'The file has no rows under its headings.');
  if (rows.length > 5001) fail(400, 'Import up to 5,000 rows at a time.');
  const keys = rows[0].map(h => LOOK.get(norm(h)));
  const missing = required.filter(k => !keys.includes(k));
  if (missing.length) fail(400, `The file is missing ${missing.length > 1 ? 'these columns' : 'this column'}: ${missing.map(k => HEADERS[k][k === 'po_number' ? 1 : 0]).join(', ')}. Check the first row has headings, or start from the template.`);
  const dup = keys.find((k, i) => k && keys.indexOf(k) !== i);
  if (dup) fail(400, `Two columns both look like "${dup.replace('_', ' ')}". Rename or remove one.`);
  return { ignored: rows[0].filter((h, i) => h && !keys[i]).map(String),
    records: rows.slice(1).map((r, i) => ({ row: i + 2, ...Object.fromEntries(keys.map((k, c) => [k, text(r[c], 500)]).filter(([k]) => k)) })).filter(r => Object.keys(r).some(k => k !== 'row' && r[k])) };
}
const singular = s => norm(s).replace(/s$/, '');
async function lookups(q) {
  const cats = await q('select c.id, c.name, c.parent_id, p.name as parent from categories c left join categories p on p.id=c.parent_id where c.active');
  const uoms = await q('select * from uoms');
  return {
    category(main, sub) {
      const find = (n, test = () => true) => n && cats.find(c => singular(c.name) === singular(n) && test(c));
      const c = sub ? find(sub, c => !main || (c.parent && singular(c.parent) === singular(main))) : find(main, c => !c.parent_id) || find(main);
      return c || fail(400, sub ? `Subcategory "${sub}"${main ? ` under "${main}"` : ''} is not set up.` : main ? `Category "${main}" is not set up.` : 'Category is required.');
    },
    uom(v) { if (!v) return uoms.find(u => u.code === 'pcs'); const n = norm(v); return uoms.find(u => u.code === n || norm(u.name) === n || singular(u.name) === singular(n) || ['ea', 'each', 'pc', 'piece'].includes(n) && u.code === 'pcs') || fail(400, `Unit of measure "${v}" is not set up.`); },
  };
}
const same = (a, b) => (a ?? '').toString().toLowerCase() === (b ?? '').toString().toLowerCase();

/**
 * Works out what a PO file would do. Importing the same file twice changes nothing:
 * a line is recognised by its line number, or by its component, model, job and unit.
 */
export async function planPoImport(q, records) {
  const look = await lookups(q), pos = new Map(), out = [];
  for (const r of records) {
    r.job_number = projectNumber(r.job_number);
    const o = { row: r.row, po_number: r.po_number, supplier: r.supplier, description: r.description, job: r.job_number, unit: r.unit_number };
    out.push(o);
    try {
      const number = r.po_number || fail(400, 'PO number is required.'), key = number.toLowerCase();
      if (!pos.has(key)) {
        const [po] = await q('select o.*, s.name as supplier from purchase_orders o join suppliers s on s.id=o.supplier_id where lower(po_number)=$1', [key]);
        pos.set(key, { number, po, supplier: r.supplier, existing: po ? await q('select * from v_po_line where po_id=$1 order by line_no', [po.id]) : [], used: new Set(), nos: new Set(), rows: [] });
      }
      const g = pos.get(key);
      if (!r.supplier && !g.supplier && !g.po) fail(400, 'Supplier is required.');
      if (r.supplier && !same(r.supplier, g.supplier ?? g.po?.supplier ?? r.supplier)) fail(400, `${number} has two different suppliers in this file.`);
      g.supplier ??= r.supplier;
      if (g.po && r.supplier && !same(r.supplier, g.po.supplier)) fail(400, `${number} already exists with supplier ${g.po.supplier}.`);
      if (g.po?.state === 'cancelled') fail(400, `${number} is cancelled.`);
      const cat = look.category(r.category, r.subcategory), uom = look.uom(r.uom);
      if (!r.description) fail(400, 'Component description is required.');
      if (r.unit_number && !r.job_number) fail(400, 'A unit number needs a job number.');
      const qty = quantity(r.qty, uom.decimals), line = r.line_no ? Number(r.line_no) : null;
      if (line !== null && (!Number.isInteger(line) || line < 1 || line > 99999)) fail(400, 'Line number must be a whole number.');
      if (line && g.nos.has(line)) fail(400, `Line ${line} of ${number} appears twice in this file.`); if (line) g.nos.add(line);
      g.order_date ??= date(r.order_date, 'Order date'); g.expected_date ??= date(r.expected_date, 'Expected date');
      const match = g.existing.find(l => !g.used.has(l.id) && (line ? l.line_no === line : same(l.description, r.description) && same(l.job_number, r.job_number) && same(l.unit_number, r.unit_number) && same(l.model, r.model)));
      const it = { id: match?.id, line_no: line, category_id: cat.id, description: r.description, manufacturer: r.manufacturer ?? match?.manufacturer, model: r.model ?? match?.model, specs: match?.specs, uom: uom.code, job_number: r.job_number, unit_number: r.unit_number, notes: r.notes ?? match?.notes, ordered_qty: qty, cancelled: match?.cancelled };
      if (match) {
        g.used.add(match.id);
        if (match.received_qty > 0 && (!same(match.job_number, r.job_number) || !same(match.unit_number, r.unit_number) || match.uom !== uom.code)) fail(400, 'This line already has deliveries, so its job, unit and unit of measure cannot change.');
        if (qty + match.replacement_qty < match.received_qty) fail(400, `${match.received_qty} already arrived, so the order cannot be ${qty}.`);
        const diff = match.ordered_qty !== qty || match.category_id !== cat.id || !same(match.description, r.description) || !same(match.job_number, r.job_number) || !same(match.unit_number, r.unit_number) || !same(match.model, it.model) || !same(match.manufacturer, it.manufacturer) || !same(match.notes, it.notes);
        o.action = diff ? 'update' : 'same'; if (match.ordered_qty !== qty) o.note = `Quantity ${match.ordered_qty} becomes ${qty}`;
      } else { o.action = 'new'; if (g.po) o.note = 'Adds a line to an existing PO'; }
      o.qty = qty; o.uom = uom.code; o.category = cat.name; g.rows.push({ o, it });
    } catch (e) { if (!e.status) throw e; o.error = e.message; }
  }
  return { rows: out, pos };
}
export async function runPoImport(q, ctx, { rows, pos }) {
  let lines = 0, orders = 0;
  for (const g of pos.values()) {
    const todo = g.rows.filter(x => x.o.action !== 'same'); if (!todo.length) continue;
    let poId = g.po?.id;
    if (poId) {
      await q('update purchase_orders set expected_date=coalesce($2,expected_date), order_date=coalesce($3,order_date), version=version+1 where id=$1', [poId, g.expected_date ?? null, g.order_date ?? null]);
    } else {
      [{ id: poId }] = await q('insert into purchase_orders(po_number,supplier_id,order_date,expected_date,created_by) values ($1,$2,$3,$4,$5) returning id', [g.number, await supplierId(q, g.supplier), g.order_date ?? null, g.expected_date ?? null, ctx.user?.id ?? null]);
      await log(q, ctx, 'PO created', { po: g.number, poId, detail: `Imported, ${todo.length} line${todo.length > 1 ? 's' : ''} from ${g.supplier}` }); orders++;
    }
    for (const { o, it } of todo) { await saveLine(q, ctx, poId, g.number, g.existing, new Set(), it, `Row ${o.row}`); lines++; }
  }
  return { orders, lines, unchanged: rows.filter(r => r.action === 'same').length, errors: rows.filter(r => r.error).length };
}

async function planOpening(q, records) {
  const look = await lookups(q), places = await q('select id, code, name, status from locations'), out = [];
  for (const r of records) {
    r.job_number = projectNumber(r.job_number);
    const o = { row: r.row, description: r.description, job: r.job_number, unit: r.unit_number, location: r.location, photo: r.photo }; out.push(o);
    try {
      const cat = look.category(r.category, r.subcategory), uom = look.uom(r.uom);
      if (!r.description) fail(400, 'Component description is required.');
      if (r.unit_number && !r.job_number) fail(400, 'A unit number needs a job number.');
      const place = r.location ? places.find(l => same(l.name, tidyLocation(r.location)) || same(l.code, tidyLocation(r.location))) : fail(400, 'Location is required.');
      if (!place) fail(400, `Location "${r.location}" is not set up.`);
      if (place.status === 'inactive') fail(400, `${place.name} is inactive.`);
      Object.assign(o, { qty: quantity(r.qty, uom.decimals), uom: uom.code, category: cat.name, action: 'new', received: date(r.received_date, 'Received date') });
      if (!o.received) o.note = 'Received date unknown';
      o.item = { category_id: cat.id, description: r.description, manufacturer: r.manufacturer, model: r.model, uom: uom.code, job: r.job_number, unit: r.unit_number, supplier: r.supplier, notes: r.notes, qty: o.qty, received: o.received, location: place };
    } catch (e) { if (!e.status) throw e; o.error = e.message; }
  }
  return out;
}
/** Existing stock. Creates inventory only: no purchase order and no receiving transaction. */
async function addOpening(q, ctx, it) {
  it = { ...it, job: projectNumber(it.job) };
  const p = await projectAndUnit(q, it.job, it.unit), [{ value: tz }] = await q(`select value from settings where key='timezone'`);
  const [b] = await q(`insert into batches(source,category_id,description,manufacturer,model,uom,project_id,unit_id,supplier_id,received_at,notes,received_qty,created_by)
    values ('opening',$1,$2,$3,$4,$5,$6,$7,$8,($9::date + time '12:00') at time zone $13,$10,$11,$12) returning id`,
  [it.category_id, it.description, it.manufacturer ?? null, it.model ?? null, it.uom, p.project_id, p.unit_id, await supplierId(q, it.supplier), it.received ?? null, it.notes ?? null, it.qty, ctx.user.id, tz]);
  await q(`insert into stock values ($1,$2,'available',$3)`, [b.id, it.location.id, it.qty]);
  await q(`insert into movements(batch_id,type,qty,to_location,to_condition,user_id) values ($1,'opening',$2,$3,'available',$4)`, [b.id, it.qty, it.location.id, ctx.user.id]);
  await log(q, ctx, 'Opening inventory added', { component: it.description, job: it.job, unit: it.unit, qty: it.qty, uom: it.uom, batchId: b.id, after: { location: it.location.name } });
  return b.id;
}
async function linkPhotos(q, ctx, ids, batchId) { for (const p of (ids ?? []).slice(0, 10)) await q('update photos set batch_id=$1 where id=$2::uuid and uploaded_by=$3 and batch_id is null and receipt_id is null and receipt_line_id is null', [batchId, p, ctx.user.id]); }

const summary = rows => rows.map(({ item, ...r }) => r);
export default [
  ['POST', '/api/import/pos/preview', 'po', async ctx => { const t = readTable(ctx.body.rows, ['po_number', 'description', 'qty']); return { ignored: t.ignored, rows: (await planPoImport(ctx.db.query, t.records)).rows }; }],
  ['POST', '/api/import/pos', 'po', ctx => change(ctx, 'po_import', async q => {
    await q('lock table purchase_orders in share row exclusive mode');   // two people importing the same file take turns
    const plan = await planPoImport(q, readTable(ctx.body.rows, ['po_number', 'description', 'qty']).records);
    if (plan.rows.some(r => r.error) && !ctx.body.skipErrors) fail(400, 'Some rows need attention.');
    return runPoImport(q, ctx, plan);
  })],
  ['POST', '/api/import/opening/preview', 'opening', async ctx => {
    const t = readTable(ctx.body.rows, ['description', 'qty', 'location']), rows = summary(await planOpening(ctx.db.query, t.records));
    const [before] = await ctx.db.query('select i.at, u.name from opening_imports i left join users u on u.id=i.user_id where content_hash=md5($1)', [JSON.stringify(ctx.body.rows)]);
    return { ignored: t.ignored, rows, already: before };
  }],
  ['POST', '/api/import/opening', 'opening', ctx => change(ctx, 'opening_import', async q => {
    const rows = await planOpening(q, readTable(ctx.body.rows, ['description', 'qty', 'location']).records), good = rows.filter(r => !r.error);
    if (good.length < rows.length && !ctx.body.skipErrors) fail(400, 'Some rows need attention.');
    if (!good.length) fail(400, 'There is nothing to import.');
    const fresh = await q('insert into opening_imports(content_hash,rows,user_id) values (md5($1),$2,$3) on conflict do nothing returning id', [JSON.stringify(ctx.body.rows), good.length, ctx.user.id]);
    if (!fresh.length) fail(409, 'This exact file was already imported. Importing it again would double the stock.', 'duplicate');
    for (const r of good) await linkPhotos(q, ctx, r.photo && ctx.body.photos?.[r.photo.toLowerCase()] ? [ctx.body.photos[r.photo.toLowerCase()]] : [], await addOpening(q, ctx, r.item));
    return { items: good.length, errors: rows.length - good.length };
  })],
  ['POST', '/api/opening', 'opening', ctx => change(ctx, 'opening', async q => {
    const b = ctx.body, [cat] = await q('select id from categories where id=$1', [id(b.categoryId, 'Category')]); if (!cat) fail(400, 'Choose a category.');
    const [uom] = await q('select * from uoms where code=$1', [b.uom || 'pcs']); if (!uom) fail(400, 'Choose a unit of measure.');
    const [location] = await q(`select id, name from locations where id=$1 and status <> 'inactive'`, [id(b.locationId, 'Location')]); if (!location) fail(400, 'Choose a location.');
    const batchId = await addOpening(q, ctx, { category_id: cat.id, description: text(b.description, 200) ?? fail(400, 'Component name is required.'), manufacturer: text(b.manufacturer), model: text(b.model), uom: uom.code, job: text(b.job, 60), unit: text(b.unit, 60), notes: text(b.notes, 1000), qty: quantity(b.qty, uom.decimals), received: date(b.received, 'Received date'), location });
    await linkPhotos(q, ctx, b.photoIds, batchId);
    return { batchId };
  })],
];
