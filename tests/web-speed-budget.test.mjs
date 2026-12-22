import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { checkBudget, limits, median, repeatLimit } from '../scripts/web-speed-budget.mjs';
import { usedIcons } from '../scripts/subset-web-fonts.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const reference = JSON.parse(read('docs/quality/web-speed-baseline.json'));
const candidate = structuredClone(reference);
for (const screen of ['welcome', 'home']) {
  assert.deepEqual(median(reference[screen].runs), reference[screen].median);
  for (const [key, share] of Object.entries(limits)) candidate[screen].median[key] = Math.floor(reference[screen].median[key] * share);
  candidate[screen].median.repeat = repeatLimit - 1;
}
assert.deepEqual(checkBudget(candidate, reference), []);
candidate.home.median.js++;
candidate.welcome.median.repeat++;
candidate.home.median.fonts++;
candidate.welcome.median.tappable++;
assert.equal(checkBudget(candidate, reference).length, 4);
assert.throws(() => median(reference.home.runs.slice(1)), /Missing samples/);

const subset = JSON.parse(read('assets/fonts/IoniconsSubset.json'));
for (const [key, glyph] of Object.entries(usedIcons())) {
  assert.equal(subset[key], glyph, 'Rebuild web icon subset for ' + key);
}
assert(statSync('assets/fonts/IoniconsSubset.woff2').size < 45_000);
if (existsSync('dist/index.html')) {
  const scripts = [...read('dist/index.html').matchAll(/<script [^>]*src="(\/_expo\/[^"]+\.js)"/g)].map(m => m[1]);
  assert(scripts.length, 'missing entry scripts');
  const bytes = scripts.reduce((n, path) => n + statSync('dist' + path).size, 0);
  assert(bytes <= 1_850_000, 'web entry grew to ' + bytes + ' bytes before compression');
}

const origin = 'https://wind.example';
const store = new Map([['wind-shell-v1', new Map()], ['wind-static-v2', new Map()], ['other-project', new Map()]]);
const caches = {
  async keys() { return [...store.keys()]; },
  async delete(key) { store.delete(key); },
  async open(key) {
    if (!store.has(key)) store.set(key, new Map());
    const bucket = store.get(key);
    return {
      async put(request, response) { bucket.set(request.url, response); },
      async match(request) { return bucket.get(request.url); },
    };
  },
};
let network;
const response = (body, options = {}) => ({
  status: 200, type: 'basic', redirected: false, body, headers: new Headers({ 'content-type': 'text/html' }),
  clone() { return { ...this }; }, ...options,
});

function worker(query = '') {
  const handlers = {};
  let opened;
  const self = {
    location: new URL(origin + '/sw.js' + query),
    addEventListener(name, fn) { handlers[name] = fn; },
    clients: { matchAll: async () => [], openWindow(url) { opened = url; } },
  };
  runInNewContext(read('public/sw.js'), { self, caches, Request, URL, fetch: request => network(request) });
  async function dispatch(type, fields = {}) {
    const writes = [];
    let result;
    handlers[type]({ ...fields, respondWith(value) { result = value; }, waitUntil(p) { writes.push(p); } });
    const value = await result;
    await Promise.all(writes);
    return value;
  }
  return {
    dispatch,
    get(path, options) {
      return dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: new URL(path, origin).href, ...options } });
    },
    opened: () => opened,
  };
}

const sw = worker();
network = async request => response('A:' + request.url);
await sw.dispatch('install');
await sw.dispatch('activate');
assert(store.has('other-project') && !store.has('wind-shell-v1') && !store.has('wind-static-v2'));
const offline = async () => { throw Error('offline'); };
network = offline;
for (const path of ['/', '/welcome']) assert.equal((await sw.get(path)).body, 'A:' + origin + path);
for (const path of ['/api', '/api/me', '/media', '/media/1', '/track/secret', '/receipt/2', '/map.html',
  '/map/v1/map.html', '/orders', '/welcome?token=x', '/?sw=off', 'https://other.example/']) {
  assert.equal(await sw.get(path), undefined, path + ' bypasses the worker');
}
assert.equal(await sw.get('/', { method: 'POST' }), undefined);
assert.equal(await sw.get('/', { headers: new Headers({ authorization: 'Bearer test' }) }), undefined);

// Upgrade on a slow network. Resolve the network only after all queued callbacks
// have run. A timer race would otherwise return the cached A shell here.
let release;
network = () => new Promise(resolve => { release = resolve; });
const upgrade = sw.get('/');
await new Promise(resolve => setImmediate(resolve));
release(response('B'));
assert.equal((await upgrade).body, 'B');
network = offline;
assert.equal((await sw.get('/')).body, 'B');
assert.equal((await sw.get('/welcome')).body, 'A:' + origin + '/welcome');
for (const options of [{ status: 503 }, { status: 302 }, { redirected: true }, { type: 'opaque' },
  { headers: new Headers({ 'content-type': 'text/html', 'cache-control': 'private, no-store' }) },
  { headers: new Headers({ 'content-type': 'application/json' }) }]) {
  network = async () => response('bad', options);
  assert.equal((await sw.get('/')).body, 'bad');
  network = offline;
  assert.equal((await sw.get('/')).body, 'B');
}
network = async () => response('A');
assert.equal((await sw.get('/')).body, 'A');
network = offline;
assert.equal((await sw.get('/')).body, 'A', 'rollback replaces cached B');
await sw.dispatch('notificationclick', { notification: { close() {}, data: { url: '/order/17' } } });
assert.equal(sw.opened(), origin + '/order/17');
// Installing also stores the scripts of the page: those it carries, and those its Link header names. Nothing else.
{
  const hash = '0123456789abcdef0123456789abcdef', file = name => `/_expo/static/js/web/${name}-${hash}.js`;
  const asked = [];
  network = async request => {
    const path = new URL(request.url).pathname; asked.push(path);
    if (path.endsWith('.js')) return response('script', { headers: new Headers({ 'content-type': 'application/javascript' }) });
    return response('page', { text: async () => `<script src="${file('index')}" defer></script><script src="/other.js"></script>`,
      headers: new Headers({ 'content-type': 'text/html', link: `<${file('_layout')}>; rel=preload; as=script, <https://other.example${file('x')}>; rel=preload; as=script` }) });
  };
  await sw.dispatch('install');
  assert.deepEqual([...new Set(asked)].sort(), ['/', file('_layout'), file('index'), '/welcome'].sort());
  network = offline;
  assert.equal((await sw.get(file('_layout'), { mode: 'no-cors', destination: 'script' })).body, 'script');
}
const off = worker('?off');
await off.dispatch('activate');
assert.equal(await off.get('/'), undefined);
assert.deepEqual([...store.keys()], ['other-project']);
console.log('Web budget, font subset, worker isolation, upgrade, rollback, push navigation and kill switch passed');
