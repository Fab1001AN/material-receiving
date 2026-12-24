/**
 * Fictional demonstration data, entered through the same rules as real work.
 * Refuses to run on a database that already has purchase orders, and marks the database as a demonstration
 * so the server will not start on it in normal mode.
 */
import photos from './sample-photos.js';

export const DEMO_PEOPLE = [['karan', 'Karan', 'admin', null, 'demo-password'], ['steve', 'Steve', 'team', '1111'], ['maria', 'Maria', 'team', '2222'], ['priya', 'Priya', 'viewer', '3333']];

export async function seedDemo({ app, db, platform }) {
  if ((await db.query('select 1 from purchase_orders limit 1')).length || (await db.query('select 1 from batches limit 1')).length) throw new Error('This database already has records, so sample data was not added.');
  await db.query(`insert into settings values ('demo_data','true') on conflict do nothing`);
  await db.query(`update settings set value='"Sample Air Systems"' where key='company'`);
  await db.query(`update settings set value='"https://example.com/planning"' where key='planning_url'`);
  const cookies = {};
  for (const [username, name, role, pin, password] of DEMO_PEOPLE) {
    await db.query(`insert into users(username,name,role,pin_hash,password_hash) values ($1,$2,$3,$4,$5) on conflict (lower(username)) do nothing`, [username, name, role, pin && await platform.hash(pin), password && await platform.hash(password)]);
    const [u] = await db.query('select id from users where username=$1', [username]), t = platform.token();
    await db.query(`insert into sessions(token_hash,user_id,expires_at) values ($1,$2,now()+interval '1 hour')`, [await platform.digest(t), u.id]); cookies[username] = { session: t };
  }
  const call = async (who, method, path, body) => {
    const [p, qs] = path.split('?'), r = await app.handle({ method, path: '/api' + p, query: Object.fromEntries(new URLSearchParams(qs)), headers: {}, cookies: cookies[who], body: method === 'POST' ? { requestId: crypto.randomUUID(), ...body } : undefined });
    if (r.status !== 200) throw new Error(`Sample data: ${method} ${path}: ${r.json.error}`); return r.json;
  };
  const cat = async () => call('karan', 'GET', '/catalog');
  let c = await cat(); const C = n => c.categories.find(x => x.name === n).id;
  // Seven racks: four with three sections and three with two, all with three levels. R1 A1 L1 is rack 1, section A1, level 1.
  for (const [from, to, sections, category] of [[1, 1, 3, 'Fans'], [2, 2, 3, 'Motors'], [3, 3, 3, 'Coils'], [4, 4, 3, 'Miscellaneous'], [5, 7, 2, null]]) await call('karan', 'POST', '/locations/racks', { from, to, sections, levels: 3, categories: category ? [{ id: C(category), preferred: true }] : [] });
  const L = [['COIL', 'Coil Storage', 'Coils*'], ['FAN', 'Fan Storage', 'Fans', 'full'], ['MOTOR', 'Motor Storage', 'Motors'], ['RCV', 'Receiving Area', ''], ['OVR', 'Overflow Area', ''], ['OUT', 'Outside Storage', 'Condenser Coil,Dampers'], ['QA', 'Quarantine Cage', '', 'restricted'], ['OLD', 'Old Mezzanine', '', 'inactive']];
  for (const [code, name, cats, status = 'available'] of L) await call('karan', 'POST', '/locations', { code, name, status, categories: cats.split(',').filter(Boolean).map(n => ({ id: C(n.replace('*', '')), preferred: n.endsWith('*') })), description: code === 'QA' ? 'Damaged and held material. Administrators only.' : null });
  c = await cat(); const P = n => c.locations.find(x => x.name === n).id;
  for (const n of ['R1 A1 L2', 'R2 A2 L1']) await call('steve', 'POST', `/locations/${P(n)}/status`, { status: 'full' });
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const line = (category, description, job, unit, qty, x = {}) => ({ category_id: C(category), description, job_number: job, unit_number: unit, ordered_qty: qty, uom: 'pcs', ...x });
  const po = async (po_number, supplier, ordered, expected, items, x) => (await call('karan', 'POST', '/pos', { po_number, supplier, order_date: day(ordered), expected_date: expected === null ? null : day(expected), items, ...x })).id;

  await po('PO-10582', 'Northwind Fan & Motor', -21, 0, [
    line('Supply Fans', 'Supply Fan 24 in Plenum', 'TM 1020', 'RTU-2', 2, { manufacturer: 'Sample Air', model: 'PF-24' }), line('Supply Fans', 'Supply Fan 30 in Plenum', 'TM 1024', 'AHU-1', 1, { manufacturer: 'Sample Air', model: 'PF-30' }),
    line('Motors', 'Motor 10 HP TEFC', 'TM 1020', 'RTU-2', 2, { manufacturer: 'Sample Motor Co', model: 'SM-215T-10', specs: { Horsepower: '10', Voltage: '575' } }), line('Motors', 'Motor 5 HP TEFC', 'TM 1031', 'MAU-1', 3, { manufacturer: 'Sample Motor Co', model: 'SM-184T-5', specs: { Horsepower: '5', Voltage: '575' } })]);
  const coils = await po('PO-10575', 'Lakeshore Coil', -34, -2, [
    line('DX Coil', 'DX Coil 6 Row', 'TM 1020', 'RTU-2', 2), line('DX Coil', 'DX Coil 4 Row', 'TM 1024', 'AHU-1', 4), line('DX Coil', 'DX Coil 4 Row', 'TM 1031', 'MAU-1', 8), line('HW Coil', 'Hot Water Coil 2 Row', 'TM 1020', 'RTU-2', 2), line('HW Coil', 'Hot Water Coil 1 Row', 'TM 1024', 'AHU-1', 3), line('CW Coil', 'Chilled Water Coil 8 Row', 'TM 1031', 'MAU-1', 2), line('Condenser Coil', 'Condenser Coil Microchannel', 'TM 1031', 'RTU-3', 4)]);
  const misc = await po('PO-10568', 'Prairie Controls Supply', -40, -9, [
    line('VFDs', 'VFD 10 HP 575 V', 'TM 1020', 'RTU-2', 2), line('Dampers', 'Motorized Damper 48 x 24', 'TM 1020', 'RTU-2', 3), line('Filters', 'Filter 24 x 24 x 2 MERV 13', 'TM 1024', 'AHU-1', 24), line('Compressors', 'Scroll Compressor 15 Ton', 'TM 1031', 'RTU-3', 2), line('Electrical Components', 'Contactor 40 A', 'TM 1031', 'RTU-3', 2, { uom: 'box' }), line('Mechanical Components', 'Refrigerant Hose 1/2 in', null, null, 150, { uom: 'ft' })]);
  const motors = await po('PO-10577', 'Northwind Fan & Motor', -28, 6, [line('Motors', 'Motor 15 HP TEFC', 'TM 1031', 'RTU-3', 4), line('Return Fans', 'Return Fan 27 in', 'TM 1020', 'RTU-1', 2), line('Exhaust Fans', 'Exhaust Fan 18 in', 'TM 1024', 'AHU-1', 3)]);
  await po('PO-10590', 'Prairie Controls Supply', -6, 12, [line('VFDs', 'VFD 5 HP 575 V', 'TM 1031', 'MAU-1', 3)], { state: 'held', notes: 'Waiting for voltage confirmation' });
  await po('PO-10594', 'Lakeshore Coil', -4, 20, [line('CW Coil', 'Chilled Water Coil 6 Row', 'TM 1031', 'RTU-3', 1), line('HW Coil', 'Hot Water Coil 2 Row', 'TM 1020', 'RTU-1', 2)]);
  await po('PO-10551', 'Prairie Controls Supply', -60, null, [line('Filters', 'Filter 20 x 20 x 2', 'TM 1024', 'AHU-1', 12)], { state: 'cancelled', notes: 'Reordered on PO-10568' });

  // Two fans ordered for AHU-1 and only one arrived. The one fan for MAU-2 arrived complete.
  const split = await po('PO-10601', 'Northwind Fan & Motor', -14, 4, [
    line('Supply Fans', 'Supply Fan 22 in Plenum', 'TM 1020', 'AHU-1', 2, { manufacturer: 'Sample Air', model: 'PF-22' }), line('Supply Fans', 'Supply Fan 18 in Plenum', 'TM 1020', 'MAU-2', 1, { manufacturer: 'Sample Air', model: 'PF-18' })]);
  // The same sample projects as Dispatch Check.
  for (const [n, name] of [['TM 1020', 'Maple Grove School'], ['TM 1024', 'Harbour Medical Clinic'], ['TM 1031', 'Northgate Warehouse'], ['TM 1035', 'Start Here Test Project']]) await db.query('insert into projects(job_number,name) values ($1,$2) on conflict (lower(job_number)) do update set name = excluded.name', [n, name]);

  const photo = async (who, k, caption) => (await call(who, 'POST', '/photos', { ...photos[k], caption })).id;
  // take: [line number, quantity, [[location, quantity], ...], extras]
  const receive = async (who, poId, ago, take, x = {}) => {
    const p = await call(who, 'GET', `/receiving/${poId}`), at = n => p.items.find(l => l.line_no === n);
    const r = await call(who, 'POST', '/receipts', { poId, ...x, lines: take.map(([n, qty, splits, more]) => ({ lineId: at(n).id, qty, seenReceived: at(n).received_qty, splits: splits.map(([l, k]) => ({ locationId: P(l), qty: k })), ...more })) });
    // Sample deliveries are given earlier dates so the screens look lived-in. Real receipts always keep the time they were saved.
    if (ago) await db.tx(async q => {
      const t = `now() - interval '${ago} days'`;
      await q('alter table receipts disable trigger keep_receipts'); await q('alter table movements disable trigger keep_movements'); await q('alter table activity disable trigger keep_activity');
      await q(`update receipts set received_at=${t} where id=$1`, [r.receiptId]);
      const b = (await q(`update batches set received_at=${t} where receipt_line_id in (select id from receipt_lines where receipt_id=$1) returning id`, [r.receiptId])).map(x => x.id);
      await q(`update movements set at=${t} where batch_id=any($1::bigint[])`, [b]); await q(`update activity set at=${t} where batch_id=any($1::bigint[])`, [b]);
      await q('alter table receipts enable trigger keep_receipts'); await q('alter table movements enable trigger keep_movements'); await q('alter table activity enable trigger keep_activity');
    });
    return r;
  };
  await receive('steve', misc, 9, [[1, 2, [['R4 A1 L1', 2]]], [2, 3, [['Outside Storage', 3]]], [3, 24, [['R4 A2 L1', 24]], { sheetMode: 'lot' }], [4, 2, [['Overflow Area', 2]]], [5, 2, [['R4 A1 L2', 2]]], [6, 150, [['R4 A3 L1', 150]]]], { packingSlip: 'PCS-40117' });
  await receive('steve', coils, 5, [[1, 2, [['R3 A1 L1', 2]]], [2, 4, [['Coil Storage', 4]]], [4, 2, [['Coil Storage', 2]]], [6, 2, [['R3 A1 L2', 2]]], [7, 3, [['Outside Storage', 3]]]], { packingSlip: 'LC-88213', photoIds: [await photo('steve', 'slip', 'Packing slip')] });
  await receive('maria', coils, 2, [[3, 6, [['R3 A2 L1', 6]]], [5, 2, [['Coil Storage', 2]]]], { packingSlip: 'LC-88240' });
  await receive('maria', motors, 1, [[1, 3, [['R2 A1 L1', 2], ['Motor Storage', 1]], { photoIds: [await photo('maria', 'motor', 'As delivered'), await photo('maria', 'nameplate', 'Motor nameplate')] }], [2, 2, [['R1 A2 L1', 2]], { photoIds: [await photo('maria', 'fan', 'Return fan')] }]], { packingSlip: 'NW-5512' });
  await receive('steve', motors, 0, [[3, 2, [['R1 A3 L1', 1], ['R5 A1 L1', 1]]]], { packingSlip: 'NW-5530' });

  await receive('steve', split, 0, [[1, 1, [['R1 A1 L1', 1]]], [2, 1, [['R1 A1 L1', 1]]]], { packingSlip: 'NW-5561' });

  const find = async name => (await call('steve', 'GET', '/inventory')).find(i => i.description === name), at = i => ({ batchId: i.batch_id, locationId: i.location_id, condition: i.condition });
  await call('maria', 'POST', '/inventory/issue', { ...at(await find('VFD 10 HP 575 V')), qty: 1 });
  await call('steve', 'POST', '/inventory/issue', { ...at(await find('Motorized Damper 48 x 24')), qty: 1 });
  await call('steve', 'POST', '/inventory/problem', { ...at(await find('Hot Water Coil 1 Row')), qty: 1, problem: 'damaged', reason: 'Fins crushed on one corner', photoIds: [await photo('steve', 'damage', 'Crushed fins')] });
  await call('maria', 'POST', '/inventory/problem', { ...at(await find('Scroll Compressor 15 Ton')), qty: 1, problem: 'hold', reason: 'Oil level to be checked by supplier' });
  await call('steve', 'POST', '/inventory/move', { ...at(await find('Condenser Coil Microchannel')), qty: 1, toLocationId: P('R3 A3 L1') });
  // Opening inventory: stock that was here before the app. No PO, no receipt, and an unknown date stays unknown.
  await call('karan', 'POST', '/opening', { categoryId: C('Supply Fans'), description: 'Supply Fan 20 in Plenum', qty: 2, job: 'TM 1035', unit: 'AHU-2', locationId: P('Fan Storage') });
  await call('karan', 'POST', '/opening', { categoryId: C('Motors'), description: 'Motor 7.5 HP ODP', qty: 3, locationId: P('Motor Storage'), received: day(-120), notes: 'Spare stock' });
  await db.query(`delete from sessions`);
}
