import { fail, id, need, text } from './util.js';
import { PERMISSIONS } from './permissions.js';
import { change, log } from './app.js';

const LIMIT = 5, LOCK_MINUTES = 5;
const cookie = (name, value, days) => ({ name, value, maxAge: days * 86400 });

async function check(ctx, user, secret, hash) {
  if (user?.locked) fail(429, `Too many wrong attempts. Try again in ${LOCK_MINUTES} minutes, or ask an administrator.`, 'locked');
  // Always do the hashing work, so response time does not reveal which usernames exist.
  const ok = await ctx.platform.verify(String(secret ?? ''), hash ?? null) && !!user?.active;
  if (!ok) {
    if (user) await ctx.db.query(`update users set failed_attempts = case when failed_attempts + 1 >= $2 then 0 else failed_attempts + 1 end,
      locked_until = case when failed_attempts + 1 >= $2 then now() + make_interval(mins => $3) else locked_until end where id = $1`, [user.id, LIMIT, LOCK_MINUTES]);
    fail(401, 'That did not match. Please try again.', 'wrong');
  }
  await ctx.db.query('update users set failed_attempts = 0, locked_until = null where id = $1', [user.id]);
}
async function start(ctx, user) {
  const token = ctx.platform.token(), station = ctx.station?.id ?? null;
  await ctx.db.query(`delete from sessions where expires_at < now()`);
  await ctx.db.query(`insert into sessions(token_hash,user_id,station_id,expires_at) values ($1,$2,$3, now() + interval '12 hours')`, [await ctx.platform.digest(token), user.id, station]);
  ctx.setCookies.push(cookie('session', token, 0.5));
  return { ok: true };
}
const FIELDS = `*, (locked_until > now()) is true as locked`;
export const checkPin = v => /^\d{4,8}$/.test(String(v ?? '')) ? String(v) : fail(400, 'A PIN must be 4 to 8 digits.');
export const checkPassword = v => String(v ?? '').length >= 10 ? String(v) : fail(400, 'A password must have at least 10 characters.');

async function describe(ctx) {
  const s = await ctx.settings(), u = ctx.user;
  return {
    demo: ctx.demo, company: s.company, station: ctx.station ?? null,
    user: u && { id: u.id, name: u.name, username: u.username, role: u.role, can: u.can },
    people: !u && ctx.station ? await ctx.db.query('select id, name, role, pin_hash is not null as has_pin from users where active order by name') : undefined,
    settings: u ? { idle_minutes: s.idle_minutes, planning_name: s.planning_name, planning_url: s.planning_url, planning_unit_url: s.planning_unit_url, timezone: s.timezone, max_sheets_each: s.max_sheets_each } : undefined,
  };
}

export default [
  ['GET', '/api/session', 'public', describe],
  ['POST', '/api/login', 'public', async ctx => {
    const [u] = await ctx.db.query(`select ${FIELDS} from users where lower(username) = lower($1)`, [String(ctx.body.username ?? '').trim()]);
    await check(ctx, u, ctx.body.password, u?.password_hash);
    return start(ctx, u);
  }],
  // PINs are short, so they only work on a device an administrator has approved, and never for administrators.
  ['POST', '/api/login/pin', 'public', async ctx => {
    if (!ctx.station) fail(403, 'This device is not set up as a factory station. Sign in with a password.', 'no_station');
    const [u] = await ctx.db.query(`select ${FIELDS} from users where id = $1`, [id(ctx.body.userId, 'Employee')]);
    if (u?.role === 'admin') fail(403, 'Administrators sign in with a password.', 'password');
    await check(ctx, u, ctx.body.pin, u?.pin_hash);
    return start(ctx, u);
  }],
  ['POST', '/api/logout', 'public', async ctx => {
    if (ctx.sessionHash) await ctx.db.query('delete from sessions where token_hash = $1', [ctx.sessionHash]);
    ctx.setCookies.push(cookie('session', '', 0));
  }],
  ['GET', '/api/stations', 'admin', ctx => ctx.db.query('select id, name, active, created_at from stations where active order by name')],
  ['POST', '/api/stations', 'admin', async ctx => {
    const token = ctx.platform.token(), name = need(ctx.body.name, 'Station name', 60), h = await ctx.platform.digest(token);
    const r = await change(ctx, 'station', async q => { await q('insert into stations(name,token_hash,created_by) values ($1,$2,$3)', [name, h, ctx.user.id]); await log(q, ctx, 'Station approved', { detail: name }); });
    if (!r.repeated) ctx.setCookies.push(cookie('station', token, 400));
  }],
  ['POST', '/api/stations/:id/remove', 'admin', ctx => change(ctx, 'station', async q => {
    const [s] = await q('update stations set active = false where id = $1 returning name', [id(ctx.params.id)]);
    await q('delete from sessions where station_id = $1', [id(ctx.params.id)]);
    await log(q, ctx, 'Station removed', { detail: s?.name });
  })],
  ['GET', '/api/users', 'admin', async ctx => ({
    permissions: PERMISSIONS,
    users: await ctx.db.query('select id, username, name, role, permissions, active, external_id, pin_hash is not null as has_pin, password_hash is not null as has_password from users order by active desc, name'),
  })],
  ['POST', '/api/users', 'admin', async ctx => {
    const b = ctx.body, uid = b.id ? id(b.id) : null, name = need(b.name, 'Name', 80), username = need(b.username, 'Username', 80);
    if (!['admin', 'team', 'viewer'].includes(b.role)) fail(400, 'Choose a role.');
    if (!/^[\w.@+-]+$/.test(username)) fail(400, 'A username can use letters, numbers and . _ - @ +');
    const over = {};
    if (b.role !== 'admin') for (const p of PERMISSIONS) if (typeof b.permissions?.[p.code] === 'boolean' && b.permissions[p.code] !== p.roles.includes(b.role)) over[p.code] = b.permissions[p.code];
    const pin = b.pin ? await ctx.platform.hash(checkPin(b.pin)) : null, pass = b.password ? await ctx.platform.hash(checkPassword(b.password)) : null;
    const active = b.active !== false;
    return change(ctx, 'user', async q => {
      const [old] = uid ? await q('select * from users where id = $1 for update', [uid]) : [];
      if (uid && !old) fail(404, 'Employee not found.');
      if (b.role === 'admin' && !pass && !old?.password_hash) fail(400, 'An administrator needs a password.');
      if (!pin && !pass && !old?.pin_hash && !old?.password_hash) fail(400, 'Set a PIN or a password.');
      const clash = await q('select 1 from users where lower(username) = lower($1) and id is distinct from $2', [username, uid]);
      if (clash.length) fail(409, `The username ${username} is already in use.`);
      const row = [username, name, b.role, JSON.stringify(over), active, text(b.externalId)];
      let saved = uid;
      if (uid) await q(`update users set username=$1,name=$2,role=$3,permissions=$4,active=$5,external_id=$6,pin_hash=coalesce($7,pin_hash),password_hash=coalesce($8,password_hash),locked_until=null,failed_attempts=0 where id=$9`, [...row, pin, pass, uid]);
      else [{ id: saved }] = await q('insert into users(username,name,role,permissions,active,external_id,pin_hash,password_hash) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id', [...row, pin, pass]);
      const admins = await q(`select 1 from users where role = 'admin' and active`);
      if (!admins.length) fail(409, 'There must be at least one active administrator.');
      if (!active || pin || pass) await q('delete from sessions where user_id = $1 and token_hash is distinct from $2', [saved, ctx.sessionHash]);
      const pick = u => u && { username: u.username, name: u.name, role: u.role, permissions: u.permissions, active: u.active };
      await log(q, ctx, uid ? 'Employee changed' : 'Employee added', { detail: name + (pin || pass ? ' (PIN or password set)' : ''), before: pick(old), after: { username, name, role: b.role, permissions: over, active } });
      return { id: saved };
    });
  }],
  ['GET', '/api/keys', 'admin', ctx => ctx.db.query('select id, name, prefix, can_write, last_used_at from api_keys where active order by id')],
  ['POST', '/api/keys', 'admin', async ctx => {
    const secret = 'mat_' + ctx.platform.token(), name = need(ctx.body.name, 'Name', 60), h = await ctx.platform.digest(secret);
    const r = await change(ctx, 'key', async q => { await q('insert into api_keys(name,key_hash,prefix,can_write,created_by) values ($1,$2,$3,$4,$5)', [name, h, secret.slice(0, 10), !!ctx.body.canWrite, ctx.user.id]); await log(q, ctx, 'API key created', { detail: name }); });
    return r.repeated ? r : { key: secret };   // shown once, never stored
  }],
  ['POST', '/api/keys/:id/remove', 'admin', ctx => change(ctx, 'key', async q => {
    const [k] = await q('update api_keys set active = false where id = $1 returning name', [id(ctx.params.id)]); await log(q, ctx, 'API key removed', { detail: k?.name });
  })],
  ['GET', '/api/settings', 'admin', async ctx => ({
    settings: await ctx.settings(),
    links: (await ctx.db.query(`select (select count(*)::int from projects) as projects, (select count(*)::int from projects where external_id is not null) as projects_linked,
      (select count(*)::int from units) as units, (select count(*)::int from units where external_id is not null) as units_linked, (select max(synced_at) from projects) as last_sync`))[0],
    balanceErrors: (await ctx.db.query('select count(*)::int as n from v_balance_errors'))[0].n,
  })],
  ['POST', '/api/settings', 'admin', async ctx => {
    const b = ctx.body, set = {};
    const url = (v, label) => { const s = text(v, 500) ?? ''; if (s && !/^https?:\/\//i.test(s)) fail(400, `${label} must start with https://`); return s; };
    if ('company' in b) set.company = text(b.company, 80) ?? '';
    if ('planning_name' in b) set.planning_name = need(b.planning_name, 'Link name', 40);
    if ('planning_url' in b) set.planning_url = url(b.planning_url, 'The website address');
    if ('planning_unit_url' in b) set.planning_unit_url = url(b.planning_unit_url, 'The unit link');
    if ('idle_minutes' in b) { set.idle_minutes = Number(b.idle_minutes); if (!(set.idle_minutes >= 1 && set.idle_minutes <= 240)) fail(400, 'Automatic sign-out must be 1 to 240 minutes.'); }
    if ('max_sheets_each' in b) { set.max_sheets_each = Number(b.max_sheets_each); if (!(set.max_sheets_each >= 1 && set.max_sheets_each <= 100)) fail(400, 'Sheet limit must be 1 to 100.'); }
    if ('timezone' in b) { try { new Intl.DateTimeFormat('en', { timeZone: b.timezone }); set.timezone = b.timezone; } catch { fail(400, 'That time zone was not recognized.'); } }
    if ('project_owner' in b) { if (!['local', 'external'].includes(b.project_owner)) fail(400, 'Choose who owns project information.'); set.project_owner = b.project_owner; }
    const before = await ctx.settings();
    return change(ctx, 'settings', async q => {
      for (const [k, v] of Object.entries(set)) await q('insert into settings(key,value) values ($1,$2) on conflict (key) do update set value = excluded.value', [k, JSON.stringify(v)]);
      const changed = Object.keys(set).filter(k => before[k] !== set[k]);
      if (changed.length) await log(q, ctx, 'Settings changed', { before: Object.fromEntries(changed.map(k => [k, before[k]])), after: Object.fromEntries(changed.map(k => [k, set[k]])) });
    });
  }],
];
