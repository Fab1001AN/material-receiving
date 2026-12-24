import React, { useEffect, useRef, useState } from 'react';
import { Camera, Upload, X, RotateCcw, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { api, preview, toast } from './api.js';

/** Shrinks a photo, keeping enough detail to read a nameplate. Also turns iPad HEIC photos into JPEG. */
async function compress(blob) {
  const url = URL.createObjectURL(blob), img = new Image();
  try { img.src = url; await img.decode(); } catch { throw new Error('This file could not be opened as a photo.'); }
  const draw = (edge, q) => { const k = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q).split(',')[1]; };
  const out = { data: draw(2400, 0.82), thumb: draw(320, 0.7) }; URL.revokeObjectURL(url); return out;
}
export async function uploadPhoto(file) { const c = await compress(file); return { ...await api('/photos', c), thumb: c.thumb }; }
const cache = new Map();
export function Photo({ id, thumb, alt = 'Material photo', ...p }) {
  const path = `/api/photos/${id}${thumb ? '?size=thumb' : ''}`, [src, set] = useState(preview ? cache.get(path) : path);
  useEffect(() => { if (preview && !src) preview.photo(path).then(u => { cache.set(path, u); set(u); }); }, [path]);
  return src ? <img src={src} alt={alt} loading="lazy" {...p} /> : <span className="ph" />;
}
const tablet = /Android|iPad|iPhone/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Take Photo and Upload Photo, with preview, captions and removal. Uploads start straight away. */
export function PhotoPicker({ photos, onChange, captions, compact, label = 'photo' }) {
  const file = useRef(), native = useRef(), [cam, setCam] = useState(false), [busy, setBusy] = useState(0), latest = useRef(photos); latest.current = photos;
  const update = f => { latest.current = f(latest.current); onChange(latest.current); };
  const add = async files => { for (const f of files) { setBusy(n => n + 1); try { const { id, thumb } = await uploadPhoto(f); update(p => [...p, { id, local: 'data:image/jpeg;base64,' + thumb, caption: '' }]); } catch (e) { toast(e.message, true); } setBusy(n => n - 1); } };
  const pick = e => { add([...e.target.files]); e.target.value = ''; };
  const remove = p => { update(x => x.filter(y => y.id !== p.id)); api(`/photos/${p.id}/remove`, {}).catch(() => {}); };
  return <div className={'photos' + (compact ? ' compact' : '')}>
    <div className="row">
      <button type="button" onClick={() => tablet ? native.current.click() : setCam(true)}><Camera />Take {label}</button>
      <button type="button" onClick={() => file.current.click()}><Upload />Upload {label}</button>
      {busy > 0 && <span className="soft" role="status">Uploading</span>}
    </div>
    <input ref={native} type="file" accept="image/*" capture="environment" hidden onChange={pick} /><input ref={file} type="file" accept="image/*" multiple hidden onChange={pick} />
    {photos.length > 0 && <ul className="shots">{photos.map(p => <li key={p.id}><img src={p.local} alt="New photo" /><button type="button" className="x" aria-label="Remove photo" onClick={() => remove(p)}><X /></button>
      {captions && <input aria-label="Caption" placeholder="Caption (optional)" value={p.caption} maxLength={200} onChange={e => update(x => x.map(y => y.id === p.id ? { ...y, caption: e.target.value } : y))} onBlur={() => p.caption && api(`/photos/${p.id}/caption`, { caption: p.caption }).catch(() => {})} />}</li>)}</ul>}
    {cam && <CameraBox onClose={() => setCam(false)} onUse={b => { setCam(false); add([b]); }} onUpload={() => { setCam(false); file.current.click(); }} />}
  </div>;
}
function CameraBox({ onClose, onUse, onUpload }) {
  const video = useRef(), stream = useRef(), [shot, setShot] = useState(null), [error, setError] = useState(null);
  useEffect(() => {
    let gone = false;
    (navigator.mediaDevices?.getUserMedia?.({ video: { facingMode: 'environment', width: { ideal: 2560 }, height: { ideal: 1440 } } }) ?? Promise.reject(new Error('none')))
      .then(s => { if (gone) return s.getTracks().forEach(t => t.stop()); stream.current = s; video.current.srcObject = s; }).catch(e => setError(e.name === 'NotAllowedError' ? 'The browser is not allowed to use the camera.' : 'No camera was found on this device.'));
    return () => { gone = true; stream.current?.getTracks().forEach(t => t.stop()); };
  }, []);
  const snap = () => { const v = video.current, c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); c.toBlob(b => setShot({ b, url: URL.createObjectURL(b) }), 'image/jpeg', 0.92); };
  return <div className="cover" role="dialog" aria-label="Camera">
    {error ? <div className="card pad"><p>{error}</p><div className="row"><button className="go" onClick={onUpload}><Upload />Upload photo instead</button><button onClick={onClose}>Close</button></div></div> : <>
      <video ref={video} autoPlay playsInline muted hidden={!!shot} />{shot && <img src={shot.url} alt="Photo just taken" />}
      <div className="row center">{shot ? <><button onClick={() => setShot(null)}><RotateCcw />Retake</button><button className="go" onClick={() => onUse(shot.b)}><Check />Use photo</button></> : <><button onClick={onClose}>Cancel</button><button className="go" onClick={snap}><Camera />Take photo</button></>}</div></>}
  </div>;
}
/** Enlarged photos with previous and next. */
export function Viewer({ photos, start = 0, onClose }) {
  const [i, set] = useState(start), n = photos.length, p = photos[i];
  useEffect(() => { const f = e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } if (e.key === 'ArrowRight') set(x => (x + 1) % n); if (e.key === 'ArrowLeft') set(x => (x + n - 1) % n); }; addEventListener('keydown', f, true); return () => removeEventListener('keydown', f, true); }, [n]);
  return <div className="cover" role="dialog" aria-label="Photo" onClick={e => e.target === e.currentTarget && onClose()}><Photo key={p.id} id={p.id} alt={p.caption || 'Material photo'} />
    <div className="row center">{n > 1 && <button aria-label="Previous photo" onClick={() => set((i + n - 1) % n)}><ChevronLeft /></button>}<span className="cap">{p.caption || 'Photo'}{n > 1 && ` (${i + 1} of ${n})`}</span>{n > 1 && <button aria-label="Next photo" onClick={() => set((i + 1) % n)}><ChevronRight /></button>}<button onClick={onClose}><X />Close</button></div></div>;
}
