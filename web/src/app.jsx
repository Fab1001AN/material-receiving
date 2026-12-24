import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LayoutDashboard, PackageCheck, Boxes, FileText, MapPin, History, Settings as Gear, LogOut, ExternalLink, Search, Delete, ArrowLeft, Ellipsis } from 'lucide-react';
import { api, onSignedOut, onToast, preview, startLive, useData } from './api.js';
import { App as Context, Empty, Err, go, Load, num, plural, qty, setZone, Status, Unit, useApp, useRoute, when } from './ui.jsx';
import { Receiving } from './receiving.jsx';
import { Inventory, Project, Total, useTotals } from './inventory.jsx';
import { Order, Orders } from './orders.jsx';
import { Activity, LocationPage, Locations, Settings } from './admin.jsx';
import { ItemDrawer } from './item.jsx';
import { projectNumber } from '../../src/core/project-number.js';

const NAV = [['dashboard', 'Dashboard', LayoutDashboard], ['receiving', 'Receiving', PackageCheck, 'receive'], ['inventory', 'Inventory', Boxes], ['pos', 'Purchase Orders', FileText, 'view_po'], ['locations', 'Storage Locations', MapPin], ['activity', 'Activity Log', History, 'view_activity'], ['settings', 'Settings', Gear, 'opening catalog admin']];

function Root() {
  const [session, setSession] = useState(null), [error, setError] = useState(null), [toasts, setToasts] = useState([]);
  const load = useCallback(() => api('/session').then(s => { if (s.settings) setZone(s.settings.timezone); setSession(s); setError(null); }, setError), []);
  useEffect(() => { load(); onSignedOut(load); onToast(t => { setToasts(x => [...x.slice(-2), t]); setTimeout(() => setToasts(x => x.filter(y => y.id !== t.id)), t.bad ? 9000 : 4000); }); }, []);
  return <>{session?.demo && <div className="demo">Demonstration with fictional data{preview && ', reset on reload.'}{preview && session.user && <span className="who">{['steve', 'maria', 'karan', 'priya'].map(p => <button key={p} aria-pressed={session.user.username === p} onClick={async () => { await preview.signIn(p); load(); }}>{{ steve: 'Steve', maria: 'Maria', karan: 'Karan, admin', priya: 'Priya, viewer' }[p]}</button>)}</span>}{preview && !session.user && ' Sample PINs: Steve 1111, Maria 2222, Priya 3333. Karan uses the password demo-password.'}</div>}
    {error && !session ? <div className="login"><Err e={error} /><button onClick={load}>Try again</button></div> : !session ? <p className="boot">Loading</p> : session.user ? <Main key={session.user.id} session={session} reload={load} /> : <Login session={session} done={load} />}
    <div className="toasts" role="status">{toasts.map(t => <p key={t.id} className={t.bad ? 'bad' : ''}>{t.text}</p>)}</div></>;
}

function Main({ session, reload }) {
  const { user, settings } = session, r = useRoute(), [page, a, b] = r.split('/').map(decodeURIComponent), cat = useData('/catalog'), [full, setFull] = useState(false), [more, setMore] = useState(false);
  useEffect(startLive, []);
  useEffect(() => { const f = () => { if (!document.fullscreenElement) setFull(false); }; document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
  const out = async () => { await api('/logout', {}).catch(() => {}); go('dashboard'); reload(); };
  // Shared stations sign out by themselves, so the next person's work is recorded under their own name.
  useEffect(() => { if (!session.station) return; let t; const reset = () => { clearTimeout(t); t = setTimeout(out, settings.idle_minutes * 60000); }; const ev = ['pointerdown', 'keydown', 'scroll']; ev.forEach(e => addEventListener(e, reset, { passive: true })); reset(); let last = 0; const alive = () => { if (Date.now() - last > 60000) { last = Date.now(); api('/session').catch(() => {}); } }; addEventListener('pointerdown', alive); return () => { clearTimeout(t); ev.forEach(e => removeEventListener(e, reset)); removeEventListener('pointerdown', alive); }; }, [session.station?.id, settings.idle_minutes]);
  useEffect(() => setMore(false), [r]);
  const nav = NAV.filter(n => !n[3] || n[3].split(' ').some(p => user.can.includes(p))), at = page === 'project' || page === 'job' ? 'inventory' : page;
  const link = ([id, name, Icon]) => <button key={id} aria-current={at === id ? 'page' : undefined} onClick={() => go(id)}><Icon /><span>{name}</span></button>;
  const planning = settings.planning_url && <a href={settings.planning_url} target="_blank" rel="noreferrer"><ExternalLink /><span>{settings.planning_name}</span></a>;
  const denied = NAV.some(n => n[0] === page) && !nav.some(n => n[0] === page);
  return <Context.Provider value={{ user, settings, session, catalog: cat.data, reloadSession: reload, full, setFull }}><div className={'shell' + (full ? ' full' : '')}>
    <nav aria-label="Main"><p className="brand">{session.company || 'Material Receiving'}</p><div className="links">{nav.map(link)}{planning}</div><div className="me"><b>{user.name}</b><button onClick={out}><LogOut />{session.station ? 'Switch user' : 'Sign out'}</button></div></nav>
    <nav className="phone" aria-label="Main">{nav.slice(0, nav.length > 5 ? 4 : 5).map(link)}{nav.length > 5 && <button aria-expanded={more} onClick={() => setMore(!more)}><Ellipsis /><span>More</span></button>}{more && <div className="more">{nav.slice(4).map(link)}{planning}<button onClick={out}><LogOut /><span>{session.station ? 'Switch user' : 'Sign out'} ({user.name})</span></button></div>}</nav>
    <main><Load of={cat}>{() => denied ? <Empty>Your account cannot open this page.</Empty> : page === 'receiving' ? <Receiving poId={a ? Number(a) : null} /> : page === 'inventory' ? <Inventory key={r} preset={a ? presetOf(a, b) : null} /> : page === 'project' ? <Project projectId={a} unitId={b} /> : page === 'job' ? <FindJob job={a} unit={b} /> : page === 'pos' ? (a && /^\d+$/.test(a) ? <Order id={a} /> : <Orders key={r} preset={a ? { status: a } : null} />) : page === 'locations' ? (a ? <LocationPage id={a} /> : <Locations />) : page === 'activity' ? <Activity /> : page === 'settings' ? <Settings /> : <Dashboard />}</Load>
      <footer>Designed by Karan.</footer></main></div></Context.Provider>;
}
const presetOf = (kind, v) => kind === 'problems' ? { mode: 'material', show: 'problem' } : kind === 'main' ? { mode: 'material', main: Number(v) } : kind === 'search' ? { mode: 'material', q: v ?? '', show: 'all' } : { mode: 'material' };

/** Lets another website link straight to a unit: /#/job/TM%201020/AHU-1 */
function FindJob({ job: typed, unit }) {
  const job = projectNumber(typed) ?? '';
  const d = useData(`/projects?q=${encodeURIComponent(job)}`);
  return <Load of={d}>{list => { const p = list.find(x => x.job_number.toLowerCase() === job.toLowerCase()), u = unit && p?.units.find(x => x.unit_number.toLowerCase() === unit.toLowerCase()); return p && (!unit || u) ? <Project projectId={p.id} unitId={u?.id} /> : <Empty>No purchased materials are recorded for job {job} {unit}.</Empty>; }}</Load>;
}

function Dashboard() {
  const d = useData('/dashboard'), totals = useTotals(), { catalog, user } = useApp(), [q, set] = useState(''), [item, setItem] = useState(null);
  const mains = catalog.categories.filter(c => !c.parent_id && c.active), named = ['Fans', 'Motors', 'Coils'], core = mains.filter(c => named.includes(c.name)), other = mains.filter(c => !named.includes(c.name));
  return <><div className="head"><h1>Dashboard</h1>{user.can.includes('receive') && <button className="go huge" onClick={() => go('receiving')}><PackageCheck />Receive a delivery</button>}</div>
    <form className="find" role="search" onSubmit={e => { e.preventDefault(); if (q.trim()) go('inventory/search/' + encodeURIComponent(q.trim())); }}><Search /><input type="search" enterKeyHint="search" aria-label="Find material" placeholder="Find material by job, unit, PO, component or location" value={q} onChange={e => set(e.target.value)} /><button>Find</button></form>
    <section className="stock" aria-label="Available inventory"><button className="card all" onClick={() => go('inventory')}><span>All available inventory</span><Total t={totals?.(() => true)} /></button>{core.map(c => <button key={c.id} className="card" onClick={() => go('inventory/main/' + c.id)}><span>{c.name}</span><Total t={totals?.(r => r.main_category_id === c.id)} /></button>)}{other.length > 0 && <button className="card" onClick={() => other.length === 1 ? go('inventory/main/' + other[0].id) : go('inventory')}><span>Other materials</span><Total t={totals?.(r => other.some(o => o.id === r.main_category_id))} /></button>}</section>
    <Load of={d}>{x => <><section className="strip card">{user.can.includes('receive') || user.can.includes('view_activity') ? <button onClick={() => go('activity')}><b>{num(x.today.pieces)}</b>received today</button> : <p><b>{num(x.today.pieces)}</b>received today</p>}{x.pos && <><button onClick={() => go('pos/open')}><b>{num(x.pos.outstanding)}</b>outstanding on {plural(x.pos.open_pos, 'PO')}</button><button onClick={() => go('pos/Partially Received')}><b>{num(x.pos.partial)}</b>partly received POs</button><button className={x.pos.late ? 'late' : ''} onClick={() => go('pos/open')}><b>{num(x.pos.late)}</b>past expected date</button></>}<button className={x.problems.length ? 'late' : ''} onClick={() => go('inventory/problems')}><b>{num(x.problems.length)}</b>damaged or held</button></section>
      <div className="cols"><section className="card pad"><h2>Recently received</h2>{x.recent.length === 0 ? <Empty>Nothing received yet.</Empty> : <ul className="feed">{x.recent.map(r => <li key={r.batch_id}><button onClick={() => setItem(r.batch_id)}><Unit job={r.job_number} unit={r.unit_number} /><span><b>{qty(r.received_qty, r.uom)} {r.uom === 'pcs' ? '' : 'of '}{r.description}</b><small>{r.location}, {when(r.received_at)}, {r.received_by}</small></span></button></li>)}</ul>}</section>
        <section className="card pad"><h2>Damaged and held</h2>{x.problems.length === 0 ? <Empty>No problems reported.</Empty> : <ul className="feed">{x.problems.slice(0, 6).map(r => <li key={r.batch_id + r.condition + r.location}><button onClick={() => setItem(r.batch_id)}><Unit job={r.job_number} unit={r.unit_number} /><span><b>{qty(r.qty, r.uom)} {r.description}</b><small>{r.location}</small></span><Status is={r.condition} /></button></li>)}</ul>}</section></div></>}</Load>{item && <ItemDrawer id={item} onClose={() => setItem(null)} />}</>;
}

function Login({ session, done }) {
  const [who, setWho] = useState(null), [pin, setPin] = useState(''), [f, setF] = useState({ username: '', password: '' }), [error, setError] = useState(null), [busy, setBusy] = useState(false), [form, setForm] = useState(!session.station);
  const send = async (path, body) => { setBusy(true); setError(null); try { await api(path, body); done(); } catch (e) { setError(e); setPin(''); } setBusy(false); };
  const press = k => setPin(p => (p + k).slice(0, 8));
  useEffect(() => { if (!who || form) return; const h = e => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') setPin(p => p.slice(0, -1)); else if (e.key === 'Enter' && pin.length >= 4) send('/login/pin', { userId: who.id, pin }); }; addEventListener('keydown', h); return () => removeEventListener('keydown', h); }, [who, pin, form]);
  return <div className="login"><h1>{session.company || 'Material Receiving'}</h1>
    {form ? <form className="card pad" onSubmit={e => { e.preventDefault(); send('/login', f); }}>{session.station && <button type="button" className="link back" onClick={() => { setForm(false); setWho(null); setError(null); }}><ArrowLeft />Back to names</button>}<label className="field"><span>Username</span><input required autoFocus autoCapitalize="none" autoComplete="username" value={f.username} onChange={e => setF({ ...f, username: e.target.value })} /></label><label className="field"><span>Password</span><input required type="password" autoComplete="current-password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} /></label><Err e={error} /><button className="go huge" disabled={busy}>Sign in</button></form>
      : who ? <div className="card pad pinpad"><button className="link back" onClick={() => { setWho(null); setPin(''); setError(null); }}><ArrowLeft />Not {who.name}?</button><h2>{who.name}, enter your PIN</h2><p className="dots" aria-label={`${pin.length} digits entered`}>{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}</p><Err e={error} /><div className="keys">{[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => <button key={n} onClick={() => press(n)}>{n}</button>)}<button aria-label="Delete last digit" onClick={() => setPin(pin.slice(0, -1))}><Delete /></button><button onClick={() => press(0)}>0</button><button className="go" disabled={pin.length < 4 || busy} onClick={() => send('/login/pin', { userId: who.id, pin })}>Enter</button></div></div>
        : <><p>Tap your name</p><ul className="names">{session.people.map(p => <li key={p.id}><button className="card" onClick={() => { if (p.role === 'admin' || !p.has_pin) { setForm(true); } else setWho(p); }}>{p.name}{(p.role === 'admin' || !p.has_pin) && <small>Password</small>}</button></li>)}</ul></>}
    <footer>Designed by Karan.</footer></div>;
}
createRoot(document.getElementById('root')).render(<Root />);
