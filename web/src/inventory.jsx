import React, { useMemo, useState } from 'react';
import { ArrowLeft, Search, Download, Move, Printer, Images, ClipboardList, Factory, ChevronRight } from 'lucide-react';
import { useData } from './api.js';
import { Art, byRack, day, Drawer, Empty, go, jobName, Load, num, qty, Racks, Status, Tabs, Unit, useApp, useCan, useDebounced } from './ui.jsx';
import { Photo } from './photos.jsx';
import { ItemDrawer } from './item.jsx';
import { PrintDrawer } from './print.jsx';
import { saveCsv, saveXlsx } from './files.js';

/** Totals by category. Pieces are the headline; boxes and lengths are listed beside it, never added to pieces. */
export function useTotals() {
  const d = useData('/inventory/summary');
  return useMemo(() => d.data && (test => { const m = {}; for (const r of d.data) if (test(r) && r.available) m[r.uom] = (m[r.uom] ?? 0) + r.available; const { pcs = 0, ...other } = m; return { pcs, other: Object.entries(other).map(([u, n]) => qty(n, u)) }; }), [d.data]);
}
export const Total = ({ t }) => <><span className="n">{t ? num(t.pcs) : ' '}</span>{t?.other.length > 0 && <small className="other">and {t.other.join(', ')}</small>}</>;

// The view, filters and search survive opening panels and visiting other tabs.
let kept = { mode: 'material', main: null, sub: null, q: '', loc: '', show: 'usable', sort: 'job' };
export function Inventory({ preset }) {
  const [v, setV] = useState(() => preset ? { ...kept, q: '', loc: '', show: 'usable', main: null, sub: null, ...preset } : kept), set = x => setV(o => (kept = { ...o, ...x })), { catalog } = useApp(), totals = useTotals();
  const [pane, setPane] = useState(null), [item, setItem] = useState(null), q = useDebounced(v.q);
  const mains = catalog.categories.filter(c => !c.parent_id && c.active), main = catalog.categories.find(c => c.id === v.main), subs = main ? catalog.categories.filter(c => c.parent_id === main.id && c.active) : [];
  const searching = v.q.trim() !== '', list = searching || (v.mode === 'material' && main && !main.show_cards) || (v.mode === 'material' && v.show === 'problem');
  const path = list ? `/inventory?condition=${v.show}&q=${encodeURIComponent(q)}${!searching && main ? `&main=${main.id}` : ''}` : null, d = useData(path);
  return <><div className="head"><h1>Inventory</h1><Tabs label="View inventory" value={v.mode} onChange={mode => set({ mode, main: null, sub: null, q: '', loc: '', show: 'usable' })} items={[['material', 'By material'], ['project', 'By project or unit'], ['location', 'By location']]} /></div>
    {v.mode === 'material' && <><div className="find small"><Search /><input type="search" aria-label="Search inventory" placeholder="Job, unit, PO, component, supplier or location" value={v.q} onChange={e => set({ q: e.target.value })} /></div>
      {!list && !main && <ul className="cats">{mains.map(c => { const t = totals?.(r => r.main_category_id === c.id); return <li key={c.id}><button className="card cat" onClick={() => set({ main: c.id, sub: null })}><Art icon={c.icon} /><span className="name">{c.name}</span><Total t={t} /></button></li>; })}</ul>}
      {!list && main?.show_cards && <><button className="link back" onClick={() => set({ main: null })}><ArrowLeft />All materials</button><h2>{main.name}</h2><ul className="cats">{subs.map(c => <li key={c.id}><button className="card cat" onClick={() => setPane(c)}><Art icon={c.icon} /><span className="name">{c.name}</span><Total t={totals?.(r => r.category_id === c.id)} /></button></li>)}</ul></>}
      {list && <>{!searching && <button className="link back" onClick={() => set({ main: null, sub: null, show: 'usable' })}><ArrowLeft />All materials</button>}<h2>{searching ? 'Search results' : v.show === 'problem' && !main ? 'Damaged and held materials' : main?.name}</h2>
        <Load of={d.stale ? { data: null } : d}>{rows => <StockList rows={rows.filter(r => (!v.sub || r.category_id === v.sub) && (!v.loc || r.location === v.loc))} all={rows} v={v} set={set} subs={searching ? [] : subs} onOpen={setItem} />}</Load></>}</>}
    {v.mode === 'project' && <FindUnit />}
    {v.mode === 'location' && <ByLocation onOpen={id => go('locations/' + id)} />}
    {pane && <GroupPane c={pane} onClose={() => setPane(null)} />}
    {item && <ItemDrawer id={item.batch_id} at={item} onClose={() => setItem(null)} />}
  </>;
}

const SORT = { job: r => [r.job_number ?? '~', r.unit_number ?? '~', r.description], newest: r => [-new Date(r.received_at ?? 0)], oldest: r => [+new Date(r.received_at ?? 0)], location: r => [r.location, r.description], name: r => [r.description] };
export function StockList({ rows, all, v, set, subs = [], onOpen }) {
  const key = SORT[v.sort] ?? SORT.job, sorted = [...rows].sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) { const c = typeof x[i] === 'number' ? x[i] - y[i] : String(x[i]).localeCompare(String(y[i]), 'en', { numeric: true }); if (c) return c; } return a.batch_id - b.batch_id; });
  const [more, setMore] = useState(200), places = [...new Set(all.map(r => r.location))].sort();
  return <><div className="filters">{subs.length > 0 && <label><span>Type</span><select value={v.sub ?? ''} onChange={e => set({ sub: Number(e.target.value) || null })}><option value="">All</option>{subs.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
      <label><span>Show</span><select value={v.show} onChange={e => set({ show: e.target.value })}><option value="usable">Available</option><option value="problem">Damaged and held</option><option value="all">Everything here</option></select></label>
      <label><span>Location</span><select value={v.loc} onChange={e => set({ loc: e.target.value })}><option value="">All</option>{places.map(p => <option key={p}>{p}</option>)}</select></label>
      <label><span>Sort by</span><select value={v.sort} onChange={e => set({ sort: e.target.value })}><option value="job">Job and unit</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="location">Location</option><option value="name">Component</option></select></label><ExportStock rows={sorted} /></div>
    {sorted.length === 0 ? <Empty>Nothing in stock matches. Change the filters, or check whether it is still outstanding on its PO.</Empty> : <StockTable rows={sorted.slice(0, more)} onOpen={onOpen} />}
    {sorted.length > more && <button onClick={() => setMore(more + 200)}>Show more ({num(sorted.length - more)} left)</button>}</>;
}
export function StockTable({ rows, onOpen, hideLocation }) {
  return <div className="card table"><table><thead><tr><th></th><th>Job and unit</th><th>Component</th><th className="r">Qty</th>{!hideLocation && <th>Location</th>}<th>PO</th><th>Received</th><th></th></tr></thead><tbody>{rows.map(r => <tr key={`${r.batch_id}-${r.location_id}-${r.condition}`} onClick={() => onOpen(r)}>
    <td className="pic">{r.photo_ids?.length ? <Photo thumb id={r.photo_ids[0]} /> : <Art icon={iconOf(r)} />}</td><td><Unit job={r.job_number} unit={r.unit_number} /></td><td><button className="rowlink" onClick={e => { e.stopPropagation(); onOpen(r); }}>{r.description}</button><small>{r.category}</small></td><td className="r q">{qty(r.qty, r.uom)}{r.condition !== 'available' && <Status is={r.condition} />}</td>{!hideLocation && <td><b>{r.location}</b></td>}<td>{r.po_number ?? <span className="soft">Opening stock</span>}</td><td>{day(r.received_at)}{r.received_by && <small>{r.received_by}</small>}</td><td className="chev"><ChevronRight /></td></tr>)}</tbody></table></div>;
}
const groupBy = (a, f) => a.reduce((m, x) => m.set(f(x), [...(m.get(f(x)) ?? []), x]), new Map());
const iconOf = r => ({ Fans: 'fan', Motors: 'motor', Coils: 'coil' })[r.main_category] ?? 'box';
function ExportStock({ rows }) {
  const make = () => [['Job', 'Project', 'Unit', 'Category', 'Subcategory', 'Component', 'Manufacturer', 'Model', 'Quantity', 'UOM', 'Condition', 'Location', 'PO', 'Supplier', 'Received', 'Received by'], ...rows.map(r => [r.job_number, r.project_name, r.unit_number, r.main_category, r.category, r.description, r.manufacturer, r.model, r.qty, r.uom, r.condition, r.location, r.po_number, r.supplier, r.received_at?.slice(0, 10), r.received_by])];
  return <Export name="inventory" make={make} />;
}
export const Export = ({ name, make }) => <span className="row exp"><button onClick={() => saveXlsx(name, make())}><Download />Excel</button><button onClick={() => saveCsv(name, make())}>CSV</button></span>;

/** Slide-out for one subcategory, such as DX Coil: totals, then every job and unit. */
function GroupPane({ c, onClose }) {
  const d = useData(`/inventory?condition=usable&category=${c.id}`), [item, setItem] = useState(null), [print, setPrint] = useState(null);
  if (item) return <ItemDrawer id={item.r.batch_id} at={item.r} start={item.start} onClose={onClose} onBack={() => setItem(null)} />;
  if (print) return <PrintDrawer items={print} onClose={() => setPrint(null)} />;
  return <Drawer title={c.name} onClose={onClose}><Load of={d}>{rows => {
    const units = groupBy(rows, r => `${r.job_number ?? ''}|${r.unit_number ?? ''}`), jobs = groupBy(rows, r => r.job_number ?? 'No job'), sum = a => a.reduce((x, r) => x + r.qty, 0);
    return <><p className="total"><b>{num(sum(rows))}</b> available</p>
      {jobs.size > 0 && <><h3>By job</h3><ul className="jobs">{[...jobs].map(([j, a]) => <li key={j}><span>{j === 'No job' ? j : jobName(j)}</span><b>{num(sum(a))}</b></li>)}</ul></>}
      {rows.length === 0 && <Empty>None in stock right now.</Empty>}
      {[...units].map(([k, a]) => <section className="ugroup" key={k}><header><Unit job={a[0].job_number} unit={a[0].unit_number} /><span className="n">{num(sum(a))}</span></header>{a.map(r => <article key={`${r.batch_id}-${r.location_id}`}>
        <div className="facts">{r.photo_ids?.length > 0 && <button className="thumb" aria-label="View photos" onClick={() => setItem({ r, start: 'photos' })}><Photo thumb id={r.photo_ids[0]} /></button>}<div><b>{r.description}</b><p><b>{qty(r.qty, r.uom)}</b> in <b>{r.location}</b></p><small>{num(r.received_qty)} {r.uom} received {day(r.received_at)}{r.received_by && ` by ${r.received_by}`}{r.po_number && `, ${r.po_number}`}</small></div></div>
        <Quick r={r} onGo={start => start === 'print' ? setPrint([{ batchId: r.batch_id, locationId: r.location_id, condition: r.condition }]) : setItem({ r, start })} /></article>)}</section>)}</>; }}</Load></Drawer>;
}
function Quick({ r, onGo }) {
  const move = useCan('move'), issue = useCan('issue'), print = useCan('print');
  return <div className="row quick"><button onClick={() => onGo(null)}><ClipboardList />Details</button>{r.photo_ids?.length > 0 && <button onClick={() => onGo('photos')}><Images />Photos</button>}{move && <button onClick={() => onGo('move')}><Move />Move</button>}{print && <button onClick={() => onGo('print')}><Printer />Reprint sheet</button>}{issue && <button className="blue" onClick={() => onGo('issue')}><Factory />Issue to production</button>}</div>;
}

function FindUnit() {
  const [q, set] = useState(''), d = useData(`/projects?q=${encodeURIComponent(useDebounced(q))}`);
  return <><div className="find small"><Search /><input type="search" aria-label="Find a project or unit" placeholder="Job number, project name or unit" value={q} onChange={e => set(e.target.value)} /></div>
    <Load of={d}>{list => list.length ? <ul className="projects">{list.map(p => <li className="card pad" key={p.id}><button className="jobname" onClick={() => go(`project/${p.id}`)}>{jobName(p.job_number)}<small>{p.name ?? 'All units'}</small></button><div className="row">{p.units.map(u => <button key={u.id} className="unitbtn" onClick={() => go(`project/${p.id}/${u.id}`)}>{u.unit_number}</button>)}</div></li>)}</ul> : <Empty>No project or unit matches.</Empty>}</Load></>;
}
export function Project({ projectId, unitId }) {
  const d = useData(`/projects/${projectId}/materials${unitId ? `?unit=${unitId}` : ''}`), [item, setItem] = useState(null), { settings } = useApp(), po = useCan('view_po');
  return <Load of={d}>{({ project: p, units, rows }) => { const u = units.find(x => x.id === unitId), link = u && settings.planning_unit_url ? settings.planning_unit_url.replace(/\{job\}/g, encodeURIComponent(p.job_number)).replace(/\{unit\}/g, encodeURIComponent(u.unit_number)) : null;
    return <><button className="link back" onClick={() => history.length > 1 && !window.MATERIALS_PREVIEW ? history.back() : go('inventory')}><ArrowLeft />Back</button><div className="head"><div><h1 className="unittitle">{u?.unit_number ?? jobName(p.job_number)}</h1><p className="soft">{u ? jobName(p.job_number) : p.name}{u && p.name && `, ${p.name}`}</p></div>{link && <a className="btn" href={link} target="_blank" rel="noreferrer">Open in {settings.planning_name}</a>}</div>
      <div className="row"><button className="chip" aria-pressed={!unitId} onClick={() => go(`project/${p.id}`)}>All units</button>{units.map(x => <button key={x.id} className="chip" aria-pressed={x.id === unitId} onClick={() => go(`project/${p.id}/${x.id}`)}>{x.unit_number}</button>)}</div>
      <p className="soft">Purchased materials only. Fabricated parts are tracked separately.</p>
      {rows.length === 0 ? <Empty>No purchased materials are recorded for this {unitId ? 'unit' : 'job'}.</Empty> : <ul className="mats">{rows.map(r => <li className="card" key={r.id}>
        <div className="m1">{!unitId && <span className="utag">{r.unit_number ?? 'No unit'}</span>}<b>{r.description}</b>{r.ordered_qty !== null && <Status is={r.po_status === 'On Hold' || r.po_status === 'Cancelled' ? r.po_status : r.outstanding_qty === 0 ? 'Fully Received' : r.received_qty > 0 ? 'Partially Received' : 'Not Received'} />}<small>{r.category}{r.po_number ? <>, {po ? <button className="link" onClick={() => go(`pos/${r.po_id}`)}>{r.po_number}</button> : r.po_number}</> : ', opening stock'}</small></div>
        <dl className="counts five">{[['Ordered', r.ordered_qty === null ? null : r.ordered_qty, ''], ['Received', r.received_qty, ''], ['Available', r.available_qty, 'green'], ['Outstanding', r.outstanding_qty, r.outstanding_qty > 0 ? 'amber' : ''], ['Issued', r.issued_qty, r.issued_qty > 0 ? 'blue' : '']].map(([k, n, c]) => <div key={k} className={n ? c : 'zero'}><dt>{k}</dt><dd>{n === null ? 'None' : num(n)}</dd></div>)}</dl>
        <div className="m2">{r.batches.flatMap(b => (b.stock ?? []).map(s => <button key={b.batch_id + s.location + s.condition} onClick={() => setItem({ batch_id: b.batch_id, location_id: s.location_id, condition: s.condition })}>{b.photo_ids?.length > 0 && <Photo thumb id={b.photo_ids[0]} />}<span><b>{qty(s.qty, r.uom)} in {s.location}</b><small>{s.condition !== 'available' ? <Status is={s.condition} /> : `Received ${day(b.received_at)}`}</small></span><ChevronRight /></button>))}{r.outstanding_qty > 0 && <p className="amber">{qty(r.outstanding_qty, r.uom)} outstanding{r.po_status === 'On Hold' && ', PO on hold'}{r.expected_date && `, expected ${day(r.expected_date)}`}</p>}</div></li>)}</ul>}
      {item && <ItemDrawer id={item.batch_id} at={item} onClose={() => setItem(null)} />}</>; }}</Load>;
}
function ByLocation({ onOpen }) {
  const { catalog } = useApp();
  const groups = byRack(catalog.locations.filter(l => l.status !== 'inactive')), racks = groups.filter(g => g[0] !== 'Other areas'), other = groups.find(g => g[0] === 'Other areas')?.[1] ?? [];
  return <><Racks groups={racks} held={catalog.held} onOpen={onOpen} />{racks.length > 0 && other.length > 0 && <h2>Other areas</h2>}<ul className="places">{other.map(l => { const h = catalog.held.filter(x => x.location_id === l.id); return <li key={l.id}><button className="card place" onClick={() => onOpen(l.id)}><b>{l.name}</b><span>{h.length ? h.map(x => qty(x.qty, x.uom === 'pcs' ? '' : x.uom) + (x.uom === 'pcs' ? ' pcs' : '')).join(', ') : 'Empty'}</span><Place is={l.status} /></button></li>; })}</ul></>;
}
export const Place = ({ is }) => <span className={'tag ' + ({ available: 'green', full: 'amber', restricted: 'red' }[is] ?? 'grey')}>{is[0].toUpperCase() + is.slice(1)}</span>;
