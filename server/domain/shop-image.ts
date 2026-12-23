import { createHash } from 'node:crypto';

export const MEDIA_MAX_BYTES = 700 * 1024;
export const MEDIA_MIN_SIDE = 64;
export const MEDIA_MAX_SIDE = 2048;
export type ParsedMedia = { bytes: Buffer; extension: 'jpg' | 'webp'; width: number; height: number; hash: string };

export class MediaError extends Error {
  readonly status: number;
  constructor(code = 'invalid_image', status = 400) { super(code); this.status = status; }
}

function check(ok: unknown, code = 'invalid_image'): asserts ok {
  if (!ok) throw new MediaError(code);
}

function dimensions(width: number, height: number) {
  check(width >= MEDIA_MIN_SIDE && height >= MEDIA_MIN_SIDE && width <= MEDIA_MAX_SIDE && height <= MEDIA_MAX_SIDE, 'image_dimensions');
}

function parsed(bytes: Buffer, extension: ParsedMedia['extension'], width: number, height: number): ParsedMedia {
  return { bytes, extension, width, height, hash: createHash('sha256').update(bytes).digest('hex') };
}

// JPEG interchange format. Only Huffman-coded 8-bit sequential and progressive photos.
// Phones and the web canvas re-render upright pixels before upload. Drop all APP and
// comment segments (including thumbnails and location tags), even between scans.
function parseJpeg(input: Buffer) {
  const kept = [input.subarray(0, 2)];
  const components = new Map<number, number>();
  const quant = new Set<number>(), huffman = new Set<number>(), scanned = new Set<number>();
  let offset = 2, width = 0, height = 0, progressive = false, restart = 0, scans = 0;
  while (offset < input.length) {
    check(input[offset] === 0xff);
    while (input[offset] === 0xff) offset++;
    check(offset < input.length);
    const marker = input[offset++], start = offset - 2;
    if (marker === 0xd9) {
      check(offset === input.length && scans && scanned.size === components.size);
      kept.push(input.subarray(start));
      return parsed(Buffer.concat(kept), 'jpg', width, height);
    }
    check(offset + 2 <= input.length);
    const length = input.readUInt16BE(offset);
    check(length >= 2 && offset + length <= input.length);
    const data = input.subarray(offset + 2, offset + length);
    offset += length;
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) continue;

    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      check(!width && data.length >= 6 && data[0] === 8);
      height = data.readUInt16BE(1);
      width = data.readUInt16BE(3);
      dimensions(width, height);
      progressive = marker === 0xc2;
      check([1, 3, 4].includes(data[5]) && data.length === 6 + 3 * data[5]);
      let blocks = 0;
      for (let i = 6; i < data.length; i += 3) {
        const x = data[i + 1] >> 4, y = data[i + 1] & 15;
        check(x && y && x <= 4 && y <= 4 && !components.has(data[i]) && data[i + 2] <= 3);
        blocks += x * y;
        components.set(data[i], data[i + 2]);
      }
      check(blocks <= 10);
    } else if (marker === 0xdb) {
      check(data.length);
      for (let i = 0; i < data.length;) {
        const table = data[i++], precision = table >> 4;
        check(precision <= 1 && (table & 15) <= 3);
        quant.add(table & 15);
        const step = precision + 1;
        check(i + 64 * step <= data.length);
        for (let n = 0; n < 64; n++, i += step) check(data.readUIntBE(i, step));
      }
    } else if (marker === 0xc4) {
      check(data.length);
      for (let i = 0; i < data.length;) {
        check(i + 17 <= data.length);
        const table = data[i++];
        check(!(table & ~0x13));
        let symbols = 0, free = 1;
        for (let j = 0; j < 16; j++) {
          symbols += data[i];
          free = free * 2 - data[i++];
          check(free > 0);
        }
        check(symbols && symbols <= 256 && i + symbols <= data.length);
        huffman.add(table);
        i += symbols;
      }
    } else if (marker === 0xdd) {
      check(data.length === 2);
      restart = data.readUInt16BE();
    } else if (marker === 0xda) {
      const count = data[0];
      check(++scans <= 256 && count > 0 && count <= components.size && data.length === 4 + 2 * count);
      const first = data[data.length - 3], last = data[data.length - 2], approx = data[data.length - 1];
      const high = approx >> 4, low = approx & 15;
      if (!progressive) check(first === 0 && last === 63 && !approx);
      else check(first <= last && last <= 63 && (first ? count === 1 : !last) && low <= 13 && (!high || high === low + 1));
      const ids = new Set<number>();
      for (let i = 1; i <= count * 2; i += 2) {
        const id = data[i], selectors = data[i + 1];
        check(!ids.has(id) && quant.has(components.get(id) ?? -1));
        ids.add(id);
        if (!first && !high) {
          check(!scanned.has(id) && huffman.has(selectors >> 4));
          scanned.add(id);
        } else check(scanned.has(id));
        if (last) check(huffman.has(0x10 | (selectors & 15)));
      }
      // Stuffed FF00 bytes and restart markers belong to entropy data. Leave
      // the next real marker to the outer loop, including a following SOS.
      let segment = offset, nextRestart = 0;
      while (offset < input.length) {
        if (input[offset] !== 0xff) { offset++; continue; }
        const at = offset;
        while (input[offset] === 0xff) offset++;
        check(offset < input.length);
        const next = input[offset];
        if (!next) { check(offset === at + 1); offset++; continue; }
        check(at > segment);
        if (next < 0xd0 || next > 0xd7) { offset = at; break; }
        check(restart && next === 0xd0 + nextRestart);
        nextRestart = (nextRestart + 1) % 8;
        segment = ++offset;
      }
    } else throw new MediaError();
    kept.push(input.subarray(start, offset));
  }
  throw new MediaError();
}

// RIFF lengths exclude padding. The only permitted extra chunks describe a
// single still image. Never trust VP8X canvas dimensions in lieu of a frame.
function parseWebp(input: Buffer) {
  check(input.toString('latin1', 0, 4) === 'RIFF' && input.toString('latin1', 8, 12) === 'WEBP'
    && input.readUInt32LE(4) === input.length - 8);
  let canvas: Buffer | undefined, alpha: Buffer | undefined, frame: Buffer | undefined;
  let width = 0, height = 0, flags = 0;
  const seen = new Set<string>();
  for (let at = 12; at < input.length;) {
    check(at + 8 <= input.length);
    const type = input.toString('latin1', at, at + 4), length = input.readUInt32LE(at + 4);
    const end = at + 8 + length, padded = end + (length & 1);
    check(length && padded <= input.length && (end === padded || input[end] === 0) && !seen.has(type));
    seen.add(type);
    const data = input.subarray(at + 8, end), chunk = input.subarray(at, padded);
    if (type === 'VP8X') {
      check(at === 12 && length === 10 && !(data[0] & 0xc3) && !data.readUIntLE(1, 3));
      canvas = Buffer.from(chunk);
      dimensions(1 + data.readUIntLE(4, 3), 1 + data.readUIntLE(7, 3));
    } else if (type === 'ICCP') {
      check(canvas && !frame && !alpha);
      flags |= 0x20;
    } else if (type === 'EXIF' || type === 'XMP ') {
      check(canvas && frame);
      flags |= type === 'EXIF' ? 8 : 4;
    } else if (type === 'ALPH') {
      check(canvas && !frame && length > 1 && !(data[0] & 0xc2) && (data[0] & 0x30) <= 0x10);
      alpha = chunk;
      flags |= 0x10;
    } else if (type === 'VP8 ') {
      check(!frame && length > 10 && data.readUIntLE(3, 3) === 0x2a019d);
      const tag = data.readUIntLE(0, 3), first = tag >>> 5;
      check(!(tag & 9) && (tag & 16) && first > 0 && first + 10 < length);
      width = data.readUInt16LE(6);
      height = data.readUInt16LE(8);
      if (alpha && !(alpha[8] & 1)) check(alpha.length - 8 === 1 + width * height + ((1 + width * height) & 1)
        && alpha.readUInt32LE(4) === 1 + width * height);
      frame = chunk;
    } else if (type === 'VP8L') {
      check(!frame && !alpha && length > 5 && data[0] === 0x2f && !(data[4] & 0xe0));
      const bits = data.readUInt32LE(1);
      width = 1 + (bits & 0x3fff);
      height = 1 + ((bits >>> 14) & 0x3fff);
      if (bits & 0x10000000) flags |= 0x10;
      frame = chunk;
    } else throw new MediaError();
    at = padded;
  }
  check(frame);
  dimensions(width, height);
  if (canvas) {
    check(canvas[8] === flags && width === 1 + canvas.readUIntLE(12, 3) && height === 1 + canvas.readUIntLE(15, 3));
    canvas[8] &= 0x10;
  }
  const bytes = Buffer.concat([input.subarray(0, 12), ...(canvas ? [canvas] : []), ...(alpha ? [alpha] : []), frame]);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  return parsed(bytes, 'webp', width, height);
}

export function parseMedia(input: Buffer, contentType?: string): ParsedMedia {
  if (input.length > MEDIA_MAX_BYTES) throw new MediaError('too_large', 413);
  check(input.length >= 12);
  const jpeg = input.readUInt16BE() === 0xffd8;
  if (contentType !== undefined && contentType.split(';')[0].trim().toLowerCase() !== (jpeg ? 'image/jpeg' : 'image/webp'))
    throw new MediaError('unsupported_media_type', 415);
  return jpeg ? parseJpeg(input) : parseWebp(input);
}
