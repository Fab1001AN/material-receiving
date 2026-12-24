import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, JPEG } from './helper.js';

let t, karan, steve, maria, viewer, cat, loc, poId;
const C = n => cat.categories.find(c => c.name === n).id, L = n => loc.find(l => l.name === n).id;
const po = id => karan.ok(`/api/pos/${id}`), item = (p, d, u) => p.items.find(i => i.description === d && (!u || i.unit_number === u));
const inv = (qs = '') => steve.ok('/api/inventory' + qs), at = (r, qty) => ({ batchId: r.batch_id, locationId: r.location_id, condition: r.condition, qty });
const balanced = async () => assert.deepEqual(await t.db.query('select * from v_balance_errors'), []);
const take = (l, qty, splits, x) => ({ lineId: l.id, qty, seenReceived: l.received_qty, splits: splits ?? [{ locationId: L('Rack A1'), qty }], ...x });
const refused = (r, status, re) => { assert.equal(r.status, status, r.body.error); assert.match(r.body.error, re); };

before(async () => {
  t = await boot(); karan = t.person(); await karan.ok('/api/login', { username: 'ADMIN', password: 'correct horse 1' });
  await karan.ok('/api/stations', { name: 'Receiving tablet' });
  const add = (name, role, pin, permissions) => karan.ok('/api/users', { name, username: name.toLowerCase(), role, pin, permissions });
  const ids = { steve: await add('Steve', 'team', '1111'), maria: await add('Maria', 'team', '2222'), viewer: await add('Vic', 'viewer', '3333') };
  const pin = async (u, p) => { const x = t.person(); x.jar.station = karan.jar.station; await x.ok('/api/login/pin', { userId: ids[u].id, pin: p }); return x; };
  steve = await pin('steve', '1111'); maria = await pin('maria', '2222'); viewer = await pin('viewer', '3333');
  cat = await karan.ok('/api/catalog');
  for (const [name, status, categories] of [['Rack A1', 'available', [['Fans', true]]], ['Rack B2', 'available', [['Fans', false]]], ['Rack C1', 'available', [['Motors', true]]], ['Coil Storage', 'available', [['Coils', true]]], ['Rack F', 'full', [['Fans', true]]], ['Cage', 'restricted', []], ['Receiving Area', 'available', []]])
    await karan.ok('/api/locations', { name, status, categories: categories.map(([n, preferred]) => ({ id: C(n), preferred })) });
  loc = (await karan.ok('/api/catalog')).locations;
  poId = (await karan.ok('/api/pos', { po_number: 'PO-10582', supplier: 'Northwind', items: [
    { category_id: C('Supply Fans'), description: 'Supply Fan', job_number: '26045', unit_number: 'AHU-01', ordered_qty: 4 }, { category_id: C('Supply Fans'), description: 'Supply Fan', job_number: '26048', unit_number: 'AHU-03', ordered_qty: 1 },
    { category_id: C('Motors'), description: 'Motor', job_number: '26045', unit_number: 'AHU-01', ordered_qty: 2 }, { category_id: C('Motors'), description: 'Motor', job_number: '26052', unit_number: 'AHU-02', ordered_qty: 3 }] })).id;
});
after(() => t.stop());

test('search finds a PO by number, job, unit, supplier and component', async () => {
  for (const q of ['10582', '26052', 'AHU-03', 'northwind', 'motor', '26045 fan']) assert.equal((await steve.ok(`/api/pos?q=${encodeURIComponent(q)}`)).length, 1, q);
  assert.equal((await steve.ok('/api/pos?q=26099')).length, 0);
});
test('suggests places by category, availability and job', async () => {
  const p = await steve.ok(`/api/receiving/${poId}`), fan = p.items[0].places, motor = p.items[2].places;
  assert.equal(fan[0].name, 'Rack A1'); assert.equal(motor[0].name, 'Rack C1');
  assert.ok(!fan.some(l => ['Rack F', 'Cage'].includes(l.name)), 'full and restricted places are not offered');
  assert.equal(fan.find(l => l.name === 'Rack C1').suitable, false);
});
test('receives several projects at once, partially, split over two locations, with photos', async () => {
  const p = await po(poId), slip = await steve.ok('/api/photos', { data: JPEG, thumb: JPEG, caption: 'Slip' }), pic = await steve.ok('/api/photos', { data: JPEG, thumb: JPEG });
  const r = await steve.ok('/api/receipts', { poId, packingSlip: 'NW-1', photoIds: [slip.id], lines: [
    take(p.items[0], 3, [{ locationId: L('Rack A1'), qty: 2 }, { locationId: L('Rack B2'), qty: 1 }], { photoIds: [pic.id] }), take(p.items[3], 2, [{ locationId: L('Rack C1'), qty: 2 }])] });
  const now = await po(poId);
  assert.equal(now.status, 'Partially Received'); assert.deepEqual(now.items.map(i => i.outstanding_qty), [1, 1, 2, 1]);
  const rows = await inv('?q=PO-10582'); assert.equal(rows.length, 3); assert.equal(rows[0].received_by, 'Steve'); assert.ok(rows[0].received_at);
  assert.ok(rows.filter(x => x.category === 'Supply Fans').every(x => x.photo_ids.includes(pic.id)));
  assert.equal((await steve.get(`/api/photos/${pic.id}`)).type, 'image/jpeg'); assert.equal((await t.person().get(`/api/photos/${pic.id}`)).status, 401);
  // One sheet per piece, numbered across the split, each showing its own location.
  const { sheets, printId } = await steve.ok('/api/sheets/print', { receiptId: r.receiptId });
  assert.deepEqual(sheets.map(s => [s.component, s.location, s.quantity]), [['Supply Fan', 'Rack A1', '1 of 3'], ['Supply Fan', 'Rack A1', '2 of 3'], ['Supply Fan', 'Rack B2', '3 of 3'], ['Motor', 'Rack C1', '1 of 2'], ['Motor', 'Rack C1', '2 of 2']]);
  const pdf = await steve.get(`/api/sheets/${printId}/pdf`); assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-'); assert.match(pdf.body.toString('latin1'), /\/Count 5/);
  assert.equal((await t.db.query('select status from print_requests'))[0].status, 'requested');
  await balanced();
});
test('reprinting changes no inventory', async () => {
  const before = await inv(), counts = () => t.db.query('select (select count(*) from receipts) as r, (select count(*) from movements) as m'); const c = await counts();
  for (let i = 0; i < 3; i++) await steve.ok('/api/sheets/print', { items: [{ batchId: before[0].batch_id, locationId: before[0].location_id, condition: 'available' }], reprint: true });
  assert.deepEqual(await inv(), before); assert.deepEqual(await counts(), c);
});
test('a repeated click or network retry creates one receipt', async () => {
  const p = await po(poId), body = { requestId: crypto.randomUUID(), poId, lines: [take(p.items[1], 1)] }, n = async () => (await t.db.query('select count(*) as n from receipts'))[0].n, was = await n();
  const all = await Promise.all(Array.from({ length: 8 }, () => steve.send('POST', '/api/receipts', body)));
  assert.ok(all.every(r => r.status === 200)); assert.equal(new Set(all.map(r => r.body.receiptId)).size, 1); assert.equal(all.filter(r => !r.body.repeated).length, 1); assert.equal(await n(), was + 1);
  refused(await steve.send('POST', '/api/receipts', { ...body, packingSlip: 'other' }), 409, /already used/);
  await balanced();
});
test('two employees receiving the same items at once: one succeeds, the other is told', async () => {
  const p = await po(poId), l = p.items[2]; assert.equal(l.outstanding_qty, 2);
  const [a, b] = await Promise.all([steve, maria].map(x => x.post('/api/receipts', { poId, lines: [take(l, 2, [{ locationId: L('Rack C1'), qty: 2 }])] })));
  assert.deepEqual([a.status, b.status].sort(), [200, 409]); refused(a.status === 409 ? a : b, 409, /just received by someone else/);
  assert.equal((await po(poId)).items[2].received_qty, 2);
});
test('two employees receiving different lines at once both succeed', async () => {
  const id = (await karan.ok('/api/pos', { po_number: 'PO-2', supplier: 'X', items: Array.from({ length: 12 }, (_, i) => ({ category_id: C('Filters'), description: `Filter ${i}`, ordered_qty: 5 })) })).id, p = await po(id);
  const r = await Promise.all(p.items.map((l, i) => (i % 2 ? steve : maria).post('/api/receipts', { poId: id, lines: [take(l, 5)] })));
  assert.ok(r.every(x => x.status === 200)); assert.equal((await po(id)).status, 'Fully Received'); await balanced();
});
test('refuses over-receiving, bad quantities, wrong splits and unavailable places', async () => {
  const p = await po(poId), l = p.items[0], go = x => steve.post('/api/receipts', { poId, lines: [x] });
  refused(await go(take(l, 2)), 409, /Only 1 pcs/); refused(await go(take(l, 0)), 400, /above zero/); refused(await go(take(l, 0.5)), 400, /whole number/); refused(await go(take(l, -1)), 400, /above zero/);
  refused(await go(take(l, 1, [{ locationId: L('Rack A1'), qty: 2 }])), 400, /add up to 1/); refused(await go(take(l, 1, [])), 400, /Choose a location/);
  refused(await go(take(l, 1, [{ locationId: L('Rack F'), qty: 1 }])), 409, /marked full/); refused(await go(take(l, 1, [{ locationId: L('Cage'), qty: 1 }])), 409, /restricted/);
  refused(await steve.post('/api/receipts', { poId, lines: [take(l, 1), take(l, 1)] }), 400, /twice/);
  assert.equal((await po(poId)).items[0].received_qty, 3);
  await assert.rejects(t.db.query('update po_lines set received_qty=99 where id=$1', [l.id]), /no_over_receiving/);
});
test('held and cancelled orders cannot be received', async () => {
  const id = (await karan.ok('/api/pos', { po_number: 'PO-3', supplier: 'X', state: 'held', items: [{ category_id: C('VFDs'), description: 'VFD', ordered_qty: 1 }] })).id, p = await po(id);
  assert.equal(p.status, 'On Hold'); refused(await steve.post('/api/receipts', { poId: id, lines: [take(p.items[0], 1)] }), 409, /on hold/);
});
test('moves part of a quantity without creating stock', async () => {
  const [r] = await inv('?q=supply 26045 rack a1'), total = async () => (await inv('?q=supply 26045')).reduce((a, x) => a + x.qty, 0), was = await total();
  await steve.ok('/api/inventory/move', { ...at(r, 1), toLocationId: L('Rack B2') });
  assert.equal(await total(), was); assert.equal((await inv('?q=supply 26045 rack a1'))[0].qty, 1);
  refused(await steve.post('/api/inventory/move', { ...at(r, 2), toLocationId: L('Rack B2') }), 409, /only 1 pcs/i); refused(await steve.post('/api/inventory/move', { ...at(r, 1), toLocationId: L('Rack F') }), 409, /full/);
  const h = await steve.ok(`/api/batches/${r.batch_id}`); assert.equal(h.history[0].from_location, 'Rack A1'); assert.equal(h.history[0].to_location, 'Rack B2'); assert.equal(h.history[0].user_name, 'Steve');
  await balanced();
});
test('issuing cannot go below zero, even when two people issue the last one together', async () => {
  const [r] = await inv('?q=supply 26045 rack a1'); assert.equal(r.qty, 1);
  const x = await Promise.all([steve.post('/api/inventory/issue', at(r, 1)), maria.post('/api/inventory/issue', at(r, 1))]);
  assert.deepEqual(x.map(y => y.status).sort(), [200, 409]);
  const b = await steve.ok(`/api/batches/${r.batch_id}`); assert.equal(b.issued_qty, 1); assert.equal(b.received_qty, 2, 'receiving history is kept');
  refused(await steve.post('/api/inventory/return', { batchId: r.batch_id, qty: 1, toLocationId: L('Rack A1'), reason: 'Spare' }), 403, /permission/);
  refused(await karan.post('/api/inventory/return', { batchId: r.batch_id, qty: 2, toLocationId: L('Rack A1'), reason: 'Spare' }), 409, /Only 1/);
  await karan.ok('/api/inventory/return', { batchId: r.batch_id, qty: 1, toLocationId: L('Rack A1'), reason: 'Spare' }); await balanced();
});
test('damaged stock is unusable, can go back to the supplier, and the replacement can be received', async () => {
  const [r] = await inv('?q=motor 26052'), usable = async () => (await inv('?condition=usable&q=motor 26052')).reduce((a, x) => a + x.qty, 0), was = await usable();
  refused(await steve.post('/api/inventory/problem', { ...at(r, 1), problem: 'damaged' }), 400, /note is required/);
  await steve.ok('/api/inventory/problem', { ...at(r, 1), problem: 'damaged', reason: 'Bent shaft' }); assert.equal(await usable(), was - 1);
  const bad = (await inv('?condition=problem'))[0]; refused(await steve.post('/api/inventory/issue', at(bad, 1)), 409, /Only available/);
  const { sheets } = await steve.ok('/api/sheets/preview', { items: [{ batchId: bad.batch_id, locationId: bad.location_id, condition: 'damaged' }] }); assert.equal(sheets[0].warning, 'Damaged');
  refused(await steve.post('/api/inventory/supplier-return', { ...at(bad, 1), reason: 'x' }), 403, /permission/);
  const before = (await po(poId)).items[3]; await karan.ok('/api/inventory/supplier-return', { ...at(bad, 1), reason: 'Bent shaft', replacement: true });
  const l = (await po(poId)).items[3]; assert.equal(l.outstanding_qty, before.outstanding_qty + 1); assert.equal(l.ordered_qty, 3);
  await steve.ok('/api/receipts', { poId, lines: [take(l, 2, [{ locationId: L('Rack C1'), qty: 2 }])] }); assert.equal((await po(poId)).items[3].outstanding_qty, 0); await balanced();
});
test('corrections need a reason and an administrator, and reopen the PO', async () => {
  const [r] = await inv('?q=26048 supply'); const l0 = item(await po(poId), 'Supply Fan', 'AHU-03'); assert.equal(l0.outstanding_qty, 0);
  refused(await steve.post('/api/inventory/correct', { ...at(r, 1), kind: 'receipt', reason: 'x' }), 403, /permission/); refused(await karan.post('/api/inventory/correct', { ...at(r, 1), kind: 'receipt' }), 400, /reason/i);
  await karan.ok('/api/inventory/correct', { ...at(r, 1), kind: 'receipt', reason: 'Never arrived' }); assert.equal(item(await po(poId), 'Supply Fan', 'AHU-03').outstanding_qty, 1);
  const [m] = await inv('?q=motor 26045'); await karan.ok('/api/inventory/correct', { ...at(m, 1), kind: 'less', reason: 'Recount' }); await karan.ok('/api/inventory/correct', { ...at(m, 2), kind: 'more', reason: 'Recount' }); await balanced();
  await karan.ok('/api/inventory/correct', { batchId: m.batch_id, kind: 'unit', job: '26048', unit: 'AHU-03', reason: 'Swapped between units' }); assert.equal((await inv('?q=motor 26048')).length, 1);
  for (const sql of ['delete from receipts', 'delete from activity', 'update movements set qty=1', 'delete from receipt_lines']) await assert.rejects(t.db.query(sql), /cannot be changed/);
});
test('category counts leave out outstanding, issued and damaged quantities', async () => {
  const sum = (await steve.ok('/api/inventory/summary')).filter(x => x.main_category_id === C('Motors')).reduce((a, x) => a + (x.available ?? 0), 0);
  assert.equal(sum, (await inv(`?condition=usable&main=${C('Motors')}`)).reduce((a, x) => a + x.qty, 0));
});
test('importing the same PO file twice changes nothing, and identical lines are kept', async () => {
  const rows = [['PO Number', 'Supplier', 'Category', 'Subcategory', 'Description', 'Job', 'Unit', 'Qty'], ['PO-77', 'Coil Co', 'Coils', 'DX Coil', 'DX Coil', '26045', 'AHU-01', '2'], ['PO-77', 'Coil Co', 'Coil', 'HW Coils', 'HW Coil', '26045', 'AHU-01', '1'], ['PO-77', 'Coil Co', 'Coils', 'DX Coil', 'DX Coil', '26045', 'AHU-01', '2'], ['', '', '', '', '', '', '', '']];
  const p = await karan.ok('/api/import/pos/preview', { rows }); assert.deepEqual(p.rows.map(r => r.action), ['new', 'new', 'new']);
  assert.deepEqual(await karan.ok('/api/import/pos', { rows }), { orders: 1, lines: 3, unchanged: 0, errors: 0 });
  const both = await Promise.all([1, 2].map(() => karan.ok('/api/import/pos', { rows }))); assert.ok(both.every(b => b.lines === 0 && b.unchanged === 3));
  const [o] = await karan.ok('/api/pos?q=PO-77'); assert.equal(o.ordered_qty, 5);
  rows[2][7] = '4'; await karan.ok('/api/import/pos', { rows }); assert.equal((await karan.ok('/api/pos?q=PO-77'))[0].ordered_qty, 8);
  rows[1][3] = 'Magic Coil'; rows[3][7] = 'two'; const bad = await karan.ok('/api/import/pos/preview', { rows }); assert.match(bad.rows[0].error, /not set up/); assert.match(bad.rows[2].error, /number above zero/);
  refused(await karan.post('/api/import/pos', { rows }), 400, /attention/); refused(await karan.post('/api/import/pos/preview', { rows: [['PO Number', 'Qty'], ['1', '2']] }), 400, /missing this column: description/i);
});
test('opening inventory adds stock with no PO or receipt, and unknown dates stay unknown', async () => {
  const n = async () => (await t.db.query('select (select count(*) from receipts) as r, (select count(*) from purchase_orders) as p'))[0], was = await n();
  const rows = [['Category', 'Description', 'Quantity', 'Job', 'Unit', 'Location', 'Received date', 'UOM'], ['Fans', 'Old Fan', 2, '26001', 'AHU-09', 'rack a1', '', 'each'], ['Filters', 'Hose', 12.5, '', '', 'Rack F', '2025-03-04', 'ft'], ['Fans', 'Ambiguous', 1, '', '', 'Rack A1', '03/04/2025', '']];
  const p = await karan.ok('/api/import/opening/preview', { rows }); assert.match(p.rows[2].error, /two ways/); assert.match(p.rows[0].note, /unknown/);
  assert.equal((await karan.ok('/api/import/opening', { rows, skipErrors: true })).items, 2); refused(await karan.post('/api/import/opening', { rows, skipErrors: true }), 409, /already imported/);
  const [f] = await inv('?q=old fan'); assert.equal(f.received_at, null); assert.equal(f.po_number, null); assert.deepEqual(await n(), was); refused(await steve.post('/api/opening', {}), 403, /permission/); await balanced();
  assert.equal((await steve.ok('/api/sheets/preview', { items: [{ batchId: f.batch_id, locationId: f.location_id, condition: 'available' }] })).sheets[0].received, 'Not recorded');
});
test('the server enforces roles and per-person permissions', async () => {
  for (const [p, b] of [['/api/receipts', {}], ['/api/inventory/move', {}], ['/api/inventory/issue', {}], ['/api/pos', {}], ['/api/users', {}], ['/api/locations', {}], ['/api/photos', {}]]) assert.equal((await viewer.post(p, b)).status, 403, p);
  assert.equal((await viewer.get('/api/pos')).status, 403); assert.equal((await viewer.get('/api/inventory')).status, 200); assert.equal((await steve.get('/api/users')).status, 403); assert.equal((await t.person().get('/api/inventory')).status, 401);
  const { users } = await karan.ok('/api/users'), m = users.find(u => u.name === 'Maria'); await karan.ok('/api/users', { ...m, permissions: { return: true, issue: false } });
  const can = (await maria.ok('/api/session')).user.can; assert.ok(can.includes('return')); assert.ok(!can.includes('issue')); assert.equal((await maria.post('/api/inventory/issue', {})).status, 403);
  refused(await karan.post('/api/users', { ...users.find(u => u.role === 'admin'), role: 'viewer' }), 409, /at least one/);
});
test('sign-in: PINs need an approved device, lock after five misses, and never work for administrators', async () => {
  const { users } = await karan.ok('/api/users'), id = n => users.find(u => u.name === n).id, stranger = t.person();
  refused(await stranger.post('/api/login/pin', { userId: id('Steve'), pin: '1111' }), 403, /not set up/); assert.equal((await stranger.ok('/api/session')).people, undefined);
  const s = t.person(); s.jar.station = karan.jar.station; refused(await s.post('/api/login/pin', { userId: id('Karan'), pin: '1' }), 403, /password/);
  for (let i = 0; i < 5; i++) assert.equal((await s.post('/api/login/pin', { userId: id('Vic'), pin: '0000' })).status, 401); refused(await s.post('/api/login/pin', { userId: id('Vic'), pin: '3333' }), 429, /Too many/);
  await t.db.query(`update sessions set last_seen=now()-interval '11 minutes' where user_id=$1`, [id('Steve')]); assert.equal((await steve.get('/api/inventory')).status, 401, 'idle station signs out');
  steve.jar.session = ''; await steve.ok('/api/login/pin', { userId: id('Steve'), pin: '1111' });
  const form = await fetch(t.base + '/api/logout', { method: 'POST', body: 'x=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } }); assert.equal(form.status, 415);
});
test('PO editing protects received lines and simultaneous edits', async () => {
  const p = await po(poId), items = p.items; const save = x => karan.post('/api/pos', { ...p, id: p.id, items, ...x });
  refused(await save({ items: items.map((i, n) => n ? i : { ...i, ordered_qty: 1 }) }), 409, /already arrived/); refused(await save({ items: items.slice(1) }), 409, /already has deliveries/); refused(await save({ items: items.map((i, n) => n ? i : { ...i, unit_number: 'AHU-77' }) }), 409, /cannot change/);
  assert.equal((await save({ notes: 'ok' })).status, 200); refused(await save({ notes: 'stale' }), 409, /Someone else/); refused(await karan.post('/api/pos', { po_number: 'po-10582', supplier: 'X', items: [items[0]] }), 409, /already exists/);
});
test('locations in use cannot be made inactive; staff can mark full or available only', async () => {
  refused(await karan.post(`/api/locations/${L('Rack C1')}/status`, { status: 'inactive' }), 409, /still holds/); await steve.ok(`/api/locations/${L('Rack C1')}/status`, { status: 'full' }); refused(await steve.post(`/api/locations/${L('Rack C1')}/status`, { status: 'restricted' }), 403, /available or full/); refused(await steve.post(`/api/locations/${L('Cage')}/status`, { status: 'available' }), 403, /administrator/);
});
test('racks: adds every position once, tidies codes, and suggests by category, rack and what is recorded', async () => {
  assert.deepEqual(await karan.ok('/api/locations/racks', { from: 1, to: 2, sections: 3, levels: 3, categories: [{ id: C('Compressors'), preferred: true }] }), { added: 18, kept: 0 });
  assert.deepEqual(await karan.ok('/api/locations/racks', { from: 2, to: 3, sections: 2, levels: 3 }), { added: 6, kept: 6 });
  refused(await karan.post('/api/locations/racks', { from: 3, to: 1, sections: 1, levels: 1 }), 400, /last rack/); refused(await steve.post('/api/locations/racks', { from: 1, to: 1, sections: 1, levels: 1 }), 403, /permission/); refused(await karan.post('/api/locations', { name: 'r1-a1-l1', status: 'available' }), 409, /already in use/);
  await karan.ok('/api/opening', { categoryId: C('Compressors'), description: 'Old compressor', qty: 1, job: 'TM 1', locationId: (await karan.ok('/api/catalog')).locations.find(l => l.name === 'R2 A1 L1').id });
  const p = await karan.ok('/api/import/opening/preview', { rows: [['Category', 'Description', 'Qty', 'Location'], ['Compressors', 'X', 1, 'r2a3l2'], ['Compressors', 'X', 1, 'R9 A1 L1']] }); assert.equal(p.rows[0].error, undefined); assert.match(p.rows[1].error, /not set up/);
  const id = (await karan.ok('/api/pos', { po_number: 'PO-RACK', supplier: 'X', items: [{ category_id: C('Compressors'), description: 'New', job_number: 'TM 1', ordered_qty: 1 }, { category_id: C('Compressors'), description: 'New', job_number: 'TM 2', ordered_qty: 1 }] })).id, r = await steve.ok(`/api/receiving/${id}`);
  assert.deepEqual(r.items[0].places.slice(0, 2).map(l => l.name), ['R2 A1 L1', 'R2 A1 L2']); assert.match(r.items[0].places[0].why, /TM 1 is already here/); assert.match(r.items[0].places[1].why, /on this rack/);
  assert.equal(r.items[1].places[0].name, 'R1 A1 L1'); assert.match(r.items[1].places[0].why, /nothing recorded here/); await balanced();
});
test('project numbers always start with TM, however they are typed or imported', async () => {
  const line = job_number => ({ category_id: C('VFDs'), description: 'VFD', job_number, unit_number: 'AHU-1', ordered_qty: 1 });
  const id = (await karan.ok('/api/pos', { po_number: 'PO-TM', supplier: 'X', items: ['1020', 'tm1020', 'TM-1020', ' TM  1020 ', 'Tm 1020'].map(line) })).id, p = await po(id);
  assert.ok(p.items.every(l => l.job_number === 'TM 1020')); assert.equal(new Set(p.items.map(l => l.project_id)).size, 1);
  const rows = [['PO Number', 'Supplier', 'Category', 'Description', 'Job', 'Unit', 'Qty'], ['PO-TM2', 'X', 'VFDs', 'VFD', 1020, 'AHU-1', 1]]; assert.equal((await karan.ok('/api/import/pos', { rows })).lines, 1);
  rows[1][4] = 'TM 1020'; assert.equal((await karan.ok('/api/import/pos', { rows })).unchanged, 1, 'same order written with TM is not a second one');
  await karan.ok('/api/opening', { categoryId: C('VFDs'), description: 'Old VFD', qty: 1, job: '1020', unit: 'ahu-1', locationId: L('Receiving Area') });
  const list = await karan.ok('/api/projects?q=1020'); assert.deepEqual(list.map(x => x.job_number), ['TM 1020']); assert.equal(list[0].units.length, 1); refused(await karan.post('/api/pos', { po_number: 'PO-TM3', supplier: 'X', items: [line('TM')] }), 400, /needs a job number/);
  assert.equal((await t.db.query(`select 1 from projects where job_number not like 'TM %'`)).length, 0);
});
test('integration API: keys, project sync without duplicates, materials', async () => {
  const read = (await karan.ok('/api/keys', { name: 'Planning' })).key, write = (await karan.ok('/api/keys', { name: 'Planning sync', canWrite: true })).key, x = t.person(), h = k => ({ authorization: `Bearer ${k}` });
  assert.equal((await x.get('/api/v1/inventory')).status, 401); assert.equal((await x.post('/api/v1/projects/sync', {}, h(read))).status, 403);
  const projects = [{ id: 'P-1', job_number: '26045', name: 'School', units: [{ id: 'U-1', unit_number: 'ahu-01' }] }, { id: 'P-2', job_number: '27000', units: [{ id: 'U-2', unit_number: 'RTU-1' }] }];
  const n = async () => (await t.db.query('select (select count(*) from projects) as p, (select count(*) from units) as u'))[0], was = await n();
  assert.deepEqual((await x.post('/api/v1/projects/sync', { system: 'planning', projects }, h(write))).body, { added: 1, matched: 1 }); assert.deepEqual((await x.post('/api/v1/projects/sync', { system: 'planning', projects }, h(write))).body, { added: 0, matched: 2 });
  assert.deepEqual(await n(), { p: was.p + 1, u: was.u + 1 });
  const m = (await x.get('/api/v1/projects/P-1/units/U-1/materials', h(read))).body; assert.ok(m.materials.length >= 3); assert.match(m.note, /not a measure/); assert.equal(m.project.external_id, 'P-1');
  refused(await x.post('/api/v1/projects/sync', { system: 'planning', projects: [{ id: 'P-9', job_number: '26045' }] }, h(write)), 409, /already linked/);
  const lines = [{ po_number: 'PO-API', supplier: 'Z', category: 'VFDs', description: 'VFD', job_number: '26045', unit_number: 'AHU-01', qty: 2 }];
  for (let i = 0; i < 3; i++) assert.equal((await x.post('/api/v1/purchase-orders/sync', { lines }, h(write))).status, 200); assert.equal((await karan.ok('/api/pos?q=PO-API'))[0].ordered_qty, 2);
});
test('activity log records who, what, before and after', async () => {
  const a = await karan.ok('/api/activity?all=1'); for (const x of ['PO created', 'Received (partial)', 'Received', 'Print requested', 'Reprint requested', 'Moved', 'Issued to production', 'Returned to inventory', 'Reported: damaged', 'Returned to supplier', 'Receiving corrected', 'Count corrected (fewer)', 'PO line changed']) assert.ok(a.some(r => r.action === x), x);
  const m = a.find(r => r.action === 'Moved'); assert.deepEqual([m.user_name, m.component, m.job, m.po_number, m.qty, m.before.location, m.after.location], ['Steve', 'Supply Fan', 'TM 26045', 'PO-10582', 1, 'Rack A1', 'Rack B2']);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date()); assert.ok((await karan.ok(`/api/activity?q=steve&from=${day}&to=${day}`)).length); assert.equal((await karan.ok('/api/activity?to=2020-01-01')).length, 0);
});
test('a hundred random actions by three people never unbalance the stock', async () => {
  const people = [steve, karan, t.person()]; Object.assign(people[2].jar, karan.jar); const places = ['Rack A1', 'Rack B2', 'Coil Storage', 'Receiving Area'].map(L); let done = 0;
  for (let round = 0; round < 20; round++) { const rows = await inv(); done += (await Promise.all(Array.from({ length: 6 }, async (_, i) => { const r = rows[(round * 7 + i % 3) % rows.length], who = people[i % 3], k = (round + i) % 4, q = r.decimals ? 0.5 : 1;
    return k === 0 ? who.post('/api/inventory/move', { ...at(r, q), toLocationId: places[(round + i) % 4] }) : k === 1 ? who.post('/api/inventory/issue', at(r, q)) : k === 2 ? karan.post('/api/inventory/correct', { ...at(r, q), kind: 'more', reason: 'test' }) : who.post('/api/inventory/problem', { ...at(r, q), problem: 'hold', reason: 'test' }); }))).filter(x => { assert.ok(x.status < 500, JSON.stringify(x.body)); return x.status === 200; }).length; }
  assert.ok(done > 40, `only ${done} succeeded`); await balanced();
});
