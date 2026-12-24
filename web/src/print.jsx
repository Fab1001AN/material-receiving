import React, { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Printer, FileText } from 'lucide-react';
import { layoutSheet, RULES } from '../../src/core/sheet.js';
import { api, preview } from './api.js';
import { save } from './files.js';
import { Drawer, Err, plural } from './ui.jsx';

/** One A4 landscape sheet. The same drawing is used on screen and on paper. */
export const Sheet = ({ s }) => <svg className="sheet" viewBox="0 0 297 210" role="img" aria-label={`Sheet for ${s.unit ?? 'stock'}, ${s.component}, ${s.location}, ${s.quantity}`}><rect width="297" height="210" fill="#fff" />
  {RULES.map(([x, y, w]) => <path key={y} d={`M${x} ${y}h${w}`} stroke="#000" strokeWidth=".8" />)}
  {layoutSheet(s).map((t, i) => <text key={i} x={t.x} y={t.y} fontSize={t.size} fontWeight="700" fontFamily="Helvetica, Arial, 'Liberation Sans', sans-serif" textLength={t.width} lengthAdjust="spacingAndGlyphs">{t.text}</text>)}</svg>;

let root;
/** Asks the server for the sheets, logs the request, then opens the browser's print dialog. Never touches inventory. */
export async function printSheets(what) {
  const r = await api('/sheets/print', what);
  if (preview && !preview.standalone) return { ...r, opened: false };
  root ??= createRoot(document.getElementById('print'));
  flushSync(() => root.render(r.sheets.map((s, i) => <div className="page" key={i}><Sheet s={s} /></div>)));
  await new Promise(f => setTimeout(f, 60));
  window.print();
  return { ...r, opened: true };
}
export async function openPdf(id) {
  if (preview) { const r = await preview.request('GET', `/api/sheets/${id}/pdf`); return save(`identification-sheets-${id}.pdf`, new Blob([r.bytes], { type: 'application/pdf' })); }
  window.open(`/api/sheets/${id}/pdf`, '_blank') ?? (location.href = `/api/sheets/${id}/pdf`);
}
/** Print, retry and PDF buttons, with honest status text. */
export function PrintPanel({ what, first, auto }) {
  const [state, set] = useState(auto ?? null), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const run = async pdf => { setBusy(true); setError(null); try { const r = pdf && state?.printId ? state : await (pdf ? api('/sheets/print', what) : printSheets(state ? { ...what, reprint: true } : what)); set(r); if (pdf) await openPdf(r.printId); } catch (e) { setError(e); } setBusy(false); };
  return <div className="printer"><Err e={error} />
    {state?.opened && <p role="status">{plural(state.sheets.length, 'sheet')} sent to the print window. If paper did not come out, print again. Inventory is not affected.</p>}
    {preview && !preview.standalone && <p role="status">This preview cannot reach a printer. Save the PDF to see the exact A4 sheets.</p>}
    <div className="row">{(!preview || preview.standalone) && <button className={state ? '' : 'go'} disabled={busy} onClick={() => run(false)}><Printer />{state?.opened ? 'Print again' : first ?? 'Print'}</button>}<button disabled={busy} onClick={() => run(true)}><FileText />{preview ? 'Save as PDF' : 'Open as PDF'}</button></div></div>;
}
/** Preview before printing from inventory. */
export function PrintDrawer({ items, onClose }) {
  const [mode, setMode] = useState(null), what = { items: items.map(i => ({ ...i, ...(mode && { mode }) })), reprint: true }, [d, set] = useState({ data: null, error: null });
  React.useEffect(() => { api('/sheets/preview', what).then(data => set({ data, error: null }), error => set({ data: null, error })); }, [mode]);
  return <Drawer title="Identification sheets" sub={d.data && `${plural(d.data.sheets.length, 'A4 sheet')}, landscape, black and white`} onClose={onClose}>
    <Err e={d.error} />{d.data && <><PrintPanel key={mode} what={what} first={`Print ${plural(d.data.sheets.length, 'sheet')}`} />
      <div className="row"><button onClick={() => setMode('each')} aria-pressed={mode === 'each'} className="chip">One sheet per piece</button><button onClick={() => setMode('lot')} aria-pressed={mode === 'lot'} className="chip">One sheet per lot</button></div>
      <div className="sheets">{d.data.sheets.slice(0, 12).map((s, i) => <Sheet key={i} s={s} />)}</div>{d.data.sheets.length > 12 && <p className="soft">And {d.data.sheets.length - 12} more</p>}</>}</Drawer>;
}
