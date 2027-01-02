import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { ApiError, parseRetryAfterMs, request } from '../src/api-client.ts';
import * as marketPack from '../src/market-pack.ts';
import * as paymentRails from '../src/payment-rails.ts';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');
const compile = rel => ts.transpileModule(read(rel), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;

test('public/index.html provides iPhone Safari PWA theme colors, 100dvh, safe-area vars and touch polish', () => {
  const html = read('../public/index.html');
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"\s*\/>/);
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)" content="#F5F6F8"\s*\/>/);
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content="#0C0E12"\s*\/>/);
  assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="\/icons\/apple-touch-icon\.png\?v=mark6"\s*\/>/);
  assert.match(html, /--sat:\s*env\(safe-area-inset-top,\s*0px\)/);
  assert.match(html, /--sab:\s*env\(safe-area-inset-bottom,\s*0px\)/);
  assert.match(html, /--sal:\s*env\(safe-area-inset-left,\s*0px\)/);
  assert.match(html, /--sar:\s*env\(safe-area-inset-right,\s*0px\)/);
  assert.match(html, /@supports\s*\(height:\s*100dvh\)\s*\{\s*html,\s*body,\s*#root\s*\{\s*min-height:\s*100dvh;\s*\}\s*\}/);
  assert.doesNotMatch(html, /min-height:\s*100vh/, 'unconditional 100vh overflows pre-108 Android Chrome viewports and clips bottom footers');
  assert.match(html, /overscroll-behavior-y:\s*none;/);
  assert.match(html, /-webkit-tap-highlight-color:\s*transparent;/);
});

test('public/install.html and install.css provide bilingual AR+EN iPhone Safari and iOS 16.4+ Web Push guidance', () => {
  const html = read('../public/install.html');
  const css = read('../public/install.css');
  assert.match(html, /<script src="\/install\.js\?v=wind6b" defer>/);
  assert.equal((html.match(/id="how-to-use"[\s\S]*?<\/section>/) || [''])[0].match(/<li>/g)?.length, 4);
  assert.match(html, /id="steps"/);
  assert.match(html, /id="ios-updates"/);
  assert.match(html, /<link rel="stylesheet" href="\/install\.css\?v=wind6">/);
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)" content="#F5F6F8">/);
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content="#0C0E12">/);
  const iphoneSection = html.slice(html.indexOf('<section id="iphone"'), html.indexOf('</section>', html.indexOf('<section id="iphone"')));
  assert.match(iphoneSection, /id="ios-push-guide"/);
  assert.match(iphoneSection, /iOS 16\.4/);
  assert.match(iphoneSection, /data-ar="[^"]*الشاشة الرئيسية[^"]*الإشعارات[^"]*المتصفح[^"]*"/);
  assert.match(iphoneSection, /data-en="[^"]*Install from Safari[^"]*Home Screen[^"]*Sign in[^"]*Enable notifications[^"]*Browser tab notifications are unavailable until opened from the Home Screen[^"]*"/);
  assert.match(css, /\.push-guide\s*\{/);
  assert.match(css, /min-height:\s*100dvh;/);
  assert.match(css, /overscroll-behavior-y:\s*none;/);
  assert.match(css, /@media\s*\(prefers-color-scheme:\s*dark\)/);
  assert.match(css, /--paper:#0C0E12/);
});

async function expectCachedAssets(dispatchFetch, fetchCalls, assetResponse) {
  for (const [path, type] of [
    ['vendor/maplibre-6.12.0/maplibre-gl.js', 'application/javascript'],
    ['vendor/pmtiles-4.5.0/pmtiles.mjs', 'text/javascript'],
    ['_expo/static/js/web/entry-1234567890abcdef1234567890abcdef.js', 'application/javascript'],
    ['tiles/fonts/Noto%20Sans%20Regular/65024-65279.pbf', 'application/x-protobuf'],
    ['tiles/fonts/Noto%20Sans%20Bold/65024-65279.pbf', 'application/octet-stream'],
    ['tiles/sprites/ofm_f384@2x.png', 'image/png'],
    ['tiles/style-night-123456789abc.json', 'application/json; charset=utf-8'],
  ]) {
    const url = 'https://wind.example/' + path;
    const before = fetchCalls.length;
    assetResponse(url, type);
    const first = await dispatchFetch({ method: 'GET', url, mode: 'cors', destination: 'script' });
    assert.equal(first.body, `asset:${url}`);
    assert.equal(fetchCalls.length, before + 1, `cold fetch for ${url}`);
    const second = await dispatchFetch({ method: 'GET', url, mode: 'cors', destination: 'script' });
    assert.equal(second.body, `asset:${url}`);
    assert.equal(fetchCalls.length, before + 1, `warm hit serves ${url} from cache without network`);
  }
}

function loadTileMimeCheck() {
  const swSource = read('../public/sw.js');
  const start = swSource.indexOf('const TILE_CONTENT_TYPES =');
  const end = swSource.indexOf('const isStaticContentType =', start);
  assert.ok(start >= 0 && end > start, 'tile MIME allowlist exists in public/sw.js');
  return runInNewContext(`${swSource.slice(start, end)}; isTileContentType`, {});
}

async function expectRejectedTileMimes(dispatchFetch, store, state, makeResponse) {
  for (const [label, path, type] of [
    ['jsonp-on-json', 'tiles/style-day-111111111111.json', 'application/jsonp'],
    ['octet-on-json', 'tiles/style-day-222222222222.json', 'application/octet-stream'],
    ['html-on-json', 'tiles/style-day-333333333333.json', 'text/html; charset=utf-8'],
    ['pngfoo-on-png', 'tiles/sprites/ofm_f384.png', 'image/pngfoo'],
    ['octet-on-png', 'tiles/sprites/ofm_f384@2x.png', 'application/octet-stream'],
    ['pbf-evil', 'tiles/fonts/Noto%20Sans%20Regular/0-255.pbf', 'application/x-protobuf-evil'],
    ['html-on-pbf', 'tiles/fonts/Noto%20Sans%20Regular/256-511.pbf', 'text/html'],
  ]) {
    const url = 'https://wind.example/' + path;
    state.nextResponse = makeResponse(`bad:${label}`, type);
    await dispatchFetch({ method: 'GET', url, mode: 'cors', destination: '' });
    assert.equal(store.get('wind-static-v4').has(url), false, `${label} must never be cached`);
  }
  const isTileContentType = loadTileMimeCheck();
  for (const [type, path, expected] of [
    ['image/webp', '/tiles/sprites/sample.webp', true],
    ['image/png', '/tiles/sprites/sample.webp', false],
    ['application/octet-stream', '/tiles/sprites/sample.webp', false],
    ['text/plain; charset=utf-8', '/tiles/NOTICE.txt', true],
    ['text/html', '/tiles/NOTICE.txt', false],
    ['application/octet-stream', '/tiles/NOTICE.txt', false],
    ['application/octet-stream', '/tiles/unknown.bin', false],
    ['application/octet-stream', '/tiles/noext', false],
    ['application/json', '/tiles/foo.constructor', false],
  ]) {
    assert.equal(isTileContentType(type, path), expected, `MIME check ${type} for ${path}`);
  }
}

function createSwTestEnv() {
  const swSource = read('../public/sw.js');
  const listeners = new Map();
  const store = new Map([
    ['wind-static-v0', new Map([['old', 'stale']])],
    ['wind-shell-v0', new Map([['old-shell', 'stale']])],
    ['wind-static-v4', new Map()],
    ['wind-shell-v3', new Map()],
    ['wind-push-click-v1', new Map([['https://wind.example/__wind_pending_click__', 'kept']])],
  ]);
  const state = { claimed: false, fetchCalls: [], nextResponse: null, fetchHandler: null };
  const makeResponse = (body, contentType = 'application/javascript', ok = true, type = 'basic', status = ok ? 200 : 500, extraHeaders = {}) => ({
    body, ok, type, status, redirected: false,
    headers: {
      has: name => name.toLowerCase() === 'content-type' || Object.prototype.hasOwnProperty.call(extraHeaders, name.toLowerCase()),
      get: name => (name.toLowerCase() === 'content-type' ? contentType : extraHeaders[name.toLowerCase()] ?? null),
    },
    clone() { return makeResponse(body, contentType, ok, type, status, extraHeaders); },
    async text() { return body; },
  });
  state.nextResponse = makeResponse('console.log(1)');
  state.fetchHandler = async req => { state.fetchCalls.push(req.url); return state.nextResponse; };
  const cachesApi = {
    async keys() { return [...store.keys()]; },
    async delete(key) { return store.delete(key); },
    async open(name) {
      if (!store.has(name)) store.set(name, new Map());
      const bucket = store.get(name);
      return {
        async keys() { return [...bucket.keys()].map(url => ({ url })); },
        async match(req) { return bucket.get(req.url); },
        async put(req, res) { bucket.set(req.url, res); },
        async delete(req) { return bucket.delete(typeof req === 'string' ? req : req.url); },
      };
    },
  };
  const self = {
    location: { origin: 'https://wind.example', href: 'https://wind.example/sw.js' },
    clients: { async claim() { state.claimed = true; }, async matchAll() { return []; }, async openWindow() {} },
    registration: { async showNotification() {} },
    addEventListener(name, fn) { listeners.set(name, fn); },
  };
  runInNewContext(swSource, {
    self, URL, Request: class Request { constructor(url) { this.url = String(url); } },
    caches: cachesApi, fetch: async req => state.fetchHandler(req),
  });
  const dispatchWait = async (name, event = {}) => {
    const waits = [];
    listeners.get(name)({ ...event, waitUntil: p => waits.push(p) });
    await Promise.all(waits);
  };
  const dispatchFetch = req => {
    let responded = null;
    listeners.get('fetch')({ request: req, waitUntil() {}, respondWith: p => { responded = p; } });
    return responded;
  };
  return { store, state, makeResponse, dispatchWait, dispatchFetch };
}

test('public/sw.js caches immutable assets, bypasses private paths/manifest/sw.js, and cleans old caches on activate', async () => {
  const { store, state, makeResponse, dispatchWait, dispatchFetch } = createSwTestEnv();
  await dispatchWait('activate');
  assert.equal(state.claimed, false);
  assert.equal(store.has('wind-static-v0'), false, 'old cache is deleted on activate');
  assert.equal(store.has('wind-static-v4'), true, 'active static cache is retained');

  for (const req of [
    { method: 'GET', url: 'https://wind.example/track/private', mode: 'navigate', destination: 'document' },
    { method: 'GET', url: 'https://wind.example/index.html', mode: 'cors', destination: 'document' },
    { method: 'GET', url: 'https://wind.example/install.html', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://wind.example/map/v1/map.html', mode: 'cors', destination: 'iframe' },
    { method: 'GET', url: 'https://wind.example/manifest.webmanifest', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://wind.example/sw.js', mode: 'cors', destination: 'script' },
    { method: 'GET', url: 'https://wind.example/api/orders', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://wind.example/api/me', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://wind.example/tiles/manifest.json', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://wind.example/tiles/west-bank-1234.pmtiles', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://wind.example/tiles/fonts/Noto%20Sans%20Bold/0-255.pbf', headers: new Headers({ Range: 'bytes=0-1' }) },
    { method: 'POST', url: 'https://wind.example/_expo/static/js/web/app.js', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://other.example/vendor/maplibre-6.12.0/maplibre-gl.js', mode: 'cors', destination: 'script' },
  ]) {
    assert.equal(dispatchFetch(req), null, `must bypass ${req.method} ${req.url}`);
  }

  await expectCachedAssets(dispatchFetch, state.fetchCalls, (url, type) => {
    state.nextResponse = makeResponse(`asset:${url}`, type);
  });
  await expectRejectedTileMimes(dispatchFetch, store, state, makeResponse);

  state.nextResponse = makeResponse('<!doctype html>404', 'text/html; charset=utf-8');
  const htmlFallbackUrl = 'https://wind.example/_expo/static/js/web/missing-1234567890abcdef1234567890abcdef.js';
  await dispatchFetch({ method: 'GET', url: htmlFallbackUrl, mode: 'cors', destination: 'script' });
  assert.equal(store.get('wind-static-v4').has(htmlFallbackUrl), false, 'HTML response must never be stored in cache');
  for (const [label, res] of [
    ['opaque', makeResponse('x', 'application/javascript', true, 'opaque', 200)],
    ['non-ok', makeResponse('err', 'application/javascript', false, 'basic', 500)],
    ['partial-206', makeResponse('part', 'application/javascript', true, 'basic', 206)],
  ]) {
    state.nextResponse = res;
    const url = `https://wind.example/_expo/static/js/web/reject-${label}-1234567890abcdef1234567890abcdef.js`;
    const handled = dispatchFetch({ method: 'GET', url, mode: 'cors', destination: 'script' });
    assert.notEqual(handled, null, `${label} URL must enter SW handler`);
    await handled;
    assert.equal(store.get('wind-static-v4').has(url), false, `${label} response must never be stored in cache`);
  }

  const deferredEntry = 'https://wind.example/_expo/static/js/web/index-0123456789abcdef0123456789abcdef.js';
  const singleQuotedChunk = 'https://wind.example/_expo/static/js/web/chunk-abcdef0123456789abcdef0123456789.js';
  const crossOrigin = 'https://evil.example/_expo/static/js/web/index-fedcba9876543210fedcba9876543210.js';
  const preloadedTileAr = 'https://wind.example/tiles/style-ar-abcdef0123456789.json';
  const preloadedTileDay = 'https://wind.example/tiles/style-day-abcdef0123456789.json';
  state.fetchCalls.length = 0;
  state.fetchHandler = async req => {
    state.fetchCalls.push(req.url);
    if (req.url === 'https://wind.example/' || req.url === 'https://wind.example/welcome') {
      return makeResponse([
        '<script defer src="/_expo/static/js/web/index-0123456789abcdef0123456789abcdef.js"></script>',
        '<script src=\'/_expo/static/js/web/chunk-abcdef0123456789abcdef0123456789.js\' async></script>',
        '<script defer src="/_expo/static/js/web/not-hashed.js"></script>',
        `<script defer src="${crossOrigin}"></script>`,
      ].join(''), 'text/html; charset=utf-8', true, 'basic', 200, {
        link: '</tiles/style-ar-abcdef0123456789.json>; rel=preload, </tiles/style-day-abcdef0123456789.json>; rel=preload',
      });
    }
    return makeResponse(`script:${req.url}`, 'application/javascript');
  };
  await dispatchWait('install');
  assert.equal(store.get('wind-static-v4').has(deferredEntry), true, 'deferred index script is pre-cached');
  assert.equal(store.get('wind-static-v4').has(singleQuotedChunk), true, 'single-quoted async immutable script is pre-cached');
  assert.equal(store.get('wind-static-v4').has('https://wind.example/_expo/static/js/web/not-hashed.js'), false, 'non-immutable script is skipped');
  assert.equal(store.get('wind-static-v4').has(crossOrigin), false, 'cross-origin script is skipped');
  assert.equal(state.fetchCalls.includes(preloadedTileAr), false, 'preloaded /tiles/style-ar-*.json is never fetched during install');
  assert.equal(store.get('wind-static-v4').has(preloadedTileAr), false, 'preloaded /tiles/style-ar-*.json is never stored during install');
  assert.equal(state.fetchCalls.includes(preloadedTileDay), false, 'preloaded /tiles/style-day-*.json is never fetched during install');
  assert.equal(store.get('wind-static-v4').has(preloadedTileDay), false, 'preloaded /tiles/style-day-*.json is never stored during install');
});

test('public/sw.js preserves push-click cache, rejects Set-Cookie/query/auth responses, and isolates shell cache on sign-out', async () => {
  const { store, state, makeResponse, dispatchWait, dispatchFetch } = createSwTestEnv();
  await dispatchWait('activate');
  assert.equal(store.has('wind-shell-v0'), false, 'old shell cache is deleted on activate');
  assert.equal(store.has('wind-shell-v3'), true, 'active shell cache is retained');
  assert.equal(store.has('wind-push-click-v1'), true, 'push-click cache is preserved on activate');

  for (const req of [
    { method: 'GET', url: 'https://wind.example/api/orders/', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://wind.example/api/orders?x=1', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://wind.example/api/orders?', mode: 'cors', destination: '' },
    { method: 'GET', url: 'https://wind.example/?', mode: 'navigate', destination: 'document' },
    { method: 'GET', url: 'https://wind.example/?token=secret', mode: 'navigate', destination: 'document' },
    { method: 'GET', url: 'https://wind.example/', mode: 'navigate', destination: 'document', headers: { has: k => k.toLowerCase() === 'authorization' } },
    { method: 'GET', url: 'https://wind.example/order/42', mode: 'navigate', destination: 'document' },
  ]) {
    assert.equal(dispatchFetch(req), null, `must bypass ${req.url}`);
  }

  state.nextResponse = makeResponse('<html>private</html>', 'text/html; charset=utf-8', true, 'basic', 200, { 'set-cookie': 'sid=1' });
  await dispatchFetch({ method: 'GET', url: 'https://wind.example/', mode: 'navigate', destination: 'document' });
  assert.equal(store.get('wind-shell-v3').has('https://wind.example/'), false, 'Set-Cookie HTML response must never be cached');
  state.nextResponse = makeResponse('<html>public</html>', 'TEXT/HTML; charset=utf-8', true, 'basic', 200);
  const publicDoc = await dispatchFetch({ method: 'GET', url: 'https://wind.example/', mode: 'navigate', destination: 'document' });
  assert.equal(publicDoc.body, '<html>public</html>');
  assert.equal(store.get('wind-shell-v3').has('https://wind.example/'), true, 'public HTML shell is cached case-insensitively');
  state.fetchHandler = async () => makeResponse('<html>503</html>', 'text/html', false, 'basic', 503);
  const serverErr = await dispatchFetch({ method: 'GET', url: 'https://wind.example/', mode: 'navigate', destination: 'document' });
  assert.equal(serverErr.status, 503, 'HTTP 503 must never be masked by cached shell');
  state.fetchHandler = async () => { throw new Error('offline'); };
  const offlineDoc = await dispatchFetch({ method: 'GET', url: 'https://wind.example/', mode: 'navigate', destination: 'document' });
  assert.equal(offlineDoc.body, '<html>public</html>', 'offline navigation falls back to cached public shell');

  store.get('wind-shell-v3').set('https://wind.example/order/42', makeResponse('private', 'text/html'));
  await dispatchWait('message', { source: { id: 'cold-tab' }, data: { type: 'wind:session', userId: null } });
  assert.equal(store.get('wind-shell-v3').has('https://wind.example/order/42'), false, 'cold-start null sweeps unexpected non-public shell key');
  assert.equal(store.get('wind-shell-v3').has('https://wind.example/'), true, 'cold-start null keeps public root shell');
  assert.equal(store.has('wind-push-click-v1'), true, 'cold-start null preserves push-click cache');

  await dispatchWait('message', { source: { id: 'tab-1' }, data: { type: 'wind:session', userId: 101 } });
  await dispatchWait('message', { source: { id: 'tab-1' }, data: { type: 'wind:session', userId: null } });
  assert.equal(store.has('wind-shell-v3'), false, 'sign-out transition clears shell cache');
  assert.equal(store.has('wind-static-v4'), true, 'sign-out retains immutable public assets cache');
  assert.equal(store.has('wind-push-click-v1'), true, 'sign-out preserves push-click cache');
});

test('public/sw.js evicts legacy Set-Cookie shell entries on cold start/offline read and rejects encoded traversal', async () => {
  const { store, state, makeResponse, dispatchWait, dispatchFetch } = createSwTestEnv();
  const rootUrl = 'https://wind.example/';
  const welcomeUrl = 'https://wind.example/welcome';
  const traversalPath = '/_expo/static/js/%2e%2e/%2e%2e/%2e%2e/private-0123456789abcdef0123456789abcdef.js';
  state.fetchHandler = async req => {
    state.fetchCalls.push(req.url);
    if (req.url === rootUrl || req.url === welcomeUrl) {
      return makeResponse(`<script defer src="${traversalPath}"></script>`, 'text/html; charset=utf-8');
    }
    return makeResponse('should-not-fetch', 'application/javascript');
  };
  await dispatchWait('install');
  assert.equal(state.fetchCalls.some(url => url.includes('private-0123456789abcdef0123456789abcdef')), false, 'encoded %2e%2e traversal is never fetched');

  store.get('wind-shell-v3').set(rootUrl, makeResponse('<html>legacy-cookie</html>', 'text/html; charset=utf-8', true, 'basic', 200, { 'set-cookie': 'sid=legacy' }));
  state.fetchHandler = async () => { throw new Error('offline'); };
  await assert.rejects(() => dispatchFetch({ method: 'GET', url: rootUrl, mode: 'navigate', destination: 'document' }), /offline/);
  assert.equal(store.get('wind-shell-v3').has(rootUrl), false, 'offline read deletes legacy Set-Cookie shell instead of serving it');

  store.get('wind-shell-v3').set(rootUrl, makeResponse('<html>empty-cookie</html>', 'text/html; charset=utf-8', true, 'basic', 200, { 'set-cookie': '' }));
  store.get('wind-shell-v3').set(welcomeUrl, makeResponse('<html>private</html>', 'text/html; charset=utf-8', true, 'basic', 200, { 'cache-control': 'private' }));
  await dispatchWait('message', { source: { id: 'cold-tab' }, data: { type: 'wind:session', userId: null } });
  assert.equal(store.get('wind-shell-v3').has(rootUrl), false, 'cold-start null evicts empty Set-Cookie root shell');
  assert.equal(store.get('wind-shell-v3').has(welcomeUrl), false, 'cold-start null evicts private welcome shell');

  const poisonedAsset = 'https://wind.example/_expo/static/js/web/poison-1234567890abcdef1234567890abcdef.js';
  store.get('wind-static-v4').set(poisonedAsset, makeResponse('bad()', 'application/javascript', true, 'basic', 200, { 'set-cookie': '' }));
  state.fetchHandler = async () => makeResponse('clean()', 'application/javascript');
  const refreshed = await dispatchFetch({ method: 'GET', url: poisonedAsset, mode: 'cors', destination: 'script' });
  assert.equal(refreshed.body, 'clean()', 'poisoned static asset is deleted and refetched instead of served');
});

test('src/release-reload.ts prevents offline and cooldown reload loops and blocks reload on revoked/deep-link routes', () => {
  const source = read('../src/release-reload.ts');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const sessionStore = new Map();
  let reloads = 0;
  const doc = { visibilityState: 'visible', activeElement: null, querySelectorAll: () => [], querySelector: () => null };
  const win = {
    location: { pathname: '/', origin: 'https://wind.example', reload() { reloads += 1; } },
    sessionStorage: { getItem: k => sessionStore.get(k) ?? null, setItem: (k, v) => sessionStore.set(k, v) },
  };
  const nav = { onLine: false };
  const sandbox = {
    exports: {},
    module: { exports: {} },
    document: doc,
    window: win,
    navigator: nav,
    URL,
    Date,
    require: name => {
      assert.equal(name, './web-storage.ts');
      return { webGet: (get, key) => get().getItem(key) };
    },
  };
  runInNewContext(compiled, sandbox);
  const { reloadForRelease, releaseReloadSafe } = sandbox.exports;
  const asyncErr = Object.assign(new Error('chunk missing'), { name: 'AsyncRequireError' });
  const targetA = '/_expo/static/js/web/index-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.js';

  assert.equal(reloadForRelease(asyncErr), false, 'offline client never loops reload on AsyncRequireError');
  assert.equal(releaseReloadSafe(targetA, false, 100_000), false, 'offline client never triggers release reload');
  assert.equal(reloads, 0);

  nav.onLine = true;
  win.location.pathname = `/track/${'a'.repeat(64)}`;
  assert.equal(releaseReloadSafe(targetA, false, 100_000), false, 'revoked/public track deep link never auto-reloads');
  assert.equal(reloads, 0);

  win.location.pathname = '/';
  assert.equal(releaseReloadSafe(targetA, false, 100_000), true, 'safe online root reloads once for new release');
  assert.equal(releaseReloadSafe(targetA, false, 100_500), false, 'cooldown blocks immediate repeat reload');
  assert.equal(releaseReloadSafe(targetA, false, 200_000), false, 'same target never reloads twice');
  assert.equal(reloads, 1);
});

test('sqlite-schema.ts adds composite customer/driver order indexes with user_version=3 and EXPLAIN QUERY PLAN uses them', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeSqlite(db);
    assert.equal(Number(db.prepare('PRAGMA user_version').get().user_version), 3);

    const indexes = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'orders'").all();
    const byName = new Map(indexes.map(row => [row.name, row.sql]));
    assert.equal(byName.get('idx_orders_customer_status_id'), 'CREATE INDEX idx_orders_customer_status_id ON orders(customer_id, status, id DESC)');
    assert.equal(byName.get('idx_orders_driver_status_id'), 'CREATE INDEX idx_orders_driver_status_id ON orders(driver_id, status, id DESC)');
    assert.equal(byName.get('idx_orders_status_completed'), 'CREATE INDEX idx_orders_status_completed ON orders(status, completed_at, commission)');

    const now = Date.now();
    db.prepare("INSERT INTO users(id, phone, name, password, role, status, created_at) VALUES (1, '0599000001', 'Customer', 'pw', 'customer', 'active', ?)").run(now);
    db.prepare("INSERT INTO users(id, phone, name, password, role, status, vehicle, created_at) VALUES (2, '0599000002', 'Captain', 'pw', 'driver', 'active', 'car', ?)").run(now);
    const insertOrder = db.prepare(`INSERT INTO orders(customer_id, driver_id, service, shared, pickup_city, dropoff_city,
      pickup_note, dropoff_note, contact, detail, option, loading_help, price, status, created_at, updated_at)
      VALUES (?, ?, 'parcel', 0, 'ramallah', 'nablus', 'a', 'b', '0599', 'd', 'small', 0, 20, ?, ?, ?)`);
    for (let i = 0; i < 40; i++) {
      insertOrder.run(1, 2, i % 4 === 0 ? 'assigned' : 'completed', now + i, now + i);
    }

    const customerPlan = db.prepare('EXPLAIN QUERY PLAN SELECT * FROM orders WHERE customer_id = ? AND status = ? ORDER BY id DESC LIMIT 20')
      .all(1, 'assigned').map(r => r.detail).join(' | ');
    assert.match(customerPlan, /USING INDEX idx_orders_customer_status_id/, `customer feed plan: ${customerPlan}`);
    assert.doesNotMatch(customerPlan, /TEMP B-TREE FOR ORDER BY/, `customer feed avoids sort temp b-tree: ${customerPlan}`);

    const driverPlan = db.prepare('EXPLAIN QUERY PLAN SELECT * FROM orders WHERE driver_id = ? AND status = ? ORDER BY id DESC LIMIT 20')
      .all(2, 'assigned').map(r => r.detail).join(' | ');
    assert.match(driverPlan, /USING INDEX idx_orders_driver_status_id/, `driver feed plan: ${driverPlan}`);
    assert.doesNotMatch(driverPlan, /TEMP B-TREE FOR ORDER BY/, `driver feed avoids sort temp b-tree: ${driverPlan}`);

    const dailyStatsPlan = db.prepare("EXPLAIN QUERY PLAN SELECT completed_at, commission FROM orders WHERE status IN ('completed','returned') AND completed_at >= ? AND completed_at < ?")
      .all(now - 86_400_000, now + 86_400_000).map(r => r.detail).join(' | ');
    assert.match(dailyStatsPlan, /USING COVERING INDEX idx_orders_status_completed/, `daily stats plan: ${dailyStatsPlan}`);
  } finally {
    db.close();
  }
});

test('api-client parses Retry-After headers into ApiError.retryAfterMs', async () => {
  const now = Date.UTC(2026, 11, 4, 1, 0, 0);
  assert.equal(parseRetryAfterMs('12', now), 12_000);
  assert.equal(parseRetryAfterMs('0', now), 0);
  assert.equal(parseRetryAfterMs(new Date(now + 15_000).toUTCString(), now), 15_000);
  assert.equal(parseRetryAfterMs(new Date(now - 5_000).toUTCString(), now), 0);
  assert.equal(parseRetryAfterMs('not-a-date', now), undefined);
  assert.equal(parseRetryAfterMs(null, now), undefined);

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'rate_limited' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '14' },
    });
    await assert.rejects(
      request('https://wind.example/api/orders'),
      error => error instanceof ApiError && error.status === 429 && error.retryAfterMs === 14_000,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('useApi skips redundant setData on byte-identical polls and applies Retry-After + bounded exponential backoff with focus reset', async () => {
  const state = {
    refs: [], cursor: 0, sets: [], calls: 0, listener: null, focus: null,
    response: () => ({ id: 1, status: 'searching' }),
  };
  globalThis.__perfApiTest = state;
  const modules = {
    react: `const s=globalThis.__perfApiTest;
      export const useRef=v=>s.refs[s.cursor++]??=({current:v});
      export const useState=v=>[typeof v==='function'?v():v,n=>{s.sets.push(n);}];
      export const useEffect=fn=>fn(); export const useCallback=fn=>fn;`,
    'react-native': `const s=globalThis.__perfApiTest;export const Platform={OS:'web'};
      export const Linking={getInitialURL:async()=>null,addEventListener:()=>({remove:()=>{}})};
      export const AppState={currentState:'active',addEventListener:(_e,fn)=>{s.listener=fn;return {remove:()=>{s.listener=null;}};}};`,
    'expo-constants': `export default {expoConfig:{}};`,
    'expo-router': `export const useFocusEffect=fn=>{globalThis.__perfApiTest.focus=fn;};`,
    './api-client': `const s=globalThis.__perfApiTest;
      export class ApiError extends Error{constructor(m,status,f,r,retryAfterMs){super(m);this.status=status;this.retryAfterMs=retryAfterMs;}}
      export const errorCode=e=>e instanceof ApiError?e.message:'server_error';
      export const request=async ()=>{s.calls++;return s.response();};
      export const apiSessionCredential=()=>null;export const apiSessionRevision=()=>0;export const configureApi=()=>{};export const configureOwnerDeviceToken=()=>{};export const invalidateApiSessionActions=()=>{};`,
    './owner-device': `export const isOwnerControlAndroidTarget=()=>false;export const loadOrProvisionOwnerDeviceToken=async()=>{};export const provisionOwnerDeviceTokenFromUrl=async()=>{};`,
    './offline-recovery': `export const cacheOrderSummaries=()=>Promise.resolve();`,
    './storage': `export const storage={get:async()=>null,set:async()=>{}};`,
    './wire-contracts': `export const readOrder=v=>v;`,
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.includes('/src/api.ts') && specifier in modules)
        return { url: 'perf-api:' + specifier, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith('perf-api:')) return { format: 'module', source: modules[url.slice(9)], shortCircuit: true };
      return next(url, context);
    },
  });
  const origSetTimeout = globalThis.setTimeout, origClearTimeout = globalThis.clearTimeout;
  const timers = new Map();
  globalThis.setTimeout = (fn, delay) => { timers.set(fn, delay); return fn; };
  globalThis.clearTimeout = handle => { timers.delete(handle); };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const fireNext = async () => {
    const [fn, delay] = [...timers.entries()][0];
    timers.delete(fn);
    fn();
    await flush();
    return delay;
  };
  let cleanup = () => {};
  try {
    const { useApi, nextPollDelayMs } = await import('../src/api.ts?perfTest=1');
    assert.equal(nextPollDelayMs(4_000, 0), 4_000);
    assert.equal(nextPollDelayMs(4_000, 1), 8_000);
    assert.equal(nextPollDelayMs(4_000, 2), 16_000);
    assert.equal(nextPollDelayMs(4_000, 5), 60_000, 'exponential backoff is bounded');
    assert.equal(nextPollDelayMs(4_000, 1, 14_000), 14_000, 'Retry-After extends short backoff');
    assert.equal(nextPollDelayMs(4_000, 1, 120_000), 60_000, 'Retry-After is bounded');

    useApi('/orders/1', 4_000);
    cleanup = state.focus();
    await flush();
    const dataSets = () => state.sets.filter(item => item && typeof item === 'object' && 'value' in item && typeof item.value === 'object');
    assert.equal(dataSets().length, 1, 'initial load sets data once');

    // Byte-identical second and third polls produce ZERO React state updates.
    assert.equal(await fireNext(), 4_000);
    assert.equal(await fireNext(), 4_000);
    assert.equal(dataSets().length, 1, 'identical polls skip setResult completely');

    // Changed payload updates state once.
    state.response = () => ({ id: 1, status: 'assigned' });
    await fireNext();
    assert.equal(dataSets().length, 2, 'changed payload triggers setResult');

    // 429 with Retry-After: 12s schedules next poll at 12_000 ms.
    const { ApiError: HookApiError } = await import('perf-api:./api-client');
    state.response = () => { throw new HookApiError('rate_limited', 429, undefined, undefined, 12_000); };
    await fireNext();
    assert.deepEqual([...timers.values()], [12_000], 'Retry-After header controls backoff delay');

    // Second failure without Retry-After uses exponential backoff (4_000 * 2^2 = 16_000).
    state.response = () => { throw new HookApiError('network', 503); };
    await fireNext();
    assert.deepEqual([...timers.values()], [16_000], 'consecutive transient failure applies exponential backoff');

    // Returning to foreground immediately resets backoff and polls now.
    state.response = () => ({ id: 1, status: 'assigned' });
    state.listener('background');
    assert.equal(timers.size, 0);
    state.listener('active');
    await flush();
    assert.deepEqual([...timers.values()], [4_000], 'foreground recovery resets poll interval to base');
  } finally {
    cleanup();
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    hooks.deregister();
    delete globalThis.__perfApiTest;
  }
});

test('SessionProvider memoizes context value, stabilizes callbacks, and skips identical /me and /runtime/configuration updates', async () => {
  const slots = [];
  let cursor = 0, effects = [], meSetCount = 0, runtimeConfigureCount = 0, revision = 0, credential = null;
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const mePayload = () => ({
    user: { id: 7, name: 'Nour', role: 'customer', status: 'active' },
    plan: null, subscription: null, settings: { currency: 'ILS' },
  });
  const runtimePayload = () => ({ schemaVersion: 1, revision: '0123456789abcdef', issuedAt: 1000, expiresAt: 60_000, values: {}, mapProviders: { initialMapProvider: 'baseline', fallbackMapProviders: ['baseline'], missingProviderDefault: 'baseline' } });
  const react = {
    createContext: () => ({ Provider: 'Provider' }),
    useRef(value) { return slots[cursor++] ??= { current: value }; },
    useState(value) {
      const idx = cursor++;
      const slot = slots[idx] ??= { value: typeof value === 'function' ? value() : value };
      return [slot.value, next => {
        const resolved = typeof next === 'function' ? next(slot.value) : next;
        if (resolved && typeof resolved === 'object' && 'user' in resolved) meSetCount++;
        slot.value = resolved;
      }];
    },
    useCallback(fn, deps) { const i = cursor++; if (!same(slots[i]?.deps, deps)) slots[i] = { deps, fn }; return slots[i].fn; },
    useMemo(fn, deps) { const i = cursor++; if (!same(slots[i]?.deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!same(old?.deps, deps)) effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  let intervalFn = null;
  const noop = async () => {};
  const modules = {
    react: { ...react, __esModule: true, default: react },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    'react-native': { Platform: { OS: 'web' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    'expo-localization': { getLocales: () => [{ languageCode: 'en' }] },
    'expo-constants': { __esModule: true, default: { expoConfig: {} } },
    './api': {
      API_URL: 'http://localhost', ApiError, errorCode: () => 'server_error',
      api: async path => path === '/runtime/configuration' ? runtimePayload()
        : path === '/markets' ? { activeMarket: { id: 'ps' } }
        : path === '/payments/methods' ? { marketId: 'ps', methods: [{ id: 'cash', status: 'active', available: true }] }
        : mePayload(),
      configureApi(next) { if (credential !== next) revision++; credential = next; },
      invalidateApiSessionActions() { revision++; },
      storage: { exclusive: fn => fn(), get: async key => key === 'token' ? 'tok-1' : null, set: noop },
    },
    './api-client': { apiSessionCredential: () => credential, apiSessionRevision: () => revision, apiSessionSigningOut: () => false, setApiSessionSigningOut() {}, configureApiModeRevision() {}, serverOffset: () => 0 },
    './api-signals': { subscribeModeChanged: () => () => {} },
    './offline-recovery': { configureRecoveryActor() {}, savedOfflineSummary: async () => null },
    './recovery-storage': { recoveryStorage: { clear: noop }, pendingRecoveryWake: async () => null, acknowledgeRecoveryWake: noop },
    './chat-outbox': { outboxKey: id => `outbox.${id}`, clearAccountOutboxStore: noop, dropAccountOutboxStore: noop },
    './shop-cart': { clearShopCartForSignOut: noop, setShopCartUser: noop },
    './home-places-cache': { clearHomePlacesCache: noop },
    './personal-services': { clearHomeDestination() {} },
    './deadline-wake': { deadlineWake: { clear: noop, subscribe: () => ({ remove() {} }) } },
    './deadline-recovery': { createDeadlineReconciler: () => noop },
    './copy': { copy: { ar: { sessionEndedNotice: 'ended' }, en: { sessionEndedNotice: 'ended' } } },
    './release-reload': { reloadForRelease: () => false },
    './phone/notice': { setAuthNotice() {}, takeAuthNotice: () => null },
    './map-failures': { retryMapProviders() {} },
    './runtime-config': { configureRuntime() { runtimeConfigureCount++; }, effectiveRuntime: () => ({ values: { offlineMaxAgeMs: 60_000 } }), resetRuntime() {} },
    './client-diagnostics': { clientDiagnostics: { record() {}, clear() {} } },
    './diagnostic-client': { startDiagnosticDelivery: () => () => {} },
    './phone-test': { phoneTestConfig: () => null },
    './push': { dropLocalPush: noop, refreshPush: noop },
    './native-push': { registerNativePush: noop, unregisterNativePush: noop },
    './background-location': { stopBackgroundLocation: noop },
    './driver-presence-runtime': { stopPresence: noop, suspendPresence() {}, validatePresenceContextOnLaunch: noop },
    './market-pack': marketPack,
    './payment-rails': paymentRails,
  };
  const sandbox = {
    exports: {},
    require: name => { assert.ok(name in modules, name); return modules[name]; },
    Date, Promise,
    window: { addEventListener() {}, removeEventListener() {} },
    document: { documentElement: {} },
    setInterval: fn => { intervalFn = fn; return 1; },
    clearInterval() {},
    setTimeout: () => 1,
    clearTimeout() {},
  };
  runInNewContext(compile('../src/session.tsx'), sandbox);
  const render = () => { cursor = 0; effects = []; const tree = sandbox.exports.SessionProvider({ children: null }); effects.forEach(fn => fn()); return tree.props.value; };
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };

  render();
  await flush();
  const first = render();
  await flush();
  const second = render();
  assert.equal(first, second, 'memoized context value keeps identical reference when no state changed');
  assert.equal(first.switchMode, second.switchMode);
  assert.equal(first.signIn, second.signIn);
  assert.equal(first.signOut, second.signOut);
  assert.equal(first.setLanguage, second.setLanguage);

  const meBefore = meSetCount;
  const runtimeBefore = runtimeConfigureCount;
  assert.ok(intervalFn, '60s quiet refresh interval is registered for signed-in session');
  intervalFn();
  await flush();
  assert.equal(meSetCount, meBefore, 'identical /me payload on 60s refresh triggers zero setMe calls');
  assert.equal(runtimeConfigureCount, runtimeBefore, 'identical /runtime/configuration payload triggers zero configureRuntime calls');

  // In-place credential replacement with identical /me payload MUST still call setMe so web push rebinds.
  await first.signIn({ token: 'tok-2', ...mePayload() });
  await flush();
  assert.equal(meSetCount, meBefore + 1, 'replacing credential with identical /me payload still triggers setMe');
});

test('DriverWorkProvider does zero background polling for non-captains and memoizes provider value', () => {
  const driverWork = read('../src/driver-work.tsx');
  assert.match(driverWork, /const isCaptain = me\?\.user\.role === 'driver' && \(!me\.accountProfile \|\| me\.accountProfile\.mode === 'captain'\);/);
  assert.match(driverWork, /if \(actor === null \|\| !foreground\) return invalidate;/);
  assert.match(driverWork, /const sameOrders = /);
  assert.match(driverWork, /const update = useCallback\(/);
  assert.match(driverWork, /const value = useMemo<Work>\(/);
  assert.match(driverWork, /if \(actorRef\.current === null\) return;/);

  // Execute DriverWorkProvider for a customer session and confirm zero intervals and stable context value.
  const slots = [];
  let cursor = 0, effects = [], intervals = 0, apiCalls = 0;
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    createContext: () => ({ Provider: 'Provider' }),
    useContext: () => null,
    useRef(value) { return slots[cursor++] ??= { current: value }; },
    useState(value) { const slot = slots[cursor++] ??= { value: typeof value === 'function' ? value() : value }; return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }]; },
    useCallback(fn, deps) { const i = cursor++; if (!same(slots[i]?.deps, deps)) slots[i] = { deps, fn }; return slots[i].fn; },
    useMemo(fn, deps) { const i = cursor++; if (!same(slots[i]?.deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!same(old?.deps, deps)) effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
    useLayoutEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!same(old?.deps, deps)) effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  const stableAskPermission = async () => ({ granted: false });
  const stableGetPermission = async () => ({ granted: false });
  const modules = {
    react: { ...react, __esModule: true, default: react },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    'react-native': { Platform: { OS: 'web' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    'expo-location': { Accuracy: { High: 4 }, useForegroundPermissions: () => [null, stableAskPermission, stableGetPermission], hasServicesEnabledAsync: async () => false, getBackgroundPermissionsAsync: async () => ({ granted: false }) },
    './api': { api: async () => { apiCalls++; return []; }, ApiError, apiSessionRevision: () => 0, errorCode: () => 'server_error' },
    './model': { activeStatuses: ['assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning'] },
    './session': { useSession: () => ({ me: { user: { id: 9, role: 'customer', status: 'active' } }, ready: true, locationCleanupRequired: false }) },
    './background-location': { activeGpsTestEnabled: false, backgroundLocationEnabled: () => true, deliverForegroundDriverFix: async () => {}, backgroundLocationDiagnostics: async () => ({}), backgroundLocationState: async () => 'off', startBackgroundLocation: async () => {}, stopBackgroundLocation: async () => {} },
    './location-delivery': { MIN_GAP: 1000, clockProblem: () => undefined, fixAge: () => 0, locationCadence: () => 5000, movingHeading: () => null },
    './api-clock': { serverNow: () => Date.now() },
    './driver-location-diagnostics': { driverLocationDiagnostics: () => ({ mode: 'idle' }), sameDiagnostics: () => true },
    './driver-presence-runtime': { deliverPresenceFix: async () => {}, startPresence: async () => false, stopPresence: async () => {}, subscribePresence: () => () => {}, subscribePresenceError: () => () => {}, suspendPresence() {} },
    './background-permission': { requestBackgroundTracking: async () => 'unavailable' },
    './presence-start-guard': { createPresenceStartGuard: () => ({ invalidate() {}, snapshot: () => 0, allows: () => false }) },
    './location-web-clock': { createLocationWebClock: () => ({}) },
    './location-permission-timeout': { boundedPermission: fn => fn() },
    './keep-screen-on': { keepScreenOn: () => () => {} },
  };
  const sandbox = {
    exports: {},
    require: name => { assert.ok(name in modules, name); return modules[name]; },
    Promise, Date,
    setInterval: () => { intervals++; return intervals; },
    clearInterval() {},
    setTimeout: () => 1,
    clearTimeout() {},
  };
  runInNewContext(compile('../src/driver-work.tsx'), sandbox);
  const render = () => { cursor = 0; effects = []; const tree = sandbox.exports.DriverWorkProvider({ children: null }); effects.forEach(fn => fn()); return tree.props.value; };
  const first = render();
  const second = render();
  assert.equal(intervals, 0, 'non-captain session schedules zero 3s/10s polling intervals');
  assert.equal(apiCalls, 0, 'non-captain session performs zero /orders polls');
  assert.equal(first, second, 'DriverWorkProvider memoizes context value');
  assert.equal(first.orders, second.orders, 'empty orders array keeps stable reference');
  assert.equal(first.diagnostics, second.diagnostics, 'fallback diagnostics keeps stable reference');
});

test('shop catalogue pre-groups sections with useMemo, memoizes item rows, and web map-page uses /map/v1/map.html', () => {
  const shop = read('../src/app/shop/[id].tsx');
  assert.match(shop, /const CatalogueItemRow = memo\(function CatalogueItemRow/);
  assert.match(shop, /const groupedSections = useMemo\(/);
  assert.match(shop, /new Map<string, MerchantItem\[\]>\(\)/);
  assert.doesNotMatch(shop, /data\.items\.filter\(i => i\.section === section\)/);
  assert.match(shop, /const change = useCallback\(/);
  assert.match(shop, /useLayoutEffect\(\(\) => \{ latest\.current =/);
  assert.doesNotMatch(shop, /currentCart!\./);

  const mapPage = read('../src/map-page.tsx');
  assert.match(mapPage, /export function webMapPath\(/);
  assert.match(mapPage, /return new URL\(apiUrl, pageOrigin\)\.origin === pageOrigin \? '\/map\/v1\/map\.html' : '\/map\.html'/);
  assert.match(mapPage, /\$\{webMapPath\(\)\}#\$\{encodeURIComponent/);
});

test('src/parts.tsx caches Intl.DateTimeFormat formatters, memoizes useFormat, and schedules OrderRow release boundary', () => {
  const parts = read('../src/parts.tsx');
  assert.match(parts, /const dateTimeFormatters = \{/);
  assert.match(parts, /return useMemo\(\(\) => \{/);
  assert.doesNotMatch(parts, /new Date\(ms\)\.toLocale(?:Date|Time)?String\(/);
  assert.match(parts, /order\.scheduledFor - 30 \* 60_000 - Date\.now\(\)/);
  assert.match(parts, /setTimeout\(\(\) => setReleaseTick\(n => n \+ 1\)/);
});
