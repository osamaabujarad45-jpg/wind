// Renders Wind's 3D objects (src/art.tsx) into assets/art. Needs Playwright's Chromium and an unpacked `three` package, so run it
// in the Docker sandbox: THREE_DIR=/path/to/three node scripts/art/render.mjs [--out dir] [--size 256] [--samples 72] [--scale 2] [--jobs 4] [--turn] [name ...]
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const out = resolve(option('out', join(here, '../../assets/art'))), size = Number(option('size', 256)), samples = Number(option('samples', 72)), scale = Number(option('scale', 2)), jobs = Number(option('jobs', 4));
const turn = args.includes('--turn'); if (turn) args.splice(args.indexOf('--turn'), 1); // heading sets for the map instead of single pictures
const three = process.env.THREE_DIR;
if (!three) throw new Error('Set THREE_DIR to an unpacked three package (npm pack three).');
const roots = { '/three/': three, '/art/': here };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname, root = Object.keys(roots).find(r => path.startsWith(r));
  try {
    if (!root) throw new Error('no route');
    const file = normalize(join(roots[root], path.slice(root.length)));
    if (!file.startsWith(normalize(roots[root]))) throw new Error('outside');
    res.setHeader('Content-Type', extname(file) === '.html' ? 'text/html' : 'text/javascript'); res.end(await readFile(file));
  } catch { res.statusCode = 404; res.end(); }
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const open = async () => {
  const page = await browser.newPage();
  page.on('pageerror', e => console.error('page error:', e.message)); page.on('console', m => m.type() === 'error' && console.error('console:', m.text()));
  await page.goto(`http://127.0.0.1:${server.address().port}/art/stage.html`);
  await page.waitForFunction('window.artReady', null, { timeout: 60_000 });
  return page;
};
const first = await open(), names = args.length ? args : await first.evaluate('window.artNames');
const queue = [...names], started = Date.now(); let failed = 0;
await Promise.all(Array.from({ length: Math.min(jobs, names.length) }, async (_, i) => {
  const page = i ? await open() : first;
  for (let name; (name = queue.shift());) {
    try {
      const { url } = turn ? await page.evaluate(([n, o]) => window.artTurn(n, o), [name, { size, samples }]) : await page.evaluate(([n, o]) => window.art(n, o), [name, { size, samples, scale }]);
      await writeFile(join(out, `${turn ? 'turn-' : ''}${name}.webp`), Buffer.from(url.split(',')[1], 'base64'));
    } catch (e) { failed++; console.error(`${name}: ${e.message.split('\n')[0]}`); }
  }
}));
await browser.close(); server.close();
console.log(`${names.length - failed}/${names.length} objects at ${size}px in ${((Date.now() - started) / 1000).toFixed(1)}s -> ${out}`);
process.exitCode = failed ? 1 : 0;
