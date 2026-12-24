import { useCallback, useEffect, useRef, useState } from 'react';

/** In the phone preview the same server code runs inside the page; in real use this is the web server. */
export const preview = window.MATERIALS_PREVIEW ?? null;

export class ApiError extends Error { constructor(m, status, code, detail) { super(m); Object.assign(this, { status, code, detail }); } }
let signedOut = () => {};
export const onSignedOut = f => { signedOut = f; };

export async function api(path, body, { background } = {}) {
  let r, json;
  const headers = { ...(body && { 'content-type': 'application/json' }), ...(background && { 'x-background': '1' }) };
  if (preview) { r = await preview.request(body ? 'POST' : 'GET', '/api' + path, body, headers); json = r.json; }
  else {
    try { r = await fetch('/api' + path, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) }); json = await r.json(); }
    catch { throw new ApiError('No connection to the server. Check the network and try again.', 0, 'offline'); }
  }
  if (r.status !== 200) { if (json?.code === 'signed_out') signedOut(); throw new ApiError(json?.error ?? 'Something went wrong.', r.status, json?.code, json?.detail); }
  return json;
}

const watchers = new Set();
export const refreshAll = () => watchers.forEach(f => f());
/** Loads data and keeps it current: after any saved change, on return to the screen, and every 30 seconds. */
export function useData(path) {
  const [s, set] = useState({ data: null, error: null }), current = useRef(path);
  const load = useCallback(async background => {
    if (!path) return;
    try { const data = await api(path, undefined, { background }); if (current.current === path) set({ data, error: null, path }); }
    catch (e) { if (current.current === path) set(p => ({ data: p.path === path ? p.data : null, error: e, path })); }
  }, [path]);
  useEffect(() => { current.current = path; load(); const f = () => load(true); watchers.add(f); return () => watchers.delete(f); }, [path, load]);
  return { ...s, stale: s.path !== path, reload: load };
}
export function startLive() {
  let source, timer; const soon = () => { clearTimeout(timer); timer = setTimeout(refreshAll, 250); };
  if (!preview) { source = new EventSource('/api/events'); source.onmessage = soon; }
  const poll = setInterval(() => { if (!document.hidden) refreshAll(); }, 30000), back = () => { if (!document.hidden) refreshAll(); };
  document.addEventListener('visibilitychange', back);
  return () => { source?.close(); clearInterval(poll); document.removeEventListener('visibilitychange', back); };
}

/**
 * Saves a change exactly once. The same key is sent again after a lost connection, so the server can tell
 * a retry from a new action. A new key is used only after a definite answer.
 */
export function useSave() {
  const key = useRef(null), [busy, setBusy] = useState(false), lock = useRef(false), [error, setError] = useState(null);
  const save = useCallback(async (path, body) => {
    if (lock.current) return null;
    lock.current = true; setBusy(true); setError(null);
    const sent = JSON.stringify([path, body]); if (key.current?.sent !== sent) key.current = { sent, id: crypto.randomUUID() };
    try { const r = await api(path, { requestId: key.current.id, ...body }); key.current = null; if (preview) refreshAll(); return r; }
    catch (e) { if (e.status && e.status < 500) key.current = null; setError(e); return null; }
    finally { lock.current = false; setBusy(false); }
  }, []);
  return { save, busy, error, clear: () => setError(null) };
}

/** Small message store shown at the bottom of the screen. */
let show = () => {}; export const onToast = f => { show = f; }; export const toast = (text, bad) => show({ text, bad, id: Math.random() });
