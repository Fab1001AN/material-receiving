import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
const derive = promisify(scrypt);

export function createPlatform({ db, photoDir, photoStorage }) {
  const dummy = '0'.repeat(32) + ':' + '0'.repeat(128);
  const hash = async s => { const salt = randomBytes(16).toString('hex'); return `${salt}:${(await derive(s, salt, 64)).toString('hex')}`; };
  const disk = {
    put: async (key, bytes) => { const f = path.join(photoDir, key.slice(0, 2), key); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, bytes); },
    get: key => fs.readFile(path.join(photoDir, key.slice(0, 2), key)).catch(() => null),
  };
  const database = {
    put: (key, bytes) => db.query('insert into photo_data values ($1,$2)', [key, Buffer.from(bytes)]),
    get: async key => (await db.query('select data from photo_data where key=$1', [key]))[0]?.data ?? null,
  };
  return {
    hash,
    async verify(s, stored) { const [salt, h] = (stored ?? dummy).split(':'); return timingSafeEqual(await derive(s, salt, 64), Buffer.from(h, 'hex')) && !!stored; },
    token: () => randomBytes(32).toString('base64url'),
    digest: async s => createHash('sha256').update(s).digest('hex'),
    photos: photoStorage === 'database' ? database : disk,
  };
}
