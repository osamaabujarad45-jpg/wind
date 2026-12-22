import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';

const root = resolve('.');
const webRoot = resolve('.expo/web-speed');
const port = 4319;
const output = resolve('out/web-speed.json');
const baseline = process.argv.includes('--baseline');
export const FIRST_LOAD_RATIO = 0.55;

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed with ${result.status}`);
}

mkdirSync(resolve('out'), { recursive: true });
run(process.execPath, [resolve('node_modules/expo/bin/cli'), 'export', '-p', 'web', '--clear', '--max-workers', '1', '--output-dir', webRoot], {
  EXPO_PUBLIC_API_URL: `http://127.0.0.1:${port}`,
  WIND_LOCAL_TEST: '1', WIND_RELEASE: '0', WIND_IDENTITY_MODE: 'operator-verified',
  EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH: '1', EXPO_UNSTABLE_TREE_SHAKING: '1',
});

const server = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning', 'server/main.ts'], {
  cwd: root,
  env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), WEB_ROOT: webRoot,
    DB_PATH: resolve('.expo/web-speed.sqlite'), WIND_IDENTITY_MODE: 'operator-verified',
    SUPPORT_CONTACT: 'mailto:qa@example.invalid', WIND_PUSH_SUBJECT: 'mailto:qa@example.invalid', WIND_TRUST_PROXY: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const stop = () => { if (!server.killed) server.kill('SIGTERM'); };
process.on('exit', stop);

async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try { const response = await fetch(`http://127.0.0.1:${port}/`); if (response.ok) return; } catch { /* starting */ }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 100));
  }
  throw new Error('web speed server did not start');
}

function bytesInExport() {
  let js = 0, fonts = 0;
  const walk = directory => {
    for (const name of readdirSync(directory)) {
      const file = join(directory, name), stat = statSync(file);
      if (stat.isDirectory()) walk(file);
      else if (/\.(?:js|mjs)$/.test(name)) js += stat.size;
      else if (/\.(?:woff2?|ttf)$/.test(name)) fonts += stat.size;
    }
  };
  walk(webRoot);
  return { js, fonts };
}

async function measure(browser, pathname) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 1.6 * 1024 * 1024 / 8, connectionType: 'cellular3g' });
  await page.addInitScript(() => {
    window.__speed = { fcp: null, lcp: null };
    new PerformanceObserver(list => { const entry = list.getEntries().at(-1); if (entry) window.__speed.fcp = entry.startTime; }).observe({ type: 'paint', buffered: true });
    new PerformanceObserver(list => { const entry = list.getEntries().at(-1); if (entry) window.__speed.lcp = entry.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
  });
  const responses = [];
  page.on('response', response => responses.push({ response, url: response.url() }));
  const started = Date.now();
  await page.goto(`http://127.0.0.1:${port}${pathname}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(1_000);
  const tappable = await page.locator('button, [role="button"], a').first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => Date.now() - started).catch(() => null);
  const metrics = await page.evaluate(() => ({ fcp: window.__speed.fcp, lcp: window.__speed.lcp, tbt: performance.getEntriesByType('longtask').reduce((sum, item) => sum + Math.max(0, item.duration - 50), 0) }));
  const assetBytes = { js: 0, fonts: 0 };
  for (const item of responses) {
    const type = (await item.response.headerValue('content-type')) ?? '';
    const length = (await item.response.body().catch(() => Buffer.alloc(0))).byteLength;
    if (/javascript|ecmascript/.test(type)) assetBytes.js += length;
    if (/font\//.test(type) || /\.(?:woff2?|ttf)(?:$|\?)/.test(item.url)) assetBytes.fonts += length;
  }
  await context.close();
  return { ...metrics, tappable, js: assetBytes.js, fonts: assetBytes.fonts };
}

await waitForServer();
const browser = await chromium.launch({ headless: true });
const repeat = async pathname => [await measure(browser, pathname), await measure(browser, pathname), await measure(browser, pathname)];
const [welcome, customer] = await Promise.all([repeat('/welcome'), repeat('/')]);
await browser.close();
stop();
const result = { generatedAt: new Date().toISOString(), baseline, exportBytes: bytesInExport(), signedOutWelcome: welcome, signedInCustomerHome: customer,
  median: values => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)] };
for (const group of ['signedOutWelcome', 'signedInCustomerHome']) {
  const values = result[group];
  result[`${group}Median`] = Object.fromEntries(Object.keys(values[0]).map(key => [key, result.median(values.map(item => item[key]).filter(value => Number.isFinite(value)))]));
}
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
console.log(`Initial HTML scripts: ${(readFileSync(join(webRoot, 'index.html'), 'utf8').match(/<script[^>]+src="([^"]+)/g) ?? []).join(', ')}`);
console.log(JSON.stringify(result, null, 2));
