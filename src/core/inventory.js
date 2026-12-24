import { fail, fmtQty, id, need, quantity, round, text, uuid } from './util.js';
import { change, log } from './app.js';
import { projectNumber } from './project-number.js';
import { usableLocation } from './catalog.js';
import { projectAndUnit } from './projects.js';
import { attach } from './receiving.js';

export const CONDITIONS = { available: 'Available', hold: 'On hold', damaged: 'Damaged', incorrect: 'Incorrect', rejected: 'Rejected' };
const ROW = `b.*, s.location_id, lo.name as location, lo.code as location_code, s.condition, s.qty`;
const FROM = `stock s join v_batch b on b.batch_id=s.batch_id join locations lo on lo.id=s.location_id`;

/** Locks a batch, takes a quantity from one place, optionally puts it in another, and writes the ledger. */
async function transfer(q, ctx, type, action, { from, to, counters = {}, reason, extra = {} }) {
  const b = ctx.body;
  await q('select id from batches where id=$1 for update', [id(b.batchId, 'Item')]);
  const [item] = await q('select * from v_batch where batch_id=$1', [id(b.batchId)]); if (!item) fail(404, 'Item not found.');
  const qty = quantity(b.qty, item.decimals);
  const names = {};
  if (from) {
    const [have] = await q('select s.qty, l.name from stock s join locations l on l.id=s.location_id where batch_id=$1 and location_id=$2 and condition=$3', [item.batch_id, id(from.location, 'Location'), from.condition]);
    if (!have || have.qty < qty) fail(409, `There ${have?.qty === 1 ? 'is' : 'are'} only ${fmtQty(have?.qty ?? 0, item.uom)} ${CONDITIONS[from.condition]?.toLowerCase() ?? ''} in ${have?.name ?? 'that location'} now. Refresh and try again.`, 'stale');
    names.from = have.name;
    await q('update stock set qty = qty - $4 where batch_id=$1 and location_id=$2 and condition=$3', [item.batch_id, from.location, from.condition, qty]);
  }
  if (to) {
    // Changing condition in place is fine even if the location is marked full.
    const place = from && Number(from.location) === Number(to.location) ? { id: from.location, name: names.from } : await usableLocation(q, ctx, to.location);
    names.to = place.name;
    await q(`insert into stock values ($1,$2,$3,$4) on conflict (batch_id,location_id,condition) do update set qty = stock.qty + excluded.qty`, [item.batch_id, place.id, to.condition, qty]);
  }
  for (const [c, sign] of Object.entries(counters)) await q(`update batches set ${c} = ${c} + $2 where id=$1`, [item.batch_id, sign * qty]);
  await q('insert into movements(batch_id,type,qty,from_location,from_condition,to_location,to_condition,reason,user_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [item.batch_id, type, qty, from?.location ?? null, from?.condition ?? null, to?.location ?? null, to?.condition ?? null, reason ?? null, ctx.user.id]);
  await attach(q, ctx, b.photoIds, 'batch_id', item.batch_id);
  const side = (n, c) => n && { location: n, ...(c && c !== 'available' && { condition: CONDITIONS[c] }) };
  await log(q, ctx, action, { component: item.description, job: item.job_number, unit: item.unit_number, po: item.po_number, poId: item.po_id, qty, uom: item.uom, batchId: item.batch_id,
    before: side(names.from, from?.condition), after: { ...side(names.to, to?.condition), ...extra }, detail: reason });
  return { item, qty, names };
}
const source = b => ({ location: id(b.locationId, 'Location'), condition: CONDITIONS[b.condition] ? b.condition : fail(400, 'Unknown condition.') });

export default [
  ['GET', '/api/inventory', 'any', async ({ db, query }) => {
    const args = [], w = ['s.qty > 0'], add = (sql, v) => { args.push(v); w.push(sql.replace(/\?/g, '$' + args.length)); };
    if (query.main) add('b.main_category_id = ?', id(query.main)); if (query.category) add('b.category_id = ?', id(query.category));
    if (query.location) add('s.location_id = ?', id(query.location)); if (query.project) add('b.project_id = ?', uuid(query.project)); if (query.unit) add('b.unit_id = ?', uuid(query.unit));
    if (query.condition === 'usable') w.push(`s.condition = 'available'`); else if (query.condition === 'problem') w.push(`s.condition <> 'available'`);
    for (const word of (text(query.q, 80) ?? '').toLowerCase().split(' ').filter(Boolean).slice(0, 6))
      add(`concat_ws(' ',b.job_number,b.project_name,b.unit_number,b.po_number,b.description,b.category,b.main_category,b.supplier,b.model,b.manufacturer,lo.name,lo.code) ilike ?`, '%' + word.replace(/[\\%_]/g, '\\$&') + '%');
    return db.query(`select ${ROW} from ${FROM} where ${w.join(' and ')} order by b.job_number nulls last, b.unit_number nulls last, b.description, lo.name limit 5000`, args);
  }],
  ['GET', '/api/inventory/summary', 'any', ({ db }) => db.query(`select coalesce(c.parent_id,c.id) as main_category_id, c.id as category_id, b.uom, u.decimals,
      sum(s.qty) filter (where s.condition='available') as available, sum(s.qty) filter (where s.condition<>'available') as unusable
    from stock s join batches b on b.id=s.batch_id join categories c on c.id=b.category_id join uoms u on u.code=b.uom where s.qty>0 group by 1,2,3,4`)],
  ['GET', '/api/batches/:id', 'any', async ({ db, params }) => {
    const bid = id(params.id, 'Item'), [b] = await db.query('select * from v_batch where batch_id=$1', [bid]); if (!b) fail(404, 'Item not found.');
    b.stock = await db.query('select s.location_id, l.name as location, s.condition, s.qty from stock s join locations l on l.id=s.location_id where s.batch_id=$1 and s.qty>0 order by l.name', [bid]);
    b.history = await db.query(`select m.type, m.qty, m.reason, m.at, u.name as user_name, f.name as from_location, m.from_condition, t.name as to_location, m.to_condition
      from movements m join users u on u.id=m.user_id left join locations f on f.id=m.from_location left join locations t on t.id=m.to_location where m.batch_id=$1 order by m.id desc`, [bid]);
    b.photos = await db.query('select id, caption, uploaded_at from photos where id = any($1::uuid[]) order by uploaded_at', [b.photo_ids ?? []]);
    if (b.receipt_id) b.photos.push(...await db.query('select id, coalesce(caption, $2) as caption, uploaded_at from photos where receipt_id=$1 and removed_at is null', [b.receipt_id, 'Packing slip or shipment']));
    return b;
  }],
  ['POST', '/api/batches/:id/photos', 'photo', ctx => change(ctx, 'photo', async q => {
    const [b] = await q('select * from v_batch where batch_id=$1', [id(ctx.params.id, 'Item')]); if (!b) fail(404, 'Item not found.');
    await attach(q, ctx, ctx.body.photoIds, 'batch_id', b.batch_id);
    await log(q, ctx, 'Photos added', { component: b.description, job: b.job_number, unit: b.unit_number, po: b.po_number, poId: b.po_id, batchId: b.batch_id, detail: `${ctx.body.photoIds?.length ?? 0} photos` });
  })],
  ['POST', '/api/inventory/move', 'move', ctx => change(ctx, 'move', async q => {
    const from = source(ctx.body), to = { location: id(ctx.body.toLocationId, 'New location'), condition: from.condition };
    if (from.location === to.location) fail(400, 'Choose a different location.');
    await transfer(q, ctx, 'move', 'Moved', { from, to, reason: text(ctx.body.reason, 500) });
  })],
  ['POST', '/api/inventory/issue', 'issue', ctx => change(ctx, 'issue', async q => {
    const from = source(ctx.body); if (from.condition !== 'available') fail(409, 'Only available material can be issued to production.');
    await transfer(q, ctx, 'issue', 'Issued to production', { from, counters: { issued_qty: 1 }, reason: text(ctx.body.reason, 500) });
  })],
  ['POST', '/api/inventory/return', 'return', ctx => change(ctx, 'return', async q => {
    const [b] = await q('select issued_qty, uom from batches where id=$1 for update', [id(ctx.body.batchId, 'Item')]);
    if (!b || b.issued_qty < Number(ctx.body.qty)) fail(409, `Only ${fmtQty(b?.issued_qty ?? 0, b?.uom ?? '')} of this item ${b?.issued_qty === 1 ? 'was' : 'were'} issued.`, 'stale');
    await transfer(q, ctx, 'return', 'Returned to inventory', { to: { location: id(ctx.body.toLocationId, 'Location'), condition: 'available' }, counters: { issued_qty: -1 }, reason: need(ctx.body.reason, 'A reason', 500) });
  })],
  ['POST', '/api/inventory/problem', 'problem', ctx => change(ctx, 'problem', async q => {
    const from = source(ctx.body), c = ctx.body.problem;
    if (from.condition !== 'available' && !ctx.user.can.includes('resolve')) fail(403, 'This material is already reported. An administrator can change it.');
    if (!CONDITIONS[c] || c === 'available' || c === from.condition) fail(400, 'Choose what is wrong.');
    const to = { location: ctx.body.toLocationId ? id(ctx.body.toLocationId) : from.location, condition: c };
    await transfer(q, ctx, 'problem', `Reported: ${CONDITIONS[c].toLowerCase()}`, { from, to, reason: need(ctx.body.reason, 'A short note', 500) });
  })],
  ['POST', '/api/inventory/release', 'resolve', ctx => change(ctx, 'release', async q => {
    const from = source(ctx.body); if (from.condition === 'available') fail(400, 'This material is already available.');
    await transfer(q, ctx, 'release', 'Released to available', { from, to: { location: from.location, condition: 'available' }, reason: need(ctx.body.reason, 'A reason', 500) });
  })],
  ['POST', '/api/inventory/supplier-return', 'resolve', ctx => change(ctx, 'supplier_return', async q => {
    const from = source(ctx.body); if (from.condition === 'available') fail(409, 'Report the problem first, then return it to the supplier.');
    const again = !!ctx.body.replacement;
    const { item, qty } = await transfer(q, ctx, 'supplier_return', 'Returned to supplier', { from, counters: { supplier_returned_qty: 1 }, reason: need(ctx.body.reason, 'A reason', 500), extra: again ? { replacement: 'Expected' } : {} });
    if (again) { if (!item.po_line_id) fail(400, 'This item has no PO, so a replacement cannot be tracked on one.'); await q('update po_lines set replacement_qty = replacement_qty + $1 where id=$2', [qty, item.po_line_id]); }
  })],
  ['POST', '/api/inventory/correct', 'correct', ctx => change(ctx, 'correct', async q => {
    const b = ctx.body, reason = need(b.reason, 'A reason', 500);
    if (b.kind === 'receipt') {   // it never arrived, or was received against the wrong line: the PO becomes outstanding again
      const { item, qty } = await transfer(q, ctx, 'receipt_correction', 'Receiving corrected', { from: source(b), counters: { adjusted_qty: -1 }, reason });
      if (!item.receipt_line_id) fail(400, 'Opening inventory has no receipt to correct. Adjust the count instead.');
      await q('update receipt_lines set corrected_qty = corrected_qty + $1 where id=$2', [qty, item.receipt_line_id]);
      await q('update po_lines set received_qty = received_qty - $1 where id=$2', [qty, item.po_line_id]);
    } else if (b.kind === 'less') await transfer(q, ctx, 'count_correction', 'Count corrected (fewer)', { from: source(b), counters: { adjusted_qty: -1 }, reason });
    else if (b.kind === 'more') await transfer(q, ctx, 'count_correction', 'Count corrected (more)', { to: source(b), counters: { adjusted_qty: 1 }, reason });
    else if (b.kind === 'unit') {
      await q('select 1 from batches where id=$1 for update', [id(b.batchId)]);
      const [it] = await q('select * from v_batch where batch_id=$1', [id(b.batchId)]); if (!it) fail(404, 'Item not found.');
      const job = projectNumber(b.job), place = await projectAndUnit(q, job, b.unit);
      await q('update batches set project_id=$2, unit_id=$3 where id=$1', [it.batch_id, place.project_id, place.unit_id]);
      await log(q, ctx, 'Assigned to another unit', { component: it.description, job, unit: text(b.unit), po: it.po_number, poId: it.po_id, uom: it.uom, batchId: it.batch_id, detail: reason,
        qty: round((await q('select coalesce(sum(qty),0) as n from stock where batch_id=$1', [it.batch_id]))[0].n) || null, before: { job: it.job_number, unit: it.unit_number }, after: { job, unit: text(b.unit) } });
    } else fail(400, 'Choose what to correct.');
  })],
  // Projects and units
  ['GET', '/api/projects', 'any', async ({ db, query }) => {
    const t = '%' + (text(query.q, 60) ?? '').replace(/[\\%_]/g, '\\$&') + '%';
    return db.query(`select p.id, p.job_number, p.name, coalesce(json_agg(json_build_object('id',u.id,'unit_number',u.unit_number) order by u.unit_number) filter (where u.id is not null),'[]') as units
      from projects p left join units u on u.project_id=p.id where p.job_number ilike $1 or p.name ilike $1 or exists(select 1 from units x where x.project_id=p.id and x.unit_number ilike $1)
      group by p.id order by p.job_number desc limit 100`, [t]);
  }],
  ['GET', '/api/projects/:id/materials', 'any', ({ db, params, query }) => unitMaterials(db.query, uuid(params.id, 'Project'), query.unit ? uuid(query.unit, 'Unit') : null)],
];

/** All purchased material for a job or unit: what was ordered, plus what is here without an order line on it. */
export async function unitMaterials(q, projectId, unitId) {
  const [project] = await q('select id, job_number, name, external_system, external_id from projects where id=$1', [projectId]); if (!project) fail(404, 'Project not found.');
  const units = await q('select id, unit_number, external_system, external_id from units where project_id=$1 order by unit_number', [projectId]);
  const lines = await q(`select l.id, l.description, l.category, l.main_category, l.uom, l.unit_number, l.unit_id, l.ordered_qty, l.received_qty, l.outstanding_qty, l.cancelled, o.id as po_id, o.po_number, o.supplier, o.status as po_status, o.expected_date
    from v_po_line l join v_po o on o.id=l.po_id where l.project_id=$1 and ($2::uuid is null or l.unit_id=$2) order by l.unit_number nulls last, l.main_category_id, l.description`, [projectId, unitId]);
  const batches = await q(`select b.*, (select json_agg(json_build_object('location',lo.name,'location_id',lo.id,'condition',s.condition,'qty',s.qty) order by lo.name) from stock s join locations lo on lo.id=s.location_id where s.batch_id=b.batch_id and s.qty>0) as stock
    from v_batch b where b.project_id=$1 and ($2::uuid is null or b.unit_id=$2) order by b.received_at`, [projectId, unitId]);
  const rows = lines.map(l => ({ ...l, batches: batches.filter(b => b.po_line_id === l.id && b.unit_id === l.unit_id) })).filter(l => !(l.cancelled || l.po_status === 'Cancelled') || l.batches.length);
  const used = new Set(rows.flatMap(r => r.batches.map(b => b.batch_id)));
  for (const b of batches) if (!used.has(b.batch_id)) rows.push({ id: `b${b.batch_id}`, description: b.description, category: b.category, main_category: b.main_category, uom: b.uom, unit_number: b.unit_number, unit_id: b.unit_id, ordered_qty: null, received_qty: b.received_qty, outstanding_qty: 0, opening: b.source === 'opening', po_id: b.po_id, po_number: b.po_number, batches: [b] });
  for (const r of rows) {
    const s = r.batches.flatMap(b => b.stock ?? []), sum = f => round(s.filter(f).reduce((a, x) => a + x.qty, 0));
    r.available_qty = sum(x => x.condition === 'available'); r.unusable_qty = sum(x => x.condition !== 'available');
    r.issued_qty = round(r.batches.reduce((a, b) => a + b.issued_qty, 0)); r.returned_qty = round(r.batches.reduce((a, b) => a + b.supplier_returned_qty, 0));
    r.locations = [...new Set(s.map(x => x.location))]; r.photo_ids = [...new Set(r.batches.flatMap(b => b.photo_ids ?? []))]; r.received_at = r.batches.map(b => b.received_at).filter(Boolean).sort().at(-1) ?? null;
  }
  return { project, units, rows };
}
