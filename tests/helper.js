import pg from 'pg';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server/index.js';

const admin = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:5433/postgres';
/** Starts a real server on a fresh, empty PostgreSQL database, and removes the database afterwards. */
export async function boot(extra = {}) {
  const name = 'test_' + Math.random().toString(36).slice(2), c = new pg.Client(admin); await c.connect(); await c.query(`create database ${name}`);
  const url = new URL(admin); url.pathname = '/' + name;
  const s = await startServer({ DATABASE_URL: url.href, PORT: 0, HOST: '127.0.0.1', INSECURE_HTTP: 'true', LOGIN_LIMIT: 1000, PHOTO_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'photos-')), ADMIN_USERNAME: 'admin', ADMIN_NAME: 'Karan', ADMIN_PASSWORD: 'correct horse 1', ...extra });
  const base = `http://127.0.0.1:${s.port}`;
  const person = () => {
    const jar = {};
    const send = async (method, p, body, headers = {}) => {
      const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', cookie: Object.entries(jar).map(e => e.join('=')).join('; '), ...headers }, body: body && JSON.stringify(body) });
      for (const h of r.headers.getSetCookie()) { const [k, v] = h.split(';')[0].split('='); jar[k] = v; }
      const type = r.headers.get('content-type') ?? '';
      return { status: r.status, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), type };
    };
    return { jar, send, get: (p, h) => send('GET', p, undefined, h), post: (p, b, h) => send('POST', p, { requestId: crypto.randomUUID(), ...b }, h),
      ok: async (p, b) => { const r = b === undefined ? await send('GET', p) : await send('POST', p, { requestId: crypto.randomUUID(), ...b }); if (r.status !== 200) throw new Error(`${p}: ${r.status} ${r.body.error}`); return r.body; } };
  };
  return { s, base, person, db: s.db, stop: async () => { await s.close(); await s.db.pool.end(); await new Promise(r => setTimeout(r, 100)); await c.query(`drop database ${name} with (force)`); await c.end(); } };
}
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]).toString('base64');
