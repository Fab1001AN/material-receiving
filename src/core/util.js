export class AppError extends Error {
  constructor(status, message, code, detail) { super(message); this.status = status; this.code = code; this.detail = detail; }
}
export const fail = (status, message, code, detail) => { throw new AppError(status, message, code, detail); };
export const text = (v, max = 300) => { const s = v == null ? '' : String(v).replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
export const need = (v, label, max) => text(v, max) ?? fail(400, `${label} is required.`);
export const id = (v, label = 'Record') => /^\d{1,15}$/.test(String(v)) ? Number(v) : fail(400, `${label} is not valid.`);
export const uuid = (v, label = 'Record') => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(v)) ? String(v).toLowerCase() : fail(400, `${label} is not valid.`);
export const round = n => Math.round(n * 1000) / 1000;

/** A quantity above zero. Whole numbers only, unless the unit of measure is a length or weight. */
export function quantity(v, decimals, label = 'Quantity') {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim() || NaN);
  if (!Number.isFinite(n) || n <= 0 || n > 999999) fail(400, `${label} must be a number above zero.`);
  if (!decimals && !Number.isInteger(n)) fail(400, `${label} must be a whole number.`);
  return round(n);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Reads a date without guessing. 03/04/2026 could be March or April, so it is refused. */
export function date(v, label = 'Date') {
  const s = text(v); if (!s) return null;
  let m, y, mo, d;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(T.*)?$/))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = s.match(/^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/i))) [y, mo, d] = [+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]];
  else if ((m = s.match(/^(\d{1,2})[- ]([a-z]{3})[a-z]*[- ](\d{4})$/i))) [y, mo, d] = [+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]];
  else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) {
    if (+m[1] <= 12 && +m[2] <= 12 && m[1] !== m[2]) fail(400, `${label} "${s}" could be read two ways. Write it as YYYY-MM-DD.`);
    [y, mo, d] = +m[1] > 12 ? [+m[3], +m[2], +m[1]] : [+m[3], +m[1], +m[2]];
  } else fail(400, `${label} "${s}" was not understood. Write it as YYYY-MM-DD.`);
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d || y < 1990 || y > 2100) fail(400, `${label} "${s}" is not a real date.`);
  return t.toISOString().slice(0, 10);
}
export const fmtQty = (n, uom) => `${round(n)} ${uom}`;
