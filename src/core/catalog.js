import { fail, id, need, text } from './util.js';
import { change, log } from './app.js';
import { parseRack, rackCode, tidyLocation } from './racks.js';

/**
 * Scores places for one kind of material. Only "available" places are suggested.
 * This uses the settings people maintain. It knows nothing about real rack capacity.
 */
export function rankLocations(locations, line, jobPlaces = new Set(), used = new Map()) {
  const jobRacks = new Set(locations.filter(l => jobPlaces.has(`${line.project_id}|${l.id}`)).map(l => parseRack(l.code)?.rack).filter(Boolean));
  return locations.filter(l => l.status === 'available').map(l => {
    const rule = l.categories.find(c => c.id === line.category_id) ?? l.categories.find(c => c.id === line.main_category_id);
    const why = []; let score = 0;
    if (rule?.preferred) { score += 50; why.push(`preferred for ${line.category}`); }
    else if (rule) { score += 30; why.push(`suits ${line.category}`); }
    else if (l.categories.length) score -= 40;           // set aside for other materials
    if (line.project_id && jobPlaces.has(`${line.project_id}|${l.id}`) && score >= 0) { score += 25; why.push(`${line.job_number} is already here`); }
    else if (line.project_id && score >= 0 && jobRacks.has(parseRack(l.code)?.rack)) { score += 10; why.push(`${line.job_number} is on this rack`); }
    const items = used.get(l.id) ?? 0; if (score > 0 && !items) why.push('nothing recorded here');
    return { id: l.id, code: l.code, name: l.name, items, score, why: why.join(', '), suitable: score >= 0 };
  }).sort((a, b) => b.score - a.score || a.items - b.items || a.name.localeCompare(b.name, 'en', { numeric: true }));
}
export const loadLocations = q => q(`select l.*, coalesce((select json_agg(json_build_object('id', c.category_id, 'preferred', c.preferred)) from location_categories c where c.location_id = l.id), '[]') as categories from locations l order by l.sort, l.name`);
export const loadJobPlaces = async q => new Set((await q(`select distinct b.project_id, s.location_id from stock s join batches b on b.id = s.batch_id where s.qty > 0 and b.project_id is not null`)).map(r => `${r.project_id}|${r.location_id}`));

export const loadUsed = async q => new Map((await q('select location_id, count(*)::int as n from stock where qty > 0 group by 1')).map(r => [r.location_id, r.n]));

export async function usableLocation(q, ctx, locationId) {
  const [l] = await q('select * from locations where id = $1 for share', [id(locationId, 'Location')]);
  if (!l) fail(400, 'Choose a storage location.');
  if (l.status === 'available' || (l.status === 'restricted' && ctx.user?.can.includes('catalog'))) return l;
  fail(409, `${l.name} is now marked ${l.status}. Choose another location.`, 'location');
}

export default [
  ['GET', '/api/catalog', 'any', async ({ db }) => ({
    categories: await db.query('select id, parent_id, name, icon, sort, active, sheet_mode, spec_fields, show_cards from categories order by sort, name'),
    uoms: await db.query('select * from uoms order by sort'),
    locations: (await loadLocations(db.query)).map(l => l),
    held: await db.query('select location_id, uom, sum(qty) as qty, count(distinct b.id)::int as items from stock s join batches b on b.id = s.batch_id where s.qty > 0 group by 1, 2'),
  })],
  ['POST', '/api/categories', 'catalog', async ctx => {
    const b = ctx.body, name = need(b.name, 'Name', 60), parent = b.parentId ? id(b.parentId) : null, cid = b.id ? id(b.id) : null;
    const mode = b.sheetMode === 'lot' ? 'lot' : 'each', active = b.active !== false;
    return change(ctx, 'category', async q => {
      if (cid) {
        const [old] = await q('select * from categories where id = $1', [cid]); if (!old) fail(404, 'Category not found.');
        await q('update categories set name=$1, active=$2, sheet_mode=$3, show_cards=$5 where id=$4', [name, active, mode, cid, !!b.showCards]);
        await log(q, ctx, 'Category changed', { detail: name, before: { name: old.name, active: old.active, sheets: old.sheet_mode }, after: { name, active, sheets: mode } });
        return { id: cid };
      }
      if (parent && !(await q('select 1 from categories where id = $1 and parent_id is null', [parent])).length) fail(400, 'Choose a main category.');
      const [r] = await q(`insert into categories(parent_id,name,icon,sort,sheet_mode) values ($1,$2,coalesce((select icon from categories where id=$1),'box'),(select coalesce(max(sort),0)+1 from categories where parent_id is not distinct from $1),$3) returning id`, [parent, name, mode]);
      await log(q, ctx, 'Category added', { detail: name });
      return r;
    });
  }],
  ['POST', '/api/locations', 'catalog', async ctx => {
    const b = ctx.body, lid = b.id ? id(b.id) : null, name = tidyLocation(need(b.name, 'Location name', 60)), code = tidyLocation(need(b.code || b.name, 'Location code', 30));
    if (!['available', 'full', 'restricted', 'inactive'].includes(b.status)) fail(400, 'Choose a status.');
    const cats = (b.categories ?? []).map(c => ({ id: id(c.id), preferred: !!c.preferred }));
    return change(ctx, 'location', async q => {
      const [old] = lid ? await q('select * from locations where id=$1 for update', [lid]) : []; if (lid && !old) fail(404, 'Location not found.');
      if (b.status === 'inactive' && lid) await mustBeEmpty(q, lid, name);
      const row = [code, name, text(b.description), text(b.notes, 1000), b.status];
      const [r] = lid ? await q('update locations set code=$1,name=$2,description=$3,notes=$4,status=$5 where id=$6 returning id', [...row, lid])
        : await q('insert into locations(code,name,description,notes,status,sort) values ($1,$2,$3,$4,$5,(select coalesce(max(sort),0)+1 from locations)) returning id', row);
      await q('delete from location_categories where location_id=$1', [r.id]);
      for (const c of cats) await q('insert into location_categories values ($1,$2,$3) on conflict do nothing', [r.id, c.id, c.preferred]);
      await log(q, ctx, lid ? 'Location changed' : 'Location added', { detail: name, before: old && { name: old.name, code: old.code, status: old.status }, after: { name, code, status: b.status } });
      return r;
    });
  }],
  // Creates every position on a run of racks. Positions that already exist are left alone.
  ['POST', '/api/locations/racks', 'catalog', async ctx => {
    const b = ctx.body, whole = (v, label, max) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= max ? n : fail(400, `${label} must be 1 to ${max}.`); };
    const from = whole(b.from, 'First rack', 99), to = whole(b.to, 'Last rack', 99), sections = whole(b.sections, 'Sections', 12), levels = whole(b.levels, 'Levels', 12);
    if (to < from) fail(400, 'The last rack must be the same as or after the first.');
    if ((to - from + 1) * sections * levels > 500) fail(400, 'Add up to 500 positions at a time.');
    const cats = (b.categories ?? []).map(c => ({ id: id(c.id), preferred: !!c.preferred }));
    return change(ctx, 'location', async q => {
      let added = 0, kept = 0;
      for (let r = from; r <= to; r++) for (let s = 1; s <= sections; s++) for (let l = 1; l <= levels; l++) {
        const code = rackCode(r, s, l);
        const [row] = await q('insert into locations(code,name,status,sort) select $1,$1,$2,$3 where not exists (select 1 from locations where lower(code)=lower($1) or lower(name)=lower($1)) returning id', [code, 'available', r * 10000 + s * 100 + l]);
        if (!row) { kept++; continue; }
        added++; for (const c of cats) await q('insert into location_categories values ($1,$2,$3) on conflict do nothing', [row.id, c.id, c.preferred]);
      }
      if (added) await log(q, ctx, 'Racks added', { detail: `${rackCode(from, 1, 1)} to ${rackCode(to, sections, levels)}, ${added} positions` });
      return { added, kept };
    });
  }],
  ['POST', '/api/locations/:id/status', 'location_status', async ctx => {
    const s = ctx.body.status, admin = ctx.user.can.includes('catalog');
    if (!(admin ? ['available', 'full', 'restricted', 'inactive'] : ['available', 'full']).includes(s)) fail(403, 'You can mark a location available or full.');
    return change(ctx, 'location', async q => {
      const [old] = await q('select * from locations where id=$1 for update', [id(ctx.params.id)]); if (!old) fail(404, 'Location not found.');
      if (!admin && !['available', 'full'].includes(old.status)) fail(403, `${old.name} is ${old.status}. Ask an administrator to change it.`);
      if (s === 'inactive') await mustBeEmpty(q, old.id, old.name);
      await q('update locations set status=$1 where id=$2', [s, old.id]);
      await log(q, ctx, 'Location status changed', { detail: old.name, before: { status: old.status }, after: { status: s } });
    });
  }],
];
async function mustBeEmpty(q, lid, name) {
  const [{ n }] = await q('select count(*)::int as n from stock where location_id=$1 and qty>0', [lid]);
  if (n) fail(409, `${name} still holds ${n} item${n > 1 ? 's' : ''}. Move everything out before making it inactive.`);
}
