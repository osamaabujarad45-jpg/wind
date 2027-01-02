import { callReviewedMerchant } from '../tests/support/admin-merchants.mjs';
// Real-user simulation on the connected physical Android device (never an emulator).
// Mode A (default): connects to Android Chrome via adb reverse + adb forward CDP (never clears Chrome profile or
// touches production data), dispatches real touchscreen pans/pinches and drives real user journeys (Home, Book Pin,
// Searching w/ Offers, Cancel -> Keep -> Cancel -> Confirm -> Order Again, Driver ProblemSheet) in AR & EN with
// zero-overlap, zero-obstruction, and visible-map-height assertions.
// Mode B (--native-audit): inspects the foreground Android native window via `adb shell uiautomator dump` + `screencap`,
// checking clickable View bounds for overlaps, undersized touch targets (<48dp), and off-screen clipping.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { adb as runAdb, auditTouchTargets, foregroundTestRole, phone, snapshot, verifyCandidate } from './check-phone-tests.mjs';
import { copy } from '../src/copy.ts';
import { apiCaller } from '../tests/support/api.mjs';
import { auditPage, checkInstallIcons, checkPasswordAfterHelp } from './lib/ui-geometry-audit.mjs';
import { candidateRevision, recordWebExport, verifyWebExport, verifyFixtureStart, collectFixtureProof, finishPhoneReceipt, writePhoneReceipt } from './phone-test-server.mjs';

const root = resolve(import.meta.dirname, '..');
const outDir = join(root, '.expo/phone-real-user');
mkdirSync(join(outDir, 'shots'), { recursive: true });

const adb = args => runAdb(...args).toString();

// ---------- Mode B: Native Android UIAutomator Bounds-Overlap & Touch-Target Auditor ----------
async function runNativeAudit() {
  const latest = join(outDir, 'native-report.json');
  writeFileSync(latest, JSON.stringify({ status: 'incomplete' }));
  const { model } = phone();
  const role = foregroundTestRole(runAdb);
  const artifact = verifyCandidate([role])[role];
  const densityText = adb(['shell', 'wm', 'density']);
  const density = Number((/Override density: (\d+)/.exec(densityText) ?? /Physical density: (\d+)/.exec(densityText))?.[1]);
  const directory = join(outDir, 'shots');
  const name = `native-${role}-${Date.now()}`;
  let width, height;
  const ui = await snapshot(name, role, { directory, run: (...args) => {
    const bytes = runAdb(...args);
    // The captured frame has the actual orientation and display override.
    if (args[0] === 'exec-out' && args[1] === 'screencap') {
      assert.ok(bytes.length > 32 && bytes.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
        bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND',
      'Incomplete native screenshot');
      width = bytes.readUInt32BE(16);
      height = bytes.readUInt32BE(20);
    }
    return bytes;
  } });
  const report = { model, role, artifact, shotPath: join(directory, name + '.png'), ...auditTouchTargets(ui, role, { width, height, density }) };
  const { clickableCount, overlaps, undersized, clipped, disabled } = report;
  report.status = overlaps.length + undersized.length + clipped.length === 0 ? 'passed' : 'failed';
  writeFileSync(join(directory, name + '.json'), JSON.stringify(report, null, 2));
  writeFileSync(latest, JSON.stringify(report, null, 2));
  console.log('NATIVE_ANDROID_AUDIT:', JSON.stringify({ model, role, clickableCount, overlaps: overlaps.length,
    undersized: undersized.length, clipped: clipped.length, disabled: disabled.length, shotPath: report.shotPath }));
  assert.equal(overlaps.length + undersized.length + clipped.length, 0, 'Native target geometry failed');
}

if (process.argv.includes('--native-audit')) {
  await runNativeAudit();
  process.exit(0);
}

// ---------- Mode A: Real-User Simulation on Physical Android Chrome via CDP ----------
const apiPort = Number(process.env.PHONE_QA_API_PORT ?? 4194);
const cdpPort = Number(process.env.PHONE_QA_CDP_PORT ?? 9232);
const base = `http://localhost:${apiPort}`;
const webDir = resolve(process.env.PHONE_QA_WEB_DIR || join(root, '.expo/real-user-qa-web'));

async function serveFixtures() {
const revision = candidateRevision(root, process.env.PHONE_QA_EXPECTED_REVISION);
const fixtureRunId = randomUUID();
if (!process.env.PHONE_QA_REUSE || !existsSync(join(webDir, 'index.html'))) {
  console.log('Building web export for physical Android real-user QA...');
  const build = spawnSync(process.execPath, [join(root, 'node_modules/expo/bin/cli'), 'export', '-p', 'web', '--max-workers', '1', '--clear', '--output-dir', webDir], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, EXPO_PUBLIC_API_URL: base, EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH: '1', EXPO_UNSTABLE_TREE_SHAKING: '1' },
  });
  writeFileSync(join(outDir, 'build.log'), `${build.stdout ?? ''}${build.stderr ?? ''}`);
  assert.equal(build.status, 0, `Expo web export failed. See ${outDir}/build.log`);
  candidateRevision(root, revision);
  recordWebExport(webDir, revision, base);
}
verifyWebExport(webDir, revision, base);

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'wind-phone-qa-')), 'phone-qa.sqlite');
process.env.WEB_ROOT = webDir;
process.env.WIND_LOCAL_TEST = '1';
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_PROFILE_SWITCHING = '1';
process.env.WIND_ENABLED_SERVICES = 'parcel,ride,freight,shop';
process.env.WIND_DRIVER_PRESENCE = 'off';
delete process.env.WIND_DATABASE_URL;
delete process.env.WIND_POSTGRES_STAGING;
delete process.env.WIND_POSTGRES_TEST_ONLY;
delete process.env.WIND_POSTGRES_TEST_SCHEMA;
delete process.env.DATABASE_URL;
delete process.env.NODE_ENV;

// Physical acceptance follows real roads between the synthetic public landmarks.
process.env.OSRM_URL ??= 'https://router.project-osrm.org';

const { server: apiServer, promote, shutdown } = await import('../server/main.ts');
await new Promise(r => apiServer.listen(0, '127.0.0.1', r));
const internalApi = `http://127.0.0.1:${apiServer.address().port}`;

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json; charset=utf-8', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const proxy = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, base).pathname);
  if (pathname.startsWith('/api/') || pathname.startsWith('/map/') || pathname.startsWith('/vendor/')) {
    // Preserve compressed tile bytes and their matching Content-Encoding. Ask the local server for identity so its
    // brotli path can never hand the phone a body/encoding pair the QA proxy mangled (15 Dec geometry rerun).
    const upstream = request(internalApi + req.url, { method: req.method, headers: { ...req.headers, host: new URL(internalApi).host, 'accept-encoding': 'identity' } }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
    return;
  }
  const rel = pathname === '/' ? '/index.html' : pathname;
  let file = join(webDir, rel);
  if (!existsSync(file) || statSync(file).isDirectory()) {
    const pub = join(root, 'public', rel);
    file = existsSync(pub) && !statSync(pub).isDirectory() ? pub : join(webDir, 'index.html');
  }
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise(r => proxy.listen(apiPort, '127.0.0.1', r));

const call = apiCaller(() => `${internalApi}/api`);
async function modeCall(path, { who, token, body, revision, expect = 200 } = {}) {
  const authToken = token ?? who?.token;
  const rev = revision ?? who?.accountProfile?.revision ?? who?.user?.accountProfile?.revision ?? 0;
  const response = await fetch(`${internalApi}/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(authToken && { Authorization: `Bearer ${authToken}` }), 'X-Wind-Mode-Revision': String(rev) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  assert.equal(response.status, expect, `${path}: ${JSON.stringify(data)}`);
  return data;
}
const pass = 'PhoneQA_2026!';
const reg = (phone, name, extra = {}) => call('/auth/register', { body: { phone, name, email: `${phone}@example.test`, password: pass, consent: true, ...extra } });

const adminAcc = await reg('0599300001', 'إدارة الهاتف');
await promote(adminAcc.user.phone);
const admin = await call('/auth/login', { body: { identifier: adminAcc.user.phone, password: pass } });
const customer = await reg('0599300002', 'ليلى حداد');
const driver1Acc = await reg('0599300004', 'أحمد يوسف', { registrationRole: 'driver', vehicle: 'car', plate: 'A53-1122' });
const driver2Acc = await reg('0599300005', 'سامي حسن', { registrationRole: 'driver', vehicle: 'car', plate: 'A53-3344' });
for (const d of [driver1Acc, driver2Acc]) {
  const pending = (await call(`/admin/users?role=driver&q=${encodeURIComponent(d.user.phone)}`, { token: admin.token })).find(u => u.id === d.user.id);
  await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {
    expectedApplicationId: pending.captainApproval.applicationId,
    expectedRevision: pending.captainApproval.revision,
    expectedState: pending.captainApproval.state,
  } });
}
const driver1 = await call('/auth/login', { body: { identifier: driver1Acc.user.phone, password: pass } });
const driver2 = await call('/auth/login', { body: { identifier: driver2Acc.user.phone, password: pass } });
for (const d of [driver1, driver2]) {
  const rev = d.accountProfile?.revision ?? 0;
  const res = await modeCall('/session/captain/availability', { who: d, body: { online: true, expectedRevision: rev } });
  if (res?.accountProfile) d.accountProfile = res.accountProfile;
}
await modeCall('/me/places', { who: customer, body: { label: 'home', city: 'ramallah', note: 'دوار المنارة، شارع ركب', point: { latitude: 31.9038, longitude: 35.2034 } } });
await modeCall('/me/places', { who: customer, body: { label: 'work', city: 'nablus', note: 'دوار الشهداء، وسط البلد', point: { latitude: 32.2211, longitude: 35.2544 } } });

async function makeSmartRide(who) {
  const baseOrder = {
    service: 'ride', shared: false, option: '1', contact: who.user.phone,
    pickupCity: 'ramallah', dropoffCity: 'nablus',
    pickupPoint: { latitude: 31.9038, longitude: 35.2034 },
    dropoffPoint: { latitude: 32.2211, longitude: 35.2544 },
    pickupNote: 'دوار المنارة', dropoffNote: 'دوار الشهداء', detail: '', loadingHelp: false,
  };
  const priced = await modeCall('/price', { who, body: { service: 'ride', pickupCity: baseOrder.pickupCity, dropoffCity: baseOrder.dropoffCity, option: '1', pickupPoint: baseOrder.pickupPoint, dropoffPoint: baseOrder.dropoffPoint } });
  return modeCall('/orders', { who, body: { ...baseOrder, pricing: 'smart', quotedPrice: priced.price } });
}

const activeParcel = await modeCall('/orders', { who: customer, body: {
  service: 'parcel', shared: false, option: 'small', contact: customer.user.phone,
  pickupCity: 'ramallah', dropoffCity: 'nablus',
  pickupPoint: { latitude: 31.9038, longitude: 35.2034 }, dropoffPoint: { latitude: 32.2211, longitude: 35.2544 },
  pickupNote: 'دوار المنارة', dropoffNote: 'دوار الشهداء', detail: 'طرد اختبار الهاتف', loadingHelp: false,
} });
await modeCall(`/jobs/${activeParcel.id}/accept`, { who: driver1, body: {} });
await modeCall('/location', { who: driver1, body: { latitude: 31.9150, longitude: 35.2060, heading: 180 } });

const baker = await reg('0599300010', 'مخبز الهاتف');
const bakery = (await modeCall('/merchant/apply', { who: baker, body: {
  name: 'مخبز الهاتف', category: 'bakery', city: 'tulkarm', point: { latitude: 32.3120, longitude: 35.0290 },
  phone: baker.user.phone, licenceNo: 'A53-9001', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000,
} })).merchant;
await callReviewedMerchant(call, `/admin/merchants/${bakery.id}`, { token: admin.token, body: { status: 'active', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 200, commissionBps: 1000 } });
const shopMode = await call('/session/mode', { token: baker.token, body: { mode: 'shop', expectedRevision: 0 } });
const shopRev = shopMode.accountProfile.revision;
const bread = await modeCall('/merchant/items', { token: baker.token, revision: shopRev, body: { section: 'مخبوزات', nameAr: 'خبز طابون', nameEn: 'Taboon bread', priceAgorot: 1200, requestId: randomUUID() } });
await modeCall('/merchant/settings', { token: baker.token, revision: shopRev, body: { hours: [0,1,2,3,4,5,6].map(weekday => ({ weekday, openMinute: 0, closeMinute: 1440 })), paused: false } });
const orderShop = await modeCall('/orders', { who: customer, body: {
  service: 'shop', merchantId: bakery.id, lines: [{ itemId: bread.id, qtyMilli: 2000, policy: 'remove' }],
  dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.3150, longitude: 35.0250 }, dropoffNote: 'عمارة الأمل', contact: customer.user.phone,
} });

const rides = {};
for (const lang of ['ar', 'en']) {
  const rider = lang === 'ar' ? customer : await reg('0599300003', 'Sam Ali');
  const ride = await makeSmartRide(rider);
  await modeCall(`/jobs/${ride.id}/offer`, { who: driver2, body: { price: ride.recommendedPrice ?? ride.price } });
  rides[lang] = { id: ride.id, token: rider.token };
}
// Only the private SSH pipe carries fixture credentials. Keep CDP on the USB host.
candidateRevision(root, revision);
console.log('WIND_FIXTURES ' + JSON.stringify({
  fixtureRunId, webEvidence: verifyWebExport(webDir, revision, base),
  rides, driver: driver1.token, parcel: activeParcel.id,
  baker: baker.token, admin: admin.token, bakeryId: bakery.id, shopOrderId: orderShop.id,
}));
process.stdin.resume();
await new Promise(resolve => process.stdin.once('end', resolve));
await new Promise((resolve, reject) => {
  proxy.close(error => error ? reject(error) : resolve());
  proxy.closeAllConnections(); // a held live poll must not keep the fixture server open
});
await shutdown();
candidateRevision(root, revision);
const finalWebProof = { fixtureRunId, webEvidence: verifyWebExport(webDir, revision, base) };
// --serve-fixtures exits immediately after this function; flush the final
// proof to its existing private pipe before allowing the successful exit.
await new Promise((resolve, reject) => process.stdout.write('WIND_FIXTURES_DONE ' + JSON.stringify(finalWebProof) + '\n',
  error => error ? reject(error) : resolve()));
}

if (process.argv.includes('--serve-fixtures')) {
  await serveFixtures();
  process.exit(0);
}

const latest = join(outDir, 'phone-report.json');
const runId = randomUUID();
writePhoneReceipt(latest, { status: 'incomplete', passed: false, runId });
// A caller must match this invocation and its successful exit to the final receipt.
console.log('PHONE_REAL_USER_QA_START:', JSON.stringify({ runId }));
const revision = candidateRevision(root);
const host = process.env.PHONE_QA_SSH;
const workspace = process.env.PHONE_QA_WORKSPACE;
assert.ok(host && /^[\w@.-]+$/.test(host) && !host.startsWith('-') && /^wind-[\w-]+$/.test(workspace), 'Set PHONE_QA_SSH and PHONE_QA_WORKSPACE to a synced cloud checkout');
assert.ok(Number.isInteger(apiPort) && apiPort > 1024 && apiPort < 65536);
const tunnel = spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes',
  '-L', `127.0.0.1:${apiPort}:127.0.0.1:${apiPort}`, host,
  `cd /home/agent/workspace/${workspace} && PATH=/home/agent/node24/bin:$PATH NODE_OPTIONS=--max-old-space-size=3072 CI=1 EXPO_NO_TELEMETRY=1 PHONE_QA_WEB_DIR=.expo/a53-web PHONE_QA_API_PORT=${apiPort} PHONE_QA_EXPECTED_REVISION=${revision} timeout -k 15s 900s taskset -c 0-1 /home/agent/node24/bin/node --disable-warning=ExperimentalWarning scripts/check-phone-real-user.mjs --serve-fixtures`],
  { stdio: ['pipe', 'pipe', 'inherit'] });
let reversed = false, forwarded = false;
const fixtureProof = collectFixtureProof(createInterface({ input: tunnel.stdout }));
let stdinFailed = false;
tunnel.stdin.on('error', () => { stdinFailed = true; });
const fixtureExit = new Promise(resolve => {
  tunnel.once('error', () => resolve({ code: null, signal: null, failed: true }));
  tunnel.once('close', (code, signal) => resolve({ code, signal, failed: false }));
});
const fixtureCompletion = async () => {
  let timer;
  try {
    return await Promise.race([
      Promise.all([fixtureExit, fixtureProof.finished]).then(([exit, proof]) => ({ exit: { ...exit, failed: exit.failed || stdinFailed }, proof })),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Timed out closing the owned fixture process')), 30_000); }),
    ]);
  } catch (error) {
    try { tunnel.kill(); } catch { /* only our owned child */ }
    throw error;
  } finally { clearTimeout(timer); }
};

let browser, page, initial, summary, primaryFailure;
const reports = [];
const runtimeErrors = [];
const behavioralFailures = [];
try {
  const seed = await fixtureProof.ready;
  assert.ok(seed, 'Cloud fixture server failed to start');
  initial = verifyFixtureStart(seed, revision, base);
  candidateRevision(root, revision);
  writePhoneReceipt(latest, { status: 'incomplete', passed: false, runId, ...initial });
  const { model } = phone();
  adb(['reverse', '--no-rebind', `tcp:${apiPort}`, `tcp:${apiPort}`]);
  reversed = true;
  adb(['forward', '--no-rebind', `tcp:${cdpPort}`, 'localabstract:chrome_devtools_remote']);
  forwarded = true;
  adb(['shell', 'am', 'start', '-a', 'android.intent.action.MAIN', '-n', 'com.android.chrome/com.google.android.apps.chrome.Main']);
  const cdp = `http://127.0.0.1:${cdpPort}`;
  const deadline = Date.now() + 20_000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${cdp}/json/version`, { signal: AbortSignal.timeout(1000) });
      if (r.ok && typeof (await r.json()).webSocketDebuggerUrl === 'string') { ready = true; break; }
    } catch { /* wait for Chrome socket */ }
    await new Promise(r => setTimeout(r, 250));
  }
  assert.ok(ready, 'Android Chrome CDP endpoint did not become ready on Android');

  browser = await chromium.connectOverCDP(cdp, { timeout: 30_000 });
  const ctx = browser.contexts()[0];
  try {
    page = await ctx.newPage();
  } catch {
    // Older Android Chrome (e.g. Chrome 101 on Android 9 Tab S4) rejects Playwright's Target.createTarget;
    // Give our own new tab a unique marker. Even a blank pre-existing tab belongs to the user.
    const marker = `about:blank#wind-${randomUUID()}`;
    const endpoint = `${cdp}/json/new?${encodeURIComponent(marker)}`;
    let opened = await fetch(endpoint, { method: 'PUT' });
    if (opened.status === 405) opened = await fetch(endpoint);
    assert.ok(opened.ok, 'Could not create an isolated Chrome tab');
    await browser.close();
    browser = await chromium.connectOverCDP(cdp, { timeout: 30_000 });
    page = browser.contexts()[0].pages().find(p => p.url() === marker);
    assert.ok(page, 'Could not attach to the new isolated Chrome tab');
  }
  page.setDefaultTimeout(20_000);
  await page.bringToFront();
  page.on('pageerror', e => runtimeErrors.push({ url: page.url(), type: 'pageerror', msg: e.message }));
  page.on('console', m => { if (m.type() === 'error') runtimeErrors.push({ url: page.url(), type: 'console.error', msg: m.text() }); });
  page.on('response', r => { if (r.status() >= 500) runtimeErrors.push({ url: page.url(), type: 'http5xx', msg: `${r.status()} ${r.url()}` }); });
  // Enter the QA origin before starting Wind. A previous run's sandbox token
  // is invalid in this run's fresh database and would trigger a real 401.
  await page.goto(base + '/icons/apple-touch-icon.png');
  await seedStorage('ar', null);
  await page.goto(base + '/auth', { waitUntil: 'load' });
  await checkInstallIcons(page);

  // The sheet and its labels can appear before the first tile and camera fit.
  const waitForMap = () => page.waitForFunction(() => {
    // Home and Jobs leave room for the bottom tabs, which can exceed 10% of a short screen.
    const map = [...document.querySelectorAll('iframe[data-wind-map]')].find(el =>
      el.clientWidth >= innerWidth - 4 && el.clientHeight >= innerHeight - 80)?.contentWindow;
    return map?.windBaseTile && !map.windTileFailed && map.windMap?.loaded()
      && map.windMap.areTilesLoaded() && !map.windMap.isMoving();
  }, null, { timeout: 30_000 });

  async function seedStorage(lang, token, { freshGuide = false } = {}) {
    await page.evaluate(({ lang, token, freshGuide }) => {
      localStorage.setItem('language', lang);
      localStorage.setItem('theme', 'day');
      localStorage.setItem('onboarded', '1');
      if (token) localStorage.setItem('token', token);
      else localStorage.removeItem('token');
      const flags = JSON.parse(localStorage.getItem('wind.guides.v1') ?? '{}');
      if (freshGuide) delete flags.pin_drag;
      else flags.pin_drag = Date.now();
      localStorage.setItem('wind.guides.v1', JSON.stringify(flags));
    }, { lang, token, freshGuide });
  }

  for (const lang of ['ar', 'en']) {
    const c = copy[lang];
    if (lang !== 'ar') {
      await seedStorage(lang, null);
      await page.goto(base + '/auth', { waitUntil: 'domcontentloaded' });
    }
    const button = name => page.getByRole('button', { name, exact: true });
    await button(c.signIn).waitFor();
    await page.evaluate(() => document.fonts.ready);
    if (await page.evaluate(() => window.innerHeight >= 700)) {
      await page.waitForFunction(() => document.querySelector('[data-testid="auth-hills"] img')?.naturalWidth > 0);
    }
    reports.push(await auditPage(page, 'auth-entry', lang, { outDir, alwaysShot: true }));
    await button(c.showPassword).click();
    await button(c.hidePassword).click();
    await checkPasswordAfterHelp(page, c);
    await button(c.signUp).click();
    await button(c.createAccount).waitFor();
    reports.push(await auditPage(page, 'auth-register', lang, { outDir, alwaysShot: true }));
    await page.getByRole('link', { name: c.backToSignIn, exact: true }).click();
    await button(c.signIn).waitFor();
    await seedStorage(lang, seed.rides[lang].token, { freshGuide: true });

    // 1. Home peek + expand/collapse on real Android screen (wait for seeded active strip before auditing peek)
    await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: c.whereTo, exact: false }).or(page.getByRole('button', { name: c.personalSendWhere, exact: false })).first().waitFor();
    await page.getByText(c.findingTitle, { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await waitForMap();
    reports.push(await auditPage(page, 'a53-01-home-peek', lang, { outDir, minMapPct: 35, alwaysShot: true, settleMs: 900 }));
    await page.getByRole('button', { name: c.sheetExpand, exact: true }).first().click();
    reports.push(await auditPage(page, 'a53-01b-home-expanded', lang, { outDir, expectMapOpen: true, alwaysShot: lang === 'ar', settleMs: 500 }));
    await page.getByRole('button', { name: c.sheetCollapse, exact: true }).first().click();

    // 2. Book Pin step + REAL touchscreen drag on the physical Android GPU!
    await page.goto(`${base}/book?service=parcel&from=ramallah&to=nablus`, { waitUntil: 'domcontentloaded' });
    await waitForMap();
    const waitForRoad = () => page.waitForFunction(() => {
      const view = [...document.querySelectorAll('iframe[data-wind-map]')].find(el => el.clientHeight >= innerHeight * 0.9)?.contentWindow;
      return view?.windState?.road?.length > 2 && view.windMap?.getSource('road')?.serialize()?.data?.geometry?.type === 'LineString';
    }, undefined, { timeout: 30000 });
    await waitForRoad();
    reports.push(await auditPage(page, 'a53-02-book-trip-peek', lang, { outDir, minMapPct: 32, alwaysShot: lang === 'ar', settleMs: 900 }));
    await page.getByRole('button', { name: new RegExp(`^${c.pickup.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`) }).first().click();
    await page.getByRole('button', { name: c.setOnMap, exact: true }).click();
    await waitForMap();
    reports.push(await auditPage(page, 'a53-02b-book-pin-fresh', lang, { outDir, minMapPct: 42, alwaysShot: true, settleMs: 600 }));
    if (await page.evaluate(() => innerHeight >= 520)) await button(c.guidePinDrag).waitFor();
    // Real single-finger touch drag across the map center (dismisses PinDragCoach and settles pin)
    const cdpSession = await page.context().newCDPSession(page);
    const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const mapCenter = () => page.evaluate(() => document.querySelector('iframe[data-wind-map]').contentWindow.windMap.getCenter().toArray());
    const beforeDrag = await mapCenter();
    const cx = Math.round(vp.w / 2), cy = Math.round(vp.h * 0.42);
    await cdpSession.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
    for (let dx = 10; dx <= 70; dx += 15) {
      await cdpSession.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + dx, y: cy - 10, id: 1 }] });
      await page.waitForTimeout(35);
    }
    await cdpSession.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(900);
    await cdpSession.detach().catch(() => {});
    await waitForMap();
    await button(c.guidePinDrag).waitFor({ state: 'hidden' });
    assert.notDeepEqual(await mapCenter(), beforeDrag, 'The map must move under a real touchscreen drag');
    reports.push(await auditPage(page, 'pin-after-drag', lang, { outDir, minMapPct: 42, alwaysShot: true }));
    const credits = page.frameLocator('iframe[data-wind-map]').locator('.maplibregl-ctrl-attrib-button');
    await credits.click();
    await page.frameLocator('iframe[data-wind-map]').locator('.maplibregl-ctrl-attrib-inner a').first().waitFor();
    reports.push(await auditPage(page, 'pin-open-credits', lang, { outDir, alwaysShot: true }));
    await credits.click();

    // 3. Searching Ride (WITH driver offer) -> Auto-open decision -> Cancel -> Keep (stays open) -> Collapse peek -> Cancel -> Keep (collapses!) -> Cancel -> Confirm -> Cancelled -> Order Again!
    await page.goto(`${base}/order/${seed.rides[lang].id}`, { waitUntil: 'domcontentloaded' });
    await page.getByText(c.findingTitle, { exact: true }).waitFor();
    await waitForMap();
    await page.getByRole('button', { name: c.sheetCollapse, exact: true }).waitFor();
    const cancelBtn = page.getByRole('button', { name: c.offerCancelFree, exact: true }).or(page.getByRole('button', { name: c.cancelOrder, exact: true }));
    const firstAccept = page.getByRole('button', { name: new RegExp(c.offerAcceptCash.split('{p}').join('.+')) }).first();
    await firstAccept.waitFor();
    const acceptBox = await firstAccept.boundingBox(), cancelBox = await cancelBtn.first().boundingBox();
    if (!acceptBox || !cancelBox || acceptBox.y + acceptBox.height > cancelBox.y) {
      behavioralFailures.push(`[${lang}] ${model}: First offer Accept is not fully visible above Cancel on auto-opened sheet`);
    }
    reports.push(await auditPage(page, 'a53-03a-order-searching-offers-open', lang, { outDir, expectMapOpen: true, alwaysShot: true, settleMs: 800 }));
    await cancelBtn.first().click();
    await page.waitForTimeout(450);
    if (await page.getByRole('button', { name: c.offerCancelFree, exact: true }).count() > 0) {
      behavioralFailures.push(`[${lang}] ${model}: Duplicate footer Cancel visible while CancelOrderCard is open`);
    }
    reports.push(await auditPage(page, 'a53-03b-order-cancel-open', lang, { outDir, expectMapOpen: true, alwaysShot: true, settleMs: 450 }));
    await page.getByRole('button', { name: c.keepMyRide, exact: true }).click();
    await page.waitForTimeout(450);
    if (await page.getByRole('button', { name: c.sheetCollapse, exact: true }).count() === 0) {
      behavioralFailures.push(`[${lang}] ${model}: Keep did not return to open offers sheet`);
    }
    await page.getByRole('button', { name: c.sheetCollapse, exact: true }).click();
    await page.waitForTimeout(450);
    await page.getByRole('button', { name: c.sheetExpand, exact: true }).waitFor();
    reports.push(await auditPage(page, 'a53-03a-order-searching-offers', lang, { outDir, minMapPct: 35, alwaysShot: true, settleMs: 600 }));
    await cancelBtn.first().click();
    await page.waitForTimeout(450);
    await page.getByRole('button', { name: c.keepMyRide, exact: true }).click();
    await page.waitForTimeout(450);
    if (await page.getByRole('button', { name: c.sheetExpand, exact: true }).count() === 0) {
      behavioralFailures.push(`[${lang}] ${model}: Keep did not collapse sheet back to map peek`);
    }
    await cancelBtn.first().click();
    await page.waitForTimeout(350);
    await page.getByRole('radio', { name: c.cancelReason_plans, exact: true }).click();
    await page.getByRole('button', { name: c.cancelRideFree, exact: true }).click();
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: c.orderAgain, exact: true }).first().click();
    await waitForMap();
    await waitForRoad();
    await page.getByTestId('booking-action').getByRole('button', { name: new RegExp(c.rideRequestCash.split('{p}').join('.+')), disabled: false }).waitFor();
    reports.push(await auditPage(page, 'a53-03c-book-after-cancel-order-again', lang, { outDir, minMapPct: 34, alwaysShot: true, settleMs: 1000 }));

    // 4. Driver active order + ProblemSheetCard on real phone
    await seedStorage(lang, seed.driver);
    await page.goto(`${base}/order/${seed.parcel}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: c.sheetExpand, exact: true }).first().click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: c.problemButton, exact: true }).first().click();
    reports.push(await auditPage(page, 'a53-04-driver-problem-sheet', lang, { outDir, expectMapOpen: true, alwaysShot: lang === 'ar', settleMs: 500 }));

    // 5. Real Android sweeps across Customer secondary, Shop, Driver Jobs (Night), Merchant, and Admin
    await seedStorage(lang, seed.rides[lang].token);
    for (const [id, path] of [
      ['a53-05-orders', '/orders'],
      ['a53-06-shop-store', `/shop/${seed.bakeryId}`],
      ['a53-07-profiles', '/profiles'],
    ]) {
      await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(800);
      reports.push(await auditPage(page, id, lang, { outDir, saveShot: true, settleMs: 450 }));
    }
    // Driver Jobs in Night mode on real Android screen
    await page.evaluate(({ lang, token }) => {
      localStorage.setItem('language', lang);
      localStorage.setItem('theme', 'night');
      localStorage.setItem('onboarded', '1');
      localStorage.setItem('token', token);
    }, { lang, token: seed.driver });
    await page.goto(`${base}/driver`, { waitUntil: 'domcontentloaded' });
    await page.getByText(c.captainLaunchOfflineNotice, { exact: true }).waitFor();
    await waitForMap();
    reports.push(await auditPage(page, 'a53-08-driver-jobs-night', lang, { outDir, minMapPct: 34, alwaysShot: true, settleMs: 500 }));

    // Merchant order & Admin merchants/support on real Android screen
    await seedStorage(lang, seed.baker);
    await page.goto(`${base}/merchant/order/${seed.shopOrderId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    reports.push(await auditPage(page, 'a53-09-merchant-order', lang, { outDir, saveShot: true, settleMs: 450 }));

    await seedStorage(lang, seed.admin);
    await page.goto(`${base}/admin/merchants`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    reports.push(await auditPage(page, 'a53-10-admin-merchants', lang, { outDir, saveShot: true, settleMs: 450 }));
  }

  // Close only our isolated test tab (never touch the user's other Chrome tabs!)
  await page.evaluate(() => localStorage.removeItem('token'));
  await page.close().catch(() => {});

  const totalFindings = reports.reduce((s, r) => s + r.findings.length, 0);
  const passed = totalFindings === 0 && behavioralFailures.length === 0 && runtimeErrors.length === 0;
  summary = { status: passed ? 'passed' : 'failed', passed, model, totalStages: reports.length, totalFindings, behavioralFailures, runtimeErrors, reports };
} catch (error) {
  primaryFailure = error;
  throw error;
} finally {
  if (page && !page.isClosed()) {
    console.error(runtimeErrors.slice(-4));
    await page.screenshot({ path: join(outDir, 'failure.png') }).catch(() => {});
    await page.close().catch(() => {});
  }
  if (browser) await browser.close().catch(() => {});
  try {
    summary = await finishPhoneReceipt(latest, {
      runId, summary, initial,
      cleanup: [
        () => tunnel.stdin.end(),
        () => { if (reversed) adb(['reverse', '--remove', `tcp:${apiPort}`]); },
        () => { if (forwarded) adb(['forward', '--remove', `tcp:${cdpPort}`]); },
      ],
      completion: fixtureCompletion,
      checkRevision: () => candidateRevision(root, revision),
    });
  } catch (error) {
    if (!primaryFailure) throw error;
    console.error('Owned fixture cleanup or final proof did not complete');
  }
}
if (summary) {
  const { model, totalFindings } = summary;
  console.log('PHONE_REAL_USER_QA:', JSON.stringify({
    runId: summary.runId, fixtureRunId: summary.fixtureRunId, revision: summary.revision, sha256: summary.sha256,
    model,
    totalStages: summary.totalStages,
    totalFindings,
    behavioralFailuresCount: behavioralFailures.length,
    runtimeErrorsCount: runtimeErrors.length,
    mapStats: reports.filter(r => r.mapFrames.length).map(r => ({ lang: r.lang, stage: r.stage, pct: r.mapFrames[0].unobstructedPct, px: r.mapFrames[0].unobstructedPx })),
  }));
  for (const r of reports) for (const f of r.findings) console.error(`[${r.lang}] ${r.stage} FINDING:`, JSON.stringify(f));
  for (const b of behavioralFailures) console.error('BEHAVIOR_FAIL:', b);
  for (const e of runtimeErrors) console.error('RUNTIME_ERROR:', JSON.stringify(e));
  assert.equal(totalFindings, 0, `${model} QA found ${totalFindings} visual/overlap/map defects`);
  assert.equal(behavioralFailures.length, 0, `${model} QA found ${behavioralFailures.length} behavioral defects`);
  assert.equal(runtimeErrors.length, 0, `${model} QA found ${runtimeErrors.length} runtime errors`);
  console.log(`PASS real-user QA: ${reports.length} stages verified on physical device ${model}`);
}
