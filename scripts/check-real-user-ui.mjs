import { callReviewedMerchant } from '../tests/support/admin-merchants.mjs';
// Permanent real-user UI, geometry, touch-obstruction, map-visibility, and end-to-end scenario QA gate.
// Exercises critical customer, booking, pin, cancel, order-again, driver, shop, merchant, admin, and guest flows
// in Arabic (RTL) and English (LTR), 390dp & 320dp, Day & Night, asserting zero overlaps, zero obstructions,
// zero crushed maps, zero duplicate cancel actions, and zero runtime/5xx errors.
// Run with --no-build to reuse the web export in .expo/real-user-qa-web. It is rebuilt anyway if the app's files changed since.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { copy } from '../src/copy.ts';
import { aloud } from '../src/model.ts';
import { apiCaller } from '../tests/support/api.mjs';
import { applyFontScale200, auditPage, checkWholeWords, checkInstallIcons, checkPasswordAfterHelp } from './lib/ui-geometry-audit.mjs';
import { actionFullyReachable, followParcelOrderAgain } from './lib/parcel-acceptance.mjs';

import { exportSources, forgetExport, savedExportMatches, startRunReport } from './lib/run-report.mjs';
import { recordWebExport } from './phone-test-server.mjs';
import { measureRemakeFrame, remakeFrameReport, remakeResizeSummary, remakeTransitionReport } from './lib/remake-geometry.mjs';

const root = resolve(import.meta.dirname, '..');
const apiPort = Number(process.env.QA_API_PORT ?? 4291);
const webPort = Number(process.env.QA_WEB_PORT ?? 4292);
const apiBase = `http://127.0.0.1:${apiPort}`;
const webBase = `http://127.0.0.1:${webPort}`;
const webDir = join(root, '.expo/real-user-qa-web');
const outDir = join(root, '.expo/real-user-qa');
mkdirSync(join(outDir, 'shots'), { recursive: true });
const runReport = startRunReport(outDir, root);

// Hermetic local SQLite database — never touches production or caller databases.
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'wind-real-user-qa-')), 'qa.sqlite');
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

const buildEnv = { ...process.env, EXPO_PUBLIC_API_URL: apiBase, EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH: '1', EXPO_UNSTABLE_TREE_SHAKING: '1' };
const sources = runReport.run.exportSources = exportSources(root, buildEnv);
if (!process.argv.includes('--no-build') || !savedExportMatches(webDir, sources, apiBase)) {
  console.log('Building web export for real-user QA...');
  forgetExport(webDir);
  const build = spawnSync(process.execPath, [join(root, 'node_modules/expo/bin/cli'), 'export', '-p', 'web', '--max-workers', '1', '--clear', '--output-dir', webDir], {
    cwd: root,
    encoding: 'utf8',
    env: buildEnv,
  });
  writeFileSync(join(outDir, 'build.log'), `${build.stdout ?? ''}${build.stderr ?? ''}`);
  assert.equal(build.status, 0, `Expo web export failed. See ${outDir}/build.log`);
  recordWebExport(webDir, sources, apiBase);
}

// Keep the real Ramallah–Nablus geometry in the visual gate. A two-point mock
// would paint a cross-country shortcut and report the wrong distance.
const roads = JSON.parse(readFileSync(join(root, 'scripts', 'screens-routes.json'), 'utf8'));
const corridor = '35.2034,31.9038;35.2544,32.2211';
assert.ok(roads[corridor]?.coordinates.length > 200 && roads[corridor].distance > 50_000);
const osrm = createServer((req, res) => {
  const raw = decodeURIComponent(new URL(req.url, apiBase).pathname.split('/').pop() ?? '');
  const points = raw.split(';').map(pair => pair.split(',').map(Number)).filter(pair => pair.length === 2 && pair.every(Number.isFinite));
  res.setHeader('Content-Type', 'application/json');
  const key = points.map(([lng, lat]) => `${lng.toFixed(4)},${lat.toFixed(4)}`).join(';');
  const road = roads[key];
  const stationary = points.length === 2 && points[0].every((v, i) => v === points[1][i]);
  if (!road && !stationary) {
    res.end(JSON.stringify({ code: 'NoRoute', routes: [] }));
    return;
  }
  const { distance, duration, coordinates } = road ?? { distance: 0, duration: 0, coordinates: points };
  res.end(JSON.stringify({ code: 'Ok', routes: [{ distance, duration, geometry: { type: 'LineString', coordinates } }] }));
});
await new Promise(r => osrm.listen(0, '127.0.0.1', r));
process.env.OSRM_URL = `http://127.0.0.1:${osrm.address().port}`;

const { server, db, promote, shutdown } = await import('../server/main.ts');
await new Promise(r => server.listen(apiPort, '127.0.0.1', r));

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const web = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, webBase).pathname);
  if (pathname.startsWith('/api/') || pathname.startsWith('/map/') || pathname.startsWith('/vendor/')) {
    // Preserve compressed tile bytes and their matching Content-Encoding. Ask the local server for identity so its
    // brotli path can never hand the browser a body/encoding pair the QA proxy mangled (15 Dec geometry rerun).
    const upstream = request(apiBase + req.url, { method: req.method, headers: { ...req.headers, host: new URL(apiBase).host, 'accept-encoding': 'identity' } }, response => {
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
await new Promise(r => web.listen(webPort, '127.0.0.1', r));

const call = apiCaller(() => `${apiBase}/api`);
async function waitForHomeMap(page) {
  await page.waitForFunction(() => {
    const host = document.querySelector('iframe[data-wind-map]')?.contentWindow;
    return host?.windBaseTile && !host.windTileFailed && host.windMap?.areTilesLoaded();
  });
}
// Probe the composited page. On Chromium the WebGL buffer and feature query can
// both contain streets while an opaque sheet leaves the *opposite* edge blank.
// This band is specific to the populated Ramallah fixture, clear of all controls.
async function checkHomeStreets(page, stage) {
  await waitForHomeMap(page);
  const shot = await page.screenshot({ path: join(outDir, 'shots', stage + '.png'), scale: 'css' });
  const bands = await page.evaluate(async encoded => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + encoded;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return [90, 110, 130].map(top => {
      const rgba = ctx.getImageData(60, top, img.width - 120, 20).data;
      return new Set(new Uint32Array(rgba.buffer)).size;
    });
  }, shot.toString('base64'));
  assert.ok(bands.every(count => count > 1), stage + ' has a blank map band: ' + bands.join(', '));
  console.log('Home street colours', stage, bands);
}

async function modeCall(path, { who, token, body, revision, expect = 200 } = {}) {
  const authToken = token ?? who?.token;
  const rev = revision ?? who?.accountProfile?.revision ?? who?.user?.accountProfile?.revision ?? 0;
  const response = await fetch(`${apiBase}/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authToken && { Authorization: `Bearer ${authToken}` }),
      'X-Wind-Mode-Revision': String(rev),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  assert.equal(response.status, expect, `${path}: ${JSON.stringify(data)}`);
  return data;
}
const pass = 'RealUserQA_2026!';
const reg = (phone, name, extra = {}) => call('/auth/register', { body: { phone, name, email: `${phone}@example.test`, password: pass, consent: true, ...extra } });

const adminAcc = await reg('0599200001', 'إدارة الاختبار');
await promote(adminAcc.user.phone);
const admin = await call('/auth/login', { body: { identifier: adminAcc.user.phone, password: pass } });

const customer = await reg('0599200002', 'ليلى حداد');
const customer2 = await reg('0599200003', 'نور سعيد');
const newCustomer = await reg('0599200008', 'سما عمر');
const driver1Acc = await reg('0599200004', 'أحمد يوسف', { registrationRole: 'driver', vehicle: 'car', plate: 'QA-4421' });
const driver2Acc = await reg('0599200005', 'كريم علي', { registrationRole: 'driver', vehicle: 'car', plate: 'QA-8832' });
const driver3Acc = await reg('0599200006', 'سامي حسن', { registrationRole: 'driver', vehicle: 'car', plate: 'QA-9910' });
const driver4Acc = await reg('0599200007', 'رامي خليل', { registrationRole: 'driver', vehicle: 'car', plate: 'QA-7740' });
for (const d of [driver1Acc, driver2Acc, driver3Acc, driver4Acc]) {
  const pending = (await call(`/admin/users?role=driver&q=${encodeURIComponent(d.user.phone)}`, { token: admin.token })).find(u => u.id === d.user.id);
  await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {
    expectedApplicationId: pending.captainApproval.applicationId,
    expectedRevision: pending.captainApproval.revision,
    expectedState: pending.captainApproval.state,
  } });
}
const driver1 = await call('/auth/login', { body: { identifier: driver1Acc.user.phone, password: pass } });
const driver2 = await call('/auth/login', { body: { identifier: driver2Acc.user.phone, password: pass } });
const driver3 = await call('/auth/login', { body: { identifier: driver3Acc.user.phone, password: pass } });
const driver4 = await call('/auth/login', { body: { identifier: driver4Acc.user.phone, password: pass } });
for (const d of [driver1, driver2, driver3, driver4]) {
  const rev = d.accountProfile?.revision ?? 0;
  const res = await modeCall('/session/captain/availability', { who: d, body: { online: true, expectedRevision: rev } });
  if (res?.accountProfile) d.accountProfile = res.accountProfile;
}

await modeCall('/me/places', { who: customer, body: { label: 'home', city: 'ramallah', note: 'دوار المنارة، شارع ركب', point: { latitude: 31.9038, longitude: 35.2034 } } });
await modeCall('/me/places', { who: customer, body: { label: 'work', city: 'nablus', note: 'دوار الشهداء، وسط البلد', point: { latitude: 32.2211, longitude: 35.2544 } } });

const baker = await reg('0599200010', 'مخبز الريحان');
const bakery = (await modeCall('/merchant/apply', { who: baker, body: {
  name: 'مخبز الريحان', category: 'bakery', city: 'tulkarm', point: { latitude: 32.3120, longitude: 35.0290 },
  phone: baker.user.phone, licenceNo: 'TK-9001', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000,
} })).merchant;
await callReviewedMerchant(call, `/admin/merchants/${bakery.id}`, { token: admin.token, body: { status: 'active', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 200, commissionBps: 1000 } });
const shopMode = await call('/session/mode', { token: baker.token, body: { mode: 'shop', expectedRevision: 0 } });
const shopRev = shopMode.accountProfile.revision;
const bread = await modeCall('/merchant/items', { token: baker.token, revision: shopRev, body: { section: 'مخبوزات', nameAr: 'خبز طابون', nameEn: 'Taboon bread', priceAgorot: 1200, requestId: randomUUID() } });
await modeCall('/merchant/settings', { token: baker.token, revision: shopRev, body: { hours: [0,1,2,3,4,5,6].map(weekday => ({ weekday, openMinute: 0, closeMinute: 1440 })), paused: false } });

async function makeOrder(who, overrides = {}) {
  const base = {
    service: 'parcel', shared: false, option: 'small', contact: who.user.phone,
    pickupCity: 'ramallah', dropoffCity: 'nablus',
    pickupPoint: { latitude: 31.9038, longitude: 35.2034 },
    dropoffPoint: { latitude: 32.2211, longitude: 35.2544 },
    pickupNote: 'دوار المنارة', dropoffNote: 'دوار الشهداء', detail: 'طرد كتب', loadingHelp: false,
    ...overrides,
  };
  if (overrides.pricing === 'smart') {
    const priced = await modeCall('/price', { who, body: { service: base.service, pickupCity: base.pickupCity, dropoffCity: base.dropoffCity, option: base.option, pickupPoint: base.pickupPoint, dropoffPoint: base.dropoffPoint } });
    return modeCall('/orders', { who, body: { ...base, pricing: 'smart', quotedPrice: priced.price } });
  }
  return modeCall('/orders', { who, body: base });
}

const orderSearchingOffers = await makeOrder(customer, { service: 'ride', option: '1', pricing: 'smart', detail: '' });
const offerBasePrice = orderSearchingOffers.recommendedPrice ?? orderSearchingOffers.price;
await modeCall(`/jobs/${orderSearchingOffers.id}/offer`, { who: driver3, body: { price: offerBasePrice } });
await modeCall(`/jobs/${orderSearchingOffers.id}/offer`, { who: driver2, body: { price: offerBasePrice + 2 } });

const orderAssigned = await makeOrder(customer, { service: 'parcel', detail: 'صندوق هدايا' });
await modeCall(`/jobs/${orderAssigned.id}/accept`, { who: driver1, body: {} });
await modeCall('/location', { who: driver1, body: { latitude: 31.9150, longitude: 35.2060, heading: 180 } });
const shareLink = await modeCall(`/orders/${orderAssigned.id}/share`, { who: customer, body: {} });

const orderAtPickup = await makeOrder(customer2, { service: 'ride', option: '1', detail: '' });
await modeCall(`/jobs/${orderAtPickup.id}/accept`, { who: driver4, body: {} });
await modeCall('/location', { who: driver4, body: { latitude: 31.9038, longitude: 35.2034, heading: 90 } });
await modeCall(`/orders/${orderAtPickup.id}/advance`, { who: driver4, body: { expectedStatus: 'assigned', requestId: randomUUID() } });

const orderInTransit = await makeOrder(customer2, { service: 'parcel', detail: 'طرد في الطريق' });
await modeCall(`/jobs/${orderInTransit.id}/accept`, { who: driver1, body: {} });
const atPickupParcel = await modeCall(`/orders/${orderInTransit.id}/advance`, { who: driver1, body: { expectedStatus: 'assigned', requestId: randomUUID() } });
await modeCall(`/orders/${orderInTransit.id}/advance`, { who: driver1, body: { expectedStatus: 'at_pickup', code: orderInTransit.pickupCode ?? atPickupParcel.pickupCode, requestId: randomUUID() } });

const orderCompleted = await makeOrder(customer, { service: 'parcel', detail: 'طرد مكتمل',
  pickupNote: 'بوابة اختبار الإيصال', dropoffNote: 'باب اختبار الإيصال',
});
db.prepare("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?").run(Date.now() - 60_000, Date.now() - 60_000, orderCompleted.id);

const orderShop = await modeCall('/orders', { who: customer, body: {
  service: 'shop', merchantId: bakery.id, lines: [{ itemId: bread.id, qtyMilli: 2000, policy: 'remove' }],
  dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.3150, longitude: 35.0250 }, dropoffNote: 'عمارة الأمل', contact: customer.user.phone,
} });

const browser = await chromium.launch({ headless: true });
const allReports = [];
const runtimeErrors = [];
const behavioralFailures = [];
const parcelAgain = (page, c, order, source, stage, sourceLandmark) => followParcelOrderAgain(page, {
  base: webBase, source, stage, sourceLandmark, againLabel: c.orderAgain,
  parcel: { id: order.id, pickupLabel: `${c.pickup}: ${order.pickupNote}`, dropoffLabel: `${c.dropoff}: ${order.dropoffNote}` },
});

async function withSession(lang, token, { viewport = { width: 390, height: 844 }, theme = 'day', freshGuide = false, onboarded = true, observeRequests = false } = {}, fn) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    ...(observeRequests && { serviceWorkers: 'block' }),
    locale: lang === 'ar' ? 'ar-PS' : 'en-GB',
    reducedMotion: 'reduce',
    permissions: ['geolocation'],
    geolocation: { latitude: 31.9038, longitude: 35.2034, accuracy: 12 },
  });
  await ctx.addInitScript(seedBrowserSession, { lang, token, theme, freshGuide, onboarded });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12_000);
  watchPageErrors(page, lang);
  try {
    await fn(page, copy[lang]);
  } catch (error) {
    console.error(page.url(), await page.locator("body").innerText(), runtimeErrors.slice(-3));
    await page.screenshot({ path: join(outDir, "failure.png") });
    throw error;
  } finally {
    await ctx.close();
  }
}

function seedBrowserSession({ lang, token, theme, freshGuide, onboarded }) {
  if (sessionStorage.getItem('qa_seeded')) return;
  sessionStorage.setItem('qa_seeded', '1');
  localStorage.clear();
  localStorage.setItem('language', lang);
  localStorage.setItem('theme', theme);
  if (onboarded) localStorage.setItem('onboarded', '1');
  if (token) localStorage.setItem('token', token);
  if (!freshGuide) localStorage.setItem('wind.guides.v1', JSON.stringify({ pin_drag: Date.now() }));
}

function watchPageErrors(page, lang) {
  const report = (type, msg) => runtimeErrors.push({ lang, url: page.url(), type, msg });
  page.on('pageerror', error => report('pageerror', error.message));
  page.on('console', message => {
    if (message.type() === 'error') report('console.error', message.text());
  });
  page.on('response', response => {
    if (response.status() >= 500) report('http5xx', `${response.status()} ${response.url()}`);
  });
}

// Wind 6 ServiceTiles. Measure the untransformed box so selection and entrance motion
// cannot change the result. The 480 px objects are reserved for the tall layout.
async function checkServiceArt(tiles, { height, dp, pixels }) {
  const page = tiles.page();
  await page.setViewportSize({ width: 390, height });
  const images = tiles.locator('img');
  await images.nth(2).waitFor({ state: 'attached' });
  const tile = await tiles.first().elementHandle();
  await page.waitForFunction(({ tile, dp }) => tile.querySelector('img')?.parentElement.offsetWidth === dp, { tile, dp });
  const sizes = await images.evaluateAll(nodes => Promise.all(nodes.map(async img => {
    await img.decode();
    return [img.naturalWidth, img.naturalHeight, img.parentElement.offsetWidth, img.parentElement.offsetHeight];
  })));
  assert.deepEqual(sizes, Array(3).fill([pixels, pixels, dp, dp]), `Service artwork at 390×${height}`);
}

// A hit-test on a tall order can pass even if part of its countdown stays under
// the pinned action. Bring each message into view and check every rendered line.
async function checkMerchantDeadline(page, c) {
  const order = page.getByRole('button', { name: /W-\d+/ }).first();
  const timer = order.getByText(c.merchantAcceptTimer.split('{t}')[0].trim());
  const warning = page.getByText(c.merchantAcceptTimeout);
  for (const message of [timer, warning]) {
    assert.equal(await message.count(), 1, 'The merchant needs one live clock and one cancellation warning');
    const covered = await message.evaluate(el => {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const row = el.closest('[role="button"]') ?? el;
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].filter(r => r.width > 1 && [r.top + 1, r.bottom - 1]
        .some(y => !row.contains(document.elementFromPoint(r.left + r.width / 2, y)))).length;
    });
    assert.equal(covered, 0, 'The full merchant deadline and warning must clear the footer');
  }
  assert.ok(await page.getByRole('button', { name: c.merchantNewOrder, exact: true }).evaluate(actionFullyReachable));
}

// At double text size the four tabs may flow onto two rows. A word must stay intact.
async function checkMerchantTabs(page, c, lang) {
  await page.setViewportSize({ width: 320, height: 568 });
  const bar = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: c.shopItems, exact: true }) });
  await bar.waitFor();
  const filters = page.getByRole('radiogroup', { name: c.merchantInbox, exact: true });
  const radios = filters.getByRole('radio');
  await radios.nth(3).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const labels = await radios.allTextContents();
  assert.deepEqual(labels.map(text => aloud(text).match(/^(.+) \d+$/)?.[1]),
    [c.merchantFilter_new, c.merchantFilter_preparing, c.merchantFilter_ready, c.merchantFilter_done]);
  assert.equal(await filters.getByRole('radio', { checked: true }).count(), 1);
  const intact = () => checkWholeWords(filters, 'Merchant order filters must keep each word intact');
  await intact();
  await applyFontScale200(page);
  await intact();
  assert.equal(await bar.getByRole('tab').count(), 4);
  for (const label of [c.orders, c.shopItems, c.merchantMode, c.account]) {
    const tab = bar.getByRole('tab', { name: label, exact: true });
    const word = tab.getByText(label, { exact: true });
    const lines = await word.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].filter(r => r.width > 1).map(r => r.top)).size;
    });
    assert.equal(lines, 1, lang + ' merchant tab splits ' + label);
    assert.ok(await tab.evaluate(actionFullyReachable), lang + ' merchant tab unreachable ' + label);
  }
  allReports.push(await auditPage(page, '15a-merchant-tabs-200pct', lang, { outDir, alwaysShot: true }));
}

let finished = false;
try {
  // Exercise the live acceptance clock before the longer journeys use up its five minutes.
  for (const lang of ['ar', 'en']) {
    await withSession(lang, baker.token, { viewport: { width: 320, height: 568 } }, async (page, c) => {
      await page.goto(webBase + '/merchant');
      await checkMerchantTabs(page, c, lang);
      await checkMerchantDeadline(page, c);
    });
  }

  for (const lang of ['ar', 'en']) {
    const c = copy[lang];

    // FLOW 0: Guest — Welcome landscape (G-18) + uppercase Track token (G-20)
    await withSession(lang, null, { viewport: { width: 844, height: 390 }, onboarded: false }, async (page) => {
      await page.goto(webBase + '/welcome', { waitUntil: 'domcontentloaded' });
      const startBtn = page.getByRole('button', { name: c.welcomeStart, exact: true });
      await startBtn.waitFor();
      const box = await startBtn.boundingBox();
      if (!box || box.y + box.height > 390) {
        behavioralFailures.push(`[${lang}] Welcome Start button below landscape fold: ${JSON.stringify(box)}`);
      }
      allReports.push(await auditPage(page, '00-welcome-landscape', lang, { outDir, alwaysShot: true }));
      await page.setViewportSize({ width: 568, height: 320 });
      await applyFontScale200(page);
      const language = page.getByRole('button', { name: c.languageSwitch, exact: true });
      assert.ok(await language.evaluate(actionFullyReachable), 'Welcome language switch must clear the sheet at 200%');
      allReports.push(await auditPage(page, '00-welcome-landscape-200pct', lang, { outDir, alwaysShot: true }));
      await startBtn.scrollIntoViewIfNeeded();
      assert.ok(await startBtn.evaluate(actionFullyReachable), 'Welcome Start must remain reachable at 200%');
    });
    // Reach each slide and its footer. A screenshot of the first slide cannot detect a broken transition.
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
      await withSession(lang, null, { viewport, onboarded: false }, async page => {
        await page.goto(webBase + '/tour', { waitUntil: 'domcontentloaded' });
        const titles = [c.tourRideTitle, c.tourParcelTitle, c.tourShopTitle, c.tourCashTitle];
        for (const [i, title] of titles.entries()) {
          await page.getByText(title, { exact: true }).waitFor();
          if (i) assert.equal(await page.getByText(titles[i - 1], { exact: true }).count(), 0, 'previous slide still mounted');
          const last = i === titles.length - 1;
          const action = page.getByRole('button', { name: last ? c.tourDone : c.next, exact: true });
          const stage = `00c-tour-${viewport.width}-${i + 1}`;
          allReports.push(await auditPage(page, stage, lang, { outDir, alwaysShot: viewport.width === 320, saveShot: true }));
          const box = await action.boundingBox();
          assert.ok(box && box.height >= 44 && box.width >= 44 && box.x >= 0 && box.y >= 0 &&
            box.x + box.width <= viewport.width && box.y + box.height <= viewport.height, `${lang} ${stage} footer: ${JSON.stringify(box)}`);
          if (!last) await action.click();
        }
      });
    }
    // The root stack redirects a fresh, non-onboarded /auth visit to /welcome.
    await withSession(lang, null, { onboarded: true }, async (page) => {
      await page.goto(webBase + '/auth', { waitUntil: 'domcontentloaded' });
      await checkInstallIcons(page);
      const signInBtn = page.getByRole('button', { name: c.signIn, exact: true });
      const identifierInput = page.getByLabel(c.identifier, { exact: true });
      await signInBtn.waitFor();
      await identifierInput.waitFor();
      assert.ok(await page.locator('[aria-live="polite"]').count() >= 1, `${lang} auth mounts polite AnnouncementRegion`);
      assert.notEqual(await identifierInput.getAttribute('aria-invalid'), 'true', `${lang} valid auth input is not aria-invalid`);
      const signInBox = await signInBtn.boundingBox();
      assert.ok(signInBox && signInBox.width >= 44 && signInBox.height >= 44, `${lang} sign-in touch target >= 44px`);
      allReports.push(await auditPage(page, '00d-auth-signin', lang, { outDir, alwaysShot: true }));
      await page.getByRole('button', { name: c.signUp, exact: true }).click();
      await page.getByRole('button', { name: c.createAccount, exact: true }).waitFor();
      await page.getByLabel(c.name, { exact: true }).waitFor();
      allReports.push(await auditPage(page, '00d-auth-signup', lang, { outDir, alwaysShot: true }));
      await page.goto(webBase + '/help', { waitUntil: 'domcontentloaded' });
      await page.getByText(c.appTour).waitFor(); // ListRow wraps its visible text in bidi isolates.
      allReports.push(await auditPage(page, '00e-help-guest', lang, { outDir, saveShot: true }));
    });
    for (const theme of ['day', 'night']) {
      await withSession(lang, null, { viewport: { width: 320, height: 568 }, theme }, async page => {
        await page.goto(webBase + '/auth', { waitUntil: 'domcontentloaded' });
        await page.getByLabel(c.identifier, { exact: true }).waitFor();
        await page.getByRole('button', { name: c.languageSwitch, exact: true }).waitFor();
        await applyFontScale200(page);
        allReports.push(await auditPage(page, `00f-signin-320-200pct-${theme}`, lang, { outDir, alwaysShot: true }));
      });
    }
    await withSession(lang, null, {}, async (page) => {
      const upperToken = shareLink.token.toUpperCase();
      await page.goto(`${webBase}/track/${upperToken}`, { waitUntil: 'domcontentloaded' });
      await page.getByText(c.trackTitle, { exact: true }).waitFor();
      if (await page.getByText(c.trackEnded, { exact: true }).count()) {
        behavioralFailures.push(`[${lang}] Uppercase /track token wrongly showed trackEnded`);
      }
      allReports.push(await auditPage(page, '00b-track-uppercase', lang, { outDir, saveShot: true }));
    });

    // Browser geometry, form state and autofill. Device acceptance is separate.
    for (const [width, height] of [[320, 568], [430, 932], [711, 1138], [844, 390]]) {
      await withSession(lang, null, { viewport: { width, height }, theme: width === 320 ? 'night' : 'day' }, async page => {
        const button = name => page.getByRole('button', { name, exact: true });
        const password = page.getByLabel(c.password, { exact: true });
        await page.goto(webBase + '/auth');
        await button(c.signIn).waitFor();
        await page.evaluate(() => document.fonts.ready);
        const hills = page.getByTestId('auth-hills');
        if (height >= 700) {
          await hills.locator('img').evaluate(img => img.decode());
          const crop = await hills.boundingBox();
          assert.ok(crop && crop.height <= 0.2 * height && crop.width > crop.height, 'Keep the hills above the form in a shallow crop');
          const submit = await button(c.signIn).boundingBox();
          assert.ok(submit && submit.y + submit.height <= height, 'Sign in stays above the fold');
        } else assert.equal(await hills.count(), 0);
        allReports.push(await auditPage(page, `auth-${width}`, lang, { outDir, alwaysShot: true }));
        assert.equal(await password.evaluate(input => input.type), 'password');
        assert.equal(await password.getAttribute('autocomplete'), 'current-password');
        await password.fill('private-test-value');
        await button(c.showPassword).click();
        assert.equal(await password.evaluate(input => input.type), 'text');
        assert.equal(await password.inputValue(), 'private-test-value');
        await button(c.hidePassword).click();
        assert.equal(await password.evaluate(input => input.type), 'password');
        await checkPasswordAfterHelp(page, c);
        await button(c.signUp).click();
        await button(c.createAccount).waitFor();
        assert.equal(await password.inputValue(), '');
        assert.equal(await password.getAttribute('autocomplete'), 'new-password');
        allReports.push(await auditPage(page, `signup-${width}`, lang, { outDir, saveShot: true }));
        await page.getByRole('link', { name: c.backToSignIn, exact: true }).click();
        await button(c.signIn).waitFor();
        await applyFontScale200(page);
        allReports.push(await auditPage(page, `auth-200pct-${width}`, lang, { outDir, alwaysShot: true }));
        await button(c.signIn).scrollIntoViewIfNeeded();
        allReports.push(await auditPage(page, `auth-submit-200pct-${width}`, lang, { outDir, alwaysShot: true }));
      });
    }

    // A new customer sees the large objects. Active orders and enlarged text keep the compact set.
    await withSession(lang, newCustomer.token, {}, async page => {
      await page.goto(webBase + '/');
      const group = page.getByRole('radiogroup', { name: c.personalServices });
      const tiles = group.getByRole('radio');
      await tiles.nth(2).waitFor();
      await checkHomeStreets(page, lang + '-fresh-home');
      for (const label of [c.personalRide, c.personalSend, c.personalShop]) {
        const tile = group.getByRole('radio', { name: label, exact: true });
        await tile.click();
        assert.equal(await tile.getAttribute('aria-checked'), 'true');
        assert.equal(await group.getByRole('radio', { checked: true }).count(), 1);
      }
      await checkServiceArt(tiles, { height: 700, dp: 44, pixels: 256 });
      await checkServiceArt(tiles, { height: 568, dp: 36, pixels: 256 });
      await checkServiceArt(tiles, { height: 844, dp: 76, pixels: 480 });
      await checkHomeStreets(page, lang + '-resized-home');
      allReports.push(await auditPage(page, '01-new-home', lang, { outDir, minMapPct: 38, alwaysShot: true }));
      await applyFontScale200(page);
      await checkHomeStreets(page, lang + '-large-home');
      allReports.push(await auditPage(page, '01-new-home-200pct', lang, { outDir, minMapPct: 28, alwaysShot: true }));
    });
    // FLOW 1: Home peek (minMapPct >= 38%) + Expanded sheet (topBar & locate unobstructed!)
    await withSession(lang, customer.token, {}, async (page) => {
      await page.goto(webBase + '/', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: c.whereTo, exact: false }).or(page.getByRole('button', { name: c.personalSendWhere, exact: false })).first().waitFor();
      await waitForHomeMap(page);
      allReports.push(await auditPage(page, '01-home-peek', lang, { outDir, minMapPct: 38, alwaysShot: lang === 'ar', saveShot: true }));
      const expand = page.getByRole('button', { name: c.sheetExpand, exact: true });
      await expand.first().click();
      await page.waitForTimeout(300);
      allReports.push(await auditPage(page, '01b-home-expanded', lang, { outDir, expectMapOpen: true, alwaysShot: lang === 'ar', saveShot: true }));
      // 200% accessibility text scale check on Home peek
      await page.getByRole('button', { name: c.sheetCollapse, exact: true }).first().click();
      await applyFontScale200(page);
      allReports.push(await auditPage(page, '01c-home-peek-200pct', lang, { outDir, minMapPct: 28, saveShot: true }));
    });
    // Landscape side-sheet check (Ember 2 F1 regression: side header must stay visible and unobstructed)
    await withSession(lang, customer.token, { viewport: { width: 844, height: 390 } }, async (page) => {
      await page.goto(webBase + '/book?service=ride&from=ramallah&to=nablus', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      allReports.push(await auditPage(page, '01d-book-landscape-side-sheet', lang, { outDir, saveShot: true }));
    });

    // FLOW 2: Book Trip + Fresh Parcel Pin (390dp and narrow 320dp)
    for (const [tag, vp, minTripPct] of [['390', { width: 390, height: 844 }, 34], ['320', { width: 320, height: 568 }, 24]]) {
      await withSession(lang, customer.token, { viewport: vp, freshGuide: true }, async (page) => {
        await page.goto(webBase + '/book?service=parcel&from=ramallah&to=nablus', { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(1000);
        allReports.push(await auditPage(page, `02-book-trip-peek-${tag}`, lang, { outDir, minMapPct: minTripPct, alwaysShot: lang === 'ar', saveShot: true }));
        const pickupBtn = page.getByRole('button', { name: new RegExp(`^${c.pickup.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`) });
        await pickupBtn.first().click();
        await page.waitForTimeout(350);
        allReports.push(await auditPage(page, `02b-book-search-${tag}`, lang, { outDir, saveShot: true }));
        assert.ok(await page.locator('iframe[data-wind-map]').isHidden(), 'Search must hide the map including its keyboard targets');
        await page.getByRole('button', { name: c.setOnMap, exact: true }).click();
        await page.waitForTimeout(1400);
        allReports.push(await auditPage(page, `02c-book-pin-parcel-fresh-${tag}`, lang, { outDir, minMapPct: 45, alwaysShot: lang === 'ar', saveShot: true }));
        const map = page.frameLocator('iframe[data-wind-map]');
        const toggle = map.locator('.maplibregl-ctrl-attrib-button');
        const tip = page.getByRole('button', { name: c.guidePinDrag, exact: true });
        await tip.waitFor();
        await toggle.click();
        await map.locator('.maplibregl-ctrl-attrib-inner a').first().waitFor();
        await tip.waitFor({ state: 'hidden' });
        const target = await toggle.boundingBox();
        assert.ok(target && target.width >= 44 && target.height >= 44, 'Map credits need a 44px touch target');
        allReports.push(await auditPage(page, `02d-pin-credits-${tag}`, lang, { outDir, alwaysShot: true }));
        await toggle.click();
        await map.locator('.maplibregl-ctrl-attrib-inner').waitFor({ state: 'hidden' });
        if (tag === '390') {
          await page.context().setGeolocation(null);
          await page.getByRole('button', { name: c.useLocation, exact: true }).click();
          await page.getByTestId('pin-notice').waitFor();
          await toggle.click();
          await page.getByTestId('pin-notice').waitFor({ state: 'hidden' });
          allReports.push(await auditPage(page, '02e-pin-credits-location-failure', lang, { outDir, alwaysShot: true }));
        } else {
          await page.setViewportSize({ width: 568, height: 320 });
          allReports.push(await auditPage(page, '02f-pin-landscape', lang, { outDir, alwaysShot: true }));
          await applyFontScale200(page);
          allReports.push(await auditPage(page, '02g-pin-landscape-200pct', lang, { outDir, alwaysShot: true }));
          const landscapeCredits = await toggle.boundingBox();
          assert.ok(landscapeCredits && landscapeCredits.x >= 568 / 2, 'Short landscape pin credits stay opposite the left tool strip');
          await toggle.click();
          await map.locator('.maplibregl-ctrl-attrib-inner').waitFor();
          await tip.waitFor({ state: 'hidden' });
          allReports.push(await auditPage(page, '02h-pin-landscape-credits-200pct', lang, { outDir, alwaysShot: true }));
          await toggle.click();
          await map.locator('.maplibregl-ctrl-attrib-inner').waitFor({ state: 'hidden' });
          await page.setViewportSize(vp);
          allReports.push(await auditPage(page, '02i-pin-portrait-200pct', lang, { outDir, alwaysShot: true }));
          await page.context().setGeolocation(null);
          await page.getByRole('button', { name: c.useLocation, exact: true }).click();
          await page.getByTestId('pin-notice').waitFor();
          await applyFontScale200(page);
          allReports.push(await auditPage(page, '02j-pin-location-error-320', lang, { outDir, alwaysShot: true }));
          await toggle.click();
          await page.getByTestId('pin-notice').waitFor({ state: 'hidden' });
          allReports.push(await auditPage(page, '02k-pin-credits-location-error-200pct', lang, { outDir, alwaysShot: true }));
          await toggle.click();
          await page.getByTestId('pin-notice').waitFor();
          await page.setViewportSize({ width: 568, height: 320 });
          allReports.push(await auditPage(page, '02l-pin-landscape-error-200pct', lang, { outDir, alwaysShot: true }));
          const notice = await page.getByTestId('pin-notice').boundingBox();
          const pin = await map.locator('#pin').boundingBox();
          assert.ok(notice && pin && (notice.x >= pin.x + pin.width || notice.y + notice.height <= pin.y), 'Location notice must leave the pin visible');
        }
      });
    }

    // FLOW 3A: Searching Ride (WITH offers) -> Auto-open decision -> Cancel -> Keep (stays open) -> Collapse peek (minMapPct >= 35) -> Cancel -> Keep (collapses!) -> 711x1138 peek -> Confirm -> Cancelled -> Order Again (map >= 34%)
    let offersRideId;
    await withSession(lang, customer.token, { observeRequests: true }, async (page) => {
      const freshRide = lang === 'ar' ? orderSearchingOffers : await makeOrder(customer, { service: 'ride', option: '1', pricing: 'smart', detail: '' });
      offersRideId = freshRide.id;
      if (lang !== 'ar') {
        const offerBase = freshRide.recommendedPrice ?? freshRide.price;
        await modeCall(`/jobs/${freshRide.id}/offer`, { who: driver3, body: { price: offerBase } });
        await modeCall(`/jobs/${freshRide.id}/offer`, { who: driver2, body: { price: offerBase + 2 } });
      }
      await page.goto(`${webBase}/order/${freshRide.id}`, { waitUntil: 'domcontentloaded' });
      await page.getByText(c.findingTitle, { exact: true }).waitFor();
      // On 390x844 an offer's Accept would be cut at peek, so the sheet opens itself once with Accept visible above Cancel.
      await page.getByRole('button', { name: c.sheetCollapse, exact: true }).waitFor();
      const cancelFooter = page.getByRole('button', { name: c.offerCancelFree, exact: true }).or(page.getByRole('button', { name: c.cancelOrder, exact: true }));
      const firstAccept = page.getByRole('button', { name: new RegExp(c.offerAcceptCash.split('{p}').join('.+')) }).first();
      await firstAccept.waitFor();
      const acceptBox = await firstAccept.boundingBox(), cancelBox = await cancelFooter.first().boundingBox();
      if (!acceptBox || !cancelBox || acceptBox.y + acceptBox.height > cancelBox.y) {
        behavioralFailures.push(`[${lang}] First offer Accept is not fully visible above Cancel on auto-opened sheet: accept=${JSON.stringify(acceptBox)} cancel=${JSON.stringify(cancelBox)}`);
      }
      allReports.push(await auditPage(page, '03a-order-searching-offers-open', lang, { outDir, expectMapOpen: true, alwaysShot: lang === 'ar', saveShot: true }));
      await cancelFooter.first().click();
      await page.waitForTimeout(350);
      // Verify focused cancel decision: no duplicate footer cancel and no offers header behind it!
      if (await page.getByRole('button', { name: c.offerCancelFree, exact: true }).count() > 0) {
        behavioralFailures.push(`[${lang}] Duplicate footer Cancel button remained visible while CancelOrderCard was open`);
      }
      if (await page.getByText(c.driverOffers, { exact: true }).count() > 0) {
        behavioralFailures.push(`[${lang}] Competing driver offers header remained visible while CancelOrderCard was open`);
      }
      allReports.push(await auditPage(page, '03b-order-cancel-card-open-offers', lang, { outDir, expectMapOpen: true, alwaysShot: true, saveShot: true }));
      // Tap Keep from an auto-opened decision sheet -> sheet returns open (Collapse present).
      await page.getByRole('button', { name: c.keepMyRide, exact: true }).click();
      await page.waitForTimeout(350);
      if (await page.getByRole('button', { name: c.sheetCollapse, exact: true }).count() === 0) {
        behavioralFailures.push(`[${lang}] Tapping Keep did not return to the open offers sheet`);
      }
      // Collapse the offers sheet -> stays collapsed at peek with >= 35% map visible.
      await page.getByRole('button', { name: c.sheetCollapse, exact: true }).click();
      await page.waitForTimeout(350);
      await page.getByRole('button', { name: c.sheetExpand, exact: true }).waitFor();
      allReports.push(await auditPage(page, '03a-order-searching-offers-peek', lang, { outDir, minMapPct: 35, alwaysShot: lang === 'ar', saveShot: true }));
      // Open Cancel from collapsed peek -> tap Keep -> verify sheet collapses back to peek (Expand returns)!
      await cancelFooter.first().click();
      await page.waitForTimeout(300);
      await page.getByRole('button', { name: c.keepMyRide, exact: true }).click();
      await page.waitForTimeout(350);
      if (await page.getByRole('button', { name: c.sheetExpand, exact: true }).count() === 0) {
        behavioralFailures.push(`[${lang}] Tapping Keep did not restore sheet back to collapsed map peek`);
      }
      // Tall window (711x1138 at 100% text): offers fit at peek with Accept visible above Cancel.
      await withSession(lang, customer.token, { viewport: { width: 711, height: 1138 } }, async (tallPage) => {
        await tallPage.goto(`${webBase}/order/${offersRideId}`, { waitUntil: 'domcontentloaded' });
        await tallPage.getByText(c.findingTitle, { exact: true }).waitFor();
        await tallPage.getByRole('button', { name: c.sheetExpand, exact: true }).waitFor();
        const tallAccept = tallPage.getByRole('button', { name: new RegExp(c.offerAcceptCash.split('{p}').join('.+')) }).first();
        const tallCancel = tallPage.getByRole('button', { name: c.offerCancelFree, exact: true }).or(tallPage.getByRole('button', { name: c.cancelOrder, exact: true })).first();
        await tallAccept.waitFor();
        const ta = await tallAccept.boundingBox(), tc = await tallCancel.boundingBox();
        if (!ta || !tc || ta.y + ta.height > tc.y) {
          behavioralFailures.push(`[${lang}] 711x1138 offer Accept cut at peek: accept=${JSON.stringify(ta)} cancel=${JSON.stringify(tc)}`);
        }
        allReports.push(await auditPage(tallPage, '03a-order-searching-offers-711-peek', lang, { outDir, minMapPct: 35, alwaysShot: lang === 'ar', saveShot: true }));
      });
      // Open Cancel again -> select reason -> confirm cancel!
      await cancelFooter.first().click();
      await page.waitForTimeout(300);
      await page.getByRole('radio', { name: c.cancelReason_plans, exact: true }).click();
      await page.getByRole('button', { name: c.cancelRideFree, exact: true }).click();
      await page.waitForTimeout(900);
      await page.getByText(c.endedByYou, { exact: true }).waitFor();
      await page.getByText(c.notCharged, { exact: true }).waitFor();
      allReports.push(await auditPage(page, '03c-order-after-cancelled-ride', lang, { outDir, saveShot: true }));
      // Selecting, resizing and reopening a remake are read-only until the customer confirms.
      const beforeRemake = () => db.prepare('SELECT id FROM orders WHERE customer_id = ? ORDER BY id').all(customer.user.id).map(row => row.id);
      const originalOrderIds = beforeRemake();
      let newOrderPosts = 0;
      const countNewOrders = req => {
        if (req.method() === 'POST' && /^\/api\/orders\/?$/.test(new URL(req.url()).pathname)) newOrderPosts++;
      };
      page.on('request', countNewOrders);
      // Order again -> remake the trip -> verify map is NOT crushed (minMapPct >= 34%)!
      await page.getByRole('button', { name: c.orderAgain, exact: true }).first().click();
      await page.waitForTimeout(1200);
      allReports.push(await auditPage(page, '03d-book-after-cancelled-ride-order-again', lang, { outDir, minMapPct: 34, alwaysShot: true, saveShot: true }));
      // A scrolled-into-view check misses actions hidden below a short Safari viewport on first paint.
      const request = page.getByTestId('booking-action').getByRole('button', {
        name: new RegExp(c.rideRequestCash.split('{p}').join('.+')), disabled: false,
      });
      await request.waitFor();
      const routeLabels = {};
      for (const [key, name] of [['back',c.back],['pickup',new RegExp('^'+c.pickup_ride+':')],['dropoff',new RegExp('^'+c.dropoff_ride+':')],['swap',c.swap]]) {
        const button = page.getByRole('button', { name, exact: typeof name==='string' });
        assert.equal(await button.count(),1,'Expected one route '+key+' control');
        routeLabels[key]=await button.getAttribute('aria-label');
        assert.ok(routeLabels[key],'Missing route control name');
      }
      // Hold the peek through the real large→short resize. Expanded cases follow; the
      // first target-size paints must not be replaced by a later eventually-good sample.
      const remakeCases = [[711,1138,false],[375,669,false],[375,669,true],[711,1138,true],
        ...[[320,568],[390,844],[568,320]].flatMap(([w,h])=>[[w,h,false],[w,h,true]])];
      for (const scale of [1, 2]) for (const [width, height, open] of remakeCases) {
          let rotation,rotationFailure;
          if(width===375 && !open) {
            const grip=await page.getByRole('button',{name:c.sheetExpand,exact:true}).elementHandle();
            const monitor=request.evaluate(measureRemakeFrame,{grip,open:false,routeLabels,transitionTo:{width,height}})
              .then(value=>({value}),error=>({error}));
            try {
              await Promise.race([
                page.waitForFunction(()=>window.__windQaResizeArmed===true),
                monitor.then(({error})=>{throw error??Error('Resize monitor ended before target viewport');}),
              ]);
              await page.setViewportSize({width,height});
              const measured=await monitor;
              if(measured.error)throw measured.error;
              rotation=measured.value;
            } catch(error) {
              rotationFailure=String(error.message);
              await page.setViewportSize({width,height});
              await monitor;
            } finally {await grip?.dispose();}
          } else await page.setViewportSize({ width, height });
          if (scale === 2) await applyFontScale200(page);
          if (open) await page.getByRole('button', { name: c.sheetExpand, exact: true }).click();
          if (scale === 2) await applyFontScale200(page);
          const stage = `03e-remake-${width}-${scale === 2 ? '200pct-' : ''}${open ? 'expanded' : 'peek'}`;
          const report = await auditPage(page, stage, lang, { outDir, alwaysShot: true, expectMapOpen: open });
          const grip = await page.getByRole('button', { name: open ? c.sheetCollapse : c.sheetExpand, exact: true }).elementHandle();
          try {
            report.remakeFrame = await request.evaluate(measureRemakeFrame, { grip, open, routeLabels });
            for (const failure of remakeFrameReport(report.remakeFrame, { width, height, open }).failures) report.findings.push({ kind: 'REMAKE_GEOMETRY', ...failure });
          } catch (error) {
            report.findings.push({ kind: 'REMAKE_GEOMETRY', message: String(error.message) });
          } finally { await grip?.dispose(); }
          if(width===375 && !open) {
            // Every one of the eight paints answers for itself, passed or not.
            report.remakeResize=rotation;
            report.remakePaints=remakeTransitionReport(rotation,{width:711,height:1138,open:false},{width,height,open:false});
            if(rotationFailure)report.findings.push({kind:'REMAKE_RESIZE',message:rotationFailure});
            for(const {paint,...result} of [{paint:'before',...report.remakePaints.before},...report.remakePaints.paints])
              if(!result.pass)report.findings.push({kind:'REMAKE_RESIZE',paint,...result});
          }
          allReports.push(report);
          const visible = await request.evaluate(actionFullyReachable);
          assert.ok(visible, `[${lang}] ${stage} must expose the full action without scrolling`);
          if (open) {
            if (width < height) assert.ok(await page.evaluate(() => {
              const frame = [...document.querySelectorAll('iframe[data-wind-map]')].find(el => el.clientHeight >= innerHeight * 0.9);
              return frame?.contentDocument?.getElementById('tilt')?.hidden;
            }), 'Expanded booking must hide 3D on the full-screen map');
            const summary = page.getByTestId('booking-summary');
            const when = summary.getByRole('button', { name: new RegExp('^' + c.whenTitle) });
            const services = page.getByRole('radiogroup', { name: c.personalServices, exact: true });
            const scroller = node => {
              for (let p = node.parentElement; p; p = p.parentElement) if (/scroll|auto/.test(getComputedStyle(p).overflowY)) return p;
            };
            const scroll = await summary.evaluateHandle(scroller);
            const list = await services.evaluateHandle(scroller);
            assert.ok(await scroll.evaluate((node, other) => !!node && node === other && node.clientHeight >= 64, list), 'Fare and service rows must share a usable scroll area');
            await when.click({ trial: true });
            for (const term of [c.bookingCashTerms, c.noChangeBook]) {
              const item = summary.getByText(term, { exact: true });
              await item.evaluate(node => node.scrollIntoView({ block: 'center' }));
              assert.ok(await item.evaluate(node => {
                const r = node.getBoundingClientRect();
                return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
              }), 'Cash terms must be readable');
            }
            await services.getByRole('radio').last().click({ trial: true });
            await request.click({ trial: true });
            await page.getByRole('button', { name: c.sheetCollapse, exact: true }).click();
          }
      }
      const remakeUrl = new URL(page.url());
      assert.equal(remakeUrl.origin, webBase);
      assert.equal(remakeUrl.pathname.replace(/\/+$/, ''), '/book');
      assert.deepEqual(remakeUrl.searchParams.getAll('again'), [String(freshRide.id)]);
      assert.deepEqual(remakeUrl.searchParams.getAll('service'), ['ride']);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByTestId('booking-summary').waitFor();
      await request.waitFor();
      assert.equal(page.url(), remakeUrl.href, 'remake must stay on the same draft after reopen');
      assert.equal(newOrderPosts, 0, 'opening, resizing, and reloading a remake must not submit an order');
      assert.deepEqual(beforeRemake(), originalOrderIds, 'the original order set must be unchanged after reopen');
      page.off('request', countNewOrders);
    });

    // FLOW 3B: Searching Parcel (NO offers) -> Cancel -> Confirm -> Order Again
    await withSession(lang, customer.token, {}, async (page) => {
      const freshParcel = await makeOrder(customer, { service: 'parcel', detail: 'طرد لإلغاء',
        pickupNote: 'بوابة اختبار الإلغاء', dropoffNote: 'باب اختبار الإلغاء',
      });
      await page.goto(`${webBase}/order/${freshParcel.id}`, { waitUntil: 'domcontentloaded' });
      await page.getByText(c.findingTitle, { exact: true }).waitFor();
      allReports.push(await auditPage(page, '04a-order-searching-parcel-peek', lang, { outDir, minMapPct: 50, saveShot: true }));
      await page.getByRole('button', { name: c.cancelOrder, exact: true }).first().click();
      await page.waitForTimeout(350);
      if (await page.getByRole('button', { name: c.cancelOrder, exact: true }).count() > 0) {
        behavioralFailures.push(`[${lang}] Duplicate Cancel button visible on parcel cancel card`);
      }
      allReports.push(await auditPage(page, '04b-order-cancel-card-open-parcel', lang, { outDir, expectMapOpen: true, alwaysShot: lang === 'ar', saveShot: true }));
      await page.getByRole('button', { name: c.cancelOrderFree, exact: true }).click();
      const stage = '04d-book-after-cancelled-parcel-order-again';
      await parcelAgain(page, c, freshParcel, `/order/${freshParcel.id}`, `[${lang}] ${stage}`);
      allReports.push(await auditPage(page, stage, lang, { outDir, minMapPct: 34, alwaysShot: lang === 'ar', saveShot: true }));
    });

    // FLOW 3C: Assigned Parcel -> Expand -> Cancel -> Confirm
    await withSession(lang, customer.token, {}, async (page) => {
      const freshAssigned = await makeOrder(customer, { service: 'parcel', detail: 'طرد معين' });
      await modeCall(`/jobs/${freshAssigned.id}/accept`, { who: lang === 'ar' ? driver2 : driver3, body: {} });
      await page.goto(`${webBase}/order/${freshAssigned.id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(800);
      allReports.push(await auditPage(page, '05a-order-assigned-peek', lang, { outDir, minMapPct: 50, saveShot: true }));
      await page.getByRole('button', { name: c.sheetExpand, exact: true }).first().click();
      await page.waitForTimeout(350);
      allReports.push(await auditPage(page, '05b-order-assigned-expanded', lang, { outDir, expectMapOpen: true, saveShot: true }));
      await page.getByRole('button', { name: c.cancelOrder, exact: true }).first().click();
      await page.waitForTimeout(350);
      allReports.push(await auditPage(page, '05c-order-assigned-cancel-open', lang, { outDir, expectMapOpen: true, alwaysShot: lang === 'ar', saveShot: true }));
      await page.getByRole('button', { name: c.cancelOrderFree, exact: true }).click();
      await page.waitForTimeout(900);
      allReports.push(await auditPage(page, '05d-order-assigned-after-cancel', lang, { outDir, saveShot: true }));
    });

    // FLOW 3D: Live orders (at_pickup, in_transit) + Safety panel open/close
    await withSession(lang, customer2.token, {}, async (page) => {
      await page.goto(`${webBase}/order/${orderAtPickup.id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(800);
      allReports.push(await auditPage(page, '06a-order-at-pickup-ride', lang, { outDir, minMapPct: 45, saveShot: true }));
      await page.goto(`${webBase}/order/${orderInTransit.id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(800);
      allReports.push(await auditPage(page, '06b-order-in-transit', lang, { outDir, minMapPct: 45, saveShot: true }));
      await page.getByRole('button', { name: c.safety, exact: true }).first().click();
      await page.waitForTimeout(350);
      allReports.push(await auditPage(page, '06c-order-safety-open', lang, { outDir, expectMapOpen: true, saveShot: true }));
    });

    // FLOW 4: Driver Jobs (Day & Night) + Active Order + Focused ProblemSheetCard
    await withSession(lang, driver1.token, { theme: lang === 'ar' ? 'night' : 'day' }, async (page) => {
      await page.goto(webBase + '/driver', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      allReports.push(await auditPage(page, '07a-driver-jobs', lang, { outDir, minMapPct: 35, saveShot: true }));
      await page.goto(`${webBase}/order/${orderAssigned.id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      allReports.push(await auditPage(page, '07b-driver-active-assigned', lang, { outDir, minMapPct: 35, saveShot: true }));
      await page.getByRole('button', { name: c.sheetExpand, exact: true }).first().click();
      await page.waitForTimeout(300);
      await page.getByRole('button', { name: c.problemButton, exact: true }).first().click();
      await page.waitForTimeout(350);
      allReports.push(await auditPage(page, '07c-driver-problem-sheet', lang, { outDir, expectMapOpen: true, alwaysShot: lang === 'ar', saveShot: true }));
    });

    // Keep the portrait tablet separate from the phone flows so their sheet state cannot leak.
    const tablet = { width: 711, height: 1138 };
    for (const [who, path, stage, minMapPct, theme, checkReading] of [
      [customer2, '/order/' + orderInTransit.id, '06d-order-in-transit-711', 45, 'day'],
      // DriverMap browses without route markers. The assigned order must show its active pickup.
      [driver1, '/driver', '07d-driver-jobs-night-711', 35, 'night', { expectedText: c.captainLaunchOfflineNotice, expectStopLabel: false }],
      [driver1, '/order/' + orderAssigned.id, '07e-driver-order-night-711', 35, 'night', { expectedText: orderAssigned.pickupNote, expectStopLabel: true }],
    ]) {
      await withSession(lang, who.token, { viewport: tablet, theme }, async page => {
        await page.goto(webBase + path, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: c.sheetExpand, exact: true }).first().waitFor();
        if (checkReading) {
          await page.getByText(checkReading.expectedText).first().waitFor();
          if (checkReading.expectStopLabel) {
            await page.frameLocator('iframe[data-wind-map]').locator('.stop-label:visible')
              .filter({ hasText: checkReading.expectedText }).first().waitFor();
          }
        } else {
          await page.waitForTimeout(900); // unchanged customer 06d flow
        }
        assert.equal(new URL(page.url()).pathname.replace(/\/$/, ''), path, stage + ' redirected');
        allReports.push(await auditPage(page, stage, lang, { outDir, minMapPct, alwaysShot: true, checkReading }));
      });
    }

    // FLOW 5: Additional role screens. Reject redirects before crediting the intended route.
    const extraRoutes = [
      ['08-orders', '/orders', customer.token],
      ['09-account', '/account', customer.token],
      ['09b-profile', '/profile', customer.token],
      ['09c-profiles', '/profiles', customer.token],
      ['09d-captain-apply', '/captain-apply', customer.token],
      ['09e-support', '/support', customer.token],
      ['09f-place-suggest', '/place-suggest', customer.token],
      ['10-wallet', '/wallet', customer.token],
      ['11-places', '/places', customer.token],
      ['12-roads', '/roads?city=ramallah', customer.token],
      ['13-shop-list', '/shop', customer.token],
      ['14-shop-store', `/shop/${bakery.id}`, customer.token],
      ['14b-shop-cart', '/shop/cart', customer.token],
      ['14c-driver-trips', '/driver/trips', driver1.token],
      ['14d-driver-earnings', '/driver/earnings', driver1.token],
      ['14e-driver-account', '/driver/account', driver1.token],
      ['15-merchant-inbox', '/merchant', baker.token],
      ['15b-merchant-catalogue', '/merchant/catalogue', baker.token],
      ['15c-merchant-shop', '/merchant/shop', baker.token],
      ['15d-merchant-account', '/merchant/account', baker.token],
      ['16-merchant-order', `/merchant/order/${orderShop.id}`, baker.token],
      ['17-admin-dashboard', '/admin', admin.token],
      ['18-admin-orders', '/admin/orders', admin.token],
      ['18b-admin-approvals', '/admin/approvals', admin.token],
      ['18c-admin-cash', '/admin/cash', admin.token],
      ['18d-admin-merchants', '/admin/merchants', admin.token],
      ['18e-admin-places', '/admin/places', admin.token],
      ['18f-admin-settings', '/admin/settings', admin.token],
      ['18g-admin-subscriptions', '/admin/subscriptions', admin.token],
      ['18h-admin-more', '/admin/more', admin.token],
      ['19-receipt', `/receipt/${orderCompleted.id}`, customer.token],
      ['20-admin-users', '/admin/users', admin.token],
      ['21-admin-support', '/admin/support', admin.token],
    ];
    for (const [id, path, tok] of extraRoutes) {
      await withSession(lang, tok, {}, async (page) => {
        await page.goto(webBase + path, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(700);
        assert.equal(new URL(page.url()).pathname, new URL(path, webBase).pathname, `${lang} ${id} redirected`);
        allReports.push(await auditPage(page, id, lang, { outDir, saveShot: true }));
        // Verify the completed parcel receipt, a real click and the copied booking, not just map geometry.
        if (id === '19-receipt') {
          const stage = '19b-receipt-order-again-map';
          await parcelAgain(page, c, orderCompleted, path, `[${lang}] ${stage}`, page.getByText(c.receipt, { exact: true }));
          allReports.push(await auditPage(page, stage, lang, { outDir, minMapPct: 34, saveShot: true }));
        }
      });
    }
    await withSession(lang, customer.token, { viewport: { width: 320, height: 568 } }, async page => {
      const path = `/receipt/${orderCompleted.id}`;
      const stage = '19c-receipt-order-again-map-320';
      await page.goto(webBase + path, { waitUntil: 'domcontentloaded' });
      await parcelAgain(page, c, orderCompleted, path, `[${lang}] ${stage}`, page.getByText(c.receipt, { exact: true }));
      allReports.push(await auditPage(page, stage, lang, { outDir, minMapPct: 24, saveShot: true }));
    });
  }

  const resized = allReports.filter(r => r.remakePaints);
  const remakeResize = remakeResizeSummary(resized.map(r => r.remakePaints), 2 * 2); // two languages, two text sizes
  const summary = {
    remakeResize,
    totalStages: allReports.length,
    stagesWithFindings: allReports.filter(r => r.findings.length > 0).length,
    totalFindings: allReports.reduce((s, r) => s + r.findings.length, 0),
    behavioralFailuresCount: behavioralFailures.length,
    runtimeErrorsCount: runtimeErrors.length,
    byKind: allReports.flatMap(r => r.findings).reduce((acc, f) => { acc[f.kind] = (acc[f.kind] || 0) + 1; return acc; }, {}),
    behavioralFailures,
    runtimeErrors,
    reports: allReports,
  };
  runReport.save(summary);
  finished = true;
  console.log('REAL_USER_QA_SUMMARY:', JSON.stringify({
    totalStages: summary.totalStages,
    stagesWithFindings: summary.stagesWithFindings,
    totalFindings: summary.totalFindings,
    behavioralFailuresCount: summary.behavioralFailuresCount,
    runtimeErrorsCount: summary.runtimeErrorsCount,
    byKind: summary.byKind,
  }));
  console.log('REMAKE_RESIZE_PAINTS:', JSON.stringify(remakeResize));
  for (const r of resized) for (const p of r.remakePaints.paints) {
    console.log(`  [${r.lang}] ${r.stage} paint ${p.paint}: tiles ${p.tilesReady ? 'ready' : 'NOT READY'}, area ${p.areaCovered ? 'ok' : 'FAILED'}, controls ${p.controlsReachable ? 'reachable' : 'BLOCKED'}${p.pass ? '' : ` (${p.failures.map(f => f.message).join('; ')})`}`);
  }
  for (const b of behavioralFailures) console.error('BEHAVIOR_FAIL:', b);
  for (const e of runtimeErrors) console.error('RUNTIME_ERROR:', JSON.stringify(e));
  for (const r of allReports) {
    if (r.findings.length) {
      console.error(`[${r.lang}] ${r.stage}: findings=${r.findings.length}`);
      for (const f of r.findings) console.error('  FINDING:', JSON.stringify(f));
    }
  }
  assert.equal(summary.totalFindings, 0, `Real-user UI audit found ${summary.totalFindings} geometry/overlap/map defects (see ${outDir}/report.json)`);
  assert.equal(remakeResize.passed, remakeResize.expected, `Remake resize passed ${remakeResize.passed} of ${remakeResize.expected} paints`);
  assert.equal(summary.behavioralFailuresCount, 0, `Real-user UI audit found ${summary.behavioralFailuresCount} behavioral failures`);
  assert.equal(summary.runtimeErrorsCount, 0, `Real-user UI audit found ${summary.runtimeErrorsCount} runtime errors`);
  console.log(`PASS real-user UI QA gate: ${summary.totalStages} stages verified with 0 overlaps, 0 obstructions, 0 crushed maps, 0 errors`);
} catch (error) {
  // A run that stops early keeps what it measured. A finished report is written above and stays as it is.
  try { if (!finished) runReport.save({ stoppedBy: error?.message ?? String(error), totalStages: allReports.length,
    remakeResize: remakeResizeSummary(allReports.filter(r => r.remakePaints).map(r => r.remakePaints), 2 * 2), behavioralFailures, runtimeErrors, reports: allReports });
  } catch (unsaved) { console.error('Partial report not saved:', unsaved.message); } // a full disk must not hide the real failure
  throw error;
} finally {
  await browser.close().catch(() => {});
  await new Promise(r => web.close(r));
  await new Promise(r => osrm.close(r));
  await shutdown();
}
