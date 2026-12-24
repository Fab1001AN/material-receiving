import { fail, text } from './util.js';
import { projectNumber } from './project-number.js';
/**
 * Finds the project and unit for a job number, or adds a local reference when they are new here.
 * Local references carry no external ID. The planning system claims them on its next sync, by job and unit number,
 * so receiving keeps working when that system is unreachable and no second project list grows alongside it.
 */
export async function projectAndUnit(q, job, unit) {
  const j = projectNumber(text(job, 60)), u = text(unit, 60);
  if (!j) { if (u) fail(400, `Unit ${u} needs a job number.`); return { project_id: null, unit_id: null }; }
  await q('insert into projects(job_number) values ($1) on conflict (lower(job_number)) do nothing', [j]);
  const [p] = await q('select id from projects where lower(job_number) = lower($1)', [j]);
  if (!u) return { project_id: p.id, unit_id: null };
  await q('insert into units(project_id,unit_number) values ($1,$2) on conflict (project_id, lower(unit_number)) do nothing', [p.id, u]);
  const [r] = await q('select id from units where project_id=$1 and lower(unit_number)=lower($2)', [p.id, u]);
  return { project_id: p.id, unit_id: r.id };
}
export async function supplierId(q, name) {
  const n = text(name, 120); if (!n) return null;
  await q('insert into suppliers(name) values ($1) on conflict (lower(name)) do nothing', [n]);
  return (await q('select id from suppliers where lower(name)=lower($1)', [n]))[0].id;
}
