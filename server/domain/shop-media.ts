import { randomUUID } from 'node:crypto';
import { closeSync, constants, createReadStream, fstatSync, fsyncSync, mkdirSync, openSync, renameSync, statfsSync, unlinkSync, writeFileSync } from 'node:fs';
import { lstat, opendir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Persistence } from '../db/persistence.ts';
import { logServerError } from './diagnostics.ts';
import { MEDIA_MAX_BYTES, MediaError, type ParsedMedia } from './shop-image.ts';

export { MEDIA_MAX_BYTES, MEDIA_MIN_SIDE, MEDIA_MAX_SIDE, parseMedia, type ParsedMedia } from './shop-image.ts';

export async function readMediaBody(req: IncomingMessage) {
  if (Number(req.headers['content-length']) > MEDIA_MAX_BYTES) throw new MediaError('too_large', 413);
  // One fixed allocation also bounds overhead for an upload sent one byte per chunk.
  const body = Buffer.allocUnsafe(MEDIA_MAX_BYTES);
  let offset = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (offset + chunk.length > MEDIA_MAX_BYTES) throw new MediaError('too_large', 413);
    offset += chunk.copy(body, offset);
  }
  if (!req.complete) throw new MediaError();
  return body.subarray(0, offset);
}

export function mediaRoot() {
  return resolve(process.env.WIND_MEDIA_DIR?.trim() || resolve(dirname(process.env.DB_PATH || 'wind.db'), 'media'));
}
const filename = /^([0-9a-f]{64})\.(jpg|webp)$/;
export function mediaPath(hash: string, extension: string) {
  if (!/^[0-9a-f]{64}$/.test(hash) || !['jpg', 'webp'].includes(extension)) throw new Error('invalid_media_path');
  return resolve(mediaRoot(), `${hash}.${extension}`);
}

function unlinkIfPresent(path: string) {
  try { unlinkSync(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

// Photos share the database's disk. They stop first, so orders can always be written.
const MEDIA_FREE_BYTES = 1024 ** 3;

export function writeMediaFile(parsed: ParsedMedia, freeBytes = MEDIA_FREE_BYTES) {
  const root = mediaRoot(), target = mediaPath(parsed.hash, parsed.extension);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const disk = statfsSync(root);
  if (disk.bavail * disk.bsize < freeBytes) throw Object.assign(new Error('media disk nearly full'), { code: 'ENOSPC' });
  const temporary = resolve(root, `.${randomUUID()}.tmp`);
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, parsed.bytes);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(temporary, target);
    if (process.platform !== 'win32') {
      const directory = openSync(root, 'r');
      try { fsyncSync(directory); } finally { closeSync(directory); }
    }
  } finally { unlinkIfPresent(temporary); }
  return target;
}

// Merchant locks serialize catalogue edits and quota counts. The hash lock also
// covers a *different* merchant acquiring the same file during final unlink.
async function lockFile(db: Persistence, hash: string) {
  if (db.backend === 'postgres') await db.one('SELECT pg_advisory_xact_lock(?)', BigInt.asIntN(64, BigInt('0x' + hash.slice(0, 16))).toString());
}

export async function recordMedia(db: Persistence, merchantId: number, parsed: ParsedMedia) {
  await lockFile(db, parsed.hash);
  const prior = await db.one('SELECT 1 FROM merchant_media WHERE merchant_id = ? AND sha256 = ?', merchantId, parsed.hash);
  if (!prior && Number((await db.one('SELECT COUNT(*) AS n FROM merchant_media WHERE merchant_id = ?', merchantId))!.n) >= 700)
    throw new MediaError('photo_quota', 409);
  try { writeMediaFile(parsed); }
  catch (error) {
    if (['ENOSPC', 'EDQUOT', 'EIO', 'EROFS', 'EACCES', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
      throw new MediaError('unavailable', 503);
    throw error;
  }
  // Re-upload renews this shop's grace period and repairs a missing file.
  await db.run(`INSERT INTO merchant_media (merchant_id, sha256, extension, byte_length, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (merchant_id, sha256) DO UPDATE SET created_at = excluded.created_at`,
    merchantId, parsed.hash, parsed.extension, parsed.bytes.length, Date.now());
  const photo = `${parsed.hash}.${parsed.extension}`;
  return { photo, url: `/media/${photo}` };
}

// The catalogue write will overwrite the only record of this attachment.
// Renew its upload grace under the same merchant lock, including on a clear.
export async function retainReplacedPhoto(db: Persistence, merchantId: number, previous: string | null, next?: string | null) {
  if (!previous || previous === next) return;
  const [hash, extension] = previous.split('.');
  await db.run('UPDATE merchant_media SET created_at = ? WHERE merchant_id = ? AND sha256 = ? AND extension = ?',
    Date.now(), merchantId, hash, extension);
}

async function unlinkUnowned(db: Persistence, hash: string, extension: string) {
  return db.transaction(async () => {
    await lockFile(db, hash);
    if (!await db.one('SELECT 1 FROM merchant_media WHERE sha256 = ? LIMIT 1', hash))
      unlinkIfPresent(mediaPath(hash, extension));
  }, { commandId: 'media-cleanup' });
}

export async function removeShopPhoto(db: Persistence, merchantId: number, hash: string, extension: string) {
  await db.run('DELETE FROM merchant_media WHERE merchant_id = ? AND sha256 = ?', merchantId, hash);
  // A failed audit, cancellation or account rollback must leave the original file intact.
  db.defer(() => unlinkUnowned(db, hash, extension));
}

export async function deleteShopMedia(db: Persistence, ownerId: number) {
  const shop = await db.one('SELECT id FROM merchants WHERE owner_user_id = ?' + (db.backend === 'postgres' ? ' FOR UPDATE' : ''), ownerId);
  if (!shop) return;
  await db.run('UPDATE merchant_items SET photo = NULL WHERE merchant_id = ?', shop.id);
  await db.run('UPDATE merchants SET cover = NULL WHERE id = ?', shop.id);
  await db.run('DELETE FROM merchant_item_batches WHERE merchant_id = ?', shop.id);
  for (const row of await db.all('SELECT sha256, extension FROM merchant_media WHERE merchant_id = ?', shop.id))
    await removeShopPhoto(db, shop.id, row.sha256, row.extension);
}

// Order reads still join soft-deleted items for their photos. Otherwise the
// last deletion starts a fresh grace period, even for a years-old upload.
const unusedByCatalogue = `mm.created_at < ?
  AND NOT EXISTS (SELECT 1 FROM merchants m WHERE m.id = mm.merchant_id AND m.cover = mm.sha256 || '.' || mm.extension)
  AND NOT EXISTS (SELECT 1 FROM merchant_items i WHERE i.merchant_id = mm.merchant_id AND i.photo = mm.sha256 || '.' || mm.extension
    AND (i.deleted_at IS NULL OR i.deleted_at >= ? OR EXISTS (
      SELECT 1 FROM shop_orders o JOIN shop_lines l ON l.order_id = o.order_id
      WHERE o.merchant_id = i.merchant_id AND l.item_id = i.id)))`;

// Replacing an item changes the live join but not earlier basket snapshots.
// Restrict the search to this shop and only expand baskets containing the hash.
function unusedByOrders(db: Persistence) {
  const lines = db.backend === 'postgres' ? "json_array_elements(s.body::json -> 'lines') AS line(value)" : "json_each(s.body, '$.lines') AS line";
  return `NOT EXISTS (SELECT 1 FROM shop_orders o JOIN shop_snapshots s ON s.order_id = o.order_id
    CROSS JOIN ${lines}
    WHERE o.merchant_id = mm.merchant_id AND s.body LIKE '%' || mm.sha256 || '%'
      AND line.value ->> 'photo' = '/media/' || mm.sha256 || '.' || mm.extension)`;
}

async function expireUnusedClaims(db: Persistence, cutoff: number) {
  const unreferenced = `${unusedByCatalogue} AND ${unusedByOrders(db)}`;
  const rows = await db.all(
    `SELECT merchant_id, sha256, extension FROM merchant_media mm WHERE ${unreferenced} ORDER BY mm.created_at, mm.merchant_id, mm.sha256 LIMIT 100`,
    cutoff, cutoff,
  );
  let removed = 0;
  for (const row of rows) {
    await db.transaction(async () => {
      if (db.backend === 'postgres') await db.one('SELECT id FROM merchants WHERE id = ? FOR UPDATE', row.merchant_id);
      const stillUnused = await db.one(`SELECT 1 FROM merchant_media mm WHERE merchant_id = ? AND sha256 = ? AND ${unreferenced}`,
        row.merchant_id, row.sha256, cutoff, cutoff);
      if (!stillUnused) return;
      await removeShopPhoto(db, row.merchant_id, row.sha256, row.extension);
      removed++;
    }, { commandId: 'media-expiry' });
  }
  return removed;
}

type DiskOrphanInput = { db: Persistence; root: string; name: string; cutoff: number };
async function collectDiskOrphan({ db, root, name, cutoff }: DiskOrphanInput) {
  const match = filename.exec(name);
  if (!match && !/^\.[0-9a-f-]{36}\.tmp$/.test(name)) return;
  const path = resolve(root, name);
  const stat = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat || stat.mtimeMs >= cutoff) return;
  if (!match) unlinkIfPresent(path);
  else if (!await db.one('SELECT 1 FROM merchant_media WHERE sha256 = ? LIMIT 1', match[1]))
    await unlinkUnowned(db, match[1], match[2]);
}

const nextDiskScan = new WeakMap<Persistence, number>();
export async function collectOrphanMedia(db: Persistence, now = Date.now()) {
  const cutoff = now - 86_400_000;
  const removed = await expireUnusedClaims(db, cutoff);
  // Recover a crash between rename and database commit, or during a temp write.
  if ((nextDiskScan.get(db) ?? 0) > now) return removed;
  nextDiskScan.set(db, now + 3_600_000);
  const root = mediaRoot();
  try {
    for await (const file of await opendir(root)) {
      if (!file.isFile()) continue;
      try { await collectDiskOrphan({ db, root, name: file.name, cutoff }); }
      catch (error) { logServerError('maintenance_failed', error); }
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return removed;
}

export async function serveMedia(db: Persistence, pathname: string, req: IncomingMessage, res: ServerResponse) {
  const match = filename.exec(pathname.slice('/media/'.length));
  if (!match || !await db.one('SELECT 1 FROM merchant_media WHERE sha256 = ? AND extension = ? LIMIT 1', match[1], match[2])) {
    res.writeHead(404).end();
    return;
  }
  const file = mediaPath(match[1], match[2]);
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch { res.writeHead(404).end(); return; }
  let streaming = false;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) { res.writeHead(404).end(); return; }
    const etag = `"${match[1]}"`;
    const headers = {
      'Content-Type': match[2] === 'jpg' ? 'image/jpeg' : 'image/webp',
      'Cache-Control': 'public, max-age=31536000, immutable', ETag: etag, 'Last-Modified': stat.mtime.toUTCString(),
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    };
    const tags = req.headers['if-none-match'];
    const unmodified = tags !== undefined
      ? tags.split(',').some(value => ['*', etag].includes(value.trim().replace(/^W\//, '')))
      : Date.parse(req.headers['if-modified-since'] ?? '') >= Math.floor(stat.mtimeMs / 1000) * 1000;
    if (unmodified) { res.writeHead(304, headers).end(); return; }
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = createReadStream(file, { fd });
    streaming = true;
    stream.on('error', () => res.destroy());
    res.once('close', () => stream.destroy());
    stream.pipe(res);
  } finally { if (!streaming) closeSync(fd); }
}
