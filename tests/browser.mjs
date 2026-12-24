// Full receiving workflow in a real browser. Needs the demonstration running: BASE=http://localhost:8081 node tests/browser.mjs
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const BASE = process.env.BASE ?? 'http://localhost:8081', SHOTS = process.env.SHOTS, b = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, permissions: ['camera'] }), p = await ctx.newPage(), errors = [];
p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && !/401|409/.test(m.text()) && errors.push(m.text()));
await p.addInitScript(() => { window.prints = 0; window.print = () => { window.prints++; }; });
let n = 0; const shot = async name => SHOTS && p.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png` }), btn = (name, o) => p.getByRole('button', { name, ...o });
await p.goto(BASE); await p.getByLabel('Username').fill('karan'); await p.getByLabel('Password').fill('demo-password'); await btn('Sign in').click(); await p.getByRole('heading', { name: 'Dashboard' }).waitFor();
await p.goto(BASE + '/#/settings'); await btn('Devices').click(); await p.getByLabel('Device name').fill('Test tablet'); await btn('Approve this device').click(); await p.getByText('This device is').waitFor(); await btn('Switch user').click();
await btn('Steve').click(); await shot('pin'); for (const d of '1111') await btn(d, { exact: true }).click(); await btn('Enter').click();
await p.getByText('Recently received').waitFor(); await p.waitForTimeout(500); await shot('dashboard');
// Receive
const t0 = Date.now(); await btn('Receive a delivery').click(); await p.getByLabel('Find a purchase order').fill('10582'); await p.waitForTimeout(500); await shot('find'); await p.locator('.polist button').first().click();
await btn('Select all outstanding items').click(); await p.waitForTimeout(200); await shot('receive');
await p.getByLabel('Motor 5 HP TEFC, arrived now: one less').click();                                   // partial: 2 of 3
await btn('Photo, split or problem').first().click(); await btn('Take photo').click(); await p.waitForTimeout(900); await p.getByRole('dialog', { name: 'Camera' }).getByRole('button', { name: 'Take photo' }).click(); await shot('camera'); await btn('Retake').click(); await p.getByRole('dialog', { name: 'Camera' }).getByRole('button', { name: 'Take photo' }).click(); await btn('Use photo').click(); await p.locator('.shots li').waitFor();
await btn('Split to another location').click(); await p.locator('.splitrow select').nth(1).selectOption({ label: 'R5 A2 L1' }); await shot('split'); await btn('Done').click();
const rp = btn(/Receive & Print/); await rp.dblclick(); await p.getByText('Received and saved').waitFor(); await p.waitForTimeout(400); const took = Date.now() - t0;
assert.equal(await p.evaluate(() => window.prints), 1, 'one print'); assert.equal(await p.locator('#print .page').count(), 7, '7 sheets'); await shot('saved');
await p.pdf({ path: (SHOTS ?? '/tmp') + '/sheets.pdf', preferCSSPageSize: true, printBackground: true });
await btn('Print again').click(); await p.waitForTimeout(400); assert.equal(await p.evaluate(() => window.prints), 2);
const recs = await p.evaluate(() => fetch('/api/inventory?q=PO-10582').then(r => r.json())); assert.equal(recs.reduce((a, r) => a + r.qty, 0), 7); assert.equal(recs.length, 5);
// Inventory: coils, slide-out, move, issue
await btn('Inventory').first().click(); await p.locator('.cat').first().waitFor(); await p.waitForTimeout(400); await shot('inventory'); await btn(/^Coils/).click(); await p.waitForTimeout(200); await shot('coils'); await btn(/^DX Coil/).click(); await p.getByText('By job').waitFor(); await p.waitForTimeout(400); await shot('dx-pane');
assert.match(await p.locator('.total').innerText(), /12/); await btn('Move', { exact: true }).first().click(); await p.getByLabel('Location').selectOption({ label: 'R6 A1 L1' }); await shot('move'); await btn('Move material').click(); await p.getByText('Moved to R6 A1 L1').waitFor(); await btn('Print new sheet').click(); await p.getByText('A4 sheet').first().waitFor(); await p.waitForTimeout(200); await shot('reprint'); await p.getByLabel('Close').last().click();
await p.goto(BASE + '/#/inventory/search/Return%20Fan'); await btn('Return Fan 27 in').click(); await p.getByText('History').waitFor(); await p.waitForTimeout(300); await shot('item'); await btn('Issue to production').click(); await p.getByLabel('Quantity: one less').click(); await btn('Issue to production').click(); await p.locator('.toasts').getByText('Issued to production').waitFor(); await p.getByLabel('Close').last().click();
const [proj] = await p.evaluate(() => fetch('/api/projects?q=TM%201020').then(r => r.json())); await p.goto(`${BASE}/#/job/TM%201020/RTU-2`); await p.getByText('Purchased materials only').waitFor(); await p.waitForTimeout(400); await shot('unit');
await p.goto(`${BASE}/#/project/${proj.id}`); const row = t => p.locator('.mats li').filter({ hasText: t }); await row('Supply Fan 22 in Plenum').waitFor(); await p.waitForTimeout(300);
assert.match((await row('Supply Fan 22 in Plenum').innerText()).replace(/\s+/g, ' '), /AHU-1 .*Partially Received .*Ordered 2 Received 1 Available 1 Outstanding 1 Issued 0/); assert.match((await row('Supply Fan 18 in Plenum').innerText()).replace(/\s+/g, ' '), /MAU-2 .*Fully Received .*Ordered 1 Received 1 Available 1 Outstanding 0/); await shot('project');

await p.goto(BASE + '/#/locations'); await p.locator('.slot').first().waitFor(); await shot('locations'); await p.goto(BASE + '/#/activity'); await p.locator('.log li').first().waitFor(); await shot('activity');
await p.goto(BASE + '/#/pos'); await p.locator('tbody tr').first().waitFor(); await shot('pos'); await btn('PO-10575').click(); await p.getByText('Deliveries').waitFor(); await p.waitForTimeout(400); await shot('po');
// Rack layout
await p.goto(BASE + '/#/locations'); await p.locator('.slot').first().waitFor(); assert.equal(await p.locator('.slot').count(), 54); await btn(/^R1 A1 L1/).click(); await p.getByRole('heading', { name: 'R1 A1 L1' }).waitFor(); await btn('Mark full').click(); await btn('Mark available').waitFor(); await shot('slot');
// Admin forms and an import from CSV
await btn('Switch user').click(); await btn('Karan').click(); await p.getByLabel('Username').fill('karan'); await p.getByLabel('Password').fill('demo-password'); await btn('Sign in').click(); await p.getByText('Recently received').waitFor();
await p.goto(BASE + '/#/pos'); await btn('New PO').click(); await p.waitForTimeout(300); await shot('po-form'); await p.getByLabel('Close').last().click(); await btn('Import Excel or CSV').click();
await p.locator('input[type=file][accept*=xlsx]').setInputFiles({ name: 'pos.csv', mimeType: 'text/csv', buffer: Buffer.from('PO Number,Supplier,Category,Subcategory,Description,Job,Unit,Qty\nPO-900,"Coil, Co",Coils,DX Coil,DX Coil,TM 1020,AHU-1,2\nPO-900,"Coil, Co",Coils,Nope,X,TM 1020,AHU-1,2\n') }); await p.getByText('Import 1 good row, skip 1').waitFor(); await shot('import'); await btn('Import 1 good row, skip 1').click(); await p.getByText('Import finished').waitFor(); await p.getByLabel('Close').last().click();
for (const t of ['General', 'Employees', 'Categories', 'Opening inventory', 'Connections']) { await p.goto(BASE + '/#/settings'); await btn(t).click(); await p.waitForTimeout(350); await shot('settings-' + t.split(' ')[0]); }
await btn('Employees').click(); await btn('Steve').click(); await p.waitForTimeout(300); await shot('person');
// No sideways scrolling at any size
for (const [w, h] of [[390, 844], [768, 1024], [1024, 768], [1366, 768], [1920, 1080]]) { await p.setViewportSize({ width: w, height: h }); for (const r of ['dashboard', 'receiving', 'receiving/2', 'inventory', 'inventory/main/1', `project/${proj.id}`, 'pos', 'pos/2', 'locations', 'activity', 'settings']) { await p.goto(`${BASE}/#/${r}`); await p.waitForTimeout(220); const o = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (o > 0) errors.push(`${r} at ${w}px is ${o}px too wide`); if (SHOTS && w !== 1024 && w !== 1366 && ['dashboard', 'receiving/2', 'inventory/main/1', `project/${proj.id}`].includes(r)) { if (r === 'receiving/2') await btn(/Select all|Clear/).click(); await p.screenshot({ path: `${SHOTS}/w${w}-${r.replace(/\W.*/, '')}${r.length % 7}.png` }); } } }
assert.deepEqual(errors, []); console.log(`Browser workflow passed. Receiving took the script ${Math.round(took / 100) / 10} s including a photo and a split.`); await b.close();
