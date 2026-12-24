/** Preview only: runs the real application code in the browser on an in-page PostgreSQL. Nothing is kept or sent anywhere. */
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../core/app.js';
import { seedDemo } from './seed.js';
import schema from '../../db/001_schema.sql';
import defaults from '../../db/002_defaults.sql';

const say = t => { const e = document.querySelector('.boot'); if (e) e.textContent = t; };
async function files() {
  const sizes = { 'pglite.wasm': 9468638, 'files.json': 8452518, 'initdb.wasm': 300672 }, total = Object.values(sizes).reduce((a, b) => a + b); let got = 0;
  return Promise.all(Object.keys(sizes).map(async f => {
    const r = await fetch('db/' + f); if (!r.ok) throw new Error(`${f}: ${r.status}`);
    const parts = [], rd = r.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; say(`Loading the preview: ${Math.min(99, Math.round(got / total * 100))}%`); }
    return new Blob(parts);
  }));
}
async function start() {
  const [wasm, packed, initdb] = await files(), fsBundle = new Blob([Uint8Array.from(atob(JSON.parse(await packed.text())), c => c.charCodeAt(0))]); say('Preparing sample data');
  const pg = await PGlite.create({ pgliteWasmModule: await WebAssembly.compile(await wasm.arrayBuffer()), initdbWasmModule: await WebAssembly.compile(await initdb.arrayBuffer()), fsBundle,
    parsers: { 1700: Number, 20: Number, 1082: s => s, 1184: s => new Date(s).toISOString() } });
  const db = { query: async (t, p) => (await pg.query(t, p)).rows, tx: fn => pg.transaction(t => fn(async (s, p) => (await t.query(s, p)).rows)) };
  await pg.exec(schema); await pg.exec(defaults);
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''), digest = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), store = new Map(), jar = {};
  const platform = { digest, hash: s => digest('demo' + s), verify: async (s, h) => !!h && await digest('demo' + s) === h, token: () => hex(crypto.getRandomValues(new Uint8Array(24))), photos: { put: async (k, b) => { store.set(k, b); }, get: async k => store.get(k) ?? null } };
  const app = createApp({ db, platform, demo: true }); await seedDemo({ app, db, platform });
  jar.station = platform.token(); await db.query(`insert into stations(name,token_hash) values ('Preview',$1)`, [await digest(jar.station)]);
  const request = async (method, url, body, headers = {}) => {
    const u = new URL(url, 'http://preview'), r = await app.handle({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers, cookies: { ...jar }, body: body && JSON.parse(JSON.stringify(body)) });
    for (const c of r.setCookies ?? []) if (c.value) jar[c.name] = c.value; else delete jar[c.name]; return r;
  };
  const signIn = async name => { const t = platform.token(), [u] = await db.query('select id from users where username=$1', [name]); await db.query(`insert into sessions(token_hash,user_id,station_id,expires_at) values ($1,$2,1,now()+interval '12 hours')`, [await digest(t), u.id]); jar.session = t; };
  await signIn('steve');
  // On an ordinary web page printing and downloads work directly. Inside Claude they do not.
  const standalone = !window.claude && window.top === window;
  window.MATERIALS_PREVIEW = { request, signIn, standalone,
    photo: async p => { const r = await request('GET', p); return URL.createObjectURL(new Blob([r.bytes], { type: 'image/jpeg' })); },
    save: async (filename, data) => {
      if (standalone) { const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); return; }
      const d = await window.claude?.use?.('downloads'); if (!d) throw new Error('Saving files is not available in this view.'); await d.save({ filename, data }); } };
  await import('./screens.js');
}
start().catch(e => { console.error(e); say('The preview could not start in this browser. Try opening it in Chrome or Safari on a computer.'); });
