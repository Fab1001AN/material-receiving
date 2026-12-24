import { date, fail, fmtQty, id, need, quantity, text } from './util.js';
import { change, log } from './app.js';
import { projectNumber } from './project-number.js';
import { projectAndUnit, supplierId } from './projects.js';

const STATUS = ['Not Received', 'Partially Received', 'Fully Received', 'On Hold', 'Cancelled'];
export const LINE_FIELDS = `id, line_no, category_id, main_category_id, category, main_category, description, manufacturer, model, specs, uom, decimals, project_id, unit_id, job_number, project_name, unit_number, notes, cancelled, ordered_qty, received_qty, replacement_qty, outstanding_qty, sheet_mode`;

export async function loadPo(q, poId) {
  const [po] = await q('select * from v_po where id=$1', [poId]); if (!po) fail(404, 'Purchase order not found.');
  po.items = await q(`select ${LINE_FIELDS} from v_po_line where po_id=$1 order by line_no`, [poId]);
  return po;
}

export default [
  ['GET', '/api/pos', 'view_po', async ({ db, query }) => {
    const term = text(query.q, 80), status = STATUS.includes(query.status) ? query.status : null;
    const words = term ? term.toLowerCase().split(' ').slice(0, 6) : [];
    const args = [status, query.open === '1'];
    // Every word must match somewhere in the PO: number, supplier, or one of its lines.
    const where = words.map(w => { args.push('%' + w.replace(/[\\%_]/g, '\\$&') + '%'); const p = '$' + args.length;
      return `(o.po_number ilike ${p} or o.supplier ilike ${p} or exists(select 1 from v_po_line l where l.po_id=o.id and concat_ws(' ',l.description,l.category,l.main_category,l.job_number,l.project_name,l.unit_number,l.model,l.manufacturer) ilike ${p}))`; });
    return db.query(`select o.id,o.po_number,o.supplier,o.order_date,o.expected_date,o.state,o.status,o.lines,o.outstanding_qty,o.ordered_qty,o.received_qty,o.jobs,
        (select array_agg(distinct coalesce(l.job_number||' ','')||coalesce(l.unit_number,'')) from v_po_line l where l.po_id=o.id and l.job_number is not null) as units,
        (select array_agg(d) from (select distinct l.main_category as d from v_po_line l where l.po_id=o.id) x) as kinds
      from v_po o where ($1::text is null or o.status=$1) and (not $2::boolean or (o.state='open' and o.outstanding_qty>0)) ${where.map(w => 'and ' + w).join(' ')}
      order by (o.state='open' and o.outstanding_qty>0) desc, (o.po_number ilike $${args.push((term ?? '') + '%')}) desc, o.expected_date nulls last, o.po_number limit 200`, args);
  }],
  ['GET', '/api/pos/:id', 'view_po', async ({ db, params }) => {
    const po = await loadPo(db.query, id(params.id, 'Purchase order'));
    po.receipts = await db.query(`select r.id, r.received_at, r.packing_slip, r.notes, u.name as received_by,
        (select json_agg(json_build_object('description',l.description,'job',l.job_number,'unit',l.unit_number,'uom',l.uom,'qty',x.qty,'corrected',x.corrected_qty,
          'places',(select string_agg(distinct lo.name, ', ') from movements m join batches b on b.id=m.batch_id join locations lo on lo.id=m.to_location where b.receipt_line_id=x.id and m.type='receive')) order by l.line_no)
         from receipt_lines x join v_po_line l on l.id=x.po_line_id where x.receipt_id=r.id) as lines,
        (select array_agg(p.id) from photos p where p.removed_at is null and (p.receipt_id=r.id or p.receipt_line_id in (select id from receipt_lines where receipt_id=r.id))) as photo_ids
      from receipts r join users u on u.id=r.received_by where r.po_id=$1 order by r.received_at desc`, [po.id]);
    return po;
  }],
  ['GET', '/api/suggest', 'any', async ({ db }) => ({
    jobs: await db.query(`select p.job_number, p.name, coalesce(array_agg(u.unit_number order by u.unit_number) filter (where u.id is not null),'{}') as units from projects p left join units u on u.project_id=p.id group by p.id order by p.job_number desc limit 1000`),
    suppliers: (await db.query('select name from suppliers order by name')).map(s => s.name),
  })],
  ['POST', '/api/pos', 'po', async ctx => {
    const b = ctx.body, poId = b.id ? id(b.id) : null, number = need(b.po_number, 'PO number', 60);
    if (!['open', 'held', 'cancelled'].includes(b.state ?? 'open')) fail(400, 'Choose a PO state.');
    if (!b.items?.length) fail(400, 'Add at least one item.');
    if (b.items.length > 500) fail(400, 'A PO can have up to 500 lines.');
    return change(ctx, 'po', async q => {
      const [old] = poId ? await q('select * from purchase_orders where id=$1 for update', [poId]) : [];
      if (poId && !old) fail(404, 'Purchase order not found.');
      if (old && old.version !== b.version) fail(409, 'Someone else changed this PO while you were editing. Reload it and make your change again.', 'stale');
      if ((await q('select 1 from purchase_orders where lower(po_number)=lower($1) and id is distinct from $2', [number, poId])).length) fail(409, `${number} already exists. Open it to make changes.`, 'duplicate');
      const head = [number, await supplierId(q, need(b.supplier, 'Supplier')), date(b.order_date, 'Order date'), date(b.expected_date, 'Expected date'), b.state ?? 'open', text(b.notes, 1000)];
      const [po] = old ? await q('update purchase_orders set po_number=$1,supplier_id=$2,order_date=$3,expected_date=$4,state=$5,notes=$6,version=version+1 where id=$7 returning id', [...head, poId])
        : await q('insert into purchase_orders(po_number,supplier_id,order_date,expected_date,state,notes,created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [...head, ctx.user.id]);
      const before = old ? await q('select * from v_po_line where po_id=$1', [po.id]) : [], keep = new Set();
      for (const [i, it] of b.items.entries()) await saveLine(q, ctx, po.id, number, before, keep, it, `Line ${i + 1}`);
      for (const l of before) if (!keep.has(l.id)) {
        if ((await q('select 1 from receipt_lines where po_line_id=$1', [l.id])).length) fail(409, `${l.description} already has deliveries, so it cannot be removed. Cancel what is left instead.`);
        await q('delete from po_lines where id=$1', [l.id]);
        await log(q, ctx, 'PO line removed', { ...ref(l), po: number, poId: po.id, qty: l.ordered_qty });
      }
      if (!old) await log(q, ctx, 'PO created', { po: number, poId: po.id, detail: `${b.items.length} line${b.items.length > 1 ? 's' : ''} from ${text(b.supplier)}` });
      else {
        const was = { number: old.po_number, state: old.state, expected: old.expected_date }, now = { number, state: head[4], expected: head[3] };
        if (JSON.stringify(was) !== JSON.stringify(now)) await log(q, ctx, now.state !== was.state ? { held: 'PO put on hold', cancelled: 'PO cancelled', open: 'PO reopened' }[now.state] : 'PO changed', { po: number, poId: po.id, before: was, after: now });
      }
      return { id: po.id };
    });
  }],
];

const ref = l => ({ component: l.description, job: l.job_number, unit: l.unit_number, uom: l.uom });

/** Adds or updates one PO line. Shared by the PO form, file import and the integration API. */
export async function saveLine(q, ctx, poId, number, existing, keep, it, label) {
  it = { ...it, job_number: projectNumber(it.job_number) };
  const description = need(it.description, `${label}: component name`, 200);
  const [cat] = await q('select id from categories where id=$1', [id(it.category_id, `${label}: category`)]); if (!cat) fail(400, `${label}: choose a category.`);
  const [uom] = await q('select * from uoms where code=$1', [it.uom || 'pcs']); if (!uom) fail(400, `${label}: unit of measure "${it.uom}" is not set up.`);
  const qty = quantity(it.ordered_qty, uom.decimals, `${label}: ordered quantity`);
  const place = await projectAndUnit(q, it.job_number, it.unit_number);
  const specs = Object.fromEntries(Object.entries(it.specs ?? {}).slice(0, 12).map(([k, v]) => [text(k, 40), text(v, 80)]).filter(([k, v]) => k && v));
  const row = [cat.id, description, text(it.manufacturer), text(it.model), JSON.stringify(specs), uom.code, place.project_id, place.unit_id, text(it.notes, 500), !!it.cancelled, qty];
  if (!it.id) {
    const [r] = await q(`insert into po_lines(po_id,line_no,category_id,description,manufacturer,model,specs,uom,project_id,unit_id,notes,cancelled,ordered_qty)
      values ($12, coalesce($13,(select coalesce(max(line_no),0)+1 from po_lines where po_id=$12)),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`, [...row, poId, it.line_no ?? null]);
    keep.add(r.id);
    if (existing.length) await log(q, ctx, 'PO line added', { component: description, job: text(it.job_number), unit: text(it.unit_number), uom: uom.code, po: number, poId, qty });
    return;
  }
  const old = existing.find(l => l.id === Number(it.id)) ?? fail(409, `${label}: this line is no longer on the PO. Reload and try again.`, 'stale');
  keep.add(old.id);
  if (old.received_qty > 0) {
    if (old.project_id !== place.project_id || old.unit_id !== place.unit_id || old.uom !== uom.code) fail(409, `${label}: ${description} already has deliveries, so its job, unit and unit of measure cannot change. Add a new line for the rest.`);
    if (!it.cancelled && qty + old.replacement_qty < old.received_qty) fail(409, `${label}: ${fmtQty(old.received_qty, old.uom)} of ${description} already arrived, so the order cannot be lower than that.`);
  }
  await q('update po_lines set category_id=$1,description=$2,manufacturer=$3,model=$4,specs=$5,uom=$6,project_id=$7,unit_id=$8,notes=$9,cancelled=$10,ordered_qty=$11 where id=$12', [...row, old.id]);
  const was = { component: old.description, ordered: old.ordered_qty, job: old.job_number, unit: old.unit_number, cancelled: old.cancelled };
  const now = { component: description, ordered: qty, job: text(it.job_number), unit: text(it.unit_number), cancelled: !!it.cancelled };
  if (JSON.stringify(was) !== JSON.stringify(now)) await log(q, ctx, 'PO line changed', { component: description, job: now.job, unit: now.unit, uom: uom.code, po: number, poId, qty, before: was, after: now });
}
