import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { verifyMapRelease } from '../map-release.ts';
import { acceptsEncoding, compressed } from './content-encoding.ts';

const types: Record<string, string> = {
  '.json': 'application/json', '.pbf': 'application/x-protobuf',
  '.png': 'image/png', '.txt': 'text/plain; charset=utf-8',
};

type Tile = { file: string; size: number };
type TileOptions = { webRoot: string | null; production: boolean; external?: string };

function positiveSuffix({ size }: Tile, suffix: number) {
  if (Number.isSafeInteger(suffix) && suffix > 0) return { start: Math.max(0, size - suffix), end: size - 1 };
}

function rangeFor(tile: Tile, value: string) {
  const { size } = tile;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || !size) return;
  if (!match[1]) return positiveSuffix(tile, Number(match[2]));
  const start = Number(match[1]), end = match[2] ? Number(match[2]) : size - 1;
  if (![start, end].every(Number.isSafeInteger)) return;
  if (start < size && start <= end) return { start, end: Math.min(end, size - 1) };
}

function tileFile(directory: string, name: string) {
  try {
    const root = realpathSync(directory);
    const file = realpathSync(resolve(root, name));
    const outside = relative(root, file);
    if (outside.startsWith('..') || isAbsolute(outside)) return;
    const stat = statSync(file);
    if (stat.isFile()) return { file, size: stat.size };
  } catch { return; }
}

function streamTile(req: IncomingMessage, res: ServerResponse, { file }: Tile, slice?: { start: number; end: number }) {
  if (req.method === 'HEAD') return res.end();
  createReadStream(file, slice).on('error', () => res.destroy()).pipe(res);
}

function partial(req: IncomingMessage, res: ServerResponse, tile: Tile, range: string) {
  const { size } = tile;
  const slice = rangeFor(tile, range);
  if (!slice) return res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
  res.writeHead(206, {
    'Content-Range': `bytes ${slice.start}-${slice.end}/${size}`,
    'Content-Length': slice.end - slice.start + 1,
  });
  return streamTile(req, res, tile, slice);
}

const compressible = new Set(['.json', '.pbf', '.txt']);

// Archive offsets refer to identity bytes. Only compress complete text and
// glyph responses, using the same bounded cache and negotiation as the page.
function sendTile(req: IncomingMessage, res: ServerResponse, tile: Tile) {
  const extension = extname(tile.file);
  res.setHeader('Content-Type', types[extension] ?? 'application/octet-stream');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.headers.range) return partial(req, res, tile, req.headers.range);
  if (compressible.has(extension)) {
    res.setHeader('Vary', 'Accept-Encoding');
    if (acceptsEncoding(req.headers['accept-encoding'], 'br')) {
      res.writeHead(200, { 'Content-Encoding': 'br' });
      if (req.method === 'HEAD') return res.end();
      return compressed(tile.file).then(body => res.end(body), () => res.destroy());
    }
  }
  res.writeHead(200, { 'Content-Length': tile.size });
  return streamTile(req, res, tile);
}

function sendManifest(req: IncomingMessage, res: ServerResponse, bytes: Buffer) {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': bytes.length });
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

function tileRoot({ webRoot, production, external = process.env.WIND_TILES_DIR }: TileOptions) {
  if (external) return resolve(external);
  // API-only processes (including the migration CLI) may have no web map.
  if (!webRoot) return;
  if (production && !existsSync(resolve(webRoot, 'map.html'))) return;
  return resolve(webRoot, 'tiles');
}

type TileHandler = (name: string, req: IncomingMessage, res: ServerResponse) => void;

function staticTiles(root: string, cacheControl: string): TileHandler {
  return (name, req, res) => {
    const tile = tileFile(root, name);
    if (!tile) return res.writeHead(404).end();
    res.setHeader('Cache-Control', cacheControl);
    sendTile(req, res, tile);
  };
}

export async function mapTiles(options: TileOptions): Promise<TileHandler> {
  const root = tileRoot(options);
  if (!root) return (_name, _req, res) => res.writeHead(503).end();
  if (!options.production) return staticTiles(root, 'no-cache');
  const verified = await verifyMapRelease(root);
  const serve = staticTiles(root, 'public, max-age=31536000, immutable');
  return (name, req, res) => {
    if (name === 'manifest.json') return sendManifest(req, res, verified.bytes);
    if (!verified.files.has(name)) return res.writeHead(404).end();
    serve(name, req, res);
  };
}
