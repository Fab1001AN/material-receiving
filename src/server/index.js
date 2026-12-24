import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { openDb, migrate, root } from './db.js';
import { createPlatform } from './platform.js';
import { createApp } from '../core/app.js';

export async function startServer(env = process.env) {
  const demo = env.DEMO === 'true', db = openDb(env.DATABASE_URL);
  await migrate(db);
  const photoStorage = env.PHOTO_STORAGE === 'database' ? 'database' : 'disk';
  const platform = createPlatform({ db, photoStorage, photoDir: path.resolve(root, env.PHOTO_DIR || 'data/photos') });
  const app = createApp({ db, platform, demo });
  const [marker] = await db.query(`select value from settings where key='demo_data'`);
  if (marker && !demo) throw new Error('This database holds demonstration data. Point DATABASE_URL at a separate database for real records.');
  await firstAdmin(db, platform, env);

  const secure = env.INSECURE_HTTP !== 'true', TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  const clients = new Set(), attempts = new Map();
  const stopListening = db.listen(kind => { for (const c of clients) c.write(`data: ${kind}\n\n`); });
  const beat = setInterval(() => { attempts.clear(); for (const c of clients) c.write(': still here\n\n'); }, 60000);
  const limit = Number(env.LOGIN_LIMIT) || 40;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('x-frame-options', 'DENY');
    res.setHeader('permissions-policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (secure) res.setHeader('strict-transport-security', 'max-age=31536000');
    try {
      if (p === '/healthz') { await db.query('select 1'); return res.end('ok'); }
      const cookies = Object.fromEntries((req.headers.cookie ?? '').split(';').map(c => c.trim().split('=')).filter(c => c.length === 2));
      if (p === '/api/events') {
        const s = await app.handle({ method: 'GET', path: '/api/session', query: {}, headers: { 'x-background': '1' }, cookies });
        if (!s.json.user) { res.statusCode = 401; return res.end(); }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); res.write(': hello\n\n');
        clients.add(res); return req.on('close', () => clients.delete(res));
      }
      if (p.startsWith('/api/')) {
        let body;
        if (req.method === 'POST') {
          // Browsers cannot send JSON across sites without permission, so this also blocks forged requests.
          if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'Send JSON.' });
          if (p.startsWith('/api/login')) {
            const ip = (env.TRUST_PROXY === 'true' && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress, n = (attempts.get(ip) ?? 0) + 1; attempts.set(ip, n);
            if (n > limit) return send(res, 429, { error: 'Too many sign-in attempts. Wait a minute and try again.', code: 'locked' });
          }
          const chunks = []; let size = 0;
          for await (const c of req) { size += c.length; if (size > 12e6) return send(res, 413, { error: 'That is too large to send.' }); chunks.push(c); }
          try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { return send(res, 400, { error: 'The request was not valid.' }); }
        }
        const r = await app.handle({ method: req.method, path: p, query: Object.fromEntries(url.searchParams), headers: req.headers, cookies, body });
        for (const c of r.setCookies ?? []) res.appendHeader('set-cookie', `${c.name}=${c.value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.round(c.maxAge)}${secure ? '; Secure' : ''}`);
        if (r.bytes) { res.writeHead(r.status, r.headers); return res.end(r.bytes); }
        return send(res, r.status, r.json, req);
      }
      const file = path.join(root, 'public', path.normalize(p === '/' ? '/index.html' : p)), ok = file.startsWith(path.join(root, 'public') + path.sep) && await fs.readFile(file).catch(() => null);
      if (!ok) { res.statusCode = 404; return res.end('Not found'); }
      res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream'); res.setHeader('cache-control', p.startsWith('/fonts/') ? 'public, max-age=31536000' : 'no-cache');
      zip(res, ok, req);
    } catch (e) { console.error(e); if (!res.headersSent) send(res, 500, { error: 'The server could not complete that. Nothing was saved.', code: 'server' }); else res.end(); }
  });
  await new Promise(r => server.listen(Number(env.PORT ?? 8080), env.HOST || '0.0.0.0', r));
  return { app, db, platform, port: server.address().port, close: async () => { stopListening(); clearInterval(beat); for (const c of clients) c.end(); server.closeAllConnections(); await new Promise(r => server.close(r)); } };
}
const send = (res, status, json, req) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); zip(res, Buffer.from(JSON.stringify(json)), req); };
function zip(res, buf, req) {
  if (buf.length > 1400 && /gzip/.test(req?.headers['accept-encoding'] ?? '')) { res.setHeader('content-encoding', 'gzip'); res.setHeader('vary', 'accept-encoding'); return zlib.gzip(buf, (e, z) => res.end(z)); }
  res.end(buf);
}
/** Creates the first administrator from the environment, once, when there are no employees. */
async function firstAdmin(db, platform, env) {
  const [{ n }] = await db.query('select count(*)::int as n from users'); if (n) return;
  if (!env.ADMIN_USERNAME || (env.ADMIN_PASSWORD ?? '').length < 10) throw new Error('First start: set ADMIN_USERNAME and an ADMIN_PASSWORD of at least 10 characters.');
  await db.query(`insert into users(username,name,role,password_hash) values ($1,$2,'admin',$3)`, [env.ADMIN_USERNAME, env.ADMIN_NAME || env.ADMIN_USERNAME, await platform.hash(env.ADMIN_PASSWORD)]);
  console.log(`Created administrator ${env.ADMIN_USERNAME}. You can now remove ADMIN_PASSWORD from the environment.`);
}
if (process.argv[1] && import.meta.url === new URL('file://' + path.resolve(process.argv[1])).href) startServer().then(s => console.log(`Listening on port ${s.port}`)).catch(e => { console.error(e.message); process.exit(1); });
