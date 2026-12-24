import { fail, id, round, text } from './util.js';
import { log } from './app.js';
import { sheetPdf } from './pdf.js';
import { CONDITIONS } from './inventory.js';

/** Builds identification sheets from what is in stock right now, so a reprint always shows the current location. */
async function buildSheets(q, settings, { receiptId, items }) {
  const wanted = receiptId ? await q(`select s.batch_id, s.location_id, s.condition from stock s join batches b on b.id=s.batch_id join receipt_lines l on l.id=b.receipt_line_id where l.receipt_id=$1 and s.qty>0`, [id(receiptId, 'Receipt')])
    : (items ?? []).slice(0, 500).map(i => ({ batch_id: id(i.batchId, 'Item'), location_id: id(i.locationId, 'Location'), condition: i.condition, mode: i.mode }));
  if (!wanted.length) fail(409, 'There is nothing in stock to print for this.');
  const day = new Intl.DateTimeFormat('en-US', { timeZone: settings.timezone, month: 'long', day: 'numeric', year: 'numeric' });
  // Pieces are numbered across the whole delivery line, even when it was split between locations.
  const all = await q(`select b.*, s.location_id, s.condition, s.qty, lo.name as location, coalesce(b.sheet_mode, nullif(c.sheet_mode,'each'), p.sheet_mode, c.sheet_mode) as mode
    from stock s join v_batch b on b.batch_id=s.batch_id join locations lo on lo.id=s.location_id join categories c on c.id=b.category_id left join categories p on p.id=c.parent_id
    where s.qty>0 and (b.batch_id = any($1::bigint[]) or b.receipt_line_id in (select receipt_line_id from batches where id = any($1::bigint[]))) order by b.batch_id, lo.name, s.condition`, [wanted.map(w => w.batch_id)]);
  const key = r => r.receipt_line_id ? 'r' + r.receipt_line_id : 'b' + r.batch_id, totals = {}, seen = {}, sheets = [];
  for (const r of all) totals[key(r)] = round((totals[key(r)] ?? 0) + r.qty);
  for (const r of all) {
    const k = key(r), start = seen[k] ?? 0; seen[k] = round(start + r.qty);
    const w = wanted.find(w => w.batch_id === r.batch_id && w.location_id === r.location_id && w.condition === r.condition); if (!w) continue;
    const base = { job: r.job_number, unit: r.unit_number, component: r.description, location: r.location, received: r.received_at ? day.format(new Date(r.received_at)) : 'Not recorded', po: r.po_number ?? 'None', by: r.received_by ?? 'Not recorded', warning: r.condition === 'available' ? null : CONDITIONS[r.condition] };
    const each = !r.decimals && (w.mode ? w.mode === 'each' : r.mode === 'each' && (r.receipt_line_id || totals[k] <= settings.max_sheets_each));
    if (each) for (let n = 1; n <= r.qty; n++) sheets.push({ ...base, quantity: `${start + n} of ${totals[k]}` }); else sheets.push({ ...base, quantity: `${r.qty} ${r.uom}` });
    if (sheets.length > 300) fail(400, 'That is more than 300 sheets. Print fewer items, or one sheet per lot.');
  }
  if (!sheets.length) fail(409, 'This material has moved or been used since. Refresh and try again.', 'stale');
  return sheets;
}

export default [
  ['POST', '/api/sheets/preview', 'print', async ctx => ({ sheets: await buildSheets(ctx.db.query, await ctx.settings(), ctx.body) })],
  // Records that printing was requested. It never says "printed": a browser cannot confirm that.
  ['POST', '/api/sheets/print', 'print', async ctx => {
    const sheets = await buildSheets(ctx.db.query, await ctx.settings(), ctx.body), kind = ctx.body.reprint ? 'reprint' : 'receipt';
    return ctx.db.tx(async q => {
      const [p] = await q('insert into print_requests(kind,sheets,sheet_count,user_id) values ($1,$2,$3,$4) returning id', [kind, JSON.stringify(sheets), sheets.length, ctx.user.id]);
      const one = f => new Set(sheets.map(f)).size === 1 ? f(sheets[0]) : null;
      await log(q, ctx, kind === 'reprint' ? 'Reprint requested' : 'Print requested', { component: one(s => s.component), job: one(s => s.job), unit: one(s => s.unit), po: one(s => s.po === 'None' ? null : s.po), detail: `${sheets.length} sheet${sheets.length > 1 ? 's' : ''}` });
      return { printId: p.id, sheets };
    });
  }],
  ['GET', '/api/sheets/:id/pdf', 'print', async ctx => {
    const [p] = await ctx.db.query('select sheets from print_requests where id=$1', [id(ctx.params.id)]); if (!p) fail(404, 'Print request not found.');
    return { bytes: sheetPdf(p.sheets), headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="identification-sheets-${ctx.params.id}.pdf"`, 'cache-control': 'private, no-store' } };
  }],
  ['GET', '/api/dashboard', 'any', async ctx => {
    const { timezone } = await ctx.settings(), q = ctx.db.query, po = ctx.user.can.includes('view_po');
    const today = `(($X at time zone $1)::date = (now() at time zone $1)::date)`;
    const [[r], [p], recent, problems] = await Promise.all([
      q(`select coalesce(sum(received_qty) filter (where not decimals),0) as pieces, count(*)::int as items from v_batch where source='receipt' and ${today.replace('$X', 'received_at')}`, [timezone]),
      po ? q(`select coalesce(sum(outstanding_qty),0) as outstanding, count(*) filter (where outstanding_qty>0)::int as open_pos, count(*) filter (where status='Partially Received')::int as partial, count(*) filter (where outstanding_qty>0 and expected_date < (now() at time zone $1)::date)::int as late from v_po where state='open'`, [timezone]) : [null],
      q(`select b.batch_id, b.description, b.main_category, b.job_number, b.unit_number, b.po_number, b.received_qty, b.uom, b.received_at, b.received_by, b.photo_ids, (select lo.name from movements m join locations lo on lo.id=m.to_location where m.batch_id=b.batch_id and m.type='receive' limit 1) as location from v_batch b where b.source='receipt' order by b.batch_id desc limit 8`),
      q(`select b.batch_id, b.description, b.job_number, b.unit_number, s.qty, b.uom, s.condition, lo.name as location from stock s join v_batch b on b.batch_id=s.batch_id join locations lo on lo.id=s.location_id where s.qty>0 and s.condition<>'available' order by b.batch_id desc limit 50`),
    ]);
    return { today: r, pos: p ?? null, recent, problems };
  }],
  ['GET', '/api/activity', 'view_activity', async ({ db, query, settings }) => {
    const args = [], w = ['true'], add = (sql, v) => { args.push(v); w.push(sql.replace(/\?/g, '$' + args.length)); };
    for (const word of (text(query.q, 80) ?? '').split(' ').filter(Boolean).slice(0, 6)) add(`concat_ws(' ',user_name,action,component,job,unit,po_number,detail,before::text,after::text) ilike ?`, '%' + word.replace(/[\\%_]/g, '\\$&') + '%');
    if (query.action) add('action ilike ?', text(query.action, 60) + '%');
    if (query.before) add('id < ?', id(query.before));
    const { timezone } = await settings();
    if (/^\d{4}-\d\d-\d\d$/.test(query.from ?? '')) { add('at >= (?::date)::timestamp at time zone ' + `'${timezone.replace(/'/g, '')}'`, query.from); }
    if (/^\d{4}-\d\d-\d\d$/.test(query.to ?? '')) { add('at < (?::date + 1)::timestamp at time zone ' + `'${timezone.replace(/'/g, '')}'`, query.to); }
    const limit = query.all ? 5000 : 100;
    return db.query(`select * from activity where ${w.join(' and ')} order by id desc limit ${limit}`, args);
  }],
];
