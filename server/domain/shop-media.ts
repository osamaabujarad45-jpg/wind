import { createHash } from 'node:crypto';
import { createReadStream, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, statSync, unlinkSync, closeSync, writeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Persistence } from '../db/persistence.ts';

export const MEDIA_MAX_BYTES = 700 * 1024;
export const MEDIA_MIN_SIDE = 64;
export const MEDIA_MAX_SIDE = 2048;
const sha256 = /^[0-9a-f]{64}$/;
const imageExt = (extension: string) => extension === 'jpg' || extension === 'webp';
export type ParsedMedia = { bytes: Buffer; extension: 'jpg' | 'webp'; width: number; height: number; hash: string };

const invalid = (reason = 'invalid_image'): never => { throw Object.assign(new Error(reason), { status: 400, code: reason }); };
const dimensions = (width: number, height: number) => {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < MEDIA_MIN_SIDE || height < MEDIA_MIN_SIDE || width > MEDIA_MAX_SIDE || height > MEDIA_MAX_SIDE) invalid('image_dimensions');
  return { width, height };
};

function parseJpeg(input: Buffer): ParsedMedia {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) invalid();
  const kept: Buffer[] = [input.subarray(0, 2)];
  let offset = 2;
  let width = 0, height = 0, sawScan = false;
  while (offset < input.length) {
    if (input[offset++] !== 0xff) invalid('malformed_jpeg');
    while (offset < input.length && input[offset] === 0xff) offset++;
    if (offset >= input.length) invalid('truncated_image');
    const marker = input[offset++];
    if (marker === 0xd9) {
      if (!sawScan || offset !== input.length) invalid('trailing_payload');
      break;
    }
    if (marker === 0xda) {
      if (offset + 2 > input.length) invalid('truncated_image');
      const length = input.readUInt16BE(offset);
      if (length < 2 || offset + length > input.length) invalid('malformed_jpeg');
      kept.push(input.subarray(offset, offset + length)); offset += length; sawScan = true;
      const scanStart = offset;
      while (offset < input.length - 1) {
        if (input[offset++] !== 0xff) continue;
        const next = input[offset++];
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) continue;
        if (next === 0xd9) {
          if (offset !== input.length) invalid('trailing_payload');
          kept.push(input.subarray(scanStart, offset));
          break;
        }
        invalid('malformed_jpeg');
      }
      if (offset !== input.length || input[input.length - 2] !== 0xff || input[input.length - 1] !== 0xd9) invalid('truncated_image');
      break;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > input.length) invalid('truncated_image');
    const length = input.readUInt16BE(offset);
    if (length < 2 || offset + length > input.length) invalid('malformed_jpeg');
    const segment = input.subarray(offset, offset + length);
    const isSof = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker);
    if (isSof) {
      if (length < 7) invalid('malformed_jpeg');
      height = segment.readUInt16BE(3); width = segment.readUInt16BE(5);
    }
    // APP1 carries EXIF/XMP, APP2 carries ICC profiles, and COM can contain GPS or arbitrary payload.
    if (marker !== 0xe1 && marker !== 0xe2 && marker !== 0xfe) kept.push(input.subarray(offset - 2, offset + length));
    offset += length;
  }
  if (!width || !height || !sawScan) invalid('malformed_jpeg');
  const size = dimensions(width, height); const bytes = Buffer.concat(kept);
  return { ...size, bytes, extension: 'jpg', hash: createHash('sha256').update(bytes).digest('hex') };
}

function parseWebp(input: Buffer): ParsedMedia {
  if (input.length < 20 || input.subarray(0, 4).toString('ascii') !== 'RIFF' || input.subarray(8, 12).toString('ascii') !== 'WEBP' || input.readUInt32LE(4) + 8 !== input.length) invalid('malformed_webp');
  const kept: Buffer[] = [input.subarray(0, 12)]; let offset = 12, width = 0, height = 0;
  while (offset < input.length) {
    if (offset + 8 > input.length) invalid('truncated_image');
    const type = input.subarray(offset, offset + 4).toString('ascii'); const length = input.readUInt32LE(offset + 4);
    const end = offset + 8 + length; const paddedEnd = end + (length & 1);
    if (end > input.length || paddedEnd > input.length) invalid('truncated_image');
    const chunk = input.subarray(offset, paddedEnd); const data = input.subarray(offset + 8, end);
    if (type === 'VP8X' && data.length >= 10) { width = 1 + data[4] + (data[5] << 8) + (data[6] << 16); height = 1 + data[7] + (data[8] << 8) + (data[9] << 16); }
    else if (type === 'VP8 ' && data.length >= 10 && data[3] === 0x9d && data[4] === 0x01 && data[5] === 0x2a) { width = data.readUInt16LE(6) & 0x3fff; height = data.readUInt16LE(8) & 0x3fff; }
    else if (type === 'VP8L' && data.length >= 5 && data[0] === 0x2f) { const bits = data[1] | (data[2] << 8) | (data[3] << 16) | (data[4] << 24); width = 1 + (bits & 0x3fff); height = 1 + ((bits >>> 14) & 0x3fff); }
    // EXIF, XMP and ICCP chunks are removed before hashing and serving.
    if (!['EXIF', 'XMP ', 'ICCP'].includes(type)) kept.push(chunk);
    offset = paddedEnd;
  }
  if (offset !== input.length || !width || !height) invalid('malformed_webp');
  const size = dimensions(width, height); const bytes = Buffer.concat(kept); bytes.writeUInt32LE(bytes.length - 8, 4);
  return { ...size, bytes, extension: 'webp', hash: createHash('sha256').update(bytes).digest('hex') };
}

export function parseMedia(input: Buffer, contentType?: string): ParsedMedia {
  if (!Buffer.isBuffer(input) || input.length < 12 || input.length > MEDIA_MAX_BYTES) invalid('too_large');
  const isJpeg = input[0] === 0xff && input[1] === 0xd8; const isWebp = input.subarray(0, 4).toString('ascii') === 'RIFF' && input.subarray(8, 12).toString('ascii') === 'WEBP';
  if (contentType && !['image/jpeg', 'image/jpg', 'image/webp'].includes(contentType.split(';')[0]!.trim().toLowerCase())) invalid('unsupported_media_type');
  if (isJpeg) return parseJpeg(input); if (isWebp) return parseWebp(input); invalid('unsupported_media_type');
}

export async function readMediaBody(req: IncomingMessage): Promise<Buffer> {
  const declared = Number(req.headers['content-length'] ?? 0); if (declared && (!Number.isSafeInteger(declared) || declared > MEDIA_MAX_BYTES)) invalid('too_large');
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of req) { const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); bytes += buffer.length; if (bytes > MEDIA_MAX_BYTES) invalid('too_large'); chunks.push(buffer); }
  return Buffer.concat(chunks);
}

export function mediaRoot() { const configured = process.env.WIND_MEDIA_DIR?.trim(); if (configured) return resolve(configured); return resolve(dirname(resolve(process.env.DB_PATH?.trim() || 'wind.db')), 'media'); }
function safeFilename(hash: string, extension: string) { if (!sha256.test(hash) || !imageExt(extension)) throw new Error('invalid_media_path'); return `${hash}.${extension}`; }
export function mediaPath(hash: string, extension: string) { return resolve(mediaRoot(), safeFilename(hash, extension)); }

export function writeMediaFile(parsed: ParsedMedia): string {
  const root = mediaRoot(); mkdirSync(root, { recursive: true, mode: 0o700 }); const target = mediaPath(parsed.hash, parsed.extension); if (existsSync(target)) return target;
  const temporary = resolve(root, `.${parsed.hash}.${process.pid}.${Date.now()}.tmp`); const fd = openSync(temporary, 'wx', 0o600);
  try { writeSync(fd, parsed.bytes); fsyncSync(fd); } finally { closeSync(fd); }
  try { renameSync(temporary, target); } catch (error) { try { unlinkSync(temporary); } catch {} if (!existsSync(target)) throw error; }
  return target;
}

export async function recordMedia(db: Persistence, merchantId: number, parsed: ParsedMedia) {
  writeMediaFile(parsed); await db.run(`INSERT INTO merchant_media (merchant_id, sha256, extension, byte_length, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (merchant_id, sha256) DO NOTHING`, merchantId, parsed.hash, parsed.extension, parsed.bytes.length, Date.now());
  return { id: parsed.hash, url: `/media/${parsed.hash}.${parsed.extension}`, extension: parsed.extension, width: parsed.width, height: parsed.height };
}

export async function collectOrphanMedia(db: Persistence, now = Date.now()) {
  const root = mediaRoot(); if (!existsSync(root)) return 0; const cutoff = now - 86_400_000; let removed = 0;
  for (const name of readdirSync(root)) {
    const match = /^(?<hash>[0-9a-f]{64})\.(?<extension>jpg|webp)$/.exec(name); if (!match) continue; const file = resolve(root, name); if (statSync(file).mtimeMs > cutoff) continue;
    const row = await db.one(`SELECT 1 FROM merchant_media mm WHERE mm.sha256 = ? AND (EXISTS (SELECT 1 FROM merchants m WHERE m.id = mm.merchant_id AND m.cover LIKE mm.sha256 || '.%') OR EXISTS (SELECT 1 FROM merchant_items mi WHERE mi.photo LIKE mm.sha256 || '.%' AND mi.merchant_id = mm.merchant_id)) LIMIT 1`, match.groups!.hash);
    if (row) continue; await db.run('DELETE FROM merchant_media WHERE sha256 = ?', match.groups!.hash); try { unlinkSync(file); removed++; } catch {}
  }
  return removed;
}

export async function deleteShopMedia(db: Persistence, ownerId: number) {
  const rows = await db.all('SELECT id FROM merchants WHERE owner_user_id = ?', ownerId);
  for (const row of rows) {
    const media = await db.all('SELECT sha256, extension FROM merchant_media WHERE merchant_id = ?', row.id);
    await db.run('DELETE FROM merchant_media WHERE merchant_id = ?', row.id); await db.run('UPDATE merchant_items SET photo = NULL WHERE merchant_id = ?', row.id); await db.run('UPDATE merchants SET cover = NULL WHERE id = ?', row.id);
    for (const item of media) if (!await db.one('SELECT 1 FROM merchant_media WHERE sha256 = ?', item.sha256)) { try { unlinkSync(mediaPath(String(item.sha256), String(item.extension))); } catch {} }
  }
}

export function serveMedia(pathname: string, req: IncomingMessage, res: ServerResponse) {
  const match = /^\/media\/([0-9a-f]{64})\.(jpg|webp)$/.exec(pathname); if (!match || !['GET', 'HEAD'].includes(req.method ?? '')) return false;
  const file = mediaPath(match[1]!, match[2]!); let stat;
  try { stat = statSync(file); if (!stat.isFile()) return false; } catch { res.writeHead(404).end(); return true; }
  const etag = `"${match[1]}"`; const ifNone = String(req.headers['if-none-match'] ?? '').split(',').map(value => value.trim());
  const headers = { 'Content-Type': match[2] === 'jpg' ? 'image/jpeg' : 'image/webp', 'Content-Length': stat.size, 'Cache-Control': 'public, max-age=31536000, immutable', 'ETag': etag, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" };
  if (ifNone.includes('*') || ifNone.includes(etag)) { res.writeHead(304, headers).end(); return true; }
  res.writeHead(200, headers); if (req.method === 'HEAD') res.end(); else createReadStream(file).pipe(res); return true;
}
