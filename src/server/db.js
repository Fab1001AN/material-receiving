import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

pg.types.setTypeParser(1700, Number);          // numeric(12,3) fits a JavaScript number exactly enough
pg.types.setTypeParser(20, Number);            // bigint
pg.types.setTypeParser(1082, s => s);          // keep dates as YYYY-MM-DD
pg.types.setTypeParser(1184, s => new Date(s).toISOString());

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function openDb(url) {
  if (!url) throw new Error('DATABASE_URL is not set. See .env.example.');
  const local = /@(localhost|127\.0\.0\.1|db|postgres)[:/]/.test(url) || /sslmode=/.test(url) || url.includes('host=/');
  const config = { connectionString: url, max: Number(process.env.DB_POOL) || 10, ...(!local && process.env.DB_SSL !== 'off' && { ssl: { rejectUnauthorized: process.env.DB_SSL !== 'no-verify' } }) };
  const pool = new pg.Pool(config);
  pool.on('error', e => console.error('Database connection lost:', e.message));
  return {
    pool, config,
    query: async (t, p) => (await pool.query(t, p)).rows,
    async tx(fn) {
      const c = await pool.connect();
      try { await c.query('begin'); const r = await fn(async (t, p) => (await c.query(t, p)).rows); await c.query('commit'); return r; }
      catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
    },
    /** Calls back whenever anyone saves a change, from any server process. */
    listen(onChange) {
      let stop = false;
      (async function connect() {
        if (stop) return;
        const c = new pg.Client(config), again = () => { c.removeAllListeners(); c.on('error', () => {}); c.end().catch(() => {}); setTimeout(connect, 3000); };
        c.on('error', again); c.on('notification', m => onChange(m.payload));
        try { await c.connect(); await c.query('listen changes'); } catch { again(); }
      })();
      return () => { stop = true; };
    },
  };
}

/** Applies db/*.sql files that have not run yet, in order. Safe to run on every start. */
export async function migrate(db) {
  await db.tx(async q => {
    await q('select pg_advisory_xact_lock(7261)');
    await q('create table if not exists migrations (name text primary key, at timestamptz not null default now())');
    const done = new Set((await q('select name from migrations')).map(r => r.name));
    for (const f of fs.readdirSync(path.join(root, 'db')).filter(f => f.endsWith('.sql')).sort()) if (!done.has(f)) {
      await q(fs.readFileSync(path.join(root, 'db', f), 'utf8')); await q('insert into migrations(name) values ($1)', [f]); console.log('Applied', f);
    }
  });
}
