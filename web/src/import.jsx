import React, { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Images } from 'lucide-react';
import { api, useSave } from './api.js';
import { Drawer, Err, num, plural, qty, when } from './ui.jsx';
import { uploadPhoto } from './photos.jsx';
import { readRows, saveXlsx } from './files.js';

const KIND = {
  pos: { title: 'Import purchase orders', url: '/import/pos', intro: 'One row per component. Importing the same file again does not double any quantities.', name: 'po-import-template',
    template: [['PO Number', 'Supplier', 'Order Date', 'Expected Date', 'Line', 'Category', 'Subcategory', 'Description', 'Manufacturer', 'Model', 'Job', 'Unit', 'Quantity', 'UOM', 'Notes'], ['PO-EXAMPLE', 'Example Supplier', '2026-01-15', '2026-02-01', 1, 'Fans', 'Supply Fans', 'Supply Fan 24 in', '', '', 'TM 1020', 'AHU-1', 2, 'pcs', '']],
    done: r => `${plural(r.orders, 'new PO')}, ${plural(r.lines, 'line')} added or updated, ${num(r.unchanged)} unchanged.` },
  opening: { title: 'Import opening inventory', url: '/import/opening', intro: 'For stock already in the building. This creates no purchase orders and no receiving records. Leave the date blank if it is unknown.', name: 'opening-inventory-template',
    template: [['Category', 'Subcategory', 'Description', 'Quantity', 'UOM', 'Job', 'Unit', 'Location', 'Received Date', 'Manufacturer', 'Model', 'Notes', 'Photo File'], ['Motors', '', 'Motor 5 HP', 3, 'pcs', 'TM 1020', 'AHU-1', 'R2 A1 L1', '', '', '', '', 'motor.jpg']],
    done: r => `${plural(r.items, 'item')} added to inventory.` },
};
export function Importer({ kind, onClose }) {
  const k = KIND[kind], file = useRef(), pics = useRef(), [rows, setRows] = useState(null), [plan, setPlan] = useState(null), [error, setError] = useState(null), [photos, setPhotos] = useState({}), [loading, setLoading] = useState(false), [done, setDone] = useState(null), { save, busy, error: saveError } = useSave();
  const open = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; setError(null); setPlan(null); setLoading(true); try { const r = await readRows(f); setRows(r); setPlan({ file: f.name, ...await api(k.url + '/preview', { rows: r }) }); } catch (x) { setError(x); } setLoading(false); };
  const addPics = async e => { const files = [...e.target.files]; e.target.value = ''; setLoading(true); for (const f of files) try { const { id } = await uploadPhoto(f); setPhotos(p => ({ ...p, [f.name.toLowerCase()]: id })); } catch (x) { setError(x); } setLoading(false); };
  const bad = plan?.rows.filter(r => r.error) ?? [], good = plan?.rows.filter(r => !r.error) ?? [], change = good.filter(r => r.action !== 'same'), named = plan?.rows.filter(r => r.photo) ?? [];
  if (done) return <Drawer title={k.title} onClose={onClose}><p className="total">Import finished</p><p>{k.done(done)}</p>{done.errors > 0 && <p>{plural(done.errors, 'row')} skipped.</p>}<button className="go" onClick={onClose}>Close</button></Drawer>;
  return <Drawer wide title={k.title} onClose={onClose}><p>{k.intro}</p><div className="row"><button className={plan ? '' : 'go'} onClick={() => file.current.click()}><FileSpreadsheet />{plan ? 'Choose another file' : 'Choose Excel or CSV file'}</button><button onClick={() => saveXlsx(k.name, k.template)}><Download />Download template</button></div><input ref={file} type="file" hidden accept=".xlsx,.csv,.txt,.tsv" onChange={open} />
    {loading && <p role="status">Reading</p>}<Err e={error} />
    {plan && <>{plan.already && <p className="err">This exact file was already imported on {when(plan.already.at)} by {plan.already.name}.</p>}
      <h3>{plan.file}</h3><p>{plural(change.length, 'row')} to import{good.length > change.length && `, ${good.length - change.length} already up to date`}{bad.length > 0 && <b className="redtext">, {bad.length} with problems</b>}</p>{plan.ignored.length > 0 && <p className="soft">Columns not used: {plan.ignored.join(', ')}</p>}
      {named.length > 0 && <div className="row"><button onClick={() => pics.current.click()}><Images />Add the photo files</button><span className="soft">{named.filter(r => photos[r.photo.toLowerCase()]).length} of {named.length} matched by file name</span><input ref={pics} type="file" hidden multiple accept="image/*" onChange={addPics} /></div>}
      <div className="table card"><table><thead><tr><th>Row</th><th>{kind === 'pos' ? 'PO' : 'Location'}</th><th>Component</th><th>Job and unit</th><th className="r">Qty</th><th>Result</th></tr></thead><tbody>{[...bad, ...good].slice(0, 300).map(r => <tr key={r.row}><td>{r.row}</td><td>{r.po_number ?? r.location}</td><td>{r.description}<small>{r.category}</small></td><td>{r.job} {r.unit}</td><td className="r">{r.qty && qty(r.qty, r.uom)}</td><td>{r.error ? <b className="redtext">{r.error}</b> : <><span className={'tag ' + (r.action === 'same' ? 'plain' : 'green')}>{{ new: 'New', update: 'Update', same: 'No change' }[r.action]}</span>{r.note && <small>{r.note}</small>}</>}</td></tr>)}</tbody></table></div>{plan.rows.length > 300 && <p className="soft">Showing the first 300 of {num(plan.rows.length)} rows, problems first.</p>}
      <div className="foot"><Err e={saveError} /><button className="go huge" disabled={busy || loading || !change.length || !!plan.already} onClick={async () => { const r = await save(k.url, { rows, skipErrors: bad.length > 0, photos }); if (r) setDone(r); }}>{busy ? 'Importing' : bad.length ? `Import ${plural(change.length, 'good row')}, skip ${bad.length}` : `Import ${plural(change.length, 'row')}`}</button></div></>}</Drawer>;
}
