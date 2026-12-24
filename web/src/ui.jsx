import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Minus, Plus, X, TriangleAlert } from 'lucide-react';
import { ApiError } from './api.js';
import { parseRack } from '../../src/core/racks.js';

export const App = createContext(null);
export const useApp = () => useContext(App);
export const useCan = p => useApp().user.can.includes(p);

/** Navigation. Kept in the address bar on the real site, and in memory in the preview. */
const listeners = new Set(); let memory = 'dashboard';
const inMemory = !!window.MATERIALS_PREVIEW;
export const route = () => inMemory ? memory : decodeURI(location.hash.replace(/^#\/?/, '')) || 'dashboard';
export const go = to => { if (inMemory) { memory = to; listeners.forEach(f => f()); scrollTo(0, 0); } else { location.hash = '#/' + encodeURI(to); scrollTo(0, 0); } };
export function useRoute() { const [r, set] = useState(route()); useEffect(() => { const f = () => set(route()); listeners.add(f); addEventListener('hashchange', f); return () => { listeners.delete(f); removeEventListener('hashchange', f); }; }, []); return r; }

let zone; export const setZone = z => { zone = z; };
export const day = v => !v ? 'Unknown' : /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(v + 'T12:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : new Date(v).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: zone });
export const when = v => new Date(v).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone });
export const num = n => Number(n ?? 0).toLocaleString('en-CA', { maximumFractionDigits: 3 });
export const qty = (n, uom) => uom && uom !== 'pcs' ? `${num(n)} ${uom}` : num(n);
export const plural = (n, w) => `${num(n)} ${w}${n === 1 ? '' : 's'}`;
export const CONDITION = { available: ['Available', 'green'], hold: ['On hold', 'amber'], damaged: ['Damaged', 'red'], incorrect: ['Incorrect', 'red'], rejected: ['Rejected', 'red'] };
const PO = { 'Not Received': 'plain', 'Partially Received': 'amber', 'Fully Received': 'green', 'On Hold': 'amber', Cancelled: 'grey' };
export const Status = ({ is }) => <span className={'tag ' + (PO[is] ?? CONDITION[is]?.[1] ?? 'plain')}>{CONDITION[is]?.[0] ?? is}</span>;

/** "Job 26045", but "TM 1020" when the number already has its own prefix. */
export const jobName = j => /^\d/.test(j) ? `Job ${j}` : j;
/** The unit number, set the way it reads on the printed sheet. */
export const Unit = ({ job, unit, big }) => <span className={'unit' + (big ? ' big' : '')}><b>{unit || (job ? 'No unit' : 'General stock')}</b>{job && <small>{jobName(job)}</small>}</span>;

export const Err = ({ e }) => e ? <p className="err" role="alert"><TriangleAlert />{e.message}</p> : null;
export function Load({ of, children }) { if (of.data) return children(of.data); if (of.error) return <div className="card pad"><Err e={of.error} /><button onClick={() => of.reload()}>Try again</button></div>; return <p className="soft pad" role="status">Loading</p>; }
export const Empty = ({ children }) => <div className="empty">{children}</div>;

export function Stepper({ value, onChange, max, min = 0, decimals, label = 'Quantity' }) {
  const n = Number(value) || 0, set = v => onChange(Math.max(min, max == null ? v : Math.min(max, v)));
  return <span className="step"><button type="button" aria-label={`${label}: one less`} disabled={n <= min} onClick={() => set(Math.round((n - 1) * 1000) / 1000)}><Minus /></button>
    <input aria-label={label} inputMode={decimals ? 'decimal' : 'numeric'} value={value} onFocus={e => e.target.select()} onChange={e => onChange(e.target.value.replace(decimals ? /[^\d.]/g : /\D/g, ''))} />
    <button type="button" aria-label={`${label}: one more`} disabled={max != null && n >= max} onClick={() => set(Math.round((n + 1) * 1000) / 1000)}><Plus /></button></span>;
}
/** Slide-out panel on the right, full screen on small devices. The page behind it stays as it was. */
export function Drawer({ title, sub, onClose, children, wide }) {
  const box = useRef();
  useEffect(() => {
    const back = document.activeElement; box.current.focus();
    const key = e => { if ([...document.querySelectorAll('.drawer')].at(-1) !== box.current) return; if (e.key === 'Escape') onClose(); if (e.key === 'Tab') { const f = [...box.current.querySelectorAll('button:not(:disabled),input:not([hidden]),select,textarea,a[href]')].filter(x => x.offsetParent); if (!f.length) return; if (e.shiftKey && (document.activeElement === f[0] || document.activeElement === box.current)) { e.preventDefault(); f.at(-1).focus(); } else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); } } };
    addEventListener('keydown', key); document.body.classList.add('locked');
    return () => { removeEventListener('keydown', key); if (!document.querySelectorAll('.drawer').length) document.body.classList.remove('locked'); back?.focus?.({ preventScroll: true }); };
  }, []);
  return <div className="shade" onMouseDown={e => e.target === e.currentTarget && onClose()}><section className={'drawer' + (wide ? ' wide' : '')} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'}>
    <header><div><h2>{title}</h2>{sub && <p className="soft">{sub}</p>}</div><button aria-label="Close" className="icon" onClick={onClose}><X /></button></header><div className="body">{children}</div></section></div>;
}
export const Field = ({ label, hint, children, wide }) => <label className={'field' + (wide ? ' wide' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
export const Tabs = ({ value, onChange, items, label }) => <div className="tabs" role="group" aria-label={label}>{items.map(([v, t]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>;

/** Groups places as "Rack 1", "Rack 2" and so on, with everything else under "Other areas". */
export function byRack(list) {
  const m = new Map(), key = l => { const p = parseRack(l.code); return p ? `Rack ${p.rack}` : 'Other areas'; };
  for (const l of [...list].sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }))) { const k = key(l); m.set(k, [...(m.get(k) ?? []), l]); }
  return [...m].sort(([a], [b]) => (a === 'Other areas') - (b === 'Other areas') || a.localeCompare(b, 'en', { numeric: true }));
}
/** Racks drawn the way they stand: sections side by side, top level first. */
export function Racks({ groups, held, onOpen }) {
  return <ul className="racks">{groups.map(([name, list]) => { const at = list.map(l => ({ l, ...parseRack(l.code) })), cols = [...new Set(at.map(x => x.section))].sort((a, b) => a - b), rows = [...new Set(at.map(x => x.level))].sort((a, b) => b - a);
    return <li className="card pad" key={name}><h3>{name}</h3><div className="rack" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>{rows.flatMap(r => cols.map(c => { const x = at.find(y => y.level === r && y.section === c); if (!x) return <span key={r + '-' + c} />;
      const h = held.filter(y => y.location_id === x.l.id), text = h.map(y => `${num(y.qty)} ${y.uom}`).join(', ');
      return <button key={x.l.id} className={`slot ${x.l.status}${h.length ? ' has' : ''}`} aria-label={`${x.l.name}, ${text || 'nothing recorded'}, ${x.l.status}`} onClick={() => onOpen(x.l.id)}><b>A{c} L{r}</b>{(text || x.l.status === 'available') && <span>{text || 'Empty'}</span>}{x.l.status !== 'available' && <i>{x.l.status[0].toUpperCase() + x.l.status.slice(1)}</i>}</button>; }))}</div></li>; })}</ul>;
}
/** Available places for a move or return. Suggested ones come first. */
export function LocationSelect({ value, onChange, places, all, exclude, label = 'Location' }) {
  const can = useCan('catalog'), list = places ?? all.filter(l => l.status === 'available' || (can && l.status === 'restricted')).map(l => ({ ...l, suitable: true, score: 0, why: '' }));
  const open = list.filter(l => l.id !== exclude), top = open.filter(l => l.score > 0).slice(0, 5), rest = open.filter(l => !top.includes(l));
  const opt = l => <option key={l.id} value={l.id}>{l.name}{l.status === 'restricted' ? ' (restricted)' : ''}</option>;
  return <select aria-label={label} value={value ?? ''} onChange={e => onChange(Number(e.target.value) || null)}><option value="">Choose a location</option>{top.length > 0 && <optgroup label="Suggested">{top.map(opt)}</optgroup>}{byRack(rest).map(([name, l]) => <optgroup key={name} label={name}>{l.map(opt)}</optgroup>)}</select>;
}

/** Line drawings for each kind of material. */
const coil = (fill, extra) => <><rect x="8" y="12" width="48" height="40" rx="3" fill={fill} /><path d="M14 12v40M20 12v40M26 12v40M32 12v40M38 12v40M44 12v40M50 12v40" opacity=".35" /><path d="M8 20h44a4 4 0 0 1 0 8H12a4 4 0 0 0 0 8h40a4 4 0 0 1 0 8H8" strokeWidth="3.4" /><rect x="8" y="12" width="48" height="40" rx="3" />{extra}</>;
const ART = {
  fan: <><rect x="6" y="6" width="52" height="52" rx="4" fill="#dfe6ec" /><circle cx="32" cy="32" r="22" fill="#fff" />{[0, 72, 144, 216, 288].map(a => <path key={a} transform={`rotate(${a} 32 32)`} d="M32 28c-2-8 0-14 7-16 5 6 2 12-5 17z" fill="#9db1c2" />)}<circle cx="32" cy="32" r="4.5" fill="#14273d" /></>,
  motor: <><path d="M12 22h32a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V26a4 4 0 0 1 4-4z" fill="#dfe6ec" /><path d="M15 22v28M21 22v28M27 22v28M33 22v28M39 22v28" opacity=".5" /><path d="M48 33h10v6H48M18 22v-8h16v8M14 50v6h8v-6M34 50v6h8v-6" fill="#9db1c2" /></>,
  box: <><path d="M8 20 32 9l24 11v25L32 56 8 45z" fill="#dfe6ec" /><path d="M8 20l24 11 24-11M32 31v25" /><path d="M20 14.5 44 25.500v8" stroke="#9db1c2" strokeWidth="4" /></>,
  'coil-dx': coil('#e8e2f3'), 'coil-hw': coil('#f8e0d8'), 'coil-cw': coil('#d9ebf7'), 'coil-cond': coil('#e3e7e0', <circle cx="32" cy="32" r="9" fill="#fff" />), coil: coil('#dfe6ec'),
  damper: <><rect x="8" y="10" width="48" height="44" rx="2" fill="#dfe6ec" /><path d="M12 24l40-8M12 36l40-8M12 48l40-8" strokeWidth="3.4" /></>, vfd: <><rect x="14" y="6" width="36" height="52" rx="3" fill="#dfe6ec" /><rect x="20" y="13" width="24" height="12" fill="#fff" /><path d="M20 33h24M20 39h24M20 45h24M20 51h24" opacity=".5" /></>,
  compressor: <><path d="M16 20a16 9 0 0 1 32 0v28a16 7 0 0 1-32 0z" fill="#dfe6ec" /><path d="M16 26h32M48 34h9M7 40h9M24 54v5M40 54v5" /></>, filter: <><rect x="8" y="8" width="48" height="48" fill="#dfe6ec" /><path d="M14 14l6 36 6-36 6 36 6-36 6 36 6-36" /></>,
  electrical: <><rect x="10" y="8" width="44" height="48" rx="3" fill="#dfe6ec" /><path d="M35 15 22 34h9l-3 15 14-20h-9z" fill="#fff" /></>, mechanical: <><circle cx="32" cy="32" r="21" fill="#dfe6ec" /><circle cx="32" cy="32" r="9" fill="#fff" /><path d="M32 5v8M32 51v8M5 32h8M51 32h8M13 13l6 6M45 45l6 6M51 13l-6 6M19 45l-6 6" strokeWidth="5" /></>,
};
export const Art = ({ icon }) => <svg className="art" viewBox="0 0 64 64" fill="none" stroke="#14273d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ART[icon] ?? ART.box}</svg>;

export const useDebounced = (v, ms = 220) => { const [d, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t); }, [v, ms]); return d; };
export const oops = m => { throw new ApiError(m, 400); };
