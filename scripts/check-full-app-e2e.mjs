import { callReviewedMerchant } from '../tests/support/admin-merchants.mjs';
// Full-app browser smoke and interaction gate. It exercises every concrete Expo Router screen
// against an isolated local API and the exported web bundle in both supported languages.
// Run with --no-build to reuse the last export.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { copy } from '../src/copy.ts';
import { apiCaller } from '../tests/support/api.mjs';

const root = resolve(import.meta.dirname, '..');
const apiPort = Number(process.env.FULL_APP_API_PORT ?? 4189);
const base = `http://localhost:${apiPort}`;
const webRoot = join(root, '.expo/full-app-e2e-web');
const output = join(root, '.expo/full-app-e2e');
mkdirSync(output, { recursive: true });

// Every run gets its own database and a deterministic service area. No production or caller database is touched.
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'wind-full-app-')), 'app.sqlite');
process.env.WEB_ROOT = webRoot;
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

if (!process.argv.includes('--no-build')) {
  const build = spawnSync(process.execPath, [join(root, 'node_modules/expo/bin/cli'), 'export', '-p', 'web', '--max-workers', '1', '--clear', '--output-dir', webRoot], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, EXPO_PUBLIC_API_URL: base, EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH: '1', EXPO_UNSTABLE_TREE_SHAKING: '1' },
  });
  writeFileSync(join(output, 'build.log'), `${build.stdout ?? ''}${build.stderr ?? ''}`);
  assert.equal(build.status, 0, `Expo web export failed. See ${output}/build.log`);
}

// The API asks OSRM for all route previews. A stable local answer keeps the browser run hermetic.
const osrm = createServer((req, res) => {
  const raw = decodeURIComponent(new URL(req.url, base).pathname.split('/').pop() ?? '');
  const points = raw.split(';').map(pair => pair.split(',').map(Number)).filter(pair => pair.length === 2 && pair.every(Number.isFinite));
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ code: 'Ok', routes: [{ distance: 5_000, duration: 600, geometry: { type: 'LineString', coordinates: points } }] }));
});
await new Promise(resolveListen => osrm.listen(0, '127.0.0.1', resolveListen));
process.env.OSRM_URL = `http://127.0.0.1:${osrm.address().port}`;

const { server, db, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolveListen => server.listen(apiPort, '127.0.0.1', resolveListen));
const call = apiCaller(() => `${base}/api`);
async function modeCall(path, { token, body, revision, expect = 200 } = {}) {
  const response = await fetch(`${base}/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(revision !== undefined && { 'X-Wind-Mode-Revision': String(revision) }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  assert.equal(response.status, expect, `${path}: ${JSON.stringify(data)}`);
  return data;
}
const password = 'Full_App_E2E_2026';
const point = { latitude: 32.312, longitude: 35.029 };
const dropoff = { latitude: 32.315, longitude: 35.025 };
const checks = [];
const failures = [];
let activePage = null;
let stage = 'setup';

const register = (phone, name, extra = {}) => call('/auth/register', { body: {
  phone, name, email: `${phone}@example.test`, password, consent: true, ...extra,
} });

// Seed all roles and one real order. Account modes intentionally use one customer account for personal, captain,
// and shop routes, matching the production profile-switching contract.
const adminAccount = await register('0599100001', 'Full App Admin');
await promote(adminAccount.user.phone);
const admin = await call('/auth/login', { body: { identifier: adminAccount.user.phone, password } });
const customer = await register('0599100002', 'Full App Customer');
const driverAccount = await register('0599100003', 'Full App Captain', { registrationRole: 'driver', vehicle: 'car', plate: 'E2E-1' });
const pendingCaptain = (await call(`/admin/users?role=driver&q=${encodeURIComponent(driverAccount.user.phone)}`, { token: admin.token })).find(user => user.id === driverAccount.user.id);
assert.ok(pendingCaptain?.captainApproval, 'Captain application was not visible to admin');
await call(`/admin/users/${driverAccount.user.id}/approve`, { token: admin.token, body: {
  expectedApplicationId: pendingCaptain.captainApproval.applicationId,
  expectedRevision: pendingCaptain.captainApproval.revision,
  expectedState: pendingCaptain.captainApproval.state,
} });
const driver = await call('/auth/login', { body: { identifier: driverAccount.user.phone, password } });

const merchantAccount = await register('0599100004', 'Full App Merchant');
const merchantApply = await modeCall('/merchant/apply', { token: merchantAccount.token, revision: 0, body: {
  name: 'Full App Bakery', category: 'bakery', city: 'tulkarm', point, phone: merchantAccount.user.phone,
  licenceNo: 'E2E-1', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000,
} });
await callReviewedMerchant(call, `/admin/merchants/${merchantApply.merchant.id}`, { token: admin.token, body: { status: 'active' } });
const merchantMode = await call('/session/mode', { token: merchantAccount.token, body: { mode: 'shop', expectedRevision: 0 } });
assert.equal(merchantMode.accountProfile?.mode, 'shop', 'Merchant profile did not activate');
const merchantItem = await modeCall('/merchant/items', { token: merchantAccount.token, revision: merchantMode.accountProfile.revision, body: {
  section: 'Breads', nameAr: 'خبز تجريبي', nameEn: 'E2E Bread', priceAgorot: 3500, requestId: randomUUID(),
} });
const allDay = [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: 0, closeMinute: 1440 }));
await modeCall('/merchant/settings', { token: merchantAccount.token, revision: merchantMode.accountProfile.revision, body: { hours: allDay } });
await modeCall('/merchant/settings', { token: merchantAccount.token, revision: merchantMode.accountProfile.revision, body: { paused: false } });

const order = await modeCall('/orders', { token: customer.token, revision: 0, body: {
  service: 'parcel', shared: false, option: 'small', contact: customer.user.phone,
  pickupCity: 'tulkarm', dropoffCity: 'tulkarm', pickupPoint: point, dropoffPoint: dropoff,
  pickupNote: 'E2E pickup', dropoffNote: 'E2E dropoff', detail: 'E2E parcel', loadingHelp: false,
} });
const completed = await modeCall('/orders', { token: customer.token, revision: 0, body: {
  service: 'parcel', shared: false, option: 'small', contact: customer.user.phone,
  pickupCity: 'tulkarm', dropoffCity: 'tulkarm', pickupPoint: point, dropoffPoint: dropoff,
  pickupNote: 'E2E completed pickup', dropoffNote: 'E2E completed dropoff', detail: 'E2E receipt', loadingHelp: false,
} });
// A completed row makes the receipt screen render its full contract without spending the suite on a delivery lifecycle.
db.prepare("UPDATE orders SET status = 'completed', updated_at = ? WHERE id = ?").run(Date.now(), completed.id);
const shopOrder = await modeCall('/orders', { token: customer.token, revision: 0, body: {
  service: 'shop', merchantId: merchantApply.merchant.id,
  lines: [{ itemId: merchantItem.id, qtyMilli: 1000, policy: 'remove' }],
  dropoffCity: 'tulkarm', dropoffPoint: dropoff, dropoffNote: 'E2E shop dropoff', contact: customer.user.phone,
} });
let share = await modeCall(`/orders/${order.id}/share`, { token: customer.token, revision: 0, body: {} });
const rotatedShare = await modeCall(`/orders/${order.id}/share`, { token: customer.token, revision: 0, body: {} });
assert.notEqual(rotatedShare.token, share.token, 'Share links must rotate');
share = rotatedShare;
await modeCall(`/orders/${order.id}/share/revoke`, { token: customer.token, revision: 0, body: {} });
await call(`/track/${share.token}`, { expect: 404 });
// Recreate the public link used by the tracking screen after verifying revocation.
share = await modeCall(`/orders/${order.id}/share`, { token: customer.token, revision: 0, body: {} });

const routes = [
  { id: 'welcome', path: '/welcome', role: 'public' },
  { id: 'tour', path: '/tour', role: 'public' },
  { id: 'auth', path: '/auth', role: 'public' },
  { id: 'track/[token]', path: `/track/${share.token}`, role: 'public' },
  { id: 'customer/index', path: '/', role: 'customer' },
  { id: 'customer/orders', path: '/orders', role: 'customer' },
  { id: 'customer/account', path: '/account', role: 'customer' },
  { id: 'book', path: '/book?service=parcel&from=tulkarm&to=tulkarm', role: 'customer' },
  { id: 'order/[id]', path: `/order/${order.id}`, role: 'customer' },
  { id: 'receipt/[id]', path: `/receipt/${completed.id}`, role: 'customer' },
  { id: 'places', path: '/places', role: 'customer' },
  { id: 'place-suggest', path: '/place-suggest?city=tulkarm', role: 'customer' },
  { id: 'profile', path: '/profile', role: 'customer' },
  { id: 'profiles', path: '/profiles', role: 'customer' },
  { id: 'roads', path: '/roads?city=tulkarm', role: 'customer' },
  { id: 'help', path: '/help', role: 'public' },
  { id: 'support', path: `/support?order=${order.id}`, role: 'customer' },
  { id: 'captain-apply', path: '/captain-apply', role: 'customer' },
  { id: 'shop/index', path: '/shop', role: 'customer' },
  { id: 'shop/[id]', path: `/shop/${merchantApply.merchant.id}`, role: 'customer' },
  { id: 'shop/cart', path: '/shop/cart', role: 'customer' },
  { id: 'driver/index', path: '/driver', role: 'driver' },
  { id: 'driver/trips', path: '/driver/trips', role: 'driver' },
  { id: 'driver/earnings', path: '/driver/earnings', role: 'driver' },
  { id: 'driver/account', path: '/driver/account', role: 'driver' },
  { id: 'merchant/index', path: '/merchant', role: 'merchant' },
  { id: 'merchant/catalogue', path: '/merchant/catalogue', role: 'merchant' },
  { id: 'merchant/shop', path: '/merchant/shop', role: 'merchant' },
  { id: 'merchant/order/[id]', path: `/merchant/order/${shopOrder.id}`, role: 'merchant' },
  { id: 'merchant/account', path: '/merchant/account', role: 'merchant' },
  { id: 'admin/index', path: '/admin', role: 'admin' },
  { id: 'admin/orders', path: '/admin/orders', role: 'admin' },
  { id: 'admin/approvals', path: '/admin/approvals', role: 'admin' },
  { id: 'admin/users', path: '/admin/users', role: 'admin' },
  { id: 'admin/cash', path: '/admin/cash', role: 'admin' },
  { id: 'admin/merchants', path: '/admin/merchants', role: 'admin' },
  { id: 'admin/places', path: '/admin/places', role: 'admin' },
  { id: 'admin/subscriptions', path: '/admin/subscriptions', role: 'admin' },
  { id: 'admin/support', path: '/admin/support', role: 'admin' },
  { id: 'admin/settings', path: '/admin/settings', role: 'admin' },
  { id: 'admin/more', path: '/admin/more', role: 'admin' },
];
assert.equal(routes.length, 41, 'Route inventory changed. Update this gate with the new screen.');

const credentials = { customer: customer.token, driver: driver.token, merchant: merchantAccount.token, admin: admin.token };
const roleFor = role => credentials[role] ?? null;
const contextFor = async (language, role, fresh = false) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', locale: language === 'ar' ? 'ar' : 'en', permissions: ['geolocation'], geolocation: { latitude: point.latitude, longitude: point.longitude, accuracy: 10 } });
  await context.addInitScript(({ language: selected, token, freshInstall }) => {
    localStorage.setItem('language', selected);
    if (freshInstall) localStorage.removeItem('onboarded');
    else localStorage.setItem('onboarded', '1');
    if (token) localStorage.setItem('token', token);
    else localStorage.removeItem('token');
  }, { language, token: roleFor(role), freshInstall: fresh });
  return context;
};

const browser = await chromium.launch({ headless: true });
async function inspect(page, route, language) {
  const errors = [];
  const fiveHundreds = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 500) fiveHundreds.push(`${response.status()} ${response.url()}`);
  });
  page.setDefaultTimeout(5_000);
  stage = `${language}:${route.id}`;
  await page.goto(`${base}${route.path}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.innerText.trim().length > 0, null, { timeout: 5_000 });
  await page.waitForTimeout(350);
  const c = copy[language];
  if (route.id === 'welcome') {
    await page.getByText(c.welcomeTitle, { exact: true }).waitFor();
    await page.getByRole('button', { name: c.welcomeStart, exact: true }).waitFor();
  }
  if (route.id === 'auth') await page.getByLabel(c.identifier, { exact: true }).waitFor();
  const path = new URL(page.url()).pathname;
  const expected = new URL(route.path, base).pathname;
  assert.equal(path.replace(/\/$/, ''), expected.replace(/\/$/, ''), `${route.id} did not reach the requested route`);
  const bodyText = await page.locator('body').innerText();
  assert.ok(bodyText.trim().length > 0, `${route.id} rendered an empty document`);
  const unnamed = await page.getByRole('button').evaluateAll(buttons => buttons.filter(button => {
    const label = (button.textContent ?? '').trim() || button.getAttribute('aria-label') || button.getAttribute('title');
    return !label;
  }).length);
  assert.equal(unnamed, 0, `${route.id} has an unnamed visible control`);
  assert.deepEqual(errors, [], `${route.id} emitted page errors`);
  assert.deepEqual(fiveHundreds, [], `${route.id} received HTTP 5xx responses`);
  checks.push({ route: route.id, language, path });
}

try {
  for (const language of ['en', 'ar']) {
    for (const route of routes) {
      const context = await contextFor(language, route.role, route.id === 'welcome');
      const page = await context.newPage();
      activePage = page;
      await inspect(page, route, language);
      activePage = null;
      await context.close();
    }
  }

  // A small set of real-user actions exercises the high-value interactions that are shared by several screens.
  const context = await contextFor('en', 'public');
  const page = await context.newPage();
  activePage = page;
  await page.goto(`${base}/auth`, { waitUntil: 'domcontentloaded' });
  stage = 'en:auth:invalid-login';
  await page.getByLabel(copy.en.identifier, { exact: true }).fill(customer.user.phone);
  await page.getByLabel(copy.en.password, { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: copy.en.signIn, exact: true }).click();
  await page.getByText(copy.en.err_wrong_credentials, { exact: false }).waitFor();
  assert.equal(new URL(page.url()).pathname.replace(/\/$/, ''), '/auth', 'A refused sign-in must remain on Auth');
  activePage = null;
  await context.close();

  const rtl = checks.filter(check => check.language === 'ar').length;
  const ltr = checks.filter(check => check.language === 'en').length;
  assert.equal(ltr, routes.length);
  assert.equal(rtl, routes.length);
  assert.equal(new Set(checks.map(check => check.route)).size, routes.length);
  console.log(`PASS full-app E2E ${routes.length}/${routes.length} screens × 2 languages`);
  console.log('PASS share rotation and revocation');
  console.log('PASS invalid-login refusal and accessible controls');
} catch (error) {
  failures.push({ stage, message: error instanceof Error ? error.stack : String(error) });
  if (activePage) {
    await activePage.screenshot({ path: join(output, 'failure.png'), fullPage: true }).catch(() => {});
  }
  throw error;
} finally {
  writeFileSync(join(output, 'results.json'), JSON.stringify({ checks, failures, routeCount: routes.length }, null, 2));
  await browser.close().catch(() => {});
  await shutdown().catch(() => {});
  await new Promise(resolveClose => osrm.close(resolveClose));
}
