import { readFileSync, statSync } from 'node:fs';
import { promisify } from 'node:util';
import { brotliCompress } from 'node:zlib';

function acceptsQuality(params: string[]) {
  if (!params.length) return true;
  if (params.length !== 1) return false;
  const quality = /^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.exec(params[0]);
  return !!quality && Number(quality[1]) > 0;
}

// A client can name an encoding to refuse it. An explicit choice takes precedence over "*".
export function acceptsEncoding(header: string | undefined, encoding: 'br' | 'gzip') {
  if (!header) return false;
  let wildcard = false;
  for (const entry of header.toLowerCase().split(',')) {
    const [name, ...params] = entry.split(';').map(part => part.trim());
    if (name !== encoding && name !== '*') continue;
    const allowed = acceptsQuality(params);
    if (name === encoding) return allowed;
    wildcard = allowed;
  }
  return wildcard;
}
// The web build never changes while this process runs: compress each file once at maximum quality, off the event loop,
// instead of per request (quality 11 on the 2.7 MB bundle took ~3.5 s of TTFB). ponytail: ~1 MB of memory for the whole build.
const brotliCache = new Map<string, Promise<Buffer>>();
export const compressed = (file: string, revision: string | number = statSync(file).mtimeMs, bytes?: Buffer) => {
  // Keyed by mtime as well: an edited file must not be served from the body cached for the previous one.
  const key = `${file}:${revision}`;
  let body = brotliCache.get(key);
  if (!body) {
    body = promisify(brotliCompress)(bytes ?? readFileSync(file));
    body.catch(() => brotliCache.delete(key));
    brotliCache.set(key, body);
    if (brotliCache.size > 64) brotliCache.delete(brotliCache.keys().next().value!);
  }
  return body;
};
