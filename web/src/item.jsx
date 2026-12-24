import React, { useState } from 'react';
import { ArrowLeft, Factory, Move, Printer, TriangleAlert, Undo2, CircleCheck, Truck, Pencil } from 'lucide-react';
import { toast, useData, useSave } from './api.js';
import { CONDITION, day, Drawer, Err, Field, Load, LocationSelect, num, qty, Status, Stepper, Unit, useApp, when } from './ui.jsx';
import { Photo, PhotoPicker, Viewer } from './photos.jsx';
import { PrintDrawer } from './print.jsx';
import { projectNumber } from '../../src/core/project-number.js';

const HISTORY = { receive: 'Received', opening: 'Opening inventory', move: 'Moved', issue: 'Issued to production', return: 'Returned to inventory', problem: 'Reported', release: 'Released', supplier_return: 'Returned to supplier', receipt_correction: 'Receiving corrected', count_correction: 'Count corrected' };
const ACTIONS = {
  move: ['Move material', Move, 'move'], issue: ['Issue to production', Factory, 'issue'], problem: ['Report a problem', TriangleAlert, 'problem'], release: ['Release to available', CircleCheck, 'resolve'],
  supplier: ['Return to supplier', Truck, 'resolve'], return: ['Return from production', Undo2, 'return'], correct: ['Correct a mistake', Pencil, 'correct'],
};
/** One tracked item: where it is, what can be done with it, its photos and its history. */
export function ItemDrawer({ id, at, start = null, onClose, onBack }) {
  const d = useData(`/batches/${id}`), { user } = useApp(), [act, setAct] = useState(ACTIONS[start] ? start : null), [spot, setSpot] = useState(at ? `${at.location_id}|${at.condition}` : null), [view, setView] = useState(start === 'photos' ? 0 : null), [print, setPrint] = useState(false), [adding, setAdding] = useState([]);
  const can = a => user.can.includes(ACTIONS[a][2]);
  if (print) return <PrintDrawer items={print} onClose={() => setPrint(false)} />;
  return <Drawer title={d.data?.description ?? 'Item'} sub={d.data && `${d.data.category}${d.data.model ? `, ${d.data.model}` : ''}`} onClose={onClose}><Load of={d}>{b => {
    const s = b.stock.find(x => `${x.location_id}|${x.condition}` === spot) ?? b.stock[0], ok = s?.condition === 'available';
    const actions = ['move', 'issue', 'problem', 'release', 'supplier', 'return', 'correct'].filter(a => can(a) && (a === 'return' ? b.issued_qty > 0 : a === 'issue' || a === 'problem' ? s && ok : a === 'release' || a === 'supplier' ? s && !ok : a === 'move' ? s : true));
    return <>{(onBack || act) && <button className="link back" onClick={() => act ? setAct(null) : onBack()}><ArrowLeft />{act ? 'Back to item' : 'Back to list'}</button>}
      <Unit big job={b.job_number} unit={b.unit_number} />
      {act ? <Action key={act + spot} kind={act} b={b} s={s} done={m => { toast(m); setAct(null); d.reload(); }} /> : <>
        <ul className="spots">{b.stock.length ? b.stock.map(x => { const k = `${x.location_id}|${x.condition}`; return <li key={k}><button aria-pressed={x === s} onClick={() => setSpot(k)}><b>{qty(x.qty, b.uom)}</b><span>{x.location}</span><Status is={x.condition} /></button></li>; }) : <li className="soft">None left in inventory.</li>}</ul>
        <div className="actions">{actions.map(a => { const [t, I] = ACTIONS[a]; return <button key={a} className={a === 'issue' ? 'blue' : ''} onClick={() => setAct(a)}><I />{t}</button>; })}{user.can.includes('print') && s && <button onClick={() => setPrint([{ batchId: b.batch_id, locationId: s.location_id, condition: s.condition }])}><Printer />Reprint sheet</button>}</div>
        <section><h3>Photos</h3>{b.photos.length > 0 ? <ul className="gallery">{b.photos.map((p, i) => <li key={p.id}><button onClick={() => setView(i)} aria-label={`Enlarge ${p.caption ?? 'photo'}`}><Photo thumb id={p.id} /><small>{p.caption ?? day(p.uploaded_at)}</small></button></li>)}</ul> : <p className="soft">No photos yet.</p>}
          {user.can.includes('photo') && <AddPhotos id={b.batch_id} pending={adding} set={setAdding} done={d.reload} />}</section>
        <section><h3>Details</h3><dl className="facts2">{[['PO', b.po_number ?? 'None (opening inventory)'], ['Supplier', b.supplier], ['Received', b.received_at ? day(b.received_at) : 'Date unknown'], ['Received by', b.received_by], ['Packing slip', b.packing_slip], ['Manufacturer', b.manufacturer], ['Model or part number', b.model], ...Object.entries(b.specs ?? {}), ['Quantity received', qty(b.received_qty, b.uom)], ['Issued to production', b.issued_qty > 0 && qty(b.issued_qty, b.uom)], ['Returned to supplier', b.supplier_returned_qty > 0 && qty(b.supplier_returned_qty, b.uom)], ['Count corrections', b.adjusted_qty !== 0 && (b.adjusted_qty > 0 ? '+' : '') + num(b.adjusted_qty)], ['Notes', b.notes]].filter(x => x[1]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
        <section><h3>History</h3><ol className="history">{b.history.map((h, i) => <li key={i}><b>{HISTORY[h.type]}{h.type === 'problem' && `: ${CONDITION[h.to_condition][0].toLowerCase()}`}, {qty(h.qty, b.uom)}</b><span>{h.type === 'move' ? `${h.from_location} to ${h.to_location}` : h.to_location ?? h.from_location}</span><small>{when(h.at)}, {h.user_name}{h.reason && `. ${h.reason}`}</small></li>)}</ol></section></>}
      {view !== null && b.photos.length > 0 && <Viewer photos={b.photos} start={view} onClose={() => setView(null)} />}</>; }}</Load></Drawer>;
}
function AddPhotos({ id, pending, set, done }) {
  const { save, busy, error } = useSave();
  return <><PhotoPicker captions photos={pending} onChange={set} /><Err e={error} />{pending.length > 0 && <button className="go" disabled={busy} onClick={async () => { if (await save(`/batches/${id}/photos`, { photoIds: pending.map(p => p.id) })) { set([]); done(); toast('Photos saved'); } }}>Save photos</button>}</>;
}

function Action({ kind, b, s, done }) {
  const { catalog } = useApp(), { save, busy, error } = useSave(), returning = kind === 'return', max = returning ? b.issued_qty : s?.qty;
  const [n, setN] = useState(kind === 'correct' ? 1 : max), [to, setTo] = useState(null), [why, setWhy] = useState(''), [what, setWhat] = useState(kind === 'problem' ? 'damaged' : null), [again, setAgain] = useState(!!b.po_line_id), [photos, setPhotos] = useState([]), [job, setJob] = useState(b.job_number ?? ''), [unit, setUnit] = useState(b.unit_number ?? ''), [printAfter, setPrintAfter] = useState(null);
  const base = { batchId: b.batch_id, qty: Number(n), ...(s && { locationId: s.location_id, condition: s.condition }), reason: why, photoIds: photos.map(p => p.id) };
  const more = kind === 'correct' && what === 'more', place = more && (to ?? s?.location_id);
  const go = async () => {
    const [path, body, msg] = { move: ['move', { toLocationId: to }, 'Moved'], issue: ['issue', {}, 'Issued to production'], problem: ['problem', { problem: what, toLocationId: to }, 'Problem reported'], release: ['release', {}, 'Released to available'], supplier: ['supplier-return', { replacement: again }, 'Returned to supplier'], return: ['return', { toLocationId: to }, 'Returned to inventory'], correct: ['correct', { kind: what, job, unit, ...(more && { locationId: place, condition: s?.condition ?? 'available' }) }, 'Correction saved'] }[kind];
    if (await save('/inventory/' + path, { ...base, ...body })) kind === 'move' ? setPrintAfter([{ batchId: b.batch_id, locationId: to, condition: s.condition }]) : done(msg);
  };
  if (printAfter) return <MovedPrint items={printAfter} place={catalog.locations.find(l => l.id === to)?.name} done={() => done('Moved')} />;
  const fixes = [['receipt', 'Received by mistake', 'Takes it out of stock and makes it outstanding on the PO again.'], ['less', 'Fewer than shown', 'Lowers the count. The PO does not change.'], ['more', 'More than shown', 'Raises the count. The PO does not change.'], ['unit', 'Wrong job or unit', 'Assigns this item to another unit.']].filter(([k]) => (k !== 'receipt' || b.po_line_id) && (s || k === 'more' || k === 'unit'));
  const needWhy = !['move', 'issue'].includes(kind), ready = Number(n) > 0 && (more || kind === 'correct' && what === 'unit' || Number(n) <= max) && (!['move', 'return'].includes(kind) || to) && (!needWhy || why.trim()) && (kind !== 'correct' || what) && (!more || place);
  return <form className="action" onSubmit={e => { e.preventDefault(); if (ready && !busy) go(); }}><h3>{ACTIONS[kind][0]}</h3>
    {s && !returning && kind !== 'correct' && <p>{qty(s.qty, b.uom)} in <b>{s.location}</b></p>}{returning && <p>{qty(b.issued_qty, b.uom)} issued so far</p>}
    {kind === 'correct' && <div className="choices">{fixes.map(([k, t, h]) => <label key={k}><input type="radio" name="fix" checked={what === k} onChange={() => setWhat(k)} /><span><b>{t}</b><small>{h}</small></span></label>)}</div>}
    {kind === 'problem' && <div className="row">{[['damaged', 'Damaged'], ['incorrect', 'Incorrect'], ['rejected', 'Rejected'], ['hold', 'Put on hold']].map(([k, t]) => <button type="button" key={k} className="chip" aria-pressed={what === k} onClick={() => setWhat(k)}>{t}</button>)}</div>}
    {(kind !== 'correct' || (what && what !== 'unit')) && <Field label={{ less: 'How many are missing', more: 'How many extra', receipt: 'How many did not arrive' }[what] ?? 'Quantity'}><Stepper value={n} onChange={setN} min={0} max={more ? undefined : max} decimals={b.decimals} /></Field>}
    {what === 'unit' && <div className="formgrid"><Field label="Job number"><input placeholder="TM 1020" value={job} onChange={e => setJob(e.target.value)} onBlur={() => setJob(projectNumber(job) ?? '')} /></Field><Field label="Unit number"><input value={unit} onChange={e => setUnit(e.target.value)} /></Field></div>}
    {(kind === 'move' || returning || kind === 'problem' || more) && <Field label={kind === 'move' ? 'Move to' : returning || more ? 'Location' : 'Move to (optional)'}><LocationSelect all={catalog.locations} exclude={kind === 'move' ? s?.location_id : null} value={more ? place : to} onChange={setTo} /></Field>}
    {kind === 'supplier' && b.po_line_id && <label className="check"><input type="checkbox" checked={again} onChange={e => setAgain(e.target.checked)} />The supplier will send a replacement (makes it outstanding again)</label>}
    <Field label={needWhy ? (kind === 'problem' ? 'What is wrong' : 'Reason') : 'Note (optional)'}><textarea value={why} maxLength={500} onChange={e => setWhy(e.target.value)} /></Field>
    {kind === 'problem' && <PhotoPicker photos={photos} onChange={setPhotos} />}
    <Err e={error} /><button className={'huge ' + (kind === 'issue' ? 'blue' : 'go')} disabled={!ready || busy}>{busy ? 'Saving' : ACTIONS[kind][0]}</button></form>;
}
function MovedPrint({ items, place, done }) {
  const [open, set] = useState(false);
  if (open) return <PrintDrawer items={items} onClose={done} />;
  return <div className="action"><h3>Moved to {place}</h3><p>The old sheet still shows the previous location. Print a new one?</p><div className="row"><button className="go" onClick={() => set(true)}><Printer />Print new sheet</button><button onClick={done}>Not now</button></div></div>;
}
