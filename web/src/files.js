import readXlsx from 'read-excel-file/browser';
import writeXlsx from 'write-excel-file/browser';
import { preview } from './api.js';

export async function save(name, blob) {
  if (preview) return preview.save(name, blob);
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
// Text that starts like a formula is quoted, so a spreadsheet cannot run it.
const cell = v => { let s = v == null ? '' : String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const saveCsv = (name, rows) => save(name + '.csv', new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
export async function saveXlsx(name, rows) {
  const data = rows.map((r, i) => r.map(v => i === 0 ? { value: String(v), fontWeight: 'bold' } : v == null || v === '' ? null : typeof v === 'number' ? { value: v, type: Number } : { value: String(v), type: String }));
  const blob = await writeXlsx(data, { columns: rows[0].map((h, c) => ({ width: Math.min(42, Math.max(...rows.slice(0, 200).map(r => String(r[c] ?? '').length)) + 3) })), stickyRowsCount: 1 }).toBlob();
  return save(name + '.xlsx', blob);
}
function parseCsv(t) {
  t = t.replace(/^\ufeff/, ''); const sep = (t.split('\n')[0].match(/;/g)?.length ?? 0) > (t.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : t.split('\n')[0].includes('\t') ? '\t' : ',';
  const rows = [[]]; let s = '', q = false;
  for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { s += '"'; i++; } else q = false; } else s += c; } else if (c === '"' && !s) q = true; else if (c === sep) { rows.at(-1).push(s); s = ''; } else if (c === '\n') { rows.at(-1).push(s.replace(/\r$/, '')); s = ''; rows.push([]); } else s += c; }
  rows.at(-1).push(s.replace(/\r$/, '')); return rows;
}
/** Reads .xlsx or .csv into plain rows. Dates from Excel become YYYY-MM-DD. */
export async function readRows(file) {
  let rows;
  if (/\.xlsx$/i.test(file.name)) { const r = await readXlsx(file); rows = Array.isArray(r[0]) ? r : r[0]?.data ?? []; }
  else if (/\.(csv|txt|tsv)$/i.test(file.name)) rows = parseCsv(await file.text());
  else throw new Error('Choose an .xlsx or .csv file. Older .xls files can be saved as .xlsx in Excel.');
  return rows.map(r => r.map(v => v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? '' : typeof v === 'object' ? String(v) : v)).filter(r => r.some(v => v !== ''));
}
