/**
 * The application, independent of any web server.
 * handle({method, path, query, body, cookies, headers}) -> {status, json|bytes, headers, setCookies}
 * db       = { query(text, params) -> rows, tx(async q => ...) }
 * platform = { hash, verify, token, digest, photos: {put, get} }
 */
import { AppError, fail, uuid } from './util.js';
import { permissionsOf } from './permissions.js';
import auth from './auth.js';
import catalog from './catalog.js';
import purchaseOrders from './purchase-orders.js';
import receiving from './receiving.js';
import inventory from './inventory.js';
import imports from './imports.js';
import reports from './reports.js';
import photos from './photos.js';
import integration from './integration.js';

const compile = ([method, pattern, access, run]) => ({
  method, access, run, names: [...pattern.matchAll(/:(\w+)/g)].map(m => m[1]),
  re: new RegExp('^' + pattern.replace(/:(\w+)/g, '([^/]+)') + '$'),
});
const routes = [auth, catalog, purchaseOrders, receiving, inventory, imports, reports, photos, integration].flat().map(compile);

export function createApp({ db, platform, demo = false }) {
  const settings = async () => Object.fromEntries((await db.query('select key, value from settings')).map(r => [r.key, r.value]));

  async function identify(req) {
    const c = req.cookies || {}, who = { user: null, station: null };
    if (c.station) [who.station] = await db.query('select id, name from stations where token_hash = $1 and active', [await platform.digest(c.station)]);
    if (c.session) {
      const h = await platform.digest(c.session), { idle_minutes } = await settings();
      const [u] = await db.query(`select u.id, u.username, u.name, u.role, u.permissions, s.station_id from sessions s join users u on u.id = s.user_id
        where s.token_hash = $1 and u.active and s.expires_at > now()
          and (s.station_id is null or s.last_seen > now() - make_interval(mins => $2::int))`, [h, Number(idle_minutes) || 10]);
      if (u) {
        who.user = { ...u, can: permissionsOf(u) }; who.sessionHash = h;
        // Background refreshes must not keep an abandoned station signed in.
        if (!req.headers['x-background']) await db.query(`update sessions set last_seen = now() where token_hash = $1 and last_seen < now() - interval '20 seconds'`, [h]);
      }
    }
    return who;
  }

  async function handle(req) {
    try {
      const path = req.path.replace(/\/+$/, '');
      for (const r of routes) {
        const m = r.method === req.method && path.match(r.re); if (!m) continue;
        const ctx = { req, db, platform, demo, settings, body: req.body ?? {}, query: req.query ?? {}, params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])), setCookies: [] };
        if (r.access.startsWith('key:')) {
          const key = String(req.headers.authorization || '').replace(/^Bearer /, '');
          const [k] = key ? await db.query('update api_keys set last_used_at = now() where key_hash = $1 and active returning id, name, can_write', [await platform.digest(key)]) : [];
          if (!k) fail(401, 'A valid API key is required.', 'unauthorized');
          if (r.access === 'key:write' && !k.can_write) fail(403, 'This API key is read-only.', 'forbidden');
          ctx.apiKey = k;
        } else {
          Object.assign(ctx, await identify(req));
          if (r.access !== 'public') {
            if (!ctx.user) fail(401, 'Please sign in again.', 'signed_out');
            if (r.access !== 'any' && !ctx.user.can.includes(r.access)) fail(403, 'Your account does not have permission to do this.', 'forbidden');
          }
        }
        const out = await r.run(ctx);
        return out?.bytes ? { status: 200, setCookies: ctx.setCookies, ...out } : { status: 200, json: out ?? { ok: true }, setCookies: ctx.setCookies };
      }
      fail(404, 'Not found.', 'not_found');
    } catch (e) {
      const known = e instanceof AppError ? e : translate(e);
      if (!known) { console.error(e); return { status: 500, json: { error: 'Something went wrong on the server. Nothing was saved.', code: 'server' } }; }
      return { status: known.status, json: { error: known.message, code: known.code, detail: known.detail } };
    }
  }
  return { handle, settings };
}

/** Database rules that act as the last line of defence, in plain words. */
function translate(e) {
  if (e.constraint === 'no_over_receiving') return new AppError(409, 'That is more than the quantity still outstanding on this PO.', 'over_receiving');
  if (e.code === '23514') return new AppError(409, 'That would make a quantity go below zero. Nothing was saved.', 'negative');
  if (e.code === '23505') return new AppError(409, 'That name or number is already in use.', 'duplicate');
  if (e.code === '40P01' || e.code === '40001') return new AppError(409, 'Two people changed this at the same moment. Please try again.', 'conflict');
}

/**
 * Runs a change in one database transaction, once per request key.
 * A repeated click or a network retry waits for the first attempt and gets its result back.
 */
export async function change(ctx, kind, fn) {
  const key = uuid(ctx.body.requestId, 'Request'), body = JSON.stringify(ctx.body), user = ctx.user?.id ?? null;
  return ctx.db.tx(async q => {
    const fresh = await q('insert into requests(key, user_id, kind, body_hash) values ($1,$2,$3,md5($4)) on conflict (key) do nothing returning key', [key, user, kind, body]);
    if (!fresh.length) {
      const [old] = await q('select kind, user_id, result, body_hash = md5($2) as same from requests where key = $1', [key, body]);
      if (!old?.same || old.kind !== kind || old.user_id !== user) fail(409, 'This request was already used for something else. Reload and try again.', 'request_reused');
      return { ...old.result, repeated: true };
    }
    const result = await fn(q) ?? { ok: true };
    await q('update requests set result = $2 where key = $1', [key, JSON.stringify(result)]);
    await q(`select pg_notify('changes', $1)`, [kind]);
    return result;
  });
}

/** Adds one line to the activity log, in the same transaction as the change it describes. */
export async function log(q, ctx, action, a = {}) {
  await q(`insert into activity(user_id,user_name,action,component,job,unit,po_number,qty,uom,before,after,detail,batch_id,po_id)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
  [ctx.user?.id ?? null, ctx.user?.name ?? `${ctx.apiKey?.name ?? 'System'} (connected app)`, action, a.component ?? null, a.job ?? null, a.unit ?? null, a.po ?? null, a.qty ?? null, a.uom ?? null,
    a.before ? JSON.stringify(a.before) : null, a.after ? JSON.stringify(a.after) : null, a.detail ?? null, a.batchId ?? null, a.poId ?? null]);
}
