/** Layout of the A4 landscape identification sheet, in millimetres. The screen preview, browser print and PDF all use it. */
const W = { ' ': 278, '!': 333, '"': 474, '#': 556, '$': 556, '%': 889, '&': 722, "'": 238, '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278, ':': 333, ';': 333, '<': 584, '=': 584, '>': 584, '?': 611, '@': 975, I: 278, J: 556, M: 833, W: 944, G: 778, O: 778, Q: 778, E: 667, P: 667, S: 667, V: 667, X: 667, Y: 667, F: 611, L: 611, T: 611, Z: 611, '[': 333, ']': 333, '\\': 278, '_': 556, '|': 280, f: 333, t: 333, i: 278, j: 278, l: 278, r: 389, m: 889, w: 778, z: 500, a: 556, c: 556, e: 556, k: 556, s: 556, v: 556, x: 556, y: 556 };
const glyph = c => W[c] ?? (c >= '0' && c <= '9' ? 556 : c >= 'A' && c <= 'Z' ? 722 : c >= 'a' && c <= 'z' ? 611 : 722);
export const textWidth = (s, size) => [...s].reduce((a, c) => a + glyph(c), 0) / 1000 * size;
const LEFT = 12, WIDE = 273;
const upper = s => String(s ?? '').toUpperCase().replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
const fit = (s, max, width = WIDE) => Math.min(max, width / textWidth(s, 1));

/** Longest text that still reads from a distance goes on one line; otherwise it is split at the best space. */
function lines(s, max, min) {
  if (fit(s, max) >= min || !s.includes(' ')) return [s];
  const words = s.split(' '); let best = [s], size = fit(s, max);
  for (let i = 1; i < words.length; i++) { const t = [words.slice(0, i).join(' '), words.slice(i).join(' ')], z = Math.min(...t.map(x => fit(x, max))); if (z > size) { size = z; best = t; } }
  return best;
}
export function layoutSheet(s) {
  const out = [], put = (text, x, y, size, width) => out.push({ text, x, y, size, width: Math.min(width ?? Infinity, textWidth(text, size)) });
  const big = upper(s.unit || (s.job ? `Job ${s.job}` : 'General stock')), top = s.unit ? `JOB ${upper(s.job)}` : s.job ? 'NO UNIT ASSIGNED' : 'NO JOB ASSIGNED';
  const warn = s.warning ? `DO NOT USE: ${upper(s.warning)}` : null;
  put(top, LEFT, 28, fit(top, 22, warn ? 135 : WIDE));
  if (warn) { const z = fit(warn, 15, 122); put(warn, LEFT + WIDE - textWidth(warn, z), 26, z); }
  const u = fit(big, 88); put(big, LEFT, 69 + u * 0.36, u);
  const name = lines(upper(s.component), 25, 15), nz = Math.min(...name.map(n => fit(n, name.length > 1 ? 14 : 25)));
  name.forEach((n, i) => put(n, LEFT, name.length > 1 ? 117 + i * 14.5 : 125, nz));
  const loc = `LOCATION: ${upper(s.location)}`; put(loc, LEFT, 161, fit(loc, 27));
  const rec = `RECEIVED: ${upper(s.received)}`; put(rec, LEFT, 179, fit(rec, 13.5));
  const foot = [`PO: ${upper(s.po)}`, `QUANTITY: ${upper(s.quantity)}`, `RECEIVED BY: ${upper(s.by)}`], col = [LEFT, LEFT + 90, LEFT + 176], room = [86, 82, 97];
  foot.forEach((f, i) => put(f, col[i], 197, fit(f, 7.5, room[i])));
  return out;
}
export const RULES = [[LEFT, 138, WIDE], [LEFT, 186, WIDE]];
