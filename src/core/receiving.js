import { fail, fmtQty, id, quantity, round, text, uuid } from './util.js';
import { change, log } from './app.js';
import { LINE_FIELDS, loadPo } from './purchase-orders.js';
import { loadJobPlaces, loadLocations, loadUsed, rankLocations, usableLocation } from './catalog.js';
import { CONDITIONS } from './inventory.js';

export default [
  // Everything the receiving screen needs, in one call.
  ['GET', '/api/receiving/:id', 'receive', async ({ db, params }) => {
    const po = await loadPo(db.query, id(params.id, 'Purchase order'));
    const locations = await loadLocations(db.query), jobs = await loadJobPlaces(db.query), used = await loadUsed(db.query);
    for (const l of po.items) l.places = rankLocations(locations, l, jobs, used);
    return po;
  }],
  ['POST', '/api/receipts', 'receive', async ctx => {
    const b = ctx.body, poId = id(b.poId, 'Purchase order');
    if (!Array.isArray(b.lines) || !b.lines.length) fail(400, 'Select at least one item that has arrived.');
    if (new Set(b.lines.map(l => Number(l.lineId))).size !== b.lines.length) fail(400, 'An item was sent twice. Reload and try again.');
    return change(ctx, 'receive', async q => {
      // Locking the PO makes simultaneous deliveries against it take turns.
      const [po] = await q('select * from purchase_orders where id=$1 for update', [poId]);
      if (!po) fail(404, 'Purchase order not found.');
      if (po.state !== 'open') fail(409, `${po.po_number} is ${po.state === 'held' ? 'on hold' : 'cancelled'}, so it cannot be received.`);
      const lines = new Map((await q(`select ${LINE_FIELDS} from v_po_line where po_id=$1`, [poId])).map(l => [l.id, l]));
      const [r] = await q('insert into receipts(po_id,received_by,packing_slip,notes) values ($1,$2,$3,$4) returning id, received_at', [poId, ctx.user.id, text(b.packingSlip, 80), text(b.notes, 1000)]);
      let count = 0;
      for (const x of b.lines) {
        const l = lines.get(Number(x.lineId)) ?? fail(409, 'This PO has changed. Reload it and check the items again.', 'stale');
        if (l.cancelled) fail(409, `${l.description} was cancelled on this PO.`, 'stale');
        const qty = quantity(x.qty, l.decimals, `${l.description}: quantity`);
        // The person decided using what was on screen. If a colleague received this item since then, ask them to look again.
        if (Number(x.seenReceived) !== l.received_qty) fail(409, `${l.description} for ${[l.job_number, l.unit_number].filter(Boolean).join(' ') || 'stock'} was just received by someone else. Check what is still outstanding.`, 'stale');
        if (qty > l.outstanding_qty) fail(409, `Only ${fmtQty(l.outstanding_qty, l.uom)} of ${l.description} ${l.outstanding_qty === 1 ? 'is' : 'are'} still outstanding. If more arrived, ask an administrator to change the PO.`, 'over_receiving');
        const splits = (x.splits ?? []).map(s => ({ locationId: s.locationId, qty: quantity(s.qty, l.decimals, `${l.description}: quantity per location`) }));
        if (!splits.length) fail(400, `Choose a location for ${l.description}.`);
        if (round(splits.reduce((a, s) => a + s.qty, 0)) !== qty) fail(400, `${l.description}: the quantities per location must add up to ${qty}.`);
        if (new Set(splits.map(s => Number(s.locationId))).size !== splits.length) fail(400, `${l.description}: the same location is listed twice.`);
        const condition = x.condition ?? 'available'; if (!CONDITIONS[condition]) fail(400, 'Unknown condition.');
        const note = text(x.note, 500), mode = (x.sheetMode ?? l.sheet_mode) === 'lot' || l.decimals ? 'lot' : 'each';
        const [rl] = await q('insert into receipt_lines(receipt_id,po_line_id,qty,sheet_mode) values ($1,$2,$3,$4) returning id', [r.id, l.id, qty, mode]);
        await q('update po_lines set received_qty = received_qty + $1 where id=$2', [qty, l.id]);
        for (const s of splits) {
          const place = await usableLocation(q, ctx, s.locationId);
          const [batch] = await q(`insert into batches(source,receipt_line_id,po_line_id,category_id,description,manufacturer,model,specs,uom,project_id,unit_id,received_at,received_by,notes,received_qty,created_by)
            values ('receipt',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$12) returning id`,
          [rl.id, l.id, l.category_id, l.description, l.manufacturer, l.model, JSON.stringify(l.specs), l.uom, l.project_id, l.unit_id, r.received_at, ctx.user.id, note, s.qty]);
          await q('insert into stock values ($1,$2,$3,$4)', [batch.id, place.id, condition, s.qty]);
          await q(`insert into movements(batch_id,type,qty,to_location,to_condition,reason,user_id) values ($1,'receive',$2,$3,$4,$5,$6)`, [batch.id, s.qty, place.id, condition, note, ctx.user.id]);
          await log(q, ctx, qty < l.outstanding_qty ? 'Received (partial)' : 'Received', { component: l.description, job: l.job_number, unit: l.unit_number, po: po.po_number, poId, qty: s.qty, uom: l.uom, batchId: batch.id,
            before: { received: l.received_qty }, after: { received: round(l.received_qty + qty), location: place.name, ...(condition !== 'available' && { condition: CONDITIONS[condition] }) }, detail: [b.packingSlip && `Packing slip ${text(b.packingSlip, 80)}`, note].filter(Boolean).join('. ') || null });
        }
        await attach(q, ctx, x.photoIds, 'receipt_line_id', rl.id);
        count += qty;
      }
      await attach(q, ctx, b.photoIds, 'receipt_id', r.id);
      return { receiptId: r.id, items: round(count) };
    });
  }],
];

/** Links photos that were already uploaded to the record just saved. */
export async function attach(q, ctx, ids, column, value) {
  for (const p of (ids ?? []).slice(0, 30)) await q(`update photos set ${column}=$1 where id=$2 and uploaded_by=$3 and receipt_id is null and receipt_line_id is null and batch_id is null`, [value, uuid(p, 'Photo'), ctx.user.id]);
}
