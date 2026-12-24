/** API for other applications. Version 1, documented in docs/openapi.json. Uses API keys, never employee sign-ins. */
import { fail, need, text } from './util.js';
import { change, log } from './app.js';
import { projectNumber } from './project-number.js';
import { planPoImport, runPoImport } from './imports.js';
import { unitMaterials } from './inventory.js';
import { readPhoto } from './photos.js';

const V = '/api/v1', photoUrls = ids => (ids ?? []).map(p => ({ id: p, url: `${V}/photos/${p}`, thumbnail: `${V}/photos/${p}?size=thumb` }));
async function findProject(q, key) {   // our ID, the planning system's own ID, or the job number
  const [p] = await q('select id from projects where id::text=$1 or external_id=$1 or lower(job_number)=lower($2) order by (id::text=$1) desc, (external_id=$1) is true desc limit 1', [key, projectNumber(key)]);
  return p?.id ?? fail(404, 'No project with that ID or job number.', 'not_found');
}
const note = 'Purchased materials only. This is not a measure of production readiness.';
async function materials(ctx, unitKey) {
  const q = ctx.db.query, pid = await findProject(q, ctx.params.project);
  let unitId = null;
  if (unitKey) { const [u] = await q('select id from units where project_id=$1 and (id::text=$2 or external_id=$2 or lower(unit_number)=lower($2)) limit 1', [pid, unitKey]); unitId = u?.id ?? fail(404, 'No unit with that ID or number on this project.', 'not_found'); }
  const m = await unitMaterials(q, pid, unitId), po = ctx.query.po;
  return { note, project: m.project, units: m.units, materials: m.rows.filter(r => !po || r.po_number === po).map(r => ({
    component: r.description, category: r.main_category, subcategory: r.category, unit_number: r.unit_number, unit_id: r.unit_id, uom: r.uom, po_number: r.po_number, supplier: r.supplier, expected_date: r.expected_date,
    ordered: r.ordered_qty, received: r.received_qty, outstanding: r.outstanding_qty, available: r.available_qty, not_usable: r.unusable_qty, issued: r.issued_qty, returned_to_supplier: r.returned_qty,
    receiving_status: r.ordered_qty === null ? 'Opening inventory or reassigned' : r.outstanding_qty === 0 ? 'Received' : r.received_qty > 0 ? 'Partially received' : 'Not received',
    stock: r.batches.flatMap(b => (b.stock ?? []).map(s => ({ record: b.batch_id, location: s.location, condition: s.condition, quantity: s.qty, received_at: b.received_at }))), photos: photoUrls(r.photo_ids) })) };
}
export default [
  ['GET', `${V}/projects/:project/materials`, 'key:read', ctx => materials(ctx)],
  ['GET', `${V}/projects/:project/units/:unit/materials`, 'key:read', ctx => materials(ctx, ctx.params.unit)],
  ['GET', `${V}/inventory`, 'key:read', async ({ db }) => ({ note, items: await db.query(`select b.batch_id as record, b.description as component, b.main_category as category, b.category as subcategory, b.job_number, b.unit_number, b.project_id, b.unit_id, b.po_number, b.supplier, s.qty as quantity, b.uom, s.condition, lo.name as location, b.received_at
    from stock s join v_batch b on b.batch_id=s.batch_id join locations lo on lo.id=s.location_id where s.qty>0 order by b.batch_id limit 20000`) })],
  ['GET', `${V}/purchase-orders`, 'key:read', async ({ db }) => ({ purchase_orders: await db.query('select po_number, supplier, order_date, expected_date, status, ordered_qty as ordered, received_qty as received, outstanding_qty as outstanding, jobs from v_po order by id limit 20000') })],
  ['GET', `${V}/photos/:id`, 'key:read', readPhoto],
  // The planning system owns projects and units. Repeating a sync is safe: records are matched by its own ID first, then by job and unit number.
  ['POST', `${V}/projects/sync`, 'key:write', ctx => change(ctx, 'project_sync', async q => {
    const { system, projects } = ctx.body, sys = need(system, 'system', 40);
    if (!Array.isArray(projects) || projects.length > 5000) fail(400, 'projects must be a list of up to 5,000 items.');
    await q('lock table projects in share row exclusive mode');
    const claim = async (table, ext, natural, args, label) => {
      const [byId] = await q(`select id from ${table} where external_system=$1 and external_id=$2`, [sys, ext]);
      const [byName] = await q(`select id, external_system, external_id from ${table} where ${natural}`, args);
      if (byName?.external_id && !(byName.external_system === sys && byName.external_id === ext)) fail(409, `${label} is already linked to a different record (${byName.external_id}).`, 'conflict');
      if (byId && byName && byId.id !== byName.id) fail(409, `${label} exists twice here. Merge it before syncing.`, 'conflict');
      return (byId ?? byName)?.id;
    };
    let added = 0, matched = 0;
    for (const p of projects) {
      const job = projectNumber(need(p.job_number, 'job_number', 60)) ?? fail(400, 'job_number is required.'), ext = need(p.id, 'project id', 100), name = text(p.name, 200);
      let pid = await claim('projects', ext, 'lower(job_number)=lower($1)', [job], `Job ${job}`);
      if (pid) { matched++; await q('update projects set job_number=$2,name=coalesce($3,name),external_system=$4,external_id=$5,synced_at=now() where id=$1', [pid, job, name, sys, ext]); }
      else { added++; [{ id: pid }] = await q('insert into projects(job_number,name,external_system,external_id,synced_at) values ($1,$2,$3,$4,now()) returning id', [job, name, sys, ext]); }
      for (const u of p.units ?? []) {
        const num = need(u.unit_number, 'unit_number', 60), uext = need(u.id, 'unit id', 100);
        const uid = await claim('units', uext, 'project_id=$1 and lower(unit_number)=lower($2)', [pid, num], `Unit ${num} on job ${job}`);
        if (uid) await q('update units set unit_number=$2,external_system=$3,external_id=$4,synced_at=now() where id=$1', [uid, num, sys, uext]);
        else await q('insert into units(project_id,unit_number,external_system,external_id,synced_at) values ($1,$2,$3,$4,now())', [pid, num, sys, uext]);
      }
    }
    if (added) await log(q, ctx, 'Projects synchronized', { detail: `${added} added, ${matched} matched` });
    return { added, matched };
  })],
  // Same rules as the file import: sending an order again never doubles its quantities.
  ['POST', `${V}/purchase-orders/sync`, 'key:write', ctx => change(ctx, 'po_sync', async q => {
    if (!Array.isArray(ctx.body.lines) || ctx.body.lines.length > 5000) fail(400, 'lines must be a list of up to 5,000 items.');
    await q('lock table purchase_orders in share row exclusive mode');
    const plan = await planPoImport(q, ctx.body.lines.map((l, i) => ({ row: i + 1, ...Object.fromEntries(['po_number', 'supplier', 'order_date', 'expected_date', 'line_no', 'category', 'subcategory', 'description', 'manufacturer', 'model', 'job_number', 'unit_number', 'qty', 'uom', 'notes'].map(k => [k, text(l[k], 500)])) })));
    const bad = plan.rows.filter(r => r.error);
    if (bad.length) fail(400, 'Nothing was saved. Some lines need attention.', 'invalid', bad.map(r => ({ line: r.row, error: r.error })));
    return runPoImport(q, ctx, plan);
  })],
];
