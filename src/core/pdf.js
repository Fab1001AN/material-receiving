import { layoutSheet, RULES } from './sheet.js';
/** Writes the sheets as a small A4 landscape PDF, using the built-in Helvetica Bold font. No library needed. */
export function sheetPdf(sheets) {
  const k = 72 / 25.4, n = v => (v).toFixed(2), H = 210;
  const esc = s => [...s].map(c => c === '(' || c === ')' || c === '\\' ? '\\' + c : c > '~' ? '\\' + c.charCodeAt(0).toString(8) : c).join('');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'], kids = [];
  for (const s of sheets) {
    const body = [...RULES.map(([x, y, w]) => `0.8 w ${n(x * k)} ${n((H - y) * k)} m ${n((x + w) * k)} ${n((H - y) * k)} l S`),
      ...layoutSheet(s).map(t => `BT /F ${n(t.size * k)} Tf ${n(t.x * k)} ${n((H - t.y) * k)} Td (${esc(t.text)}) Tj ET`)].join('\n');
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 841.89 595.28] /Resources << /Font << /F 3 0 R >> >> /Contents ${objects.length} 0 R >>`);
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let pdf = '%PDF-1.4\n'; const at = [];
  objects.forEach((o, i) => { at.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Uint8Array.from(pdf, c => c.charCodeAt(0));
}
