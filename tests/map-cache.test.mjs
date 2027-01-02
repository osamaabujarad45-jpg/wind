import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const root = mkdtempSync(join(tmpdir(), 'wind-map-cache-'));
process.env.DB_PATH = join(root, 'test.db');
process.env.WEB_ROOT = root;
const page = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
const path = join(root, 'map.html');
writeFileSync(path, page);
const fonts = 'vendor/wind-sans-v1';
cpSync(new URL(`../public/${fonts}`, import.meta.url), join(root, fonts), { recursive: true });
const { server, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const get = (url = '/map/v1/map.html', headers = {}) => fetch(origin + url, { headers });
try {
  const cold = await get();
  assert.equal(cold.status, 200); assert.equal(await cold.text(), page);
  assert.equal(cold.headers.get('cache-control'), 'no-cache', 'every load asks the server, so a release reaches installed apps at once');
  assert.match(cold.headers.get('content-security-policy') ?? '', /frame-ancestors 'self'/);
  assert.equal(cold.headers.get('x-frame-options'), 'SAMEORIGIN');
  const etag = cold.headers.get('etag'), modified = cold.headers.get('last-modified');
  assert.match(etag, /^W\/"[a-f0-9]{64}"$/);
  const warm = await get(undefined, { 'If-None-Match': etag });
  assert.equal(warm.status, 304); assert.equal(await warm.text(), '');
  assert.equal(warm.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(warm.headers.get('cache-control'), 'no-cache');
  const legacy = await get('/map.html');
  assert.equal(legacy.status, 200); assert.equal(await legacy.text(), page);
  assert.equal(legacy.headers.get('cache-control'), 'no-cache');
  const compressed = await get(undefined, { 'Accept-Encoding': 'br' });
  assert.equal(compressed.headers.get('content-encoding'), 'br'); assert.equal(await compressed.text(), page);
  const refused = await get(undefined, { 'Accept-Encoding': 'br;q=0, *;q=1' });
  assert.equal(refused.headers.get('content-encoding'), null, 'the explicit refusal wins over the wildcard');
  assert.equal(await refused.text(), page);
  const preferred = await get(undefined, { 'Accept-Encoding': 'gzip, BR;Q=0.9' });
  assert.equal(preferred.headers.get('content-encoding'), 'br'); assert.equal(await preferred.text(), page);
  const hero = readFileSync(new URL('../assets/welcome-hills.jpg', import.meta.url));
  for (const extension of ['jpg', 'jpeg']) {
    const asset = `welcome-hills.${extension}`;
    writeFileSync(join(root, asset), hero);
    const image = await get('/' + asset);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), hero);
  }
  for (const file of ['WindSans-SemiBold.woff2']) {
    const font = await get(`/${fonts}/${file}`, { 'Accept-Encoding': 'br' });
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.equal(font.headers.get('content-encoding'), null, 'WOFF2 is already compressed');
    assert.equal(font.headers.get('cache-control'), 'public, max-age=604800, immutable');
    assert.deepEqual(Buffer.from(await font.arrayBuffer()), readFileSync(join(root, fonts, file)));
  }
  const time = statSync(path), updated = page + '\n<!-- compatible map fix -->';
  writeFileSync(path, updated); utimesSync(path, time.atime, time.mtime);
  const changed = await get(undefined, { 'If-None-Match': etag, 'If-Modified-Since': modified, 'Accept-Encoding': 'br' });
  assert.equal(changed.status, 200, 'changed bytes take precedence over an equal timestamp');
  assert.notEqual(changed.headers.get('etag'), etag); assert.equal(await changed.text(), updated);
  const dated = await get(undefined, { 'If-Modified-Since': modified });
  assert.equal(dated.status, 200, 'a timestamp alone never confirms the map: a release or rollback can keep it');
  assert.equal(await dated.text(), updated);
  assert.equal((await get('/map/v2/map.html')).status, 404);
  console.log('Map cache: versioned and legacy delivery, validators, Brotli, frame policy and unknown versions passed');
} finally { await shutdown(); rmSync(root, { recursive: true, force: true }); }
