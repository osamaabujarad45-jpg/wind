// Run from the checkout to measure. For the reference run, invoke this script by
// absolute path from a clean b8da50a7 archive with the same prepared dependencies.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { checkBudget, median } from './web-speed-budget.mjs';
import { resolveHarnessTilesDir } from './lib/tiles-dir.mjs';

const reference = process.argv.includes('--baseline');
const origin = 'http://127.0.0.1:4319';
const root = resolve('dist');
const repoRoot = resolve(import.meta.dirname, '..');
const tilesDir = resolveHarnessTilesDir({
  root: repoRoot,
  label: 'check-web-speed',
  fallbackDirs: process.argv.includes('--no-build') ? [join(root, 'tiles')] : [],
});
const local = file => import(pathToFileURL(resolve(file)).href);
const profile = { cpu: 4, latency: 150, bitsPerSecond: 1_600_000 };
if (!process.argv.includes('--no-build')) {
  const build = spawnSync(process.execPath, ['node_modules/expo/bin/cli', 'export', '-p', 'web', '--max-workers', '2', '--clear', '--output-dir', root], {
    stdio: 'inherit', env: { ...process.env, EXPO_PUBLIC_API_URL: origin, WIND_LOCAL_TEST: '1', WIND_RELEASE: '0' },
  });
  assert.equal(build.status, 0, 'web export failed');
}
const dbDir = mkdtempSync(join(tmpdir(), 'wind-web-speed-'));
for (const key of ['WIND_DATABASE_URL', 'WIND_POSTGRES_TEST_ONLY', 'WIND_POSTGRES_TEST_SCHEMA', 'DATABASE_URL']) delete process.env[key];
Object.assign(process.env, { NODE_ENV: 'test', DB_PATH: join(dbDir, 'speed.db'), WEB_ROOT: root, WIND_TILES_DIR: tilesDir, WIND_IDENTITY_MODE: 'self-service' });
const { server, db } = await local('server/main.ts');
const { copy } = await local('src/copy.ts');
await new Promise(resolve => server.listen(4319, '127.0.0.1', resolve));

async function visit(context, customer) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: profile.latency,
    downloadThroughput: profile.bitsPerSecond / 8, uploadThroughput: profile.bitsPerSecond / 8, connectionType: 'cellular3g' });
  const requests = new Map();
  const totals = { js: 0, mapJs: 0, fonts: 0 };
  let authenticated = false, brotli = false;
  const assets = [];
  cdp.on('Network.responseReceived', ({ requestId, response, type }) => {
    if (!response.url.startsWith(origin + '/')) return;
    const path = new URL(response.url).pathname;
    if (path === '/api/me' && response.status === 200) authenticated = true;
    if (response.status !== 200 || response.fromDiskCache || response.fromServiceWorker) return;
    const script = type === 'Script' || /javascript/.test(response.mimeType);
    if (script && path.startsWith('/_expo/') && /"content-encoding":"br"/i.test(JSON.stringify(response.headers))) brotli = true;
    const key = script ? (path.startsWith('/vendor/') ? 'mapJs' : 'js') : type === 'Font' ? 'fonts' : null;
    if (key) requests.set(requestId, { key, path });
  });
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
    const asset = requests.get(requestId);
    if (asset) {
      totals[asset.key] += encodedDataLength;
      assets.push([asset.path, encodedDataLength]);
    }
  });
  await page.addInitScript(() => {
    if (window !== top) return;
    const stats = window.__speed = { fcp: null, lcp: null, tasks: [] };
    for (const type of ['paint', 'largest-contentful-paint', 'longtask']) {
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          if (e.name === 'first-contentful-paint') stats.fcp = e.startTime;
          if (type === 'largest-contentful-paint') stats.lcp = e.startTime;
          if (type === 'longtask') stats.tasks.push([e.startTime, e.duration]);
        }
      }).observe({ type, buffered: true });
    }
  });
  page.on('pageerror', error => console.error(error.message));
  await page.goto(origin + (customer ? '/' : '/welcome'), { waitUntil: 'commit' });
  const label = customer ? copy.ar.personalRoads : copy.ar.welcomeStart;
  // Timestamp the first hit-testable frame, independent of Playwright's retry backoff.
  const tappable = await page.waitForFunction(name => {
    const button = Array.from(document.querySelectorAll('[role="button"]')).find(el => el.getAttribute('aria-label') === name);
    if (!button || button.getAttribute('aria-disabled') === 'true') return false;
    const { x, y, width, height } = button.getBoundingClientRect();
    return width && height && button.contains(document.elementFromPoint(x + width / 2, y + height / 2)) && performance.now();
  }, label, { timeout: 25_000 }).then(value => value.jsonValue());
  const action = page.getByRole('button', { name: label, exact: true });
  await action.click({ trial: true, timeout: 25_000 });
  assert.equal(authenticated, customer, 'unexpected /api/me response');
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready);
  if (customer) await page.waitForFunction(() => {
    const frame = document.querySelector('iframe')?.contentWindow;
    return frame?.performance.getEntriesByType('resource').some(e => e.name.endsWith('/maplibre-gl.mjs'));
  }, null, { timeout: 20_000 });
  assert(!assets.some(([path]) => path.includes('short-code-localities')), 'cold web lane must exclude short-code-localities');
  await page.waitForTimeout(500);
  const { fcp, lcp, tasks } = await page.evaluate(() => window.__speed);
  assert(fcp && lcp, 'missing paint metrics');
  const tbt = tasks.filter(([start]) => start >= fcp && start <= tappable).reduce((ms, [, duration]) => ms + Math.max(0, duration - 50), 0);
  await page.close();
  return { ...totals, fcp, lcp, tappable, tbt, brotli, assets };
}

async function sample(browser, token) {
  const localStorage = [{ name: 'language', value: 'ar' }, { name: 'theme', value: 'day' }];
  if (token) localStorage.push({ name: 'token', value: token }, { name: 'onboarded', value: '1' });
  const context = await browser.newContext({ locale: 'ar-PS', viewport: { width: 390, height: 844 },
    storageState: { cookies: [], origins: [{ origin, localStorage }] } });
  try {
    const { assets, brotli, ...cold } = await visit(context, !!token);
    assert(brotli && cold.js && cold.fonts, 'missing cold Brotli JS or font transfer');
    const warm = await visit(context, !!token);
    return { ...cold, repeat: warm.tappable, assets };
  } finally { await context.close(); }
}

let browser;
try {
  const register = await fetch(origin + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '0599000001', name: 'ليلى حداد', email: 'speed@example.test', consent: true, password: randomUUID() + 'aA1!' }),
  });
  assert.equal(register.status, 200);
  const { token, user } = await register.json();
  assert(token && user.role === 'customer');
  browser = await chromium.launch();
  const result = { profile, chromium: browser.version(), lane: process.env.WIND_LANE };
  for (const [name, credential] of [['welcome', null], ['home', token]]) {
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const run = await sample(browser, credential);
      console.log(name, i + 1, JSON.stringify(run));
      runs.push(run);
    }
    result[name] = { runs, median: median(runs) };
    console.log(name, result[name].median);
  }
  mkdirSync('out', { recursive: true });
  writeFileSync(reference ? 'out/web-speed-baseline.json' : 'out/web-speed.json', JSON.stringify(result, null, 2) + '\n');
  if (!reference) {
    const baseline = JSON.parse(readFileSync(new URL('../docs/quality/web-speed-baseline.json', import.meta.url)));
    assert.deepEqual(result.profile, baseline.profile);
    for (const issue of checkBudget(result, baseline)) {
      console.error(issue);
      process.exitCode = 1;
    }
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await db.close();
  rmSync(dbDir, { recursive: true, force: true });
}
