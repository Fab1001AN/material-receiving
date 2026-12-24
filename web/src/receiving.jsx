import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, ArrowLeft, Split, Camera, Check, Printer, Maximize, Minimize, X, TriangleAlert, CircleCheck } from 'lucide-react';
import { useData, useSave, toast } from './api.js';
import { day, Drawer, Empty, Err, Field, go, jobName, Load, LocationSelect, num, plural, qty, Stepper, Unit, useApp, useDebounced } from './ui.jsx';
import { PhotoPicker } from './photos.jsx';
import { PrintPanel, printSheets, Sheet } from './print.jsx';

export function Receiving({ poId }) { return poId ? <Receive key={poId} poId={poId} /> : <FindPo />; }

function FindPo() {
  const [q, set] = useState(''), d = useData(`/pos?open=1&q=${encodeURIComponent(useDebounced(q))}`), box = useRef();
  useEffect(() => { if (!/Android|iPad|iPhone/.test(navigator.userAgent)) box.current.focus(); }, []);
  return <><div className="head"><h1>Receive a delivery</h1><FullScreen /></div>
    <form className="find" role="search" onSubmit={e => { e.preventDefault(); if (d.data?.length === 1) go('receiving/' + d.data[0].id); }}><Search /><input ref={box} type="search" enterKeyHint="search" aria-label="Find a purchase order" placeholder="PO, job, unit, supplier or component" value={q} onChange={e => set(e.target.value)} /></form>
    <Load of={d}>{list => <><p className="soft">{q ? `${plural(list.length, 'open PO')} found` : 'Open purchase orders, next expected first'}</p>
      {list.length === 0 ? <Empty>No open PO matches. Check the number on the packing slip, or look under <button className="link" onClick={() => go('pos')}>Purchase Orders</button> for received and held orders.</Empty>
        : <ul className="polist">{list.map(p => <li key={p.id}><button className="card" onClick={() => go('receiving/' + p.id)}><span className="ponum">{p.po_number}</span><span className="who">{p.supplier}<small>{p.kinds?.join(', ')}</small></span><span className="units">{(p.units ?? []).slice(0, 4).map(u => <i key={u}>{u}</i>)}{p.units?.length > 4 && <i>+{p.units.length - 4}</i>}</span><span className="due"><b>{num(p.outstanding_qty)}</b> outstanding<small>{p.status === 'Partially Received' ? 'Partly received' : p.expected_date ? `Expected ${day(p.expected_date)}` : 'No date'}</small></span></button></li>)}</ul>}</>}</Load></>;
}
export function FullScreen() {
  const { full, setFull } = useApp();
  return <button onClick={() => { const on = !full; setFull(on); if (on) document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); }}>{full ? <><Minimize />Exit full screen</> : <><Maximize />Full screen</>}</button>;
}

// Kept while the app is open, so an automatic sign-out part-way through does not lose the work.
const drafts = new Map();

function Receive({ poId }) {
  const d = useData(`/receiving/${poId}`), po = d.data, { settings } = useApp();
  const saved = useRef(false), [draft, setDraft] = useState(() => drafts.get(poId) ?? { lines: {}, slip: '', slipPhotos: [], notes: '' }), [done, setDone] = useState(null), [splitting, setSplitting] = useState(null), { save, busy, error, clear } = useSave();
  useEffect(() => { if (done) drafts.delete(poId); else drafts.set(poId, draft); }, [draft, done]);
  const open = po?.items.filter(l => l.outstanding_qty > 0) ?? [], rest = po?.items.filter(l => !(l.outstanding_qty > 0)) ?? [];
  const start = l => ({ qty: l.outstanding_qty, seen: l.received_qty, splits: [{ locationId: l.places.find(p => p.score > 0)?.id ?? null, qty: l.outstanding_qty }], photos: [], sheet: null, problem: null, note: '' });
  const set = (l, f) => setDraft(x => { const lines = { ...x.lines }, now = f(lines[l.id]); if (now) lines[l.id] = now; else delete lines[l.id]; return { ...x, lines }; });
  const picked = open.filter(l => draft.lines[l.id]);
  // If a colleague received something meanwhile, take the new numbers and say so.
  const moved = picked.filter(l => draft.lines[l.id].seen !== l.received_qty);
  useEffect(() => { if (!moved.length || busy || done || saved.current) return; for (const l of moved) set(l, () => start(l)); toast(`${moved.map(l => l.description).join(', ')}: a colleague just received some of these. Quantities were updated.`, true); }, [moved.length, busy]);

  const check = l => { const x = draft.lines[l.id], n = Number(x.qty); if (!(n > 0)) return 'Enter a quantity'; if (n > l.outstanding_qty) return `Only ${qty(l.outstanding_qty, l.uom)} outstanding`; if (x.splits.some(s => !s.locationId)) return 'Choose a location'; if (Math.abs(x.splits.reduce((a, s) => a + Number(s.qty), 0) - n) > 0.0005) return 'Split does not add up'; return null; };
  const mode = l => l.decimals ? 'lot' : draft.lines[l.id].sheet ?? (l.sheet_mode === 'each' && Number(draft.lines[l.id].qty) > settings.max_sheets_each ? 'lot' : l.sheet_mode);
  const problems = picked.map(check).filter(Boolean), sheets = picked.reduce((a, l) => a + (mode(l) === 'each' ? Number(draft.lines[l.id].qty) || 0 : draft.lines[l.id].splits.length), 0), all = open.length > 0 && picked.length === open.length;

  async function receive() {
    const r = await save('/receipts', { poId: po.id, packingSlip: draft.slip, notes: draft.notes, photoIds: draft.slipPhotos.map(p => p.id), lines: picked.map(l => { const x = draft.lines[l.id]; return { lineId: l.id, qty: Number(x.qty), seenReceived: x.seen, sheetMode: mode(l), splits: x.splits.map(s => ({ locationId: s.locationId, qty: Number(s.qty) })), photoIds: x.photos.map(p => p.id), condition: x.problem ?? 'available', note: x.note }; }) });
    if (!r) { d.reload(); return; }
    // The receipt is saved at this point. Printing is separate, and a print problem cannot undo it.
    saved.current = true;
    const what = { receiptId: r.receiptId }; let auto = null, failed = null;
    setDone({ what, items: r.items, sheets: null, waiting: true });
    try { auto = await printSheets(what); } catch (e) { failed = e; }
    setDone({ what, items: r.items, auto, failed, sheets: auto?.sheets });
  }
  if (done) return <Done done={done} po={po} again={async () => { await d.reload(); saved.current = false; setDone(null); setDraft({ lines: {}, slip: '', slipPhotos: [], notes: '' }); clear(); }} />;

  return <Load of={d}>{() => <>
    <div className="head"><div><button className="link back" onClick={() => go('receiving')}><ArrowLeft />All open POs</button><h1>{po.po_number}</h1><p className="soft">{po.supplier}{po.expected_date && `, expected ${day(po.expected_date)}`}</p></div><FullScreen /></div>
    {po.state !== 'open' ? <Empty>This PO is {po.state === 'held' ? 'on hold' : 'cancelled'}, so nothing can be received on it.{po.notes && ` ${po.notes}.`}</Empty> : open.length === 0 ? <Empty><CircleCheck />Everything on this PO has arrived.</Empty> : <>
      <div className="row between"><p>Tick what arrived. Change the quantity if only part of it came.</p><button onClick={() => setDraft(x => ({ ...x, lines: all ? {} : Object.fromEntries(open.map(l => [l.id, x.lines[l.id] ?? start(l)])) }))}><Check />{all ? 'Clear selection' : 'Select all outstanding items'}</button></div>
      <ul className="lines">{open.map(l => { const x = draft.lines[l.id], bad = x && check(l), why = x && x.splits.length === 1 && l.places.find(p => p.id === x.splits[0].locationId)?.why; return <li key={l.id} className={'line card' + (x ? ' on' : '')}>
        <label className="pick"><input type="checkbox" checked={!!x} onChange={() => set(l, y => y ? null : start(l))} aria-label={`${l.description} for ${l.unit_number ?? 'stock'} arrived`} /><Unit job={l.job_number} unit={l.unit_number} /><span className="what"><b>{l.description}</b><small>{l.category}{l.model && `, ${l.model}`}</small></span></label>
        <dl className="counts"><div><dt>Ordered</dt><dd>{qty(l.ordered_qty, l.uom)}</dd></div><div><dt>Received</dt><dd>{num(l.received_qty)}</dd></div><div className="left"><dt>Outstanding</dt><dd>{num(l.outstanding_qty)}</dd></div></dl>
        {x && <div className="entry">
          <Field label="Arrived now"><Stepper value={x.qty} max={l.outstanding_qty} min={0} decimals={l.decimals} label={`${l.description}, arrived now`} onChange={v => set(l, y => ({ ...y, qty: v, splits: y.splits.length === 1 ? [{ ...y.splits[0], qty: v }] : y.splits }))} /></Field>
          {x.splits.length === 1 ? <Field label="Store in" hint={why && `Suggested: ${why}`}><LocationSelect places={l.places} value={x.splits[0].locationId} label={`${l.description}, store in`} onChange={v => set(l, y => ({ ...y, splits: [{ ...y.splits[0], locationId: v }] }))} /></Field>
            : <div className="field"><span>Store in</span><button type="button" onClick={() => setSplitting(l.id)}>{x.splits.map(s => `${num(s.qty)} in ${l.places.find(p => p.id === s.locationId)?.name ?? '?'}`).join(', ')}</button></div>}
          <button type="button" onClick={() => setSplitting(l.id)}><Camera />{x.photos.length ? plural(x.photos.length, 'photo') : 'Photo, split or problem'}</button>
          {x.problem && <span className="tag red">Marked {x.problem === 'hold' ? 'on hold' : x.problem}</span>}{bad && <p className="err">{bad}</p>}</div>}
      </li>; })}</ul>
      {rest.length > 0 && <details className="card pad"><summary>{plural(rest.length, 'item')} already complete</summary><ul className="plain">{rest.map(l => <li key={l.id}>{l.description}, {l.job_number} {l.unit_number}: {l.cancelled ? 'cancelled' : `${num(l.received_qty)} received`}</li>)}</ul></details>}
      <section className="card pad extra"><h2>Packing slip <span className="soft">optional</span></h2><div className="formgrid"><Field label="Slip or delivery number"><input value={draft.slip} maxLength={80} onChange={e => setDraft(x => ({ ...x, slip: e.target.value }))} /></Field><Field label="Delivery note"><input value={draft.notes} maxLength={500} onChange={e => setDraft(x => ({ ...x, notes: e.target.value }))} /></Field></div><PhotoPicker label="slip photo" photos={draft.slipPhotos} onChange={p => setDraft(x => ({ ...x, slipPhotos: p }))} /></section>
      <div className="dockbar"><div className="sum" aria-live="polite">{picked.length ? <><b>{plural(picked.length, 'item')} selected</b><small>{problems[0] ?? `${plural(sheets, 'A4 sheet')} will print`}</small></> : <><b>Nothing selected</b><small>Tick the items that arrived</small></>}<Err e={error} /></div><button className="go huge receive" disabled={!picked.length || problems.length > 0 || busy} onClick={receive}><Printer />{busy ? 'Saving' : 'Receive & Print'}</button></div>
    </>}
    {splitting && draft.lines[splitting] && <LineExtras line={po.items.find(l => l.id === splitting)} x={draft.lines[splitting]} mode={mode(po.items.find(l => l.id === splitting))} set={f => set({ id: splitting }, f)} onClose={() => setSplitting(null)} />}
  </>}</Load>;
}

function LineExtras({ line: l, x, set, mode, onClose }) {
  const total = x.splits.reduce((a, s) => a + (Number(s.qty) || 0), 0), left = Math.round((Number(x.qty) - total) * 1000) / 1000, edit = (i, v) => set(y => ({ ...y, splits: y.splits.map((s, n) => n === i ? { ...s, ...v } : s) }));
  return <Drawer title={l.description} sub={`${l.job_number ? `${jobName(l.job_number)} ` : ''}${l.unit_number ?? ''}`} onClose={onClose}>
    <section><h3>Photos</h3><PhotoPicker captions photos={x.photos} onChange={photos => set(y => ({ ...y, photos }))} /></section>
    <section><h3>Storage</h3>{x.splits.map((s, i) => <div className="splitrow" key={i}><Stepper value={s.qty} decimals={l.decimals} label="Quantity here" onChange={v => edit(i, { qty: v })} /><LocationSelect places={l.places.filter(p => p.id === s.locationId || !x.splits.some(o => o.locationId === p.id))} value={s.locationId} onChange={v => edit(i, { locationId: v })} />{x.splits.length > 1 && <button className="icon" aria-label="Remove this location" onClick={() => set(y => { const splits = y.splits.filter((_, n) => n !== i); return { ...y, splits: splits.length === 1 ? [{ ...splits[0], qty: y.qty }] : splits }; })}><X /></button>}</div>)}
      {left !== 0 && <p className="err"><TriangleAlert />{left > 0 ? `${num(left)} still to place` : `${num(-left)} too many. ${num(x.qty)} arrived.`}</p>}
      <button onClick={() => set(y => { const n = Number(y.qty), s = y.splits; if (s.length === 1 && n > 1) { const h = l.decimals ? n / 2 : Math.floor(n / 2); return { ...y, splits: [{ ...s[0], qty: n - h }, { locationId: null, qty: h }] }; } return { ...y, splits: [...s, { locationId: null, qty: Math.max(0, left) }] }; })}><Split />Split to another location</button></section>
    {!l.decimals && <section><h3>Identification sheets</h3><div className="row"><button className="chip" aria-pressed={mode === 'each'} onClick={() => set(y => ({ ...y, sheet: 'each' }))}>One per piece</button><button className="chip" aria-pressed={mode === 'lot'} onClick={() => set(y => ({ ...y, sheet: 'lot' }))}>One per lot</button></div></section>}
    <section><h3>Something wrong?</h3><div className="row">{[[null, 'No problem'], ['damaged', 'Damaged'], ['incorrect', 'Incorrect'], ['hold', 'Put on hold']].map(([v, t]) => <button key={t} className="chip" aria-pressed={x.problem === v} onClick={() => set(y => ({ ...y, problem: v }))}>{t}</button>)}</div>{x.problem && <p className="soft">All {num(x.qty)} will be stored but kept out of usable inventory. If only some are affected, receive them first and report those from Inventory.</p>}<Field label="Short note"><input value={x.note} maxLength={500} onChange={e => set(y => ({ ...y, note: e.target.value }))} /></Field></section>
    <button className="go huge" disabled={left !== 0} onClick={onClose}><Check />Done</button></Drawer>;
}

function Done({ done, po, again }) {
  const places = useMemo(() => { const m = {}; for (const s of done.sheets ?? []) (m[s.location] ??= []).push(s); return Object.entries(m); }, [done]);
  return <><section className="card pad saved"><CircleCheck className="tick" /><div><h1>Received and saved</h1><p>{plural(done.items, 'item')} on {po?.po_number} added to inventory.</p></div></section>
    {done.failed && <div className="card pad"><Err e={{ message: `The delivery is saved, but the sheets could not be prepared: ${done.failed.message}` }} /></div>}
    {!done.waiting && <section className="card pad"><h2>Identification sheets</h2><PrintPanel what={done.what} auto={done.auto} first="Print sheets" /></section>}
    {places.length > 0 && <section><h2>Attach each sheet, then take it to</h2>{places.map(([p, s]) => <div key={p} className="goto card pad"><h3>{p}</h3><div className="sheets small">{s.slice(0, 6).map((x, i) => <Sheet key={i} s={x} />)}</div>{s.length > 6 && <p className="soft">And {s.length - 6} more</p>}</div>)}</section>}
    <div className="row"><button className="go" onClick={() => go('receiving')}>Receive another PO</button><button onClick={again}>Back to {po?.po_number}</button></div></>;
}
