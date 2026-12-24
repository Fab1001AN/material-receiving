import { fail, text, uuid } from './util.js';
import { log } from './app.js';

const MAX = 8e6;
const kind = b => b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0x52 && b[8] === 0x57 && b[9] === 0x45 ? 'image/webp' : null;
const decode = s => { try { return Uint8Array.from(atob(String(s ?? '')), c => c.charCodeAt(0)); } catch { fail(400, 'The photo could not be read.'); } };

export async function readPhoto(ctx) {
  const pid = uuid(ctx.params.id, 'Photo'), [p] = await ctx.db.query('select mime from photos where id=$1 and removed_at is null', [pid]);
  if (!p) fail(404, 'Photo not found.');
  const thumb = ctx.query.size === 'thumb', bytes = await ctx.platform.photos.get(pid + (thumb ? '.thumb' : '')) ?? fail(404, 'The photo file is missing.');
  return { bytes, headers: { 'content-type': thumb ? 'image/jpeg' : p.mime, 'cache-control': 'private, max-age=31536000, immutable' } };
}
export default [
  // Photos upload while the person keeps working. They are linked to a record when it is saved.
  ['POST', '/api/photos', 'photo', async ctx => {
    const full = decode(ctx.body.data), thumb = decode(ctx.body.thumb), mime = kind(full);
    if (!mime || kind(thumb) !== 'image/jpeg') fail(400, 'Use a JPEG, PNG or WebP photo.');
    if (full.length > MAX || thumb.length > 3e5) fail(413, 'That photo is too large.');
    const pid = crypto.randomUUID();
    await ctx.platform.photos.put(pid, full); await ctx.platform.photos.put(pid + '.thumb', thumb);
    await ctx.db.query('insert into photos(id,mime,bytes,caption,uploaded_by) values ($1,$2,$3,$4,$5)', [pid, mime, full.length, text(ctx.body.caption, 200), ctx.user.id]);
    return { id: pid };
  }],
  ['GET', '/api/photos/:id', 'any', readPhoto],
  ['POST', '/api/photos/:id/caption', 'photo', async ctx => { const r = await ctx.db.query('update photos set caption=$2 where id=$1 and (uploaded_by=$3 or $4) returning id', [uuid(ctx.params.id), text(ctx.body.caption, 200), ctx.user.id, ctx.user.can.includes('correct')]); if (!r.length) fail(403, 'Only the person who added this photo, or an administrator, can change it.'); }],
  ['POST', '/api/photos/:id/remove', 'photo', async ctx => ctx.db.tx(async q => {
    const [p] = await q('update photos set removed_at=now() where id=$1 and removed_at is null and (uploaded_by=$2 or $3) returning batch_id, receipt_id, receipt_line_id', [uuid(ctx.params.id), ctx.user.id, ctx.user.can.includes('correct')]);
    if (!p) fail(403, 'Only the person who added this photo, or an administrator, can remove it.');
    if (p.batch_id || p.receipt_id || p.receipt_line_id) await log(q, ctx, 'Photo removed', { batchId: p.batch_id });
  })],
];
