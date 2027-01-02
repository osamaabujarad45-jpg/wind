import { callReviewedMerchantForAccount } from '../tests/support/admin-merchants.mjs';
// Screenshots every screen of the app, in Arabic and English, with realistic data, and writes an index
// that maps each screenshot to its route and source file. The output (docs/screens/) is what Claude Code
// (or a reviewer) reads to see the app without running it.
//
//   npm run screens                 build the web app, seed a throwaway API, capture everything
//   npm run screens -- --no-build   reuse the last web build in .screens/web (only when no code changed since)
//   npm run screens -- --only=home,receipt   capture a subset (ids from the table below)
//
// First time on a machine: npx playwright install chromium
// Uses a temporary database; your wind.db is never touched.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapTiles } from '../server/http/map-tiles.ts';
import { assertVisibleMapNotOccluded, renderedBasemap } from './map-assets/browser.mjs';
import { readTilesManifest, resolveHarnessTilesDir } from './lib/tiles-dir.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { colors } = JSON.parse(readFileSync(join(root, 'design', 'tokens.json'), 'utf8'));
const rgb = hex => `rgb(${hex.slice(1).match(/../g).map(pair => parseInt(pair, 16)).join(', ')})`;
const args = process.argv.slice(2);
const audit = args.includes('--a11y') ? await import('./check-a11y.mjs') : null;
const variants = ['ar', 'en'].flatMap(language => (audit ? ['day', 'night'] : ['day']).map(theme => ({ language, theme })));
const only = args.find(a => a.startsWith('--only='))?.slice(7).split(',');
// SCREENS_API_PORT / SCREENS_WEB_PORT let two runs share one machine (a gate sandbox serving several branches).
const API_PORT = Number(process.env.SCREENS_API_PORT) || 4100, WEB_PORT = Number(process.env.SCREENS_WEB_PORT) || 4101;
const webDir = join(root, '.screens', 'web');
const outDir = join(root, 'docs', 'screens');
const phone = { width: audit ? 360 : 390, height: 844 };
// Fail fast before seeding or exporting: the tiny overview archive only exercises
// transport and must never stand in for real streets at a pickup, route, or sheet.
const captureTiles = resolveHarnessTilesDir({
  root,
  label: 'screens',
  fallbackDirs: args.includes('--no-build') ? [join(webDir, 'tiles')] : [],
});
const mapManifest = readTilesManifest(captureTiles);
assert.ok(['cameras', 'west-bank'].includes(mapManifest.kind), 'Set WIND_TILES_DIR to a camera cut or full West Bank release for screenshots');

// ---------- 1. throwaway API with seeded data ----------
const dbDir = mkdtempSync(join(tmpdir(), 'wind-screens-'));
process.env.DB_PATH = join(dbDir, 'screens.db');
process.env.WIND_MEDIA_DIR = join(dbDir, 'media');
for (const key of ['WIND_DATABASE_URL', 'WIND_POSTGRES_TEST_ONLY', 'WIND_POSTGRES_TEST_SCHEMA', 'DATABASE_URL']) delete process.env[key];
// Synthetic screenshots also cover gated legacy services; production defaults stay parcel-only.
process.env.WIND_ENABLED_SERVICES = 'parcel,ride,freight,shop';
process.env.WIND_IDENTITY_MODE = 'self-service';
// The fixture sets the driver-presence mode itself rather than inheriting the caller's (Sol R11-L2): presence on (the card)
// for the screenshots, off for the production accept-to-tracking check below.
delete process.env.WIND_DRIVER_PRESENCE;
// Deterministic West Bank road fixture (recorded OSRM highway geometries, with curved fallback) so every route map draws real road lines offline.
const recordedRoutes = JSON.parse(readFileSync(join(root, 'scripts', 'screens-routes.json'), 'utf8'));
function syntheticRoad([lng1, lat1], [lng2, lat2]) {
  const dx = lng2 - lng1, dy = lat2 - lat1, span = Math.hypot(dx, dy);
  if (span < 0.0002) return [[lng1, lat1], [lng2, lat2]];
  const nx = -dy / span, ny = dx / span, steps = 16, coords = [];
  const sign = ((Math.round((lat1 + lng1) * 1000) % 2) === 0 ? 1 : -1);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const bend = sign * span * (0.09 * Math.sin(Math.PI * t) + 0.035 * Math.sin(2 * Math.PI * t));
    coords.push([Number((lng1 + dx * t + nx * bend).toFixed(5)), Number((lat1 + dy * t + ny * bend).toFixed(5))]);
  }
  return coords;
}
const osrm = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const raw = pathname.split('/driving/')[1] ?? '';
  const waypoints = raw.split(';').map(pair => pair.split(',').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite));
  if (waypoints.length < 2) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ code: 'InvalidQuery' })); return; }
  const lookupKey = waypoints.map(([lng, lat]) => `${lng.toFixed(4)},${lat.toFixed(4)}`).join(';');
  const recorded = recordedRoutes[lookupKey];
  let coordinates, distance, duration;
  if (recorded) {
    ({ coordinates, distance, duration } = recorded);
  } else {
    coordinates = [];
    for (let i = 1; i < waypoints.length; i++) {
      const seg = syntheticRoad(waypoints[i - 1], waypoints[i]);
      coordinates.push(...(i === 1 ? seg : seg.slice(1)));
    }
    const kx = 111_320 * Math.cos(waypoints[0][1] * Math.PI / 180), ky = 110_540;
    let metres = 0;
    for (let i = 1; i < coordinates.length; i++)
      metres += Math.hypot((coordinates[i][0] - coordinates[i - 1][0]) * kx, (coordinates[i][1] - coordinates[i - 1][1]) * ky);
    distance = Math.max(400, Math.round(metres * 1.12));
    duration = Math.max(90, Math.round(distance / 13.5));
  }
  const mid = coordinates[Math.min(coordinates.length - 1, Math.max(1, Math.floor(coordinates.length * 0.15)))];
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    code: 'Ok',
    routes: [{
      distance,
      duration,
      geometry: { type: 'LineString', coordinates },
      legs: [{ steps: [
        { maneuver: { type: 'depart', location: coordinates[0] }, name: 'طريق وادي النار' },
        { maneuver: { type: 'turn', modifier: 'left', location: mid }, name: 'شارع المهد' },
        { maneuver: { type: 'arrive', location: coordinates.at(-1) }, name: '' },
      ] }],
    }],
  }));
});
await new Promise(resolve => osrm.listen(0, '127.0.0.1', resolve));
process.env.OSRM_URL = `http://127.0.0.1:${osrm.address().port}`;
// The synthetic API runs outside production whatever the caller's shell says (Sol R12-L5): an inherited NODE_ENV=production
// would turn presence off. The web export below sets its own production build environment.
delete process.env.NODE_ENV;
const { db, server, promote } = await import('../server/main.ts');
const { quote, defaultSettings, city } = await import('../src/model.ts');
const { formatMoney } = await import('../src/format-money.ts');
const { scheduleSlots } = await import('../src/booking.ts');
const { copy } = await import('../src/copy.ts');
await new Promise(resolve => server.listen(API_PORT, resolve));
const api = `http://localhost:${API_PORT}/api`;

async function call(path, token, body, expected = 200) {
  if (path.endsWith('/advance') && body && !body.expectedStatus) {
    const order = await call(path.slice(0, -'/advance'.length), token);
    body = { ...body, expectedStatus: order.status, requestId: randomUUID() };
  }
  const res = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (res.status !== expected) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
}
const register = (phone, name, extra = {}) => call('/auth/register', null, { phone, name, email: `${phone}@example.test`, consent: true, password: 'Screenshot_Secret1', ...extra });

const layla = await register('0599000001', 'ليلى حداد');
const omar = await register('0599000004', 'عمر ناصر');
const idleSaved = await register('0599000041', 'هالة منصور');
await call('/me/places', idleSaved.token, { label: 'home', city: 'ramallah', note: 'البيت', point: { latitude: 31.9038, longitude: 35.2034 } });
await call('/me/places', idleSaved.token, { label: 'work', city: 'ramallah', note: 'العمل', point: { latitude: 31.9072, longitude: 35.2008 } });
const idleNew = await register('0599000042', 'طارق عابد');
// One active ride per rider (this release): the ride on its way is Nour's, so Layla can still be finding a driver for hers.
const nour = await register('0599000005', 'نور سعيد');
const ahmad = await register('0599000002', 'أحمد يوسف', { role: 'driver', vehicle: 'car', plate: '7-3158-T' });
const sami = await register('0569000003', 'سامي خليل', { role: 'driver', vehicle: 'van', plate: '8-2046-V' }); // stays pending
const boss = await register('0599000009', 'إدارة ويند');
await promote('0599000009');
boss.token = (await call('/auth/login', null, { phone: '0599000009', password: 'Screenshot_Secret1' })).token;
await call(`/admin/users/${ahmad.user.id}/approve`, boss.token, {});

// Layla has Wind Plus (requested, then activated by the admin); Omar and Ahmad have requests waiting.
const laylaSub = await call('/subscriptions', layla.token, {});
await call(`/admin/subscriptions/${laylaSub.subscription.id}`, boss.token, { action: 'activate' });
await call('/subscriptions', omar.token, {});
await call('/subscriptions', ahmad.token, {});
// Public places (WP18): Layla proposed a missing bakery that waits for review; Wind Control's queue and her own form list it.
// Seeded here, before the web build: after a long idle gap fetch reuses a keep-alive socket the API has closed (ECONNRESET).
await call('/admin/place-withdrawals', boss.token, { scope: 'contacts', reason: 'أخفته الإدارة', name: 'صيدلية النور', kind: 'health', latitude: 32.3121, longitude: 35.0277 });
await call('/me/place-suggestions', layla.token, { city: 'tulkarm', latitude: 32.3105, longitude: 35.0296, nameAr: 'مخبز الأمل', nameEn: 'Al-Amal Bakery',
  phone: '09 267 1234', website: 'amal-bakery.ps', hours: 'Su-Th 06:00-22:00', consent: true });

async function order(who, plus, o) {
  const body = { shared: false, option: o.service === 'ride' ? '1' : 'small', contact: who.user.phone, detail: '', loadingHelp: false, ...o };
  body.quotedPrice = quote(defaultSettings, { ...body, plus });
  return call('/orders', who.token, body);
}
// Smart pricing (SPEC-driver-offers.md): the server recommends, drivers may offer their own price.
async function smartOrder(who, o) {
  const body = { shared: false, option: 'small', contact: who.user.phone, detail: '', loadingHelp: false, pricing: 'smart', ...o };
  body.quotedPrice = (await call('/price', who.token, body)).price;
  return call('/orders', who.token, body);
}
const completed = await order(layla, true, { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus',
  pickupNote: 'محل الزهراء، شارع ركب', dropoffNote: 'دوار الشهداء، بجانب الصيدلية', detail: 'صندوق ملابس وهدية', option: 'medium' });
const inTransit = await order(nour, false, { service: 'ride', pickupCity: 'ramallah', dropoffCity: 'bethlehem',
  pickupNote: 'دوار المنارة', dropoffNote: 'ساحة المهد', option: '2', detail: 'معي عربة أطفال' });
const shared = await call(`/orders/${inTransit.id}/share`, nour.token, {}); // the recipient's public page (no sign-in)
// A ride: drivers offer on rides and freight; parcels have one standard price (SPEC-parcel-standard.md).
const searching = await smartOrder(layla, { service: 'ride', option: '1', pickupCity: 'bireh', dropoffCity: 'tulkarm',
  pickupNote: 'مكتبة الجامعة', dropoffNote: 'مدخل السوق' });
// Booked for tomorrow: the customer can still move it until drivers see it.
const scheduled = await order(layla, true, { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'hebron', pickupNote: 'مكتب البريد', dropoffNote: 'باب الزاوية',
  detail: 'أوراق جامعية', scheduledFor: scheduleSlots().find(s => s > Date.now() + 20 * 3_600_000) });
await order(omar, false, { service: 'ride', pickupCity: 'nablus', dropoffCity: 'jenin', pickupNote: 'مجمع الكراجات', dropoffNote: 'مستشفى جنين' });
await order(omar, false, { service: 'freight', pickupCity: 'hebron', dropoffCity: 'jericho', option: 'large', loadingHelp: true,
  pickupNote: 'عين سارة، عمارة 4', dropoffNote: 'شارع عمّان', detail: 'ثلاجة وغسالة، الطابق الثاني' });

// Ahmad delivers the parcel (with Layla's handover code), then picks up the ride.
await call(`/jobs/${completed.id}/accept`, ahmad.token, {});
await call(`/orders/${completed.id}/advance`, ahmad.token, {});
await call(`/orders/${completed.id}/advance`, ahmad.token, {});
await call(`/orders/${completed.id}/advance`, ahmad.token, { code: completed.handoverCode });
await call(`/orders/${completed.id}/rate`, layla.token, { rating: 5 });
await call(`/jobs/${inTransit.id}/accept`, ahmad.token, {});
await call(`/orders/${inTransit.id}/advance`, ahmad.token, {});
await call(`/orders/${inTransit.id}/advance`, ahmad.token, {});
// Refresh each journey at its own location. A 200 response can still reject an impossible GPS jump.
async function publishFix(captain, fix) {
  const result = await call('/location', captain.token, fix);
  assert.equal(result.accepted, true, `Location rejected for ${captain.user.name}: ${result.reason ?? 'stale'}`);
}
const rideFix = { latitude: 31.7420, longitude: 35.2837, heading: 235 };
await publishFix(ahmad, rideFix);

// Two captains at a pickup: one without a location there (the wait has not started), one whose free wait is running.
const [pickupCaptain, waitingCaptain, waitingRider, secondRider] = [await register('0599000091', 'سامر نصار', { role: 'driver', vehicle: 'car', plate: '5-1720-S' }), await register('0599000092', 'رامي حداد', { role: 'driver', vehicle: 'car', plate: '4-9031-R' }),
  await register('0599000093', 'رنا خوري'), await register('0599000094', 'دانا عيسى')];
const atPickup = [];
for (const [captain, rider, there] of [[pickupCaptain, waitingRider, false], [waitingCaptain, secondRider, true]]) {
  await call(`/admin/users/${captain.user.id}/approve`, boss.token, {});
  const ride = await order(rider, false, { service: 'ride', option: '1', pickupCity: 'ramallah', dropoffCity: 'bireh', pickupNote: 'دوار المنارة', dropoffNote: 'البلدية',
    pickupPoint: { latitude: 31.9049, longitude: 35.2042 }, dropoffPoint: { latitude: 31.9100, longitude: 35.2160 } });
  await call(`/jobs/${ride.id}/accept`, captain.token, {});
  if (there) await call('/location', captain.token, { latitude: 31.9049, longitude: 35.2042, accuracy: 10 });
  await call(`/orders/${ride.id}/advance`, captain.token, {});
  atPickup.push(ride);
}

// A separate driver carries one parcel with locked code attempts for the admin recovery flow.
const recoveryDriver = await register('0599000006', 'يوسف عودة', { role: 'driver', vehicle: 'van', plate: '3-6614-Y' });
await call(`/admin/users/${recoveryDriver.user.id}/approve`, boss.token, {});
const idleDriver = await register('0599000007', 'كريم علي', { role: 'driver', vehicle: 'car', plate: '6-4821-T' });
await call(`/admin/users/${idleDriver.user.id}/approve`, boss.token, {});
// Karim's papers: all current, his car registration ending within the 30-day warning.
await call(`/admin/driver-docs/${idleDriver.user.id}`, boss.token, { plate: idleDriver.user.plate, vehicleClass: 'car', validUntil: Date.now() + 400 * 86_400_000,
  evidenceRef: 'WIND-2026-031', reason: 'Checked at the office', checks: [['driver_license', 400], ['vehicle_registration', 21], ['vehicle_inspection', 160]]
    .map(([kind, days]) => ({ kind, validFrom: Date.now() - 86_400_000, expiresAt: Date.now() + days * 86_400_000 })) });
await call(`/jobs/${searching.id}/offer`, idleDriver.token, { price: searching.price - 3 }); // Layla sees one driver offer
const proofRecovery = await order(layla, true, { service: 'parcel', pickupCity: 'bireh', dropoffCity: 'nablus', recipientName: 'هدى سمارة', recipientPhone: '0599123456',
  pickupNote: 'مكتبة الجامعة', dropoffNote: 'دوار الشهداء', detail: 'طرد هدية', option: 'small' });
await call(`/jobs/${proofRecovery.id}/accept`, recoveryDriver.token, {});
await call(`/orders/${proofRecovery.id}/advance`, recoveryDriver.token, {});
await call(`/orders/${proofRecovery.id}/advance`, recoveryDriver.token, {});
for (let attempt = 0; attempt < 5; attempt++)
  await call(`/orders/${proofRecovery.id}/advance`, recoveryDriver.token, { code: '0000' }, 400);
// Yousef's van carries a parcel run (SPEC-run-sheet.md): two more for Nablus on board, one still to collect in Ramallah.
for (const [pickupCity, dropoffCity, pickupNote, dropoffNote, onBoard] of [['ramallah', 'nablus', 'محل الزهراء', 'شارع فيصل', true],
  ['bireh', 'nablus', 'مكتبة الجامعة', 'رفيديا', true], ['ramallah', 'jenin', 'دوار المنارة', 'مستشفى جنين', false]]) {
  const parcel = await order(omar, false, { service: 'parcel', pickupCity, dropoffCity, pickupNote, dropoffNote, detail: 'طرد' });
  await call(`/jobs/${parcel.id}/accept`, recoveryDriver.token, {});
  if (onBoard) for (let step = 0; step < 2; step++) await call(`/orders/${parcel.id}/advance`, recoveryDriver.token, {});
}

// Shop delivery (SRS §7): a bakery in Tulkarm with a small catalogue. Layla has one order waiting on her answer to a
// substitution; Omar's order is new in the shop's inbox; a third is packed and waiting for a captain.
const baker = await register('0599000010', 'مخبز الريحان');
const shopCaptain = await register('0599000035', 'سائق المحل', { role: 'driver', vehicle: 'car', plate: '2-7401-S' });
await call(`/admin/users/${shopCaptain.user.id}/approve`, boss.token, {});
const heldCaptain = await register('0599000036', 'سائق النقد المعلّق', { role: 'driver', vehicle: 'car' });
await call(`/admin/users/${heldCaptain.user.id}/approve`, boss.token, {});
const bakery = (await call('/merchant/apply', baker.token, { name: 'مخبز الريحان', kind: 'bakery', category: 'bakery', city: 'tulkarm', point: { latitude: 32.3120, longitude: 35.0290 },
  phone: '0599000010', licenceNo: 'TK-2291', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000 })).merchant;
await callReviewedMerchantForAccount(call, `/admin/merchants/${bakery.id}`, boss.token, { status: 'active', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 200, commissionBps: 1000 });
const shopItem = (section, nameAr, nameEn, priceAgorot, byWeight = false, variantGroups) => call('/merchant/items', baker.token, { section, nameAr, nameEn, priceAgorot, byWeight, ...variantGroups && { variantGroups } });
const kaak = await shopItem('مخبوزات', 'كعك بالسمسم', 'Sesame kaak', 300);
const bread = await shopItem('مخبوزات', 'خبز طابون', 'Taboon bread', 500);
const choice = (id, nameAr, nameEn, deltaAgorot = 0, available = true) => ({ id, nameAr, nameEn, deltaAgorot, available });
const manakish = await shopItem('مخبوزات', 'مناقيش زعتر', 'Zaatar manakish', 600, false, [
  { id: 'size', nameAr: 'الحجم', nameEn: 'Size', required: true, minSelect: 1, maxSelect: 1, options: [choice('regular', 'عادي', 'Regular'), choice('large', 'كبير', 'Large', 400)] },
  { id: 'extras', nameAr: 'إضافات', nameEn: 'Extras', required: false, minSelect: 0, maxSelect: 2,
    options: [choice('cheese', 'جبنة', 'Cheese', 300), choice('vegetables', 'خضار', 'Vegetables', 200), choice('labneh', 'لبنة', 'Labneh', 250, false)] }]);
const cheese = await shopItem('ألبان', 'جبنة نابلسية', 'Nabulsi cheese', 4500, true);
const exampleCart = { merchantId: bakery.id, merchantName: bakery.name, city: 'tulkarm', minOrderAgorot: 2000,
  deliveryFeeAgorot: 1000, serviceFeeAgorot: 200, lines: [{ itemId: cheese.id, nameAr: cheese.nameAr, nameEn: cheese.nameEn,
    unitAgorot: cheese.priceAgorot, byWeight: true, qtyMilli: 500, policy: 'ask_first' }] };
const labneh = await shopItem('ألبان', 'لبنة', 'Labneh', 1800);
const yogurt = await shopItem('ألبان', 'لبن رائب', 'Yogurt', 900);
// W1A catalogue evidence uses real descriptions and one unavailable row. Keep the
// item records in the same API path as merchant edits so the capture exercises the
// production shape rather than a browser-only fixture.
for (const [item, descriptionAr, descriptionEn, available] of [
  [kaak, 'مخبوز طازج بالسمسم', 'Fresh sesame bread', true],
  [bread, 'خبز طابون من الفرن', 'Oven-baked taboon bread', true],
  [manakish, 'مناقيش زعتر مع زيت الزيتون', 'Zaatar flatbread with olive oil', true],
  [cheese, 'جبنة نابلسية مالحة', 'Salty Nabulsi cheese', true],
  [labneh, 'لبنة كريمية', 'Creamy labneh', true],
  [yogurt, 'لبن رائب بارد', 'Cold drinking yogurt', true],
 ]) await call(`/merchant/items/${item.id}`, baker.token, { ...item, descriptionAr, descriptionEn, available });
const shopOrder = (who, lines) => call('/orders', who.token, { service: 'shop', merchantId: bakery.id, lines, dropoffCity: 'tulkarm',
  dropoffPoint: { latitude: 32.3150, longitude: 35.0250 }, dropoffNote: 'عمارة الأمل، الطابق الثالث', contact: who.user.phone });
async function deliverForInsights(who, qtyMilli, captain = shopCaptain) {
  const order = await shopOrder(who, [{ itemId: bread.id, qtyMilli, policy: 'remove' }]);
  await call(`/merchant/orders/${order.id}/accept`, baker.token, { prepMinutes: 12 });
  await call(`/merchant/orders/${order.id}/preparing`, baker.token, {});
  await call(`/merchant/orders/${order.id}/ready`, baker.token, { packages: [{ sealed: true }] });
  db.prepare('UPDATE shop_orders SET accepted_at = ready_at - ? WHERE order_id = ?').run(11 * 60_000, order.id);
  await call(`/jobs/${order.id}/accept`, captain.token, {});
  await call(`/orders/${order.id}/advance`, captain.token, { expectedStatus: 'assigned', requestId: randomUUID() });
  const ownerView = await call(`/orders/${order.id}`, baker.token);
  await call(`/orders/${order.id}/shop/handover`, captain.token, {
    expectedStatus: 'at_pickup', expectedProofVersion: ownerView.proofVersion, requestId: randomUUID(), code: ownerView.shop.pickupCode, check: { result: 'ok' },
  });
  const customerView = await call(`/orders/${order.id}`, who.token);
  const dueCents = customerView.shop.goodsAgorot + customerView.shop.deliveryFeeAgorot + customerView.shop.serviceFeeAgorot;
  const inTransit = await call(`/orders/${order.id}`, captain.token);
  await call(`/orders/${order.id}/advance`, captain.token, {
    expectedStatus: 'in_transit', expectedProofVersion: inTransit.proofVersion, requestId: randomUUID(), code: customerView.handoverCode,
    seals: [{ no: 1, intact: true }], collectedCents: dueCents,
  });
  return order;
}
const shopConsent = await shopOrder(layla, [{ itemId: bread.id, qtyMilli: 3000, policy: 'remove' }, { itemId: cheese.id, qtyMilli: 500, policy: 'similar' },
  { itemId: kaak.id, qtyMilli: 4000, policy: 'ask_first' }]);
await call(`/merchant/orders/${shopConsent.id}/accept`, baker.token, { prepMinutes: 25 });
await call(`/merchant/orders/${shopConsent.id}/preparing`, baker.token, {});
const consentView = await call(`/orders/${shopConsent.id}`, baker.token);
await call(`/merchant/orders/${shopConsent.id}/lines/${consentView.shop.lines.find(l => l.itemId === cheese.id).id}`, baker.token, { weightGrams: 550 });
await call(`/merchant/orders/${shopConsent.id}/lines/${consentView.shop.lines.find(l => l.itemId === kaak.id).id}`, baker.token, { substituteItemId: labneh.id, qtyMilli: 1000 });
// Keep both language captures inside the consent window, as with the pending accept capture below.
db.prepare("UPDATE shop_changes SET expires_at = ? WHERE order_id = ? AND status = 'pending'").run(Date.now() + 3_600_000, shopConsent.id);
const shopNew = await shopOrder(omar, [{ itemId: kaak.id, qtyMilli: 6000, policy: 'remove' }, { itemId: labneh.id, qtyMilli: 1000, policy: 'ask_first' }]);
// The accept screen hides its controls once the five minutes are up; give this order an hour so its capture shows them.
db.prepare('UPDATE shop_orders SET accept_deadline = ? WHERE order_id = ?').run(Date.now() + 3_600_000, shopNew.id);
const shopSeedBuyer = await register('0599000033', 'سامي خليل');
const insightsSettled = await deliverForInsights(layla, 4000);
const insightsHeld = await deliverForInsights(shopSeedBuyer, 5000, heldCaptain);
const insightsCash = await call('/driver/cash', shopCaptain.token);
const insightsRemittance = await call('/admin/cash/remittance', boss.token, { driverId: shopCaptain.user.id, amountCents: insightsCash.owedCents, requestId: randomUUID() });
await call(`/driver/cash/${insightsRemittance.id}/confirm`, shopCaptain.token, { decision: 'confirm' });
const pausedBuyer = await register('0599000034', 'نادر سالم');
for (let i = 0; i < 2; i++) {
  const refused = await shopOrder(pausedBuyer, [{ itemId: bread.id, qtyMilli: 4000, policy: 'remove' }]);
  const refusedAt = Date.now() - (i + 1) * 86_400_000;
  db.prepare("UPDATE orders SET status = 'returned', exception_reason = 'absent', updated_at = ? WHERE id = ?").run(refusedAt, refused.id);
  db.prepare('INSERT INTO shop_faults(order_id, result, actor_id, note, created_at) VALUES(?, \'none\', ?, ?, ?)').run(refused.id, boss.user.id, 'W1B-2 PAY-09 fixture', refusedAt);
}
const shopUrgent = await call('/orders', shopSeedBuyer.token, { service: 'shop', merchantId: bakery.id, lines: [{ itemId: kaak.id, qtyMilli: 7000, policy: 'remove' }],
  dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.3150, longitude: 35.0250 }, dropoffNote: 'عمارة الأمل، الطابق الثالث', contact: shopSeedBuyer.user.phone,
  detail: 'خبز ساخن ومقطع، بدون سمسم إضافي' });
db.prepare('UPDATE shop_orders SET accept_deadline = ? WHERE order_id = ?').run(Date.now() + 95_000, shopUrgent.id);
const shopReady = await shopOrder(omar, [{ itemId: bread.id, qtyMilli: 5000, policy: 'remove' }]);
await call(`/merchant/orders/${shopReady.id}/accept`, baker.token, { prepMinutes: 10 });
await call(`/merchant/orders/${shopReady.id}/preparing`, baker.token, {});
const shopLate = await shopOrder(shopSeedBuyer, [{ itemId: bread.id, qtyMilli: 5000, policy: 'remove' }]);
await call(`/merchant/orders/${shopLate.id}/accept`, baker.token, { prepMinutes: 15 });
await call(`/merchant/orders/${shopLate.id}/preparing`, baker.token, {});
const lateAt = Date.now() - 35 * 60_000;
db.prepare("UPDATE shop_orders SET accepted_at = ?, preparing_at = ?, prep_minutes = 15 WHERE order_id = ?").run(lateAt, lateAt, shopLate.id);
db.prepare("UPDATE orders SET driver_id = ?, status = 'assigned', updated_at = ? WHERE id = ?").run(shopCaptain.user.id, Date.now(), shopLate.id);
const shopFix = { latitude: 32.3124, longitude: 35.0293, accuracy: 10 };
await publishFix(shopCaptain, shopFix);
// Keep the consent and new-order fixtures valid, then make the same catalogue item sell out.
await call(`/merchant/items/${labneh.id}`, baker.token, { available: false });
// Completed bakery history drives the real rating and popular-item queries used by
// the W1A list/store captures. Three distinct completed baskets share two items.
const bakeryHistory = [];
for (const [who, rating] of [[layla, 5], [omar, 4], [nour, 5]]) {
  const history = await shopOrder(who, [{ itemId: kaak.id, qtyMilli: 4000, policy: 'remove' }, { itemId: bread.id, qtyMilli: 2000, policy: 'remove' }]);
  bakeryHistory.push(history);
  const t = Date.now() - 60_000;
  db.prepare("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?").run(t, t, history.id);
  db.prepare("UPDATE shop_orders SET merchant_state = 'handed_over', handed_over_at = ?, goods_agorot = goods_estimate_agorot, merchant_rating = ? WHERE order_id = ?").run(t, rating, history.id);
}
// A requested order remains editable by Layla, while a delivered order exposes the
// support review and recorded refund card without relying on an interactive scenario.
const shopEditable = await shopOrder(layla, [{ itemId: bread.id, qtyMilli: 4000, policy: 'remove' }]);
db.prepare('UPDATE shop_orders SET accept_deadline = ?, merchant_state = NULL WHERE order_id = ?').run(Date.now() + 3_600_000, shopEditable.id);
const shopRefund = await shopOrder(layla, [{ itemId: kaak.id, qtyMilli: 7000, policy: 'remove' }]);
const refundAt = Date.now() - 90_000;
db.prepare("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?").run(refundAt, refundAt, shopRefund.id);
 db.prepare("INSERT INTO order_disputes (order_id, customer_id, reason, status, created_at) VALUES (?, ?, 'صنف ناقص', 'open', ?)").run(shopRefund.id, layla.user.id, refundAt);
db.prepare("UPDATE shop_orders SET merchant_state = 'handed_over', handed_over_at = ?, goods_agorot = goods_estimate_agorot, merchant_rating = 5 WHERE order_id = ?").run(refundAt, shopRefund.id);
db.prepare("INSERT INTO shop_ledger (book, merchant_id, order_id, kind, amount_agorot, note, reference, actor_id, business_ref, created_at) VALUES ('wind', ?, ?, 'refund', -600, 'W1A screenshot refund', 'screens-refund', ?, ?, ?)")
  .run(bakery.id, shopRefund.id, boss.user.id, `screens-refund-${shopRefund.id}`, refundAt);
// Hours (DLV-01): the bakery is open all day; a second shop opens in two hours, so the list shows a closed shop with today's hours.
const everyDay = (open, close) => [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: open, closeMinute: close }));
await call('/merchant/settings', baker.token, { hours: everyDay(0, 1440) });
const sweets = await register('0599000021', 'حلويات السلطان');
const sweetShop = (await call('/merchant/apply', sweets.token, { name: 'حلويات السلطان', kind: 'sweets', category: 'bakery', city: 'tulkarm', point: { latitude: 32.3100, longitude: 35.0300 },
  phone: '0599000021', licenceNo: 'TK-3310', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000 })).merchant;
await callReviewedMerchantForAccount(call, `/admin/merchants/${sweetShop.id}`, boss.token, { status: 'active', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 200, commissionBps: 1000 });
const pendingBaker = await register('0599000031', 'خباز جاهز');
const pendingShop = (await call('/merchant/apply', pendingBaker.token, { name: 'خباز جاهز', kind: 'bakery', category: 'bakery', city: 'tulkarm', point: { latitude: 32.3130, longitude: 35.0280 },
  phone: '0599000031', licenceNo: 'TK-4411', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000 })).merchant;
await callReviewedMerchantForAccount(call, `/admin/merchants/${pendingShop.id}`, boss.token, { status: 'active', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 200, commissionBps: 1000 });
const rejectedBaker = await register('0599000032', 'خباز مرفوض');
const rejectedShop = (await call('/merchant/apply', rejectedBaker.token, { name: 'خباز مرفوض', kind: 'bakery', category: 'bakery', city: 'tulkarm', point: { latitude: 32.3140, longitude: 35.0270 },
  phone: '0599000032', licenceNo: 'TK-5511', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000 })).merchant;
db.prepare('UPDATE merchants SET rejected_at = ?, reject_reason = ? WHERE id = ?').run(Date.now() - 3_600_000, 'يرجى تجديد رخصة المهن وإعادة الإرسال', rejectedShop.id);
const hebron = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(Date.now()).map(x => [x.type, x.value]));
const nowMinute = Number(hebron.hour) * 60 + Number(hebron.minute), opensAt = Math.ceil((nowMinute + 120) / 30) * 30 % 1440;
// A failed delivery waiting for support for three days, at the second shop so the bakery's screens stay as they were:
// Layla's order screen names the hold, and the admin Shops tab lists it (DLV-13, DLV-22). Placed before its hours close it.
const baklava = await call('/merchant/items', sweets.token, { section: 'حلويات', nameAr: 'بقلاوة', nameEn: 'Baklava', priceAgorot: 3000 });
const shopHold = await call('/orders', layla.token, { service: 'shop', merchantId: sweetShop.id, lines: [{ itemId: baklava.id, qtyMilli: 1000, policy: 'remove' }],
  dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.3150, longitude: 35.0250 }, dropoffNote: 'عمارة الأمل، الطابق الثالث', contact: layla.user.phone });
await call('/merchant/settings', sweets.token, { hours: everyDay(opensAt, (opensAt + 360) % 1440 || 1440) });
db.prepare("UPDATE orders SET status = 'on_hold', updated_at = ? WHERE id = ?").run(Date.now() - 3 * 86_400_000, shopHold.id);
db.prepare("UPDATE shop_orders SET merchant_state = 'handed_over' WHERE order_id = ?").run(shopHold.id);

// In-app support inbox (SPEC-support-inbox.md): Layla writes about her ride, support answers; the admin sees it waiting first.
// Seeded before the web build: the synchronous export blocks this process's API server, and the first fetch after it
// reuses a keep-alive socket the server has already timed out (ECONNRESET).
{
  const first = await call('/support/messages', layla.token, { body: 'الرحلة تأخرت والسائق لا يرد على الهاتف', orderId: searching.id, requestId: randomUUID() });
  await call(`/admin/support/${first.thread.id}/reply`, boss.token, { body: 'السائق عالق عند حاجز، الوصول خلال 15 دقيقة تقريباً. نتابع معه.', requestId: randomUUID() });
  await call(`/admin/support/${first.thread.id}/tags`, boss.token, { tags: ['checkpoints', 'eta'] });
  await call('/support/messages', layla.token, { body: 'تمام، شكراً كتير', requestId: randomUUID() });
}

// ---------- 2. web build + static server ----------
if (!args.includes('--no-build') || !existsSync(join(webDir, 'index.html'))) {
  console.log('Building the web app…');
  rmSync(webDir, { recursive: true, force: true });
  const built = spawnSync('npx', ['expo', 'export', '--platform', 'web', '--max-workers', '1', '--clear', '--output-dir', webDir], {
    cwd: root, stdio: 'inherit', shell: process.platform === 'win32',
    env: { ...process.env, NODE_ENV: 'production', CI: '1', WIND_LOCAL_TEST: '1', EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH: '1', EXPO_UNSTABLE_TREE_SHAKING: '1', // same bundle as the Dockerfile
      EXPO_PUBLIC_API_URL: `http://localhost:${API_PORT}`, EXPO_PUBLIC_SUPPORT_WHATSAPP: '970590000000' },
  });
  if (built.status !== 0) throw new Error('expo export failed');
}
const serveCaptureTiles = await mapTiles({ webRoot: webDir, production: false, external: captureTiles });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.json': 'application/json', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const web = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.startsWith('/tiles/')) return serveCaptureTiles(path.slice(7), req, res);
  let file = join(webDir, path);
  if (!file.startsWith(webDir) || !existsSync(file) || statSync(file).isDirectory()) file = join(webDir, 'index.html'); // SPA fallback
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise(resolve => web.listen(WEB_PORT, resolve));

// ---------- 3. what to capture ----------
// role: whose session (null = signed out). motion: keep animations running (default: reduced motion for stable shots).
// theme: 'night' captures the Night theme (design system v2); every other shot pins Day, so a run after sunset still matches.
const screens = [
  { id: 'intro', group: 'Launch', name: 'Branded launch frame', route: '/', file: 'src/intro.tsx', role: 'customer', holdSession: true },
  { id: 'welcome', lands: '/welcome', group: 'Launch', name: 'Welcome', route: '/', file: 'src/app/welcome.tsx', role: null, fresh: true },
  { id: 'welcome-night', lands: '/welcome', group: 'Launch', name: 'Welcome · Night theme', route: '/', file: 'src/app/welcome.tsx', role: null, fresh: true, theme: 'night' },
  { id: 'tour', group: 'Launch', name: 'App tour (from Help)', route: '/tour', file: 'src/welcome-carousel.tsx', role: 'customer' },
  { id: 'sign-in', group: 'Launch', name: 'Sign in', route: '/auth', file: 'src/app/auth.tsx', role: null },
  { id: 'sign-up', group: 'Launch', name: 'Create account (driver)', route: '/auth', file: 'src/app/auth.tsx', role: null, clicks: ['signUp', 'driver'] },
  { id: 'sign-up-customer', group: 'Launch', name: 'Create account (customer)', route: '/auth', file: 'src/app/auth.tsx', role: null, clicks: ['signUp'] },
  { id: 'sign-in-phone-recovery', group: 'Launch', name: 'Sign in · reset with a phone code (synthetic capability, generic reply)', route: '/auth', file: 'src/phone-recovery.tsx', role: null, state: 'phone-recovery' },
  { id: 'help', group: 'Launch', name: 'Help & support', route: '/help?topic=password', file: 'src/app/help.tsx', role: null },

  { id: 'home', needs: '[role=radiogroup]', group: 'Customer', name: 'Home', route: '/', file: 'src/app/(customer)/index.tsx', role: 'customer' },
  { id: 'home-night', needs: '[role=radiogroup]', group: 'Customer', name: 'Home · Night theme', route: '/', file: 'src/app/(customer)/index.tsx', role: 'customer', theme: 'night' },
  { id: 'home-idle', group: 'Customer', name: 'Home · idle with saved places', route: '/', file: 'src/app/(customer)/index.tsx', role: 'idleSaved' },
  { id: 'home-idle-night', group: 'Customer', name: 'Home · idle with saved places · Night theme', route: '/', file: 'src/app/(customer)/index.tsx', role: 'idleSaved', theme: 'night' },
  { id: 'home-idle-new', group: 'Customer', name: 'Home · idle with no saved places', route: '/', file: 'src/app/(customer)/index.tsx', role: 'idleNew' },
  { id: 'home-idle-new-night', group: 'Customer', name: 'Home · idle with no saved places · Night theme', route: '/', file: 'src/app/(customer)/index.tsx', role: 'idleNew', theme: 'night' },
  { id: 'book-parcel', group: 'Customer', name: 'Book a parcel', route: '/book?service=parcel', file: 'src/app/book.tsx', role: 'customer' },
  { id: 'book-ride', group: 'Customer', name: 'Book a ride', route: '/book?service=ride', file: 'src/app/book.tsx', role: 'customer' },
  { id: 'book-ride-night', group: 'Customer', name: 'Book a ride · Night theme', route: '/book?service=ride', file: 'src/app/book.tsx', role: 'customer', theme: 'night' },
  { id: 'book-calculating', group: 'Customer', name: 'Book a ride · price being calculated (Request disabled, reason shown)', route: '/book?service=ride&from=ramallah&to=nablus', file: 'src/app/book.tsx', role: 'customer', state: 'calculating' },
  { id: 'book-pin', group: 'Customer', name: 'Book a parcel · confirm pickup pin', route: '/book?service=parcel&from=ramallah&to=nablus', file: 'src/app/book.tsx', role: 'customer', state: 'pin' },
  { id: 'book-freight', group: 'Customer', name: 'Book a load', route: '/book?service=freight', file: 'src/app/book.tsx', role: 'customer' },
  { id: 'book-again', group: 'Customer', name: 'Order again (form copied from a delivered order)', route: `/book?again=${completed.id}`, file: 'src/app/book.tsx', role: 'customer' },
  { id: 'book-send-another', group: 'Customer', name: 'Send another parcel (pickup copied, new recipient)', route: `/book?again=${proofRecovery.id}&keep=pickup`, file: 'src/app/book.tsx', role: 'customer' },
  { id: 'orders', group: 'Customer', name: 'My orders', route: '/orders', file: 'src/app/(customer)/orders.tsx', role: 'customer' },
  { id: 'orders-empty', group: 'Customer', name: 'My orders · empty', route: '/orders', file: 'src/app/(customer)/orders.tsx', role: 'idleNew' },
  { id: 'orders-empty-night', group: 'Customer', name: 'My orders · empty · Night theme', route: '/orders', file: 'src/app/(customer)/orders.tsx', role: 'idleNew', theme: 'night' },
  { id: 'order-searching', group: 'Customer', name: 'Order · finding a driver', route: `/order/${searching.id}`, file: 'src/app/order/[id].tsx', role: 'customer', motion: true },
  { id: 'order-scheduled', group: 'Customer', name: 'Parcel · scheduled, changing its time', route: `/order/${scheduled.id}`, file: 'src/app/order/[id].tsx', role: 'customer', expand: true, clicks: ['changeTime'] },
  { id: 'order-live', group: 'Customer', name: 'Order · on the way', route: `/order/${inTransit.id}`, file: 'src/app/order/[id].tsx', role: 'rider', fix: true },
  { id: 'order-live-night', group: 'Customer', name: 'Order · on the way · Night theme', route: `/order/${inTransit.id}`, file: 'src/app/order/[id].tsx', role: 'rider', theme: 'night', fix: true },
  { id: 'order-parcel-live', group: 'Customer', name: 'Parcel · awaiting handover', route: `/order/${proofRecovery.id}`, file: 'src/app/order/[id].tsx', role: 'customer' },
  { id: 'track', group: 'Customer', name: 'Public tracking link (recipient, no sign-in)', route: shared.path, shown: '/track/{token}', file: 'src/app/track/[token].tsx', role: null }, // shown: the index must not churn on the random token
  { id: 'order-done', group: 'Customer', name: 'Order · delivered', route: `/order/${completed.id}`, file: 'src/app/order/[id].tsx', role: 'customer' },
  { id: 'receipt', group: 'Customer', name: 'Receipt', route: `/receipt/${completed.id}`, file: 'src/app/receipt/[id].tsx', role: 'customer' },
  { id: 'account', group: 'Customer', name: 'Account', route: '/account', file: 'src/parts.tsx (AccountScreen)', role: 'customer' },
  { id: 'profiles', group: 'Customer', name: 'Profile switcher · a captain application is under review', route: '/profiles', file: 'src/app/profiles.tsx', role: 'customer', state: 'profiles' },
  { id: 'captain-apply', group: 'Customer', name: 'Become a captain · car details, no papers', route: '/captain-apply', file: 'src/app/captain-apply.tsx', role: 'customer', state: 'captain-apply' },
  { id: 'captain-apply-sent', group: 'Customer', name: 'Become a captain · sent for review', route: '/captain-apply', file: 'src/app/captain-apply.tsx', role: 'customer', state: 'captain-apply' },
  { id: 'account-night', group: 'Customer', name: 'Account · Night theme (Appearance: Automatic stays Day for customers)', route: '/account', file: 'src/parts.tsx (ThemeRow)', role: 'customer', theme: 'night', clicks: ['themeTitle'] },
  { id: 'orders-night', group: 'Customer', name: 'My orders · Night theme', route: '/orders', file: 'src/app/(customer)/orders.tsx', role: 'customer', theme: 'night' },
  { id: 'profile', group: 'Customer', name: 'Edit profile', route: '/profile', file: 'src/app/profile.tsx', role: 'customer' },
  { id: 'profile-phone-ready', group: 'Customer', name: 'Edit profile · phone verification available (synthetic reply, Verify live)', route: '/profile', file: 'src/phone-card.tsx', role: 'customer', state: 'phone-ready' },
  { id: 'profile-phone-code', group: 'Customer', name: 'Edit profile · code requested, provider accepted (synthetic), not confirmed as delivered', route: '/profile', file: 'src/phone-card.tsx', role: 'customer', state: 'phone-code' },
  { id: 'profile-phone-change', group: 'Customer', name: 'Edit profile · change number form (new number and current password, synthetic capability)', route: '/profile', file: 'src/phone-card.tsx', role: 'customer', state: 'phone-change' },
  { id: 'place-suggest', group: 'Customer', name: 'Suggest a missing public place: its pin (Send waits for it), names, optional details, publication consent and earlier suggestions',
    route: `/place-suggest?city=tulkarm&name=${encodeURIComponent('صيدلية النور')}`, shown: '/place-suggest?city=tulkarm&name={typed}', file: 'src/place-suggestion.tsx', role: 'customer' },
  { id: 'places-add', group: 'Customer', name: 'Add a saved place', route: '/places?add=home', file: 'src/app/places.tsx', role: 'customer' },
  { id: 'places-add-night', group: 'Customer', name: 'Add a saved place · Night theme', route: '/places?add=home', file: 'src/app/places.tsx', role: 'customer', theme: 'night' },

  { id: 'shop-list', group: 'Customer', name: 'Shop delivery · shops in the pilot town', route: '/shop', file: 'src/app/shop/index.tsx', role: 'customer' },
  { id: 'shop-store', group: 'Customer', name: 'Shop · catalogue (weighed items say estimate)', route: `/shop/${bakery.id}`, file: 'src/app/shop/[id].tsx', role: 'customer' },
  { id: 'shop-item', group: 'Customer', name: 'Shop · an item with choices (size, extras) and the exact price it adds', route: `/shop/${bakery.id}`, file: 'src/shop-item-sheet.tsx', role: 'customer' },
  { id: 'shop-cart', needs: 'input,textarea', group: 'Customer', name: 'Shop · checkout and delivery details', route: '/shop/cart', file: 'src/app/shop/cart.tsx', role: 'customer' },
  { id: 'shop-on-hold', group: 'Customer', name: 'Shop order · on hold after a failed delivery (the order header names the hold)', route: `/order/${shopHold.id}`, file: 'src/app/order/[id].tsx, src/shop-ui.tsx (ShopCustomerPanel)', role: 'customer' },
  { id: 'shop-consent', group: 'Customer', name: 'Shop order · the shop asks before a substitution (approve, decline, add time)', route: `/order/${shopConsent.id}`, file: 'src/shop-ui.tsx (ShopCustomerPanel)', role: 'customer' },
  { id: 'shop-list-night', group: 'Customer', name: 'Shop delivery · Night theme', route: '/shop', file: 'src/app/shop/index.tsx', role: 'customer', theme: 'night' },
  { id: 'shop-store-night', group: 'Customer', name: 'Shop catalogue · Night theme', route: `/shop/${bakery.id}`, file: 'src/app/shop/[id].tsx', role: 'customer', theme: 'night' },
  { id: 'shop-item-night', group: 'Customer', name: 'Shop item · Night theme', route: `/shop/${bakery.id}`, file: 'src/shop-item-sheet.tsx', role: 'customer', theme: 'night' },
  { id: 'shop-cart-night', needs: 'input,textarea', group: 'Customer', name: 'Shop cart · Night theme', route: '/shop/cart', file: 'src/app/shop/cart.tsx', role: 'customer', theme: 'night' },
  { id: 'shop-on-hold-night', group: 'Customer', name: 'Shop hold · Night theme', route: `/order/${shopHold.id}`, file: 'src/app/order/[id].tsx', role: 'customer', theme: 'night' },
  { id: 'shop-consent-night', group: 'Customer', name: 'Shop consent · Night theme', route: `/order/${shopConsent.id}`, file: 'src/shop-ui.tsx (ShopCustomerPanel)', role: 'customer', theme: 'night' },
  { id: 'shop-list-photo', group: 'Customer', name: 'Shop list · photo, rating and order again', route: '/shop', file: 'src/app/shop/index.tsx', role: 'customer' },
  { id: 'shop-store-soldout', group: 'Customer', name: 'Shop store · popular items and sold out', route: `/shop/${bakery.id}`, file: 'src/app/shop/[id].tsx', role: 'customer' },
  { id: 'shop-cart-changed', group: 'Customer', name: 'Shop cart · changed lines', route: '/shop/cart', file: 'src/app/shop/cart.tsx', role: 'customer' },
  { id: 'shop-cart-far', group: 'Customer', name: 'Shop cart · far address confirmation', route: '/shop/cart', file: 'src/app/shop/cart.tsx', role: 'customer' },
  { id: 'shop-edit-address', group: 'Customer', name: 'Shop order · edit delivery address', route: `/order/${shopEditable.id}`, file: 'src/app/order/[id].tsx', role: 'customer' },
  { id: 'shop-refund', group: 'Customer', name: 'Shop order · refund recorded', route: `/order/${shopRefund.id}`, file: 'src/app/order/[id].tsx', role: 'customer' },
  { id: 'shop-list-photo-night', group: 'Customer', name: 'Shop list · photo, rating and order again · Night theme', route: '/shop', file: 'src/app/shop/index.tsx', role: 'customer', theme: 'night' },
  { id: 'shop-store-soldout-night', group: 'Customer', name: 'Shop store · popular items and sold out · Night theme', route: `/shop/${bakery.id}`, file: 'src/app/shop/[id].tsx', role: 'customer', theme: 'night' },
  { id: 'shop-cart-changed-night', group: 'Customer', name: 'Shop cart · changed lines · Night theme', route: '/shop/cart', file: 'src/app/shop/cart.tsx', role: 'customer', theme: 'night' },
  { id: 'shop-cart-far-night', group: 'Customer', name: 'Shop cart · far address confirmation · Night theme', route: '/shop/cart', file: 'src/app/shop/cart.tsx', role: 'customer', theme: 'night' },
  { id: 'shop-edit-address-night', group: 'Customer', name: 'Shop order · edit delivery address · Night theme', route: `/order/${shopEditable.id}`, file: 'src/app/order/[id].tsx', role: 'customer', theme: 'night' },
  { id: 'shop-refund-night', group: 'Customer', name: 'Shop order · refund recorded · Night theme', route: `/order/${shopRefund.id}`, file: 'src/app/order/[id].tsx', role: 'customer', theme: 'night' },
  { id: 'merchant-inbox', group: 'Merchant', name: 'Merchant mode · inbox with a new order and its accept clock', route: '/merchant', file: 'src/app/merchant/index.tsx', role: 'merchant' },
  { id: 'merchant-new-order', group: 'Merchant', name: 'Merchant · accept with preparation minutes or decline with a reason', route: `/merchant/order/${shopNew.id}`, file: 'src/app/merchant/order/[id].tsx', role: 'merchant' },
  { id: 'merchant-preparing', group: 'Merchant', name: 'Merchant · preparing: weights, substitutes and the packing record', route: `/merchant/order/${shopReady.id}`, file: 'src/app/merchant/order/[id].tsx', role: 'merchant' },
  { id: 'merchant-catalogue', group: 'Merchant', name: 'Merchant · items, prices and out-of-stock switch', route: '/merchant/catalogue', file: 'src/app/merchant/catalogue.tsx', role: 'merchant' },
  { id: 'merchant-settings', group: 'Merchant', name: 'Merchant · shop status, hours and balance', route: '/merchant/shop', file: 'src/app/merchant/shop.tsx, src/merchant-settings.tsx', role: 'merchant', shopProfile: true },
  { id: 'merchant-new-order-urgent', group: 'Merchant', name: 'Merchant · urgent new order under two minutes', route: `/merchant/order/${shopUrgent.id}`, file: 'src/app/merchant/order/[id].tsx', role: 'merchant' },
  { id: 'merchant-preparing-late', group: 'Merchant', name: 'Merchant · preparing late with captain row', route: `/merchant/order/${shopLate.id}`, file: 'src/app/merchant/order/[id].tsx', role: 'merchant' },
  { id: 'merchant-history', group: 'Merchant', name: 'Merchant · cursor-paged order history', route: '/merchant', file: 'src/app/merchant/index.tsx', role: 'merchant' },
  { id: 'merchant-item-snooze', group: 'Merchant', name: 'Merchant · catalogue item snooze choices', route: '/merchant/catalogue', file: 'src/app/merchant/catalogue.tsx', role: 'merchant' },
  { id: 'merchant-item-edit', group: 'Merchant', name: 'Merchant · edit item description and delete disclosure', route: '/merchant/catalogue', file: 'src/merchant-item-form.tsx', role: 'merchant' },
  { id: 'merchant-hours', group: 'Merchant', name: 'Merchant · split hours editor', route: '/merchant/shop', file: 'src/merchant-hours.tsx', role: 'merchant', shopProfile: true },
  { id: 'merchant-go-live', group: 'Merchant', name: 'Merchant · go-live checklist', route: '/merchant/shop', file: 'src/app/merchant/shop.tsx', role: 'goLive', shopProfile: true },
  { id: 'merchant-rejected', group: 'Merchant', name: 'Merchant · rejected application and resubmit', route: '/merchant/shop', file: 'src/app/merchant/shop.tsx', role: 'rejected', shopProfile: true },
  { id: 'merchant-inbox-night', group: 'Merchant', name: 'Merchant inbox · Night theme', route: '/merchant', file: 'src/app/merchant/index.tsx', role: 'merchant', theme: 'night' },
  { id: 'merchant-new-order-night', group: 'Merchant', name: 'Merchant new order · Night theme', route: `/merchant/order/${shopNew.id}`, file: 'src/app/merchant/order/[id].tsx', role: 'merchant', theme: 'night' },
  { id: 'merchant-preparing-night', group: 'Merchant', name: 'Merchant preparing · Night theme', route: `/merchant/order/${shopReady.id}`, file: 'src/app/merchant/order/[id].tsx', role: 'merchant', theme: 'night' },
  { id: 'merchant-catalogue-night', group: 'Merchant', name: 'Merchant catalogue · Night theme', route: '/merchant/catalogue', file: 'src/app/merchant/catalogue.tsx', role: 'merchant', theme: 'night' },
  { id: 'merchant-settings-night', group: 'Merchant', name: 'Merchant shop settings · Night theme', route: '/merchant/shop', file: 'src/app/merchant/shop.tsx', role: 'merchant', theme: 'night', shopProfile: true },
  { id: 'merchant-new-order-urgent-night', group: 'Merchant', name: 'Merchant urgent new order · Night theme', route: `/merchant/order/${shopUrgent.id}`, file: 'src/app/merchant/order/[id].tsx', role: 'merchant', theme: 'night' },
  { id: 'merchant-preparing-late-night', group: 'Merchant', name: 'Merchant late preparing · Night theme', route: `/merchant/order/${shopLate.id}`, file: 'src/app/merchant/order/[id].tsx', role: 'merchant', theme: 'night' },
  { id: 'merchant-history-night', group: 'Merchant', name: 'Merchant history · Night theme', route: '/merchant', file: 'src/app/merchant/index.tsx', role: 'merchant', theme: 'night' },
  { id: 'merchant-item-snooze-night', group: 'Merchant', name: 'Merchant item snooze · Night theme', route: '/merchant/catalogue', file: 'src/app/merchant/catalogue.tsx', role: 'merchant', theme: 'night' },
  { id: 'merchant-item-edit-night', group: 'Merchant', name: 'Merchant item edit · Night theme', route: '/merchant/catalogue', file: 'src/merchant-item-form.tsx', role: 'merchant', theme: 'night' },
  { id: 'merchant-hours-night', group: 'Merchant', name: 'Merchant hours · Night theme', route: '/merchant/shop', file: 'src/merchant-hours.tsx', role: 'merchant', theme: 'night', shopProfile: true },
  { id: 'merchant-go-live-night', group: 'Merchant', name: 'Merchant go-live · Night theme', route: '/merchant/shop', file: 'src/app/merchant/shop.tsx', role: 'goLive', theme: 'night', shopProfile: true },
  { id: 'merchant-rejected-night', group: 'Merchant', name: 'Merchant rejected · Night theme', route: '/merchant/shop', file: 'src/app/merchant/shop.tsx', role: 'rejected', theme: 'night', shopProfile: true },
  { id: 'admin-shops', group: 'Admin', name: 'Shops · orders that need attention, terms, licence, payouts', route: '/admin/merchants', file: 'src/app/admin/merchants.tsx', role: 'admin' },
  { id: 'admin-shops-night', group: 'Admin', name: 'Shops · Night theme', route: '/admin/merchants', file: 'src/app/admin/merchants.tsx', role: 'admin', theme: 'night' },
  { id: 'merchant-insights', group: 'Merchant', name: 'Merchant insights', route: '/merchant/shop', file: 'src/merchant-insights.tsx', role: 'merchant', shopProfile: true },
  { id: 'merchant-insights-night', group: 'Merchant', name: 'Merchant insights · Night theme', route: '/merchant/shop', file: 'src/merchant-insights.tsx', role: 'merchant', theme: 'night', shopProfile: true },
  { id: 'merchant-statement', group: 'Merchant', name: 'Merchant dated statement', route: '/merchant/shop', file: 'src/merchant-settings.tsx', role: 'merchant', shopProfile: true },
  { id: 'merchant-statement-night', group: 'Merchant', name: 'Merchant dated statement · Night theme', route: '/merchant/shop', file: 'src/merchant-settings.tsx', role: 'merchant', theme: 'night', shopProfile: true },
  { id: 'admin-shop-detail', group: 'Admin', name: 'Admin shop detail', route: '/admin/merchants', file: 'src/app/admin/merchants.tsx', role: 'admin' },
  { id: 'admin-shop-detail-night', group: 'Admin', name: 'Admin shop detail · Night theme', route: '/admin/merchants', file: 'src/app/admin/merchants.tsx', role: 'admin', theme: 'night' },
  { id: 'admin-shop-new', group: 'Admin', name: 'Admin add shop', route: '/admin/merchants', file: 'src/app/admin/merchants.tsx', role: 'admin' },
  { id: 'admin-shop-new-night', group: 'Admin', name: 'Admin add shop · Night theme', route: '/admin/merchants', file: 'src/app/admin/merchants.tsx', role: 'admin', theme: 'night' },
  { id: 'admin-shop-towns', group: 'Admin', name: 'Admin shop towns', route: '/admin/merchants', file: 'src/app/admin/merchants.tsx', role: 'admin' },
  { id: 'admin-shop-towns-night', group: 'Admin', name: 'Admin shop towns · Night theme', route: '/admin/merchants', file: 'src/app/admin/merchants.tsx', role: 'admin', theme: 'night' },
  { id: 'admin-user-cash-paused', group: 'Admin', name: 'Admin user · cash shop pause', route: '/admin/users', file: 'src/app/admin/users.tsx', role: 'admin' },
  { id: 'admin-user-cash-paused-night', group: 'Admin', name: 'Admin user · cash shop pause · Night theme', route: '/admin/users', file: 'src/app/admin/users.tsx', role: 'admin', theme: 'night' },
  { id: 'driver-pending', group: 'Driver', name: 'Awaiting approval', route: '/driver', file: 'src/app/driver/index.tsx', role: 'pending' },
  { id: 'driver-jobs', group: 'Driver', name: 'Jobs', route: '/driver', file: 'src/app/driver/index.tsx', role: 'driver' },
  { id: 'driver-idle', group: 'Driver', name: 'Jobs · no job assigned, presence card offline (go-online not pressed)', route: '/driver', file: 'src/app/driver/index.tsx', role: 'idle' },
  { id: 'driver-idle-night', group: 'Driver', name: 'Jobs · idle · Night theme', route: '/driver', file: 'src/app/driver/index.tsx', role: 'idle', theme: 'night' },
  { id: 'driver-idle-open', group: 'Driver', name: 'Jobs · idle open sheet', route: '/driver', file: 'src/app/driver/index.tsx', role: 'idle', expand: true },
  { id: 'driver-idle-open-night', group: 'Driver', name: 'Jobs · idle open sheet · Night theme', route: '/driver', file: 'src/app/driver/index.tsx', role: 'idle', theme: 'night', expand: true },
  { id: 'driver-run-sheet', group: 'Driver', name: 'Parcel run sheet (pickups and deliveries by city)', route: '/driver/trips', file: 'src/app/driver/trips.tsx', role: 'courier' },
  { id: 'driver-order', group: 'Driver', name: 'Active trip', route: `/order/${inTransit.id}`, file: 'src/app/order/[id].tsx', role: 'driver' },
  { id: 'driver-ride-pickup', group: 'Driver', name: 'Ride · at the pickup, the free wait not started', route: `/order/${atPickup[0].id}`, file: 'src/app/order/[id].tsx', role: 'atPickup', expand: true },
  { id: 'driver-ride-waiting', group: 'Driver', name: 'Ride · the free wait is running', route: `/order/${atPickup[1].id}`, file: 'src/app/order/[id].tsx', role: 'waiting', expand: true },
  { id: 'driver-trips', group: 'Driver', name: 'My trips', route: '/driver/trips', file: 'src/app/driver/trips.tsx', role: 'driver' },
  { id: 'driver-earnings', group: 'Driver', name: 'Earnings', route: '/driver/earnings', file: 'src/app/driver/earnings.tsx', role: 'driver' },
  { id: 'driver-receipt', group: 'Driver', name: 'Receipt (driver view)', route: `/receipt/${completed.id}`, file: 'src/app/receipt/[id].tsx', role: 'driver' },
  { id: 'driver-account', group: 'Driver', name: 'Account', route: '/driver/account', file: 'src/parts.tsx (AccountScreen)', role: 'driver' },
  // Night (design system v2): captains switch after sunset, or choose it in Account. The same screens, saved choice Night.
  { id: 'driver-jobs-night', group: 'Driver', name: 'Jobs · Night theme', route: '/driver', file: 'src/app/driver/index.tsx', role: 'driver', theme: 'night' },
  { id: 'driver-order-night', group: 'Driver', name: 'Active trip · Night theme', route: `/order/${inTransit.id}`, file: 'src/app/order/[id].tsx', role: 'driver', theme: 'night' },
  { id: 'driver-earnings-night', group: 'Driver', name: 'Earnings · Night theme', route: '/driver/earnings', file: 'src/app/driver/earnings.tsx', role: 'driver', theme: 'night' },
  { id: 'driver-account-night', group: 'Driver', name: 'Account · Night theme (Appearance: Automatic, Day, Night)', route: '/driver/account', file: 'src/parts.tsx (ThemeRow)', role: 'driver', theme: 'night', clicks: ['themeTitle'] },
  { id: 'driver-offer-range', group: 'Driver', name: 'Jobs · offer price outside the band (Send offer disabled, band shown)', route: '/driver', file: 'src/app/driver/index.tsx', role: 'freshDriver', state: 'offer-range' },

  { id: 'support', group: 'Customer', name: 'Message Wind support (in-app conversation)', route: '/support', file: 'src/app/support.tsx', role: 'customer' },
  { id: 'admin-dashboard', group: 'Admin', name: 'Dashboard', route: '/admin', file: 'src/app/admin/index.tsx', role: 'admin' },
  { id: 'admin-cash', group: 'Admin', name: 'Cash · owner money by service, captain cash balances and handovers', route: '/admin/cash', file: 'src/app/admin/cash.tsx', role: 'admin' },
  { id: 'admin-cash-night', group: 'Admin', name: 'Cash · Night theme', route: '/admin/cash', file: 'src/app/admin/cash.tsx', role: 'admin', theme: 'night' },
  { id: 'admin-cash-captain', group: 'Admin', name: 'Cash · expanded captain row', route: '/admin/cash', file: 'src/app/admin/cash.tsx', role: 'admin' },
  { id: 'admin-approvals', group: 'Admin', name: 'Approvals: captains, plan requests and shops waiting for a decision', route: '/admin/approvals', file: 'src/app/admin/approvals.tsx', role: 'admin' },
  { id: 'admin-approvals-desktop', group: 'Admin', name: 'Approvals on a desktop (side rail)', route: '/admin/approvals', file: 'src/app/admin/approvals.tsx', role: 'admin', desktop: true },
  { id: 'admin-support', group: 'Admin', name: 'Support inbox (conversations waiting first)', route: '/admin/support', file: 'src/app/admin/support.tsx', role: 'admin' },
  { id: 'admin-support-desktop', group: 'Admin', name: 'Support inbox on a desktop: list and conversation side by side', route: '/admin/support', file: 'src/app/admin/support.tsx', role: 'admin', desktop: true, tap: 'ليلى حداد' },
  { id: 'admin-desktop', group: 'Admin', name: 'Dashboard on a desktop (1280 px): side rail instead of bottom tabs', route: '/admin', file: 'src/app/admin/_layout.tsx', role: 'admin', desktop: true },
  { id: 'admin-desktop-night', group: 'Admin', name: 'Dashboard on a desktop · Night theme', route: '/admin', file: 'src/app/admin/_layout.tsx', role: 'admin', desktop: true, theme: 'night' },
  { id: 'admin-orders', group: 'Admin', name: 'All orders', route: '/admin/orders', file: 'src/app/admin/orders.tsx', role: 'admin' },
  { id: 'admin-order', group: 'Admin', name: 'Parcel · delivery code recovery', route: `/order/${proofRecovery.id}`, file: 'src/app/order/[id].tsx', role: 'admin' },
  { id: 'admin-users', group: 'Admin', name: 'Users', route: '/admin/users', file: 'src/app/admin/users.tsx', role: 'admin' },
  { id: 'admin-users-night', group: 'Admin', name: 'Users · Night theme', route: '/admin/users', file: 'src/app/admin/users.tsx', role: 'admin', theme: 'night' },
  { id: 'admin-dashboard-night', group: 'Admin', name: 'Dashboard · Night theme', route: '/admin', file: 'src/app/admin/index.tsx', role: 'admin', theme: 'night' },
  { id: 'admin-captain-papers', group: 'Admin', name: 'Captain papers', route: '/admin/users', file: 'src/captain-papers-card.tsx', role: 'admin' },
  { id: 'admin-more', group: 'Admin', name: 'More: the pages that leave the phone tab bar', route: '/admin/more', file: 'src/app/admin/more.tsx', role: 'admin' },
  { id: 'admin-places-hidden', group: 'Admin', name: 'Public places: find one to hide, and the hidden ones to show again', route: '/admin/places', file: 'src/hidden-places.tsx', role: 'admin' },
  { id: 'admin-places', group: 'Admin', name: 'Public places: a suggestion waiting for review, with its author\'s phone (staff only), to approve or hide', route: '/admin/places', file: 'src/app/admin/places.tsx', role: 'admin' },
  { id: 'admin-subscriptions', group: 'Admin', name: 'Subscriptions', route: '/admin/subscriptions', file: 'src/app/admin/subscriptions.tsx', role: 'admin' },
  { id: 'admin-settings', group: 'Admin', name: 'Tariffs & settings', route: '/admin/settings', file: 'src/app/admin/settings.tsx', role: 'admin' },
  { id: 'roads', group: 'Customer', name: 'Roads · intercity corridor reliability board and checkpoints', route: '/roads', file: 'src/app/roads.tsx', role: 'customer' },
  { id: 'roads-night', group: 'Customer', name: 'Roads · Night theme', route: '/roads', file: 'src/app/roads.tsx', role: 'customer', theme: 'night' },
  { id: 'roads-empty', group: 'Customer', name: 'Roads · no checkpoints', route: '/roads', file: 'src/app/roads.tsx', role: 'idleNew' },
  { id: 'roads-empty-night', group: 'Customer', name: 'Roads · no checkpoints · Night theme', route: '/roads', file: 'src/app/roads.tsx', role: 'idleNew', theme: 'night' },
  ...(audit ? [
    { id: 'not-found', route: '/missing-screen', role: 'customer' },
    { id: 'wallet', route: '/wallet', role: 'customer' },
    { id: 'places', route: '/places', role: 'customer' },
    { id: 'merchant-account', route: '/merchant/account', role: 'merchant', shopProfile: true },
    { id: 'pin-map-failed', route: '/place-suggest?city=tulkarm&name=Wind', role: 'customer', state: 'pin' },
    { id: 'book-pin-failed', route: '/book?service=parcel&from=ramallah&to=nablus', role: 'customer', state: 'pin', keep: 'searchLabel' },
  ] : []),
].filter(s => (!only || only.includes(s.id)) && (!audit || s.group !== 'Admin'));
const tokens = { atPickup: pickupCaptain.token, waiting: waitingCaptain.token, customer: layla.token, rider: nour.token, driver: ahmad.token, courier: recoveryDriver.token, idle: idleDriver.token, idleSaved: idleSaved.token, idleNew: idleNew.token, pending: sami.token, admin: boss.token, merchant: baker.token, goLive: pendingBaker.token, rejected: rejectedBaker.token };

// ---------- 4. capture ----------
const { chromium } = await import('playwright');
// Without a named GL backend the headless compositor drops the top of a full-screen map canvas: the canvas is whole, the PNG is not.
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  ...(process.env.SCREENS_CHROMIUM && { executablePath: process.env.SCREENS_CHROMIUM }) });
// Paint photographic studio still lifes on a warm background. Upload through the
// real API so every captured URL exercises the same serving path.
const studio = await browser.newPage();
async function shopPhoto(token, names, background) {
  // The capture fixture intentionally paints a small studio still life instead of
  // reusing the app's illustrative art. The resulting JPEGs exercise the real
  // merchant photo upload and serving path while keeping A-SYS-1 photographic.
  const base64 = await studio.evaluate(async ({ names, background }) => {
    const canvas = document.createElement('canvas');
    canvas.width = names.length === 1 ? 640 : 1200;
    canvas.height = 720;
    const context = canvas.getContext('2d');
    const { width, height } = canvas;
    const light = context.createRadialGradient(width * 0.5, height * 0.18, 24, width * 0.5, height * 0.35, width * 0.82);
    light.addColorStop(0, '#fff8e8'); light.addColorStop(0.55, background); light.addColorStop(1, '#b87845');
    context.fillStyle = light; context.fillRect(0, 0, width, height);
    context.fillStyle = 'rgba(116,67,36,.16)'; context.fillRect(0, height * 0.68, width, height * 0.32);
    for (let i = 0; i < 900; i++) {
      const x = (i * 83) % width, y = (i * 47) % height;
      context.fillStyle = `rgba(255,245,220,${0.015 + (i % 5) * 0.004})`;
      context.fillRect(x, y, 1 + (i % 3), 1);
    }
    const shadow = (x, y, rx, ry, alpha = .25) => {
      context.save(); context.filter = `blur(${Math.max(8, ry * .18)}px)`;
      context.fillStyle = `rgba(48,28,17,${alpha})`; context.beginPath(); context.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); context.fill(); context.restore();
    };
    const bread = (x, y, scale, sesame = false) => {
      shadow(x, y + 120 * scale, 150 * scale, 34 * scale);
      const g = context.createRadialGradient(x - 40 * scale, y - 42 * scale, 12, x, y, 150 * scale);
      g.addColorStop(0, '#e7ad58'); g.addColorStop(.62, '#b9652c'); g.addColorStop(1, '#6c341e');
      context.fillStyle = g; context.beginPath(); context.ellipse(x, y, 150 * scale, 102 * scale, -.08, 0, Math.PI * 2); context.fill();
      context.strokeStyle = 'rgba(255,220,148,.7)'; context.lineWidth = 9 * scale;
      for (let i = -1; i <= 1; i++) { context.beginPath(); context.moveTo(x + i * 55 * scale, y - 60 * scale); context.quadraticCurveTo(x + i * 35 * scale, y, x + i * 45 * scale, y + 60 * scale); context.stroke(); }
      if (sesame) for (let i = 0; i < 34; i++) { const a = i * 1.91, r = (i % 7) / 7 * 75 * scale; context.fillStyle = '#f6df9b'; context.beginPath(); context.ellipse(x + Math.cos(a) * r, y + Math.sin(a) * r * .58, 4 * scale, 2 * scale, a, 0, Math.PI * 2); context.fill(); }
    };
    const flatbread = (x, y, scale) => {
      shadow(x, y + 95 * scale, 156 * scale, 28 * scale);
      const g = context.createRadialGradient(x - 36 * scale, y - 34 * scale, 10, x, y, 150 * scale);
      g.addColorStop(0, '#e7c77f'); g.addColorStop(.7, '#aa6d36'); g.addColorStop(1, '#5d341f');
      context.fillStyle = g; context.beginPath(); context.ellipse(x, y, 158 * scale, 94 * scale, -.12, 0, Math.PI * 2); context.fill();
      for (let i = 0; i < 24; i++) { const a = i * 2.4, r = 28 + (i % 5) * 18; context.fillStyle = i % 2 ? '#65712a' : '#9a7623'; context.beginPath(); context.arc(x + Math.cos(a) * r * scale, y + Math.sin(a) * r * .55 * scale, 5 * scale, 0, Math.PI * 2); context.fill(); }
      context.strokeStyle = 'rgba(255,225,155,.5)'; context.lineWidth = 7 * scale; context.beginPath(); context.ellipse(x, y, 138 * scale, 76 * scale, -.12, 0, Math.PI * 2); context.stroke();
    };
    const dairy = (x, y, scale) => {
      shadow(x, y + 96 * scale, 110 * scale, 25 * scale);
      const bowl = context.createLinearGradient(x, y - 18 * scale, x, y + 82 * scale); bowl.addColorStop(0, '#fffef7'); bowl.addColorStop(1, '#b9c4c7');
      context.fillStyle = bowl; context.beginPath(); context.ellipse(x, y + 30 * scale, 112 * scale, 72 * scale, 0, 0, Math.PI * 2); context.fill();
      const cream = context.createRadialGradient(x - 22 * scale, y - 24 * scale, 6, x, y, 92 * scale); cream.addColorStop(0, '#fffef1'); cream.addColorStop(1, '#e1d4a9');
      context.fillStyle = cream; context.beginPath(); context.ellipse(x, y, 91 * scale, 42 * scale, 0, 0, Math.PI * 2); context.fill();
      context.fillStyle = '#6d8e57'; for (let i = 0; i < 10; i++) { const a = i * .9; context.beginPath(); context.ellipse(x + Math.cos(a) * 52 * scale, y + Math.sin(a) * 20 * scale, 5 * scale, 2 * scale, a, 0, Math.PI * 2); context.fill(); }
    };
    const pastry = (x, y, scale) => {
      shadow(x, y + 86 * scale, 118 * scale, 24 * scale);
      const g = context.createRadialGradient(x - 30 * scale, y - 30 * scale, 8, x, y, 120 * scale);
      g.addColorStop(0, '#ffe2a0'); g.addColorStop(.62, '#c88345'); g.addColorStop(1, '#71391f');
      context.fillStyle = g; context.beginPath(); context.roundRect(x - 118 * scale, y - 58 * scale, 236 * scale, 116 * scale, 26 * scale); context.fill();
      context.fillStyle = 'rgba(255,244,190,.62)'; context.beginPath(); context.ellipse(x, y - 10 * scale, 74 * scale, 26 * scale, 0, 0, Math.PI * 2); context.fill();
      context.strokeStyle = 'rgba(255,224,142,.7)'; context.lineWidth = 5 * scale;
      for (let i = -2; i <= 2; i++) { context.beginPath(); context.moveTo(x - 78 * scale, y + i * 16 * scale); context.quadraticCurveTo(x, y + i * 16 * scale - 12 * scale, x + 78 * scale, y + i * 16 * scale); context.stroke(); }
    };
    const knafeh = (x, y, scale) => {
      shadow(x, y + 92 * scale, 130 * scale, 24 * scale);
      const g = context.createLinearGradient(x, y - 65 * scale, x, y + 65 * scale); g.addColorStop(0, '#ffc95d'); g.addColorStop(.55, '#b96b22'); g.addColorStop(1, '#6d351a');
      context.fillStyle = g; context.beginPath(); context.roundRect(x - 125 * scale, y - 62 * scale, 250 * scale, 124 * scale, 22 * scale); context.fill();
      context.fillStyle = '#88a849'; for (let i = 0; i < 26; i++) { const a = i * 1.7, rx = 95 * scale, ry = 39 * scale; context.beginPath(); context.ellipse(x + Math.cos(a) * rx * .7, y + Math.sin(a) * ry, 5 * scale, 3 * scale, a, 0, Math.PI * 2); context.fill(); }
      context.strokeStyle = 'rgba(255,239,165,.75)'; context.lineWidth = 3 * scale; for (let i = -3; i < 4; i++) { context.beginPath(); context.moveTo(x - 108 * scale, y + i * 15 * scale); context.lineTo(x + 108 * scale, y + i * 15 * scale + 20 * scale); context.stroke(); }
    };
    names.forEach((name, index) => {
      const x = width * (index + .5) / names.length, scale = names.length === 1 ? 1.22 : .72;
      const y = height * .54 + (index % 2) * 10;
      if (name === 'kaak') bread(x, y, scale, true);
      else if (name === 'bread') bread(x, y, scale, false);
      else if (name === 'manakish') flatbread(x, y, scale);
      else if (name === 'milk' || name === 'cheese') dairy(x, y, scale);
      else if (name === 'knafeh') knafeh(x, y, scale);
      else if (name === 'cake' || name === 'cookie') pastry(x, y, scale);
      else { pastry(x, y, scale); }
    });
    return canvas.toDataURL('image/jpeg', .9).split(',')[1];
  }, { names, background });
  const result = await fetch(api + '/merchant/photos', { method: 'POST', body: Uint8Array.from(atob(base64), ch => ch.charCodeAt(0)),
    headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${token}` } });
  assert.equal(result.status, 200);
  return (await result.json()).photo;
}
try {
  for (const [token, cover, items, background] of [
    [baker.token, ['kaak', 'bread', 'manakish'], ['kaak', 'bread', 'manakish', 'cheese', 'milk', 'milk'], '#F5E3CB'],
    [sweets.token, ['cake', 'knafeh', 'cookie'], ['cookie'], '#F4DAD1'],
  ]) {
    await call('/merchant/settings', token, { cover: await shopPhoto(token, cover, background) });
    const catalogue = await call('/merchant/catalogue', token);
    const sorted = catalogue.items.sort((a, b) => a.id - b.id);
    assert.equal(sorted.length, items.length);
    for (const [index, item] of sorted.entries()) {
      await call('/merchant/items/' + item.id, token, { ...item, photo: await shopPhoto(token, [items[index]], background) });
    }
  }
} finally { await studio.close(); }
const shots = [];
// Wait for any visible map iframe to finish drawing the route the app sent it.
async function waitForMaps(targetPage, where = 'map') {
  for (const frame of targetPage.frames().filter(f => f.url().includes('/map.html'))) {
    await frame.waitForFunction(() => {
      const m = window.windMap;
      if (!m?.loaded()) return false;
      // A finished order shows its two stops without a route: require the line only when the app sent one, to a route map
      // (a map placing a pin draws no route).
      return window.windState?.mode !== 'route' || !(window.windState?.road?.length >= 2) || m.getSource('road')?.serialize()?.data?.geometry?.type === 'LineString';
    }, null, { timeout: 12_000 }).catch(() => { throw new Error(`${where}: the app sent a route but the line never drew`); });
  }
  if (targetPage.frames().some(f => f.url().includes('/map.html'))) await targetPage.waitForTimeout(450);
}
// A map screen is evidence only once the basemap has drawn; a blank map background is a failed capture, not a screenshot.
async function mapsReady(page, where) {
  // A map can mount after the fixed waits: look again after a short pause and wait for any frame not yet checked.
  const checked = new Set();
  for (let round = 0; round < 3; round++) {
    const frames = page.frames().filter(f => new URL(f.url(), 'http://x').pathname.endsWith('/map.html') && !checked.has(f));
    if (!frames.length && round) break;
    for (const frame of frames) {
      checked.add(frame);
      // areTilesLoaded() counts errored tiles as loaded; require a real basemap tile and no error in this camera generation.
      const drawn = () => frame.waitForFunction(() => window.windBaseTile === true && window.windTileFailed === false && window.windMap?.loaded() && window.windMap.areTilesLoaded(), null, { timeout: 30_000 });
      // One reload for a slow or busy tile server; a map that still has no basemap fails the run rather than shipping a blank screenshot.
      await drawn().catch(async () => { await frame.evaluate(() => location.reload()).catch(() => {}); await drawn(); })
        .catch(() => { throw new Error(`${where}: map tiles never loaded (offline, blocked or slow tile server)`); });
    }
    await page.waitForTimeout(500);
  }
  // A tile reload drops the route, and a tile can fail during the settle: the road and every frame's tiles are checked last, just before capture.
  await waitForMaps(page, where);
  for (const frame of page.frames().filter(f => new URL(f.url(), 'http://x').pathname.endsWith('/map.html')))
    await frame.waitForFunction(renderedBasemap, null, { timeout: 10_000 })
      .catch(() => { throw new Error(`${where}: map tiles failed or changed after they were checked`); });
  await assertVisibleMapNotOccluded(page, where);
}

// Only the selected offer has decision controls. Check each offer on the board, then restore the capture's first offer.
async function unavailableJobAccepts(page, c) {
  // During an active trip the sheet stays collapsed (slice 3): open the offers the way a captain does.
  const offers = page.getByTestId('captain-open-offers').getByRole('button');
  const expand = page.getByRole('button', { name: c.sheetExpand, exact: true });
  if (await offers.count()) await offers.first().click();
  else if (await expand.count()) await expand.first().click();
  const decisions = '[data-testid^="captain-job-decision-"]';
  const choices = '[data-testid^="captain-job-choice-"]';
  const initialChoice = page.locator(choices).first();
  await page.locator(decisions).or(initialChoice).first().waitFor();
  if (!await page.locator(decisions).count()) await initialChoice.getByRole('button').click();
  const first = await page.locator(decisions).getAttribute('data-testid');
  const ids = await page.locator(choices).evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')));
  const check = async () => {
    for (const accept of await page.getByRole('button', { name: new RegExp(`^${c.accept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`), includeHidden: true }).all())
      assert.equal(await accept.isDisabled(), true, 'a blocked job must never expose enabled Accept');
  };
  await check();
  for (const id of ids) {
    await page.getByTestId(id).getByRole('button').click();
    await page.getByTestId(id.replace('choice-', 'decision-')).waitFor();
    await check();
  }
  if (ids.length) await page.getByTestId(first.replace('decision-', 'choice-')).getByRole('button').click();
  await page.getByTestId(first).waitFor();
  await page.locator(decisions).evaluate(element => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement)
      if (parent.scrollTop) parent.scrollTop = 0;
  });
}

// Reading textContent misses a visually reversed range in an RTL paragraph.
// Run in the browser to measure the painted endpoints of each estimate.
async function minuteRangePositions(element) {
  await document.fonts.ready;
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const rows = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const rect = (start, length) => {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + length);
      return range.getBoundingClientRect();
    };
    for (const match of node.data.matchAll(/(\d+)\u2060?–\u2060?(\d+)(?=\u2069?\s*(?:د|min))/g)) {
      const low = rect(match.index, match[1].length);
      const high = rect(match.index + match[0].length - match[2].length, match[2].length);
      if (!low.width && !high.width) continue;
      rows.push({
        text: match[0], lowEnd: low.right, highStart: high.left,
        sameLine: low.width > 0 && high.width > 0 && low.top === high.top,
      });
    }
  }
  return rows;
}

async function checkMinuteRanges(page, id) {
  const screen = id.replace(/-night$/, '');
  if (!['order-live', 'shop-list', 'shop-store', 'shop-cart'].includes(screen)) return;
  const root = screen === 'order-live' ? page.getByTestId('eta-line') : page.locator('body');
  const positions = await root.evaluate(minuteRangePositions);
  assert.ok(positions.length, id + ' needs a visible minute range');
  for (const row of positions) {
    assert.ok(row.sameLine && row.lowEnd < row.highStart, id + ' reversed or split estimate ' + JSON.stringify(row));
  }
}

async function checkShopHoursDraft(page, words, language) {
  const opens = page.getByLabel(words.merchantOpens, { exact: true }).first();
  const closes = page.getByLabel(words.merchantCloses, { exact: true }).first();
  const save = page.getByRole('button', { name: words.merchantSaveHours, exact: true });
  const invalid = language === 'ar' ? '٢٤:٠٠' : '24:00';
  await opens.fill('08:');
  await opens.blur();
  assert.equal(await opens.inputValue(), '08:', 'incomplete typing stays editable after blur');
  assert.ok(await save.isDisabled());
  await opens.fill(invalid);
  await opens.blur();
  assert.equal(await opens.inputValue(), invalid, 'leave a bad time available to correct');
  assert.ok(await save.isDisabled(), '24:00 can close a day but cannot open it');
  await opens.fill(language === 'ar' ? '٠٨٣٠' : '0830');
  await opens.blur();
  await closes.fill(language === 'ar' ? '۲۴۰۰' : '2400');
  await closes.blur();
  assert.equal(await opens.inputValue(), '08:30');
  assert.equal(await closes.inputValue(), '24:00');
  await page.getByRole('button', { name: new RegExp('^' + words.hide + ' · ') }).first().click();
  await opens.waitFor({ state: 'hidden' });
  assert.ok(await save.isEnabled(), 'the week remains editable until Save hours');
  await page.getByRole('button', { name: /08:30–24:00$/ }).click();
  assert.equal(await page.getByRole('radio', { name: '08:30–24:00', exact: true }).getAttribute('aria-checked'), 'true');
  assert.equal(await opens.inputValue(), '08:30');
  assert.equal(await closes.inputValue(), '24:00');
  const add = page.getByRole('button', { name: words.merchantAddShift, exact: true });
  const remove = page.getByRole('button', { name: words.merchantRemoveShift, exact: true });
  await add.click();
  assert.ok(await save.isDisabled(), 'the default second shift overlaps the first');
  await closes.fill('1200');
  await closes.blur();
  assert.equal(await opens.inputValue(), '08:30', 'adding a shift preserves earlier edits');
  assert.ok(await save.isEnabled());
  await remove.click();
  assert.equal(await page.getByLabel(words.merchantOpens, { exact: true }).count(), 1);
  assert.equal(await closes.inputValue(), '12:00');
  await checkWeekSubmission(page, words, save);
}

async function checkWeekSubmission(page, words, save) {
  const copyButton = page.getByRole('button', { name: words.merchantCopyDays, exact: true });
  page.once('dialog', dialog => dialog.dismiss());
  await copyButton.click();
  const writes = [];
  await page.route('**/api/merchant/settings', async route => {
    writes.push(route.request().postDataJSON());
    await route.fulfill({ status: 503, json: { error: 'server_error' } });
  });
  const attempt = async () => {
    const reply = page.waitForResponse(res => res.url().endsWith('/api/merchant/settings'));
    await save.click();
    assert.equal((await reply).status(), 503);
    await page.getByText(words.err_generic, { exact: true }).first().waitFor();
    assert.equal(await page.getByLabel(words.merchantOpens, { exact: true }).first().inputValue(), '08:30');
  };
  await attempt();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].expectedHours.length, 7);
  assert.deepEqual(writes[0].hours[0], { weekday: 0, openMinute: 510, closeMinute: 720 });
  assert.deepEqual(writes[0].hours.slice(1), writes[0].expectedHours.slice(1), 'cancelled copy leaves the other days intact');
  page.once('dialog', dialog => dialog.accept());
  await copyButton.click();
  await attempt();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].hours, Array.from({ length: 7 }, (_, weekday) => ({ weekday, openMinute: 510, closeMinute: 720 })));
  assert.deepEqual(writes[1].expectedHours, writes[0].expectedHours);
  await checkSavedWeek(page, words, save, writes[1]);
}

// A successful save must survive a failed follow-up GET without offering to replace it with the old week.
async function checkSavedWeek(page, words, save, submitted) {
  await page.unroute('**/api/merchant/settings');
  await page.route('**/api/merchant', route => route.fulfill({ status: 503, json: { error: 'server_error' } }));
  const posted = page.waitForResponse(res => res.url().endsWith('/api/merchant/settings'));
  const refresh = page.waitForResponse(res => res.url().endsWith('/api/merchant'));
  await save.click();
  const reply = await posted;
  assert.equal(reply.status(), 200);
  try {
    assert.deepEqual((await reply.json()).merchant.hours, submitted.hours);
    assert.equal((await refresh).status(), 503);
    await page.getByText(words.err_generic, { exact: true }).first().waitFor();
    assert.equal(await page.getByRole('button', { name: words.merchantLoadChanges, exact: true }).count(), 0,
      'the saved week is current even if refresh fails');
    assert.ok(await save.isEnabled());
    await page.getByRole('button', { name: new RegExp('^' + words.merchantHours + '.*08:30–12:00') }).waitFor();
  } finally {
    await call('/merchant/settings', baker.token, { hours: submitted.expectedHours, expectedHours: submitted.hours });
  }
}

for (const { language, theme } of variants) {
  mkdirSync(join(outDir, language), { recursive: true });
  for (const screen of screens) {
    if (screen.state) continue; // captured after the scenarios that set them up
    const viewport = screen.desktop ? { width: 1280, height: 800 } : phone; // Wind Control on a desktop: the side rail layout (1x: a desktop screen, and the PNG stays small)
    const context = await browser.newContext({ viewport, deviceScaleFactor: screen.desktop ? 1 : 2, locale: language === 'ar' ? 'ar-PS' : 'en-GB',
      reducedMotion: screen.motion && !audit ? 'no-preference' : 'reduce' });
    await context.addInitScript(({ token, language, onboarded, theme, cart, cartKey }) => {
      if (sessionStorage.getItem('seeded')) return; // only before the first load; the app owns storage after that
      sessionStorage.setItem('seeded', '1');
      localStorage.clear();
      localStorage.setItem('language', language);
      localStorage.setItem('theme', theme);
      if (onboarded) localStorage.setItem('onboarded', '1');
      if (token) localStorage.setItem('token', token);
      if (cart) localStorage.setItem(cartKey, JSON.stringify(cart));
    }, { token: screen.role ? tokens[screen.role] : null, language, onboarded: !screen.fresh, theme: audit ? theme : screen.theme ?? 'day',
      // The cart belongs to one account (shopCartKey in src/shop-cart.ts); the device-wide v1 key of older builds is never read.
      cart: ['shop-cart', 'shop-cart-night', 'shop-cart-changed', 'shop-cart-changed-night', 'shop-cart-far', 'shop-cart-far-night'].includes(screen.id) ? exampleCart : null, cartKey: `wind.shopCart.v2.${layla.user.id}` });
    const page = await context.newPage();
    const base = `http://localhost:${WEB_PORT}`;
    if (screen.id === 'shop-cart-far' || screen.id === 'shop-cart-far-night') {
      await context.grantPermissions(['geolocation'], { origin: base });
      await context.setGeolocation({ latitude: 31.9000, longitude: 35.2000, accuracy: 10 });
      // Keep the customerShopFix module state alive. A second tab or a document reload resets it.
      await page.addInitScript(() => {
        const markResolved = success => position => {
          window.__windFixResolved = true;
          success(position);
        };
        const getCurrentPosition = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
        navigator.geolocation.getCurrentPosition = (success, error, options) => getCurrentPosition(markResolved(success), error, options);
        const watchPosition = navigator.geolocation.watchPosition.bind(navigator.geolocation);
        navigator.geolocation.watchPosition = (success, error, options) => watchPosition(markResolved(success), error, options);
      });
      await page.goto(`${base}/book`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__windFixResolved === true, undefined, { timeout: 10_000 });
      await page.waitForTimeout(500);
      await page.getByRole('button', { name: copy[language].back, exact: true }).first().click();
      await page.getByRole('radio', { name: copy[language].personalShop, exact: true }).click();
      const escapeNav = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      await page.getByRole('button', {
        name: new RegExp(`^(${escapeNav(copy[language].personalShopNoAddress)}|${escapeNav(copy[language].personalShopWhere.split('{address}')[0].trim())})`),
      }).first().click();
      await page.getByRole('button', { name: new RegExp(`^${copy[language].shopViewCart.split('{shop}')[0].trim()}`) }).click();
    }
    if (screen.id === 'shop-cart-changed' || screen.id === 'shop-cart-changed-night') {
      // The cart is opened with a real basket, then the latest catalogue response
      // changes one line so the checkout's normal retry path raises its refresh Banner.
      await page.route(url => url.pathname === `/api/shop/merchants/${bakery.id}`, async route => {
        const response = await route.fetch();
        const body = await response.json();
        const item = body.items.find(item => item.id === cheese.id);
        if (item) item.priceAgorot += 100;
        await route.fulfill({ response, json: body });
      });
      await page.route(url => url.pathname === '/api/orders', async route => {
        if (route.request().method() !== 'POST') return route.continue();
        return route.fulfill({
          status: 409,
          headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type' },
          contentType: 'application/json',
          body: JSON.stringify({ error: 'price_changed' }),
        });
      });
    }
    if (screen.shopProfile) {
      // The main screenshot fixture still exercises legacy merchant access. This view uses the same
      // seeded merchant and endpoints with the Shop profile presented to the app.
      let personal = false;
      const withShop = (me, profileShop = bakery) => ({ ...me, accountProfile: {
        mode: personal ? 'personal' : 'shop', revision: personal ? 2 : 1, role: 'customer', captain: null, captainOnline: false, workInHand: false,
        shop: { id: profileShop.id, name: profileShop.name, state: profileShop === rejectedShop ? 'pending' : 'active' }, shopOrdersOpen: audit ? 1 : undefined,
      } });
      let account;
      await page.route(url => url.pathname === '/api/me', async route => {
        const response = await route.fetch();
        account = await response.json();
        const profileShop = screen.role === 'goLive' ? pendingShop : screen.role === 'rejected' ? rejectedShop : bakery;
        await route.fulfill({ response, json: withShop(account, profileShop) });
      });
      if (audit) await page.route(url => url.pathname === '/api/session/mode', async route => {
        assert.deepEqual(route.request().postDataJSON(), { mode: 'personal', expectedRevision: 1 });
        personal = true;
        const profileShop = screen.role === 'goLive' ? pendingShop : screen.role === 'rejected' ? rejectedShop : bakery;
        await route.fulfill({ json: withShop(account, profileShop) });
      });
    }

    if (screen.holdSession) {
      // Capture the startup frame with a pending session request. The app itself does not wait to show it.
      await page.route(url => url.pathname === '/api/me', () => {});
      await page.goto(base + screen.route, { waitUntil: 'domcontentloaded' });
      await page.getByRole('img', { name: copy[language].brand }).waitFor({ timeout: 30_000 });
      if (audit) {
        // The logo paints before the saved language and theme effects run. Keep /me pending.
        await page.locator('[aria-live=polite]').first().waitFor({ state: 'attached', timeout: 5000 });
        await page.evaluate(() => document.fonts.ready);
        await audit.check(page, screen, language, theme);
        await context.close();
        continue;
      }
      const file = join(outDir, language, `${screen.id}.png`);
      await page.screenshot({ path: file });
      shots.push({ ...screen, language, file });
      await context.close();
      continue;
    }

    // The server drops a driver fix after 120 s; send a fresh one so the live screen never depends on run time.
    if (screen.fix) await publishFix(ahmad, rideFix);
    const seededRoadIds = [];
    if (screen.id === 'roads' && !(await call('/roads', ahmad.token)).length) {
      const qalandiya = (await call('/admin/roads', boss.token, { name: 'حاجز قلنديا', cities: ['ramallah', 'jerusalem'] })).find(r => r.name === 'حاجز قلنديا');
      const huwwara = (await call('/admin/roads', boss.token, { name: 'حاجز حوارة', cities: ['nablus', 'ramallah'] })).find(r => r.name === 'حاجز حوارة');
      if (qalandiya) { seededRoadIds.push(qalandiya.id); await call(`/roads/${qalandiya.id}/report`, ahmad.token, { status: 'closed' }); }
      if (huwwara) { seededRoadIds.push(huwwara.id); await call(`/roads/${huwwara.id}/report`, ahmad.token, { status: 'slow' }); }
    }
    // The free wait lasts five minutes and the run is longer: start it just before each shot.
    if (screen.id === 'driver-ride-waiting') db.prepare('UPDATE ride_lifecycle SET arrived_at = ? WHERE order_id = ?').run(Date.now() - 90_000, atPickup[1].id);
    if (screen.id === 'merchant-new-order-urgent' || screen.id === 'merchant-new-order-urgent-night')
      db.prepare('UPDATE shop_orders SET accept_deadline = ? WHERE order_id = ?').run(Date.now() + 95_000, shopUrgent.id);
    if (screen.id !== 'shop-cart-far' && screen.id !== 'shop-cart-far-night') {
      if (screen.id === 'roads-empty' || screen.id === 'roads-empty-night')
        await page.route('**/api/roads*', route => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' }));
      if (screen.id === 'merchant-preparing-late' || screen.id === 'merchant-preparing-late-night')
        await publishFix(shopCaptain, shopFix);
      await page.goto(base + screen.route, { waitUntil: 'load' });
    }
    if (audit) await audit.ready(page);
    else {
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => console.log(`no network idle on ${screen.id}, capturing anyway`)); // a live screen holds a long-poll open
      await page.waitForTimeout(screen.motion ? 2600 : 1200); // allow the first data and map render
    }
    if (screen.tap) {
      // The inbox button announces the seeded name, waiting state and preview together.
      await page.getByRole('button', { name: new RegExp(`^${screen.tap}(?:\\.|$)`) }).click();
      // The responsive support conversation uses a named text header rather than a heading role.
      // The reply field is scoped to the loaded thread and cannot be satisfied by the inbox row.
      await page.getByRole('textbox', { name: copy[language].supportReply, exact: true }).waitFor();
    }
    // A collapsed map sheet keeps its body off screen and inert (since 209c4ca4), so open it before using a control in it.
    if (screen.expand) { await page.getByRole('button', { name: copy[language].sheetExpand, exact: true }).first().click(); await page.waitForTimeout(700); }
    if (screen.id === 'driver-ride-waiting') {
      const running = page.getByText(/3:[0-3]\d/).first(), first = await running.textContent();
      await page.waitForTimeout(1500);
      assert.notEqual(await running.textContent(), first, `${language}: the wait counts down every second`);
    }
    for (const click of screen.clicks ?? []) {
      const label = copy[language][click];
      if (click === 'signUp') await page.getByRole('button', { name: label, exact: true }).click();
      else if (click === 'themeTitle') await page.getByRole('button', { name: label }).click();
      else if (screen.id === 'sign-up' && click === 'driver')
        await page.getByRole('radio', { name: label, exact: true }).click();
      else await page.getByText(label, { exact: true }).first().click();
      await page.waitForTimeout(700);
    }
    if (screen.motion) await page.waitForTimeout(900); // mid-ripple
    const words = copy[language];
    if (screen.id === 'not-found') await page.getByRole('button', { name: words.home, exact: true }).waitFor({ timeout: 5000 });
    if (screen.id === 'admin-captain-papers') {
      await page.getByRole('button', { name: /^كريم علي/ }).click();
      await page.getByRole('button', { name: `${words.captainPapers}: كريم علي`, exact: true }).click();
      await page.getByRole('button', { name: `${words.papersRecord}: كريم علي`, exact: true }).click();
      await page.getByRole('textbox', { name: words.docCameraRefLabel, exact: true }).scrollIntoViewIfNeeded();
    }
    if (screen.id === 'shop-item' || screen.id === 'shop-item-night') {
      const name = item => language === 'ar' ? item.nameAr : item.nameEn;
      await page.getByRole('button', { name: words.shopAddItem.replace('{item}', name(manakish)), exact: true }).click();
      const [size, extras] = manakish.variantGroups;
      assert.equal(await page.getByRole('button', { name: words.shopChoose.replace('{group}', name(size)), exact: true }).isDisabled(), true, 'the button names what is missing');
      await page.getByRole('radio', { name: new RegExp(`^${name(size.options[1])}`) }).click();
      await page.getByRole('checkbox', { name: new RegExp(`^${name(extras.options[0])}`) }).click();
      await page.getByRole('button', { name: new RegExp(`^${words.shopAddItem.replace('{item}', name(manakish))}.*13`) }).waitFor(); // 6 + 4 + 3
      await page.waitForTimeout(300);
    }
    if (screen.id === 'shop-consent' || screen.id === 'shop-consent-night') {
      assert.equal(await page.getByRole('button', { name: words.shopApprove, exact: true }).isEnabled(), true);
      assert.equal(await page.getByRole('button', { name: words.shopDecline, exact: true }).isEnabled(), true);
      // The label states the server's interval, with the number kept left to right between invisible marks.
      await page.getByRole('button', { name: new RegExp(`^${words.shopAddMinutes.replace('{n}', '\\W*\\d+\\W*')}$`) }).waitFor();
    }
    if (screen.id === 'place-suggest') await page.getByText(language === 'ar' ? 'مخبز الأمل' : 'Al-Amal Bakery', { exact: false }).first().waitFor(); // her earlier suggestion and its status
    if (screen.id === 'admin-places-hidden') {
      await page.getByRole('radio', { name: words.placeSuggestHidden, exact: true }).click();
      await page.getByLabel(words.placeHideFind, { exact: true }).fill(language === 'ar' ? 'بنك فلسطين' : 'Bank of Palestine');
      await page.getByRole('button', { name: new RegExp(`^${words.hide}:`) }).first().waitFor();
      await page.getByRole('button', { name: new RegExp(`^${words.placeShowAgain}:`) }).first().waitFor();
    }
    if (screen.id === 'admin-places') await page.getByRole('button', { name: new RegExp(`^${words.approve}:`) }).first().waitFor();
    if (screen.id === 'admin-cash' || screen.id === 'admin-cash-night') {
      await page.getByText(words.ownerMoneyTitle, { exact: true }).waitFor();
      await page.getByText(words.ownerMoneyIncome, { exact: true }).first().waitFor();
      await page.getByRole('button', { name: words.ownerMoneyExport, exact: true }).waitFor();
    }
    if (screen.id === 'admin-cash-captain') {
      await page.getByText(words.ownerMoneyTitle, { exact: true }).waitFor();
      await page.getByRole('button', { name: /0599000002/ }).click();
      const cashRecord = words.cashRecord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      await page.getByRole('button', { name: new RegExp(`^${cashRecord}:`) }).waitFor();
    }
    if (['merchant-settings', 'merchant-settings-night', 'merchant-hours', 'merchant-hours-night'].includes(screen.id)) {
      await page.getByRole('button', { name: words.merchantPause, exact: true }).waitFor();
      const hoursBtn = page.getByRole('button', { name: new RegExp(words.merchantHours) });
      await hoursBtn.waitFor();
      await page.getByText(words.merchantBalance, { exact: true }).waitFor();
      await hoursBtn.click();
      const saveHours = page.getByRole('button', { name: words.merchantSaveHours, exact: true });
      await saveHours.waitFor();
      if (screen.id === 'merchant-hours' || screen.id === 'merchant-hours-night') {
        await page.getByRole('button', { name: new RegExp('^' + words.edit + ' · ') }).first().click();
        await page.getByRole('radio', { name: '08:00–22:00' }).click();
      }
      if (screen.id === 'merchant-settings' || screen.id === 'merchant-settings-night') {
        await hoursBtn.click();
        await saveHours.waitFor({ state: 'hidden' });
      }
    }
    if (screen.id === 'merchant-new-order-urgent' || screen.id === 'merchant-new-order-urgent-night') {
      await page.getByText(words.merchantNote, { exact: false }).first().waitFor();
      await page.getByText(/1:/).first().waitFor();
    }
    if (screen.id === 'merchant-preparing-late' || screen.id === 'merchant-preparing-late-night') {
      await page.getByText(words.merchantPrepLate.split('{t}')[0].trim(), { exact: false }).waitFor();
      await page.getByText(new RegExp(words.merchantCaptainEta.split('{name}')[1].split('{n}')[0].trim())).waitFor();
    }
    if (screen.id === 'merchant-history' || screen.id === 'merchant-history-night') {
      await page.getByRole('radio', { name: new RegExp(words.merchantFilter_done) }).click();
      await page.getByText(words.completed, { exact: false }).first().waitFor();
      await page.waitForTimeout(150);
    }
    if (screen.id === 'merchant-item-snooze' || screen.id === 'merchant-item-snooze-night') {
      await page.getByRole('switch', { checked: true }).first().click();
      await page.getByRole('radio', { name: words.merchantOut2h, exact: true }).waitFor();
      await page.getByRole('radio', { name: words.merchantOutToday, exact: true }).waitFor();
      await page.waitForTimeout(150);
    }
    if (screen.id === 'merchant-item-edit' || screen.id === 'merchant-item-edit-night') {
      await page.getByRole('button', { name: new RegExp(`^${words.edit}`) }).first().click();
      const more = page.getByRole('button', { name: new RegExp(words.merchantMoreOptions) });
      await more.waitFor();
      await more.click();
      await page.getByLabel(words.merchantDescription, { exact: true }).waitFor();
      await page.getByRole('button', { name: words.merchantDeleteItem, exact: true }).waitFor();
      await page.waitForTimeout(150);
    }
    if (screen.id === 'merchant-go-live' || screen.id === 'merchant-go-live-night')
      await page.getByText(words.merchantGoLive, { exact: false }).first().waitFor();
    if (screen.id === 'merchant-rejected' || screen.id === 'merchant-rejected-night')
      await page.getByText(words.merchantRejected, { exact: false }).first().waitFor();
    if (screen.id === 'merchant-insights' || screen.id === 'merchant-insights-night') {
      await page.getByText(words.merchantSales, { exact: false }).first().waitFor();
      await page.getByRole('radio', { name: words.merchant7Days, exact: true }).click();
      await page.getByText(words.merchantTopItems, { exact: false }).first().waitFor();
      await page.waitForTimeout(150);
    }
    if (screen.id === 'merchant-statement' || screen.id === 'merchant-statement-night') {
      await page.getByRole('button', { name: new RegExp(words.merchantStatement) }).first().click();
      await page.getByText(new RegExp(`(?:W-|${words.ledger_goods.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')})`)).first().waitFor();
      await page.waitForTimeout(150);
    }
    if (screen.id === 'admin-shop-detail' || screen.id === 'admin-shop-detail-night') {
      await page.getByRole('button', { name: new RegExp(`${words.manage}.*مخبز الريحان`) }).first().click();
      await page.getByRole('button', { name: words.adminShopIdentity, exact: true }).first().waitFor();
      await page.getByText(words.merchantStatement, { exact: false }).first().waitFor();
      await page.waitForTimeout(150);
    }
    if (screen.id === 'admin-shop-new' || screen.id === 'admin-shop-new-night') {
      await page.getByRole('button', { name: words.adminShopNew, exact: true }).first().click();
      await page.getByLabel(words.adminShopOwnerPhone, { exact: true }).waitFor();
      await page.waitForTimeout(150);
    }
    if (screen.id === 'admin-shop-towns' || screen.id === 'admin-shop-towns-night') {
      await page.getByRole('button', { name: words.adminShopTowns, exact: true }).first().click();
      await page.getByText(city('ramallah')[language], { exact: false }).first().waitFor();
      await page.waitForTimeout(150);
    }
    if (screen.id === 'admin-user-cash-paused' || screen.id === 'admin-user-cash-paused-night') {
      await page.getByLabel(words.search, { exact: true }).fill('نادر سالم');
      await page.getByRole('button', { name: /نادر سالم/ }).first().click();
      await page.getByText(words.adminCashPaused, { exact: false }).first().waitFor();
      await page.getByRole('button', { name: words.adminCashLift, exact: true }).waitFor();
      await page.waitForTimeout(150);
    }
    if (audit) {
      await audit.check(page, screen, language, theme);
      if (screen.id === 'merchant-account') {
        await page.reload();
        await audit.activate(page, page.getByRole('button', { name: new RegExp(`^${words.profiles}[,،]`) }));
        await audit.activate(page, page.getByRole('button', { name: new RegExp(`^${words.profilePersonal}: `) }));
        await page.locator('[aria-live=polite]').filter({ hasText: words.profilePersonal }).first().waitFor({ timeout: 5000 });
        const confirm = page.getByRole('button', { name: words.profileSwitch, exact: true });
        await confirm.waitFor({ timeout: 5000 });
        await audit.activate(page, page.getByRole('button', { name: words.cancel, exact: true }));
        await confirm.waitFor({ state: 'hidden', timeout: 5000 });
        await audit.activate(page, page.getByRole('button', { name: new RegExp(`^${words.profilePersonal}: `) }));
        await audit.activate(page, confirm);
        await page.waitForURL(url => url.pathname === '/', { timeout: 6000 });
      }
      for (const id of seededRoadIds) await call(`/admin/roads/${id}/remove`, boss.token, {});
      await context.close();
      continue;
    }
    await waitForMaps(page, `${screen.id} ${language}`);
    // Full-screen map+sheet screens stay at one phone viewport (as on the device); card/form screens grow to their full scroll height.
    const fullScreenMap = screen.id === 'home' || await page.evaluate(() => [...document.querySelectorAll('iframe[data-wind-map]')]
      .some(f => f.getBoundingClientRect().height >= innerHeight - 8));
    const extra = fullScreenMap ? 0 : await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('div')]
      .filter(d => ['auto', 'scroll'].includes(getComputedStyle(d).overflowY) && d.scrollHeight > d.clientHeight + 4)
      .map(d => d.scrollHeight - d.clientHeight)));
    if (extra) { await page.setViewportSize({ width: viewport.width, height: Math.min((page.viewportSize()?.height ?? viewport.height) + extra, 2600) }); await page.waitForTimeout(400); }
    await mapsReady(page, `${screen.id} ${language}`);
    if (screen.id === 'order-live' || screen.id === 'order-live-night')
      await page.getByText(/7-3158-T/).first().waitFor();
    await checkMinuteRanges(page, screen.id);
    const file = join(outDir, language, `${screen.id}.png`);
    await page.screenshot({ path: file });
    shots.push({ ...screen, language, file });
    if (screen.id === 'merchant-hours' || screen.id === 'merchant-hours-night') await checkShopHoursDraft(page, words, language);
    if (screen.id === 'shop-cart-night') {
      const { applyFontScale200, checkWholeWords } = await import('./lib/ui-geometry-audit.mjs');
      await page.setViewportSize({ width: 320, height: 568 });
      await applyFontScale200(page);
      const item = page.getByText(language === 'ar' ? cheese.nameAr : cheese.nameEn);
      await item.scrollIntoViewIfNeeded();
      await checkWholeWords(item, 'The basket must keep each word of the item name intact at double type');
      await checkMinuteRanges(page, screen.id);
    }
    for (const id of seededRoadIds) await call(`/admin/roads/${id}/remove`, boss.token, {});
    if (screen.id === 'place-suggest') {
      // With consent ticked, Send still waits for the customer's own pin (the map has not been moved), as the form says.
      await page.getByRole('checkbox', { name: words.placeSuggestConsent, exact: true }).click();
      assert.equal(await page.getByRole('checkbox', { name: words.placeSuggestConsent, exact: true }).getAttribute('aria-checked'), 'true');
      assert.equal(await page.getByRole('button', { name: words.placeSuggestSend, exact: true }).isEnabled(), false, 'Send waits for the pin');
    }
    if (screen.id === 'merchant-new-order') {
      await page.getByRole('button', { name: words.merchantAccept, exact: true }).waitFor();
      const decline = page.getByRole('button', { name: words.merchantReject, exact: true });
      await decline.click();
      assert.equal(await decline.isEnabled(), false, 'the decline form requires an explicit reason');
      await page.getByRole('radio', { name: words.merchantReject_out_of_stock, exact: true }).click();
      assert.equal(await decline.isEnabled(), true);
    }
    if (screen.id === 'merchant-preparing') {
      const ready = page.getByRole('button', { name: words.merchantReady, exact: true });
      await page.getByRole('radio', { name: words.merchantOpenBag.replace('{n}', '1'), exact: true }).click();
      assert.equal(await ready.isEnabled(), false, 'an empty open bag cannot be marked ready');
      const item = page.getByRole('checkbox', { name: new RegExp(language === 'ar' ? bread.nameAr : bread.nameEn) }).last();
      await item.click();
      assert.equal(await item.getAttribute('aria-checked'), 'true');
      assert.equal(await ready.isEnabled(), true, 'the packing record unlocks the pinned ready action');
    }
    if (screen.id === 'shop-cart') {
      const note = 'Synthetic shop delivery, green door';
      await page.getByLabel(words.shopLandmark, { exact: true }).fill(note);
      const pin = page.getByRole('button', { name: words.shopPinSet, exact: true });
      assert.equal(await pin.count(), 1, 'the pinned action is the only way to set the missing pin');
      assert.equal(await pin.isEnabled(), true, 'the pinned action can open the map before checkout');
      await pin.click();
      await page.getByRole('button', { name: words.confirmPin, exact: true }).click();
      const sends = [];
      await page.route(/\/api\/orders(?:\?.*)?$/, async route => {
        if (route.request().method() !== 'POST') return route.continue();
        sends.push(route.request().postData());
        return sends.length === 1 ? route.abort() : route.continue();
      });
      // The kit button includes the server-calculated price in its accessible name.
      // Match the stable action label while keeping the amount assertion in the shop flow.
      await page.getByRole('button', { name: new RegExp(`^${words.shopPlace}(?:\\s| ·|$)`) }).click();
      await page.getByText(words.bookingPending, { exact: true }).waitFor();
      const persisted = await page.evaluate(() => Object.entries(localStorage));
      assert.ok(persisted.some(([key]) => key.startsWith('wind.recovery.v1.') && key.endsWith('.shop-checkout')));
      assert.ok(persisted.every(([, value]) => !value.includes(note)), 'the delivery note stays encrypted');
      await page.reload();
      await page.getByRole('button', { name: words.retry, exact: true }).click();
      await page.waitForURL(/\/order\/\d+$/);
      assert.equal(sends.length, 2, 'the order is sent once per explicit attempt');
      assert.equal(sends[1], sends[0], 'restored checkout retries the exact command body');
      console.log(`Shop checkout passed a browser restart in ${language}`);
    }
    if (screen.id === 'shop-cart-changed' || screen.id === 'shop-cart-changed-night') {
      await page.getByRole('button', { name: words.shopPinSet, exact: true }).click();
      await page.getByRole('button', { name: words.confirmPin, exact: true }).click();
      await page.getByLabel(words.shopLandmark, { exact: true }).fill('Changed basket door');
      await page.getByRole('button', { name: words.shopPlace, exact: false }).click();
      await page.getByRole('alert').filter({ hasText: words.shopCartReview }).waitFor();
      await page.getByRole('button', { name: words.shopCartReview, exact: true }).first().click();
      await page.getByRole('alert').filter({ hasText: words.shopRepriced.split('{items}')[0].trim() }).waitFor();
      const extra = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('div')]
        .filter(d => ['auto', 'scroll'].includes(getComputedStyle(d).overflowY) && d.scrollHeight > d.clientHeight + 4)
        .map(d => d.scrollHeight - d.clientHeight)));
      if (extra) { await page.setViewportSize({ width: viewport.width, height: Math.min((page.viewportSize()?.height ?? viewport.height) + extra, 2600) }); await page.waitForTimeout(400); }
      await page.screenshot({ path: join(outDir, language, `${screen.id}.png`) });
    }
    if (screen.id === 'shop-cart-far' || screen.id === 'shop-cart-far-night') {
      const pinBtn = page.getByRole('button', { name: words.shopPinSet, exact: true });
      if (await pinBtn.count()) {
        await pinBtn.click();
        await page.getByRole('button', { name: words.confirmPin, exact: true }).click();
      }
      const landmarkInput = page.getByLabel(words.shopLandmark, { exact: true });
      if (await landmarkInput.count()) await landmarkInput.fill('Far address door');
      const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const [farPrefix, farSuffix] = words.shopFarPin.split('{n}');
      await page.getByText(new RegExp(`${escapeRegExp(farPrefix)}[\\s\\u200e\\u200f\\u2066-\\u2069]*\\d+(?:\\.\\d+)?[\\s\\u200e\\u200f\\u2066-\\u2069]*${escapeRegExp(farSuffix)}`), { exact: false }).waitFor();
      await page.getByRole('button', { name: words.shopFarOk, exact: true }).waitFor();
      const extra = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('div')]
        .filter(d => ['auto', 'scroll'].includes(getComputedStyle(d).overflowY) && d.scrollHeight > d.clientHeight + 4)
        .map(d => d.scrollHeight - d.clientHeight)));
      if (extra) { await page.setViewportSize({ width: viewport.width, height: Math.min((page.viewportSize()?.height ?? viewport.height) + extra, 2600) }); await page.waitForTimeout(400); }
      await page.screenshot({ path: join(outDir, language, `${screen.id}.png`) });
    }
    if (screen.id === 'shop-edit-address' || screen.id === 'shop-edit-address-night') {
      await page.getByText(words.shopEditAddress, { exact: true }).first().click();
      await page.getByLabel(words.shopLandmark, { exact: true }).waitFor();
      await page.getByRole('button', { name: words.shopPinChange, exact: true }).waitFor();
      const extra = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('div')]
        .filter(d => ['auto', 'scroll'].includes(getComputedStyle(d).overflowY) && d.scrollHeight > d.clientHeight + 4)
        .map(d => d.scrollHeight - d.clientHeight)));
      if (extra) { await page.setViewportSize({ width: viewport.width, height: Math.min((page.viewportSize()?.height ?? viewport.height) + extra, 2600) }); await page.waitForTimeout(400); }
      await page.screenshot({ path: join(outDir, language, `${screen.id}.png`) });
    }
    if (screen.id === 'shop-store-soldout' || screen.id === 'shop-store-soldout-night') {
      await page.getByText(words.shopSoldOut, { exact: true }).waitFor();
    }
    if (screen.id === 'shop-refund' || screen.id === 'shop-refund-night') {
      await page.getByText(words.shopReviewing, { exact: true }).waitFor();
      await page.getByText(words.shopRefundRecorded.replace('{r}', ''), { exact: false }).waitFor();
    }
    if (screen.theme === 'night') {
      // Compare actual surfaces with the current generated Wind palette.
      // Tiny (<32px) white glyphs (StopMark, JourneyRail line) use colors.night.onSign (#FFFFFF) on SignPanels, not a Day surface.
      const { all, surfaces } = await page.evaluate(() => {
        const all = new Set(), surfaces = new Set();
        for (const el of document.querySelectorAll('div')) {
          const bg = getComputedStyle(el).backgroundColor;
          all.add(bg);
          // Physical car number plates stay white with a black edge by day and by night per Wind 6 Monochrome (SYSTEM.md).
          if (el.getAttribute('data-testid') !== 'number-plate' && el.clientWidth >= 32 && el.clientHeight >= 32) surfaces.add(bg);
        }
        return { all: [...all], surfaces: [...surfaces] };
      });
      assert.ok(all.includes(rgb(colors.night.ground)), `${screen.id} ${language}: no Night ground on a Night shot`);
      assert.ok(!all.includes(rgb(colors.day.ground)), `${screen.id} ${language}: a Day ground (${rgb(colors.day.ground)}) on a Night shot`);
      assert.ok(!surfaces.includes(rgb(colors.day.surface)), `${screen.id} ${language}: a Day surface (${rgb(colors.day.surface)}) on a Night shot`);
    }
    if (screen.id === 'admin-dashboard' || screen.id === 'admin-dashboard-night') {
      const bar = await page.getByRole('button', { name: new RegExp(`: ${copy[language].commissionRevenue} `) }).last().boundingBox();
      const label = await page.getByTestId('chart-day').last().boundingBox();
      assert.ok(label.y >= bar.y + bar.height, `${language}: the chart's days sit under the bars`);
      assert.ok(Math.abs(label.x + label.width / 2 - bar.x - bar.width / 2) < 2, `${language}: each day sits under its own bar`);
      assert.ok(label.x >= 0 && label.x + label.width <= 390, `${language}: the newest day is on screen`);
      await page.getByRole('link', { name: /كريم علي/ }).click(); // Karim's registration ends in 21 days
      await page.getByText(copy[language].captainPapers, { exact: true }).first().waitFor();
      assert.equal(await page.getByRole('button', { name: /كريم علي/, expanded: true }).count(), 1, `${language}: the paper warning opens that captain`);
    }
    if (screen.id === 'admin-desktop') {
      // the tabs are a rail on the reading-start side, not a bottom bar
      const tab = page.getByRole('tab', { name: copy[language].settings }).first();
      const box = await tab.boundingBox();
      assert.ok(box, 'the settings tab is on screen');
      assert.ok(language === 'ar' ? box.x > viewport.width - 300 : box.x + box.width < 300, `${language}: rail on the reading-start side (x=${box.x})`);
      assert.ok(box.y < viewport.height - 80, `${language}: not a bottom bar (y=${box.y})`);
      const bottoms = await page.getByRole('tab').evaluateAll(tabs => tabs.map(t => t.getBoundingClientRect().bottom));
      assert.ok(bottoms.length > 0 && bottoms.every(b => b < viewport.height - 80), `${language}: no tab sits in a bottom bar`);
    }
    if (screen.id === 'driver-jobs') {
      const t = copy[language];
      await page.getByRole('button', { name: t.activeOrder, exact: true }).waitFor();
      await unavailableJobAccepts(page, t);
      // The exact-cash note sits on the job the captain is reading (every offer here is blocked, so none opens by itself).
      await page.locator('[data-testid^="captain-job-decision-"]').getByText(t.noChangeDriver, { exact: true }).waitFor();
    }
    if (screen.id === 'driver-idle') {
      assert.equal(await page.getByRole('button', { name: copy[language].locationOff, exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: copy[language].sharingLocation, exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: copy[language].activeOrder, exact: true }).count(), 0);
      const t = copy[language];
      assert.equal(await page.getByText(t.locationOff, { exact: true }).count(), 0);
      assert.equal(await page.getByText(t.sharingLocation, { exact: true }).count(), 0);
      await page.getByRole('button', { name: t.presence_go_online, exact: true }).waitFor();
      // C-Offline (G1): Heading to, Today and Go online; no job card, so nothing to accept until online.
      await page.getByTestId('captain-today').waitFor();
      assert.equal(await page.locator('[data-testid^="captain-job-decision-"], [data-testid^="captain-job-choice-"]').count(), 0);
      assert.equal(await page.getByRole('button', { name: new RegExp(`^${t.accept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`), includeHidden: true }).count(), 0);
    }
    // A closed sheet's body is inert: includeHidden keeps this "never offered to a customer" check from passing for that reason alone.
    if (screen.id === 'order-parcel-live')
      assert.equal(await page.getByRole('button', { name: copy[language].proofResetAction, exact: true, includeHidden: true }).count(), 0);
    if (screen.id === 'admin-order')
      assert.equal(await page.getByText(copy[language].err_proof_locked, { exact: true }).count(), 0, `${language}: an admin is not told to contact support`);
    if (screen.id === 'admin-order' && language === 'ar') {
      await page.getByRole('button', { name: copy.ar.sheetExpand, exact: true }).first().click();
      const reset = page.getByRole('button', { name: copy.ar.proofResetAction, exact: true });
      assert.equal(await reset.isDisabled(), true);
      const reason = 'تم التواصل مع المستلم والتحقق منه';
      await page.getByRole('textbox', { name: copy.ar.proofResetReason, exact: true }).fill(reason);
      page.once('dialog', dialog => dialog.dismiss());
      await reset.click();
      assert.equal(db.prepare('SELECT failures FROM proof_attempts WHERE order_id = ?').get(proofRecovery.id).failures, 5);
      page.once('dialog', dialog => dialog.accept());
      await reset.click();
      await page.getByText(copy.ar.proofResetDone, { exact: true }).waitFor();
      assert.equal(await page.getByText(copy.ar.proofResetDone, { exact: true }).locator('..').getAttribute('aria-live'), 'polite');
      assert.equal(db.prepare('SELECT failures FROM proof_attempts WHERE order_id = ?').get(proofRecovery.id), undefined);
      const current = db.prepare('SELECT status, handover_code FROM orders WHERE id = ?').get(proofRecovery.id);
      assert.equal(current.status, 'in_transit');
      assert.equal(current.handover_code, proofRecovery.handoverCode);
      const audit = db.prepare("SELECT detail FROM security_events WHERE order_id = ? AND action = 'PROOF_RESET'").get(proofRecovery.id);
      assert.equal(JSON.parse(audit.detail).reason, reason);
      // Lock it again: the English captures that follow show the same dashboard alert and order as the Arabic ones.
      db.prepare('INSERT INTO proof_attempts (order_id, failures) VALUES (?, 5)').run(proofRecovery.id);
      console.log('Admin proof recovery UI: verification cancellation, audited reset and required recipient code passed');
    }
    await context.close();
  }
}
if (!audit && (!only || only.some(id => id.startsWith('driver-')))) {
  // Production's driver flow (presence off, SQLite): the job board is the whole flow, and accepting a job is what starts
  // sharing the location. The API reads this per request; presence returns for the screenshots and checks after this block.
  process.env.WIND_DRIVER_PRESENCE = 'off';
  try {
  // The catalogue already exercises the active-order limit on Layla's account.
  const sender = await register('0599000043', 'هند ناصر');
  const testOrder = await order(sender, false, { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'bireh',
    pickupNote: 'دوار المنارة', dropoffNote: 'البلدية', detail: 'فحص دورة السائق' });
  const context = await browser.newContext({ viewport: phone, reducedMotion: 'reduce', permissions: ['geolocation'],
    geolocation: { latitude: 31.9, longitude: 35.2 } });
  await context.addInitScript(({ token }) => {
    localStorage.setItem('token', token);
    localStorage.setItem('language', 'ar');
    localStorage.setItem('onboarded', '1');
    window.trackingCheck = { next: 0, active: new Set(), callbacks: new Map() };
    window.permissionCheck = { state: 'granted', mode: 'ready', reads: 0, pending: [] };
    const queryPermission = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = descriptor => {
      if (descriptor.name !== 'geolocation') return queryPermission(descriptor);
      const check = window.permissionCheck;
      check.reads++;
      const permission = { state: check.state };
      if (check.mode === 'fail') return Promise.reject(new Error('Permission status unavailable'));
      if (check.mode === 'hold') return new Promise(resolve => check.pending.push(() => resolve(permission)));
      return Promise.resolve(permission);
    };
    navigator.geolocation.watchPosition = success => {
      const tracking = window.trackingCheck;
      const id = ++tracking.next;
      tracking.active.add(id);
      const emit = (timestamp = Date.now()) => success({ coords: { latitude: 31.9, longitude: 35.2, accuracy: 1, altitude: null,
        altitudeAccuracy: null, heading: null, speed: null }, timestamp });
      tracking.callbacks.set(id, emit);
      queueMicrotask(emit);
      return id;
    };
    navigator.geolocation.clearWatch = id => { window.trackingCheck.active.delete(id); };
    // The 30 s heartbeat reads a new fix; Playwright's emulated read reuses an old timestamp, which the app rightly drops.
    navigator.geolocation.getCurrentPosition = success => queueMicrotask(() => success({ coords: { latitude: 31.9, longitude: 35.2, accuracy: 1,
      altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() }));
  }, { token: idleDriver.token });
  const page = await context.newPage();
  let publications = 0, lastLocation;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/location')) { publications++; lastLocation = request.postDataJSON(); }
  });
  await page.goto(`http://localhost:${WEB_PORT}/driver`, { waitUntil: 'networkidle' });
  const acceptJob = page.getByRole('button', { name: new RegExp(`^${copy.ar.accept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`) });
  async function selectJob(id) {
    const decision = page.getByTestId(`captain-job-decision-${id}`);
    const select = page.getByTestId(`captain-job-choice-${id}`).getByRole('button');
    await decision.or(select).waitFor();
    if (await select.count()) await select.click();
    await decision.waitFor();
  }
  await selectJob(testOrder.id);
  assert.equal(await page.evaluate(() => window.trackingCheck.active.size), 0);
  assert.equal(publications, 0);
  assert.equal(await page.getByRole('button', { name: copy.ar.sharingLocation, exact: true }).count(), 0);
  await acceptJob.click();
  await page.waitForURL(`**/order/${testOrder.id}`);
  await page.waitForFunction(() => window.trackingCheck.active.size === 1, null, { timeout: 3000 });
  await page.getByRole('button', { name: copy.ar.advance_assigned, exact: true }).waitFor(); // the captain's own step…
  assert.equal(await page.getByText(copy.ar.next_assigned, { exact: true }).count(), 0); // …and not the customer's
  const stationaryPublications = publications;
  await page.waitForTimeout(31_000); // the watcher emits no movement after its initial fix
  assert.ok(publications > stationaryPublications, 'a stationary driver must refresh their GPS fix');
  assert.ok(Number.isInteger(lastLocation.age) && lastLocation.age >= 0 && lastLocation.age < 5_000, 'web sends how old the fix is');
  const beforeLate = publications;
  // A replayed, out-of-order or minutes-old fix must not move the driver backward.
  await page.evaluate(() => { for (const emit of window.trackingCheck.callbacks.values()) { emit(Date.now() - 30_000); emit(Date.now() - 120_000); } });
  await page.waitForTimeout(200);
  assert.equal(publications, beforeLate);
  const visibility = hidden => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  await page.evaluate(visibility, true);
  await page.waitForFunction(() => window.trackingCheck.active.size === 0, null, { timeout: 3000 });
  let releaseRecovery, recoveryRequested;
  const recoveryGate = new Promise(resolve => { releaseRecovery = resolve; });
  const recoveryRequest = new Promise(resolve => { recoveryRequested = resolve; });
  // The client appends ?journeyProtocol=1 to order reads, so match the path with or without a query.
  const ordersList = /\/api\/orders(?:\?|$)/;
  await page.route(ordersList, async route => { recoveryRequested(); await recoveryGate; await route.continue(); });
  const beforeResume = publications;
  await page.evaluate(visibility, false);
  await Promise.race([recoveryRequest, new Promise((_, reject) => setTimeout(() => reject(new Error('Foreground recovery did not request orders')), 5000))]);
  assert.equal(await page.evaluate(() => window.trackingCheck.active.size), 0);
  assert.equal(publications, beforeResume); // the retained assignment cannot restart GPS before recovery finishes
  releaseRecovery();
  await page.waitForFunction(() => window.trackingCheck.active.size === 1, null, { timeout: 3000 });
  await page.unroute(ordersList);

  // Returning from Settings must re-read permission; retained grants cannot start GPS while that read is pending or failed.
  async function permissionResume(state, mode = 'ready') {
    await page.evaluate(visibility, true);
    await page.waitForFunction(() => window.trackingCheck.active.size === 0, null, { timeout: 3000 });
    const reads = await page.evaluate(({ state, mode }) => {
      const check = window.permissionCheck;
      check.state = state; check.mode = mode;
      return check.reads;
    }, { state, mode });
    const recovered = page.waitForResponse(response => new URL(response.url()).pathname === '/api/orders' && response.ok());
    await page.evaluate(visibility, false);
    await recovered;
    await page.waitForFunction(reads => window.permissionCheck.reads > reads, reads, { timeout: 3000 });
  }
  async function resolvePermissions() {
    await page.evaluate(() => {
      window.permissionCheck.mode = 'ready';
      window.permissionCheck.pending.splice(0).forEach(resolve => resolve());
    });
    await page.waitForTimeout(100);
  }
  const beforePermissionChecks = publications;
  await permissionResume('denied', 'hold');
  assert.equal(await page.evaluate(() => window.trackingCheck.active.size), 0);
  assert.equal(publications, beforePermissionChecks);
  await resolvePermissions();
  assert.equal(await page.evaluate(() => window.trackingCheck.active.size), 0); // revoked permission remains off after a fresh assignment read
  await permissionResume('granted', 'hold');
  assert.equal(await page.evaluate(() => window.trackingCheck.active.size), 0);
  assert.equal(publications, beforePermissionChecks);
  await resolvePermissions();
  await page.waitForFunction(() => window.trackingCheck.active.size === 1, null, { timeout: 3000 }); // newly granted permission starts without remounting
  const beforeFailure = publications;
  await permissionResume('granted', 'fail');
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.trackingCheck.active.size), 0);
  assert.equal(publications, beforeFailure); // failed permission refresh cannot reuse a cached grant
  await permissionResume('granted', 'hold');
  await permissionResume('denied');
  await resolvePermissions();
  assert.equal(await page.evaluate(() => window.trackingCheck.active.size), 0); // a prior foreground's late grant cannot override the current denial
  assert.equal(publications, beforeFailure);
  await permissionResume('granted');
  await page.waitForFunction(() => window.trackingCheck.active.size === 1, null, { timeout: 3000 });
  await page.getByRole('button', { name: copy.ar.advance_assigned, exact: true }).click();
  await page.getByText(copy.ar.driver_next_at_pickup, { exact: true }).waitFor();
  await page.getByRole('button', { name: copy.ar.advance_at_pickup, exact: true }).click();
  await page.getByText(copy.ar.driver_next_in_transit_customer, { exact: true }).waitFor(); // this parcel names no recipient
  assert.equal(await page.getByText(copy.ar.shareHint, { exact: true }).count(), 0); // the customer's share card is not the captain's
  await page.getByRole('button', { name: 'رجوع', exact: true }).click();
  await page.getByRole('button', { name: copy.ar.activeOrder, exact: true }).waitFor();
  await unavailableJobAccepts(page, copy.ar);
  await page.getByRole('button', { name: copy.ar.activeOrder, exact: true }).click();
  // A cash-on-delivery parcel names the amount it collected, while a prepaid parcel uses the generic handover label.
  // While still on the road, the sheet stays closed behind that single button, which opens the door steps first.
  const actionWords = [copy.ar.advance_in_transit, copy.ar.collectGotCash.split('{p}')[0].trim()]
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const handoverAction = page.getByRole('button', { name: new RegExp(`^(?:${actionWords})(?:\\s|$)`) });
  const handoverCodeField = page.getByRole('textbox', { name: copy.ar.codeFromCustomer, exact: true });
  await handoverAction.first().waitFor();
  assert.equal(await handoverAction.count(), 1, 'driver handover action is present exactly once');
  if (!await handoverCodeField.isVisible()) await handoverAction.click();
  await handoverCodeField.fill(testOrder.handoverCode);
  assert.equal(await handoverAction.count(), 1, 'driver handover action stays present once after opening door steps');
  await handoverAction.click();
  await page.waitForFunction(() => window.trackingCheck.active.size === 0, null, { timeout: 3000 });
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(testOrder.id).status, 'completed');
  assert.equal(publications > 0, true);
  const stoppedPublications = publications;
  await page.evaluate(() => { for (const emit of window.trackingCheck.callbacks.values()) emit(); });
  await page.waitForTimeout(200);
  assert.equal(publications, stoppedPublications); // a late GPS callback cannot publish after completion
  await page.getByRole('button', { name: 'رجوع', exact: true }).click();
  await selectJob(searching.id);
  assert.equal(await acceptJob.isEnabled(), true);
  assert.equal(await page.getByRole('button', { name: copy.ar.sharingLocation, exact: true }).count(), 0);
  // An order screen holds a long-poll open, so network idle may never come; the click below waits for Accept itself.
  // As from a job notification: the order opens with its sheet closed, and Accept must be reachable without opening it.
  await page.goto(`http://localhost:${WEB_PORT}/order/${searching.id}`, { waitUntil: 'load' });
  await page.getByRole('button', { name: copy.ar.sheetExpand, exact: true }).first().waitFor();
  await page.getByRole('button', { name: copy.ar.accept, exact: true }).click({ trial: true });
  for (const label of [copy.ar.cashToCollect, copy.ar.youEarn]) // the footer's own rows follow the closed body's in the page
    assert.equal(await page.getByText(label, { exact: true }).last().evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    }), true, `${label} shows beside Accept while the sheet is closed`);
  await page.getByRole('button', { name: copy.ar.accept, exact: true }).click();
  assert.equal(await page.getByRole('button', { name: copy.ar.sheetCollapse, exact: true }).count(), 0, 'accepting did not need the sheet open');
  await page.waitForFunction(() => window.trackingCheck.active.size === 1, null, { timeout: 3000 });
  await page.goto(`http://localhost:${WEB_PORT}/driver/account`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.trackingCheck.active.size === 1);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: copy.ar.logout, exact: true }).click();
  await page.waitForFunction(() => window.trackingCheck.active.size === 0, null, { timeout: 3000 });
  await page.waitForURL('**/auth');
  const loggedOutPublications = publications;
  await page.evaluate(() => { for (const emit of window.trackingCheck.callbacks.values()) emit(); });
  await page.waitForTimeout(200);
  assert.equal(publications, loggedOutPublications);
  await context.close();
  console.log('Driver UI: idle GPS privacy, foreground assignment/permission recovery, revoked/granted/pending/failed/stale permission reads, busy offers, role hints, completion cleanup, direct accept, late callbacks and logout passed');
  } finally { delete process.env.WIND_DRIVER_PRESENCE; } // back to the fixture's presence-on mode, even after a failed check
}
// ---------- 4b. interactive states: a held quote and an offer price outside its band ----------
if (!only || only.some(id => id === 'book-calculating' || id === 'book-pin' || id === 'driver-offer-range' || id === 'pin-map-failed' || id === 'book-pin-failed')) {
  const base = `http://localhost:${WEB_PORT}`;
  const stateShot = async (screen, language, token, { setup, run }, theme) => {
    const context = await browser.newContext({ viewport: phone, deviceScaleFactor: 2, locale: language === 'ar' ? 'ar-PS' : 'en-GB', reducedMotion: 'reduce' });
    await context.addInitScript(({ token, language, theme }) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.clear();
      localStorage.setItem('language', language);
      localStorage.setItem('theme', theme);
      localStorage.setItem('onboarded', '1');
      localStorage.setItem('token', token);
    }, { token, language, theme });
    const page = await context.newPage();
    await setup?.(page);
    await page.goto(base + screen.route, { waitUntil: 'load' });
    if (audit) await audit.ready(page);
    else await page.waitForTimeout(3200); // intro + first data load
    await run?.(page);
    if (audit) { await audit.check(page, screen, language, theme); return context.close(); }
    await page.waitForTimeout(800);
    await mapsReady(page, `${screen.id} ${language}`);
    mkdirSync(join(outDir, language), { recursive: true });
    const file = join(outDir, language, `${screen.id}.png`);
    await page.screenshot({ path: file });
    shots.push({ ...screen, language, file });
    await context.close();
  };
  const calculating = screens.find(s => s.id === 'book-calculating');
  const bookingPin = screens.find(s => s.id === 'book-pin');
  const offerRange = screens.find(s => s.id === 'driver-offer-range');
  const pinFailed = screens.find(s => s.id === 'pin-map-failed');
  const bookFailed = screens.find(s => s.id === 'book-pin-failed');
  // A smart-priced ride no driver has taken yet, and a fresh approved driver with no custody, so the offer form opens.
  // Its own rider: Omar already has a ride open, and one rider holds one active ride. Seeded only when that shot runs.
  let fresh, rangedJob;
  if (offerRange) {
    const rider = await register('0599000013', 'رهف عمر');
    rangedJob = await smartOrder(rider, { service: 'ride', option: '1', pickupCity: 'ramallah', dropoffCity: 'bireh', pickupNote: 'دوار المنارة', dropoffNote: 'البلدية', detail: '' });
    fresh = await register('0599000011', 'سائق اختبار', { role: 'driver', vehicle: 'car', plate: '9-1182-F' });
    await call(`/admin/users/${fresh.user.id}/approve`, boss.token, {});
  }
  for (const { language, theme } of variants) {
    // The quote request is held for 9 s, so the footer shows the calculating reason and a disabled Request.
    if (calculating) await stateShot(calculating, language, layla.token, {
      setup: page => page.route(/\/api\/price(?:\?|$)/, async route => { await new Promise(r => setTimeout(r, 9000)); await route.continue(); }),
      run: async page => {
        const t = copy[language];
        await page.getByText(t.quote_calculating, { exact: true }).waitFor();
        assert.equal(await page.getByRole('button', { name: t.request, exact: true }).isDisabled(), true);
      },
    }, theme);
    if (bookingPin) await stateShot(bookingPin, language, layla.token, {
      run: async page => {
        const t = copy[language];
        await page.getByRole('button', { name: new RegExp(`^${t.pickup}: `) }).click();
        await page.getByRole('button', { name: t.setOnMap, exact: true }).click();
        // Served parcel pins show the price-bearing action, while ride and unserved pins use the generic label.
        const confirmPrefix = t.pinNeededUse.split('{p}')[0].trim();
        const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const confirmPin = page.getByRole('button', {
          name: new RegExp(`^(?:${escape(t.confirmPickupSpot)}|${escape(confirmPrefix)})(?:\\s| ·|$)`),
        });
        assert.equal(await confirmPin.count(), 1, 'pickup pin confirmation is present exactly once');
        await confirmPin.click({ trial: true });
      },
    }, theme);
    // The map never opens: the way out must be readable in full, enlarged text included.
    if (pinFailed) await stateShot(pinFailed, language, layla.token, {
      run: async page => {
        const t = copy[language];
        await page.route('**/map.html*', route => route.abort());
        await page.getByRole('button', { name: t.setOnMap, exact: true }).click();
        await page.getByText(t.pinSheetUnavailable, { exact: true }).waitFor({ timeout: 45_000 });
      },
    }, theme);
    if (bookFailed) await stateShot(bookFailed, language, layla.token, {
      setup: page => page.route('**/map.html*', route => route.abort()),
      run: async page => {
        const t = copy[language];
        await page.getByRole('button', { name: new RegExp(`^${t.pickup}: `) }).click();
        await page.getByRole('button', { name: t.setOnMap, exact: true }).click();
        await page.getByText(t.pinUnavailable, { exact: true }).waitFor({ timeout: 45_000 });
        await page.setViewportSize({ width: 640, height: 320 });
      },
    }, theme);
    // Production's presence-off flow: with presence on, this fresh captain is offline and may not offer at all (H-02).
    if (offerRange) process.env.WIND_DRIVER_PRESENCE = 'off';
    try { if (offerRange) await stateShot(offerRange, language, fresh.token, {
      run: async page => {
        const t = copy[language];
        const decision = page.getByTestId(`captain-job-decision-${rangedJob.id}`);
        const choice = page.getByTestId(`captain-job-choice-${rangedJob.id}`).getByRole('button');
        await decision.or(choice).waitFor();
        if (await choice.count()) await choice.click();
        await decision.getByRole('button', { name: t.offerPrice, exact: true }).click();
        await decision.getByLabel(`${t.offerPrice} (₪)`).fill('5');
        await decision.getByLabel(`${t.offerPrice} (₪)`).blur();
        // Anchored: the decision card's exact-cash note also contains "من ".
        const range = decision.getByText(new RegExp(`^${t.offerRange.split('{lo}')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
        await range.scrollIntoViewIfNeeded();
        await range.waitFor();
        assert.equal(await page.getByRole('button', { name: t.sendOffer.replace('{p}', '').trim(), exact: true }).isDisabled(), true);
      },
    }, theme); } finally { delete process.env.WIND_DRIVER_PRESENCE; }
  }
  // Wind 4 Slice 2: verify Accept trailing-price wrap and counter presets at 320 px / 200% web text and 390 px in AR and EN.
  if (offerRange && !audit) {
    const narrowDir = join(root, '.screens', 'narrow');
    mkdirSync(narrowDir, { recursive: true });
    process.env.WIND_DRIVER_PRESENCE = 'off';
    const scaleText = async (page, factor) => {
      if (factor === 1) return;
      await page.evaluate(f => {
        for (const element of document.querySelectorAll('body *')) {
          if (element.dataset.windScaled === String(f)) continue;
          if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue;
          const computed = getComputedStyle(element);
          element.style.fontSize = `${parseFloat(computed.fontSize) * f}px`;
          if (computed.lineHeight !== 'normal') element.style.lineHeight = `${parseFloat(computed.lineHeight) * f}px`;
          element.dataset.windScaled = String(f);
        }
      }, factor);
      await page.waitForTimeout(300);
    };
    try {
      for (const language of ['ar', 'en']) for (const [width, scale] of [[320, 2], [390, 1]]) {
        const t = copy[language];
        const context = await browser.newContext({ viewport: { width, height: 780 }, deviceScaleFactor: 2,
          locale: language === 'ar' ? 'ar-PS' : 'en-GB', reducedMotion: 'reduce' });
        await context.addInitScript(({ token, language }) => {
          if (sessionStorage.getItem('seeded')) return;
          sessionStorage.setItem('seeded', '1');
          localStorage.clear();
          localStorage.setItem('language', language);
          localStorage.setItem('theme', 'day');
          localStorage.setItem('onboarded', '1');
          localStorage.setItem('token', token);
        }, { token: fresh.token, language });
        const page = await context.newPage();
        await page.goto(`${base}/driver`, { waitUntil: 'load' });
        await page.waitForTimeout(2000);
        const decision = page.getByTestId(`captain-job-decision-${rangedJob.id}`);
        const choice = page.getByTestId(`captain-job-choice-${rangedJob.id}`).getByRole('button');
        await decision.or(choice).waitFor({ timeout: 15000 });
        if (await choice.count()) await choice.click();
        await decision.waitFor({ timeout: 15000 });
        await scaleText(page, scale);
        const overflow1 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow1 <= 0, `offer ${language} ${width}px ${scale}x: horizontal overflow ${overflow1}px`);
        const acceptBtn = decision.getByRole('button', { name: new RegExp(`^${t.accept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `) });
        await acceptBtn.scrollIntoViewIfNeeded();
        await acceptBtn.click({ trial: true });
        const acceptCheck = await acceptBtn.evaluate((el, label) => {
          const rect = el.getBoundingClientRect();
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let titleLines = 0;
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (n.textContent.trim() === label) {
              const r = document.createRange();
              r.selectNodeContents(n);
              titleLines = r.getClientRects().length;
            }
          }
          return { clippedW: el.scrollWidth > el.clientWidth + 1, clippedH: el.scrollHeight > el.clientHeight + 1, right: rect.right, titleLines, text: el.textContent.trim() };
        }, t.accept);
        assert.equal(acceptCheck.clippedW, false, `offer ${language} ${width}px ${scale}x: Accept width clipped (${JSON.stringify(acceptCheck)})`);
        assert.equal(acceptCheck.clippedH, false, `offer ${language} ${width}px ${scale}x: Accept height clipped (${JSON.stringify(acceptCheck)})`);
        assert.ok(acceptCheck.right <= width + 1, `offer ${language} ${width}px ${scale}x: Accept fits inside ${width}px (${JSON.stringify(acceptCheck)})`);
        assert.equal(acceptCheck.titleLines, 1, `offer ${language} ${width}px ${scale}x: Accept title must not break mid-word (${JSON.stringify(acceptCheck)})`);
        await page.screenshot({ path: join(narrowDir, `driver-offer-accept-${language}-${width}-${Math.round(scale * 100)}.png`) });
        await decision.getByRole('button', { name: t.offerPrice, exact: true }).click();
        await scaleText(page, scale);
        const priceInput = decision.getByLabel(`${t.offerPrice} (₪)`);
        const sendPrefix = t.sendOffer.split('{p}')[0].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const sendBtn = decision.getByRole('button', { name: new RegExp(`^${sendPrefix}`) });
        await priceInput.fill('');
        assert.equal(await sendBtn.isDisabled(), true, `counter form ${language} ${width}px ${scale}x: empty input disables Send`);
        const chips = decision.getByRole('radio');
        const chipCount = await chips.count();
        assert.ok(chipCount >= 2, `offer ${language} ${width}px ${scale}x: multiple quick counter presets shown (${chipCount})`);
        for (const chip of [chips.first(), chips.last()]) {
          const digits = (await chip.textContent() ?? '').replace(/\D/g, '');
          assert.ok(digits.length > 0, `offer ${language} ${width}px ${scale}x: preset carries digits`);
          await chip.scrollIntoViewIfNeeded();
          await chip.click();
          await scaleText(page, scale);
          assert.equal(await priceInput.inputValue(), digits, `counter form ${language} ${width}px ${scale}x: preset ${digits} updates price field`);
          assert.equal(await sendBtn.isDisabled(), false, `counter form ${language} ${width}px ${scale}x: preset ${digits} enables Send`);
          assert.ok((await sendBtn.textContent() ?? '').includes(digits), `counter form ${language} ${width}px ${scale}x: Send label reflects ${digits}`);
        }
        const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow2 <= 0, `counter form ${language} ${width}px ${scale}x: horizontal overflow ${overflow2}px`);
        await sendBtn.scrollIntoViewIfNeeded();
        const sendCheck = await sendBtn.evaluate(el => {
          const rect = el.getBoundingClientRect();
          return { clippedW: el.scrollWidth > el.clientWidth + 1, clippedH: el.scrollHeight > el.clientHeight + 1, right: rect.right, text: el.textContent.trim() };
        });
        assert.equal(sendCheck.clippedW, false, `counter form ${language} ${width}px ${scale}x: Send width clipped (${JSON.stringify(sendCheck)})`);
        assert.equal(sendCheck.clippedH, false, `counter form ${language} ${width}px ${scale}x: Send height clipped (${JSON.stringify(sendCheck)})`);
        assert.ok(sendCheck.right <= width + 1, `counter form ${language} ${width}px ${scale}x: Send fits inside ${width}px (${JSON.stringify(sendCheck)})`);
        await sendBtn.click({ trial: true });
        await page.screenshot({ path: join(narrowDir, `driver-offer-${language}-${width}-${Math.round(scale * 100)}.png`) });
        await context.close();
      }
      console.log('Driver offer and counter presets at 320px/200% and 390px/100% (AR + EN): Accept intact, presets reachable, no overflow');
    } finally { delete process.env.WIND_DRIVER_PRESENCE; }
  }
}
// ---------- 4c. phone verification and recovery (WP06): synthetic capability replies, no provider, no SMS ----------
// The phone routes run only on PostgreSQL; this block answers them in the browser, so the enabled states are shown without a provider.
const pickScreen = id => screens.find(s => s.id === id);
const readyCaps = { available: true, enabled: true, provider: 'ooredoo_communication', sendAcceptance: true, deliveryReceipts: false, deliveryQuery: false,
  providerTransactionIdempotency: false, policy: { codeSeconds: 300, maxAttempts: 5, resendSeconds: 45 }, supportedContext: 'PS',
  supportedMobilePrefixes: ['56', '59'], legacyLoginPreserved: true };
const selfView = challenges => ({ identityRevision: 1, legacyPhone: '0599000001', profile: null,
  mappings: [{ canonical_group: '+970599000001', routing_e164: '+970599000001', state: 'reviewed', version: 1, country_context: 'PS' }], challenges, capabilities: readyCaps });
const captureScenario = async (theme, screen, language, token, { setup, run, tall = false }) => {
  const context = await browser.newContext({ viewport: phone, deviceScaleFactor: 2, locale: language === 'ar' ? 'ar-PS' : 'en-GB', reducedMotion: 'reduce' });
  await context.addInitScript(({ token, language, theme }) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('language', language);
    localStorage.setItem('theme', theme);
    localStorage.setItem('onboarded', '1');
    if (token) localStorage.setItem('token', token);
  }, { token, language, theme });
  const page = await context.newPage();
  await setup(page);
  const start = audit && screen.id === 'profiles' ? '/account' : screen.route;
  await page.goto(`http://localhost:${WEB_PORT}${start}`, { waitUntil: 'load' });
  if (audit) await audit.ready(page);
  else await page.waitForTimeout(2500); // intro + first data load
  await run(page);
  if (audit) { await audit.check(page, screen, language, theme); return context.close(); }
  if (tall) await page.setViewportSize({ width: phone.width, height: 1040 }); // include the verification instructions and the footer
  await page.waitForTimeout(600);
  mkdirSync(join(outDir, language), { recursive: true });
  const file = join(outDir, language, `${screen.id}.png`);
  await page.screenshot({ path: file });
  shots.push({ ...screen, language, file });
  await context.close();
};
for (const { language, theme } of variants) {
  const scenarioShot = captureScenario.bind(null, theme);
  const t = copy[language];
  const profiles = pickScreen('profiles');
  if (profiles) await scenarioShot(profiles, language, layla.token, {
    setup: async page => {
      await page.route(url => url.pathname === '/api/me', async route => {
        const response = await route.fetch();
        const me = await response.json();
        await route.fulfill({ response, json: { ...me, accountProfile: {
          mode: 'personal', revision: 1, role: 'customer', captainOnline: false, workInHand: false,
          captain: { state: 'under_review', available: false }, shop: null,
        } } });
      });
    },
    run: async page => {
      if (audit) await audit.activate(page, page.getByRole('button', { name: new RegExp(`^${t.profiles}[,،]`) }));
      await page.getByRole('button', { name: new RegExp(`^${t.profilePersonal}: .+[,،] ${t.profileInUse}$`) }).waitFor();
      const captain = page.getByRole('button', { name: `${t.profileCaptain}: ${t.profileState_under_review}`, exact: true });
      assert.equal(await captain.getAttribute('aria-expanded'), 'false');
      if (audit) await audit.activate(page, captain);
      else await captain.click();
      assert.equal(await captain.getAttribute('aria-expanded'), 'true');
    },
  });
  // Sign-up asks for the car only (no papers, owner 22 Dec 2026): one screen, then review.
  for (const id of ['captain-apply', 'captain-apply-sent']) {
    const apply = pickScreen(id);
    if (!apply) continue;
    let sent = null, account = null;
    await scenarioShot(apply, language, layla.token, {
      tall: true,
      setup: async page => {
        const withProfile = async route => {
          account ??= await (await route.fetch()).json(); // the first request is the app's own /api/me
          await route.fulfill({ json: { ...account, accountProfile: {
            mode: 'personal', revision: 1, role: 'customer', captainOnline: false, workInHand: false,
            captain: sent ? { state: 'under_review', available: false } : null, shop: null,
          } } });
        };
        await page.route(url => url.pathname === '/api/me', withProfile);
        await page.route(url => url.pathname === '/api/captain/application', async route => {
          sent = route.request().postDataJSON();
          await withProfile(route);
        });
      },
      run: async page => {
        const send = page.getByRole('button', { name: t.captainSubmitForReview });
        await send.waitFor();
        assert.equal(await page.getByText(t.captainStepPapers, { exact: true }).count(), 0, `${language}: sign-up shows no papers step`);
        await page.getByLabel(t.captainMakeModel).fill('Hyundai Accent');
        await page.getByLabel(t.captainColour).fill(language === 'ar' ? 'رمادي' : 'Grey');
        await page.getByLabel(t.captainYear).fill('2016');
        await page.getByLabel(t.plate).fill('9-4410-91');
        assert.equal(await send.isEnabled(), true, `${language}: car details are enough to send`);
        if (id === 'captain-apply') return;
        await send.click();
        await page.getByText(t.captainReviewTitle, { exact: true }).waitFor();
        assert.equal(sent.plate, '9-4410-91');
        assert.equal(sent.documents, undefined, `${language}: no papers are sent`);
      },
    });
  }
  const ready = pickScreen('profile-phone-ready');
  if (ready) await scenarioShot(ready, language, layla.token, {
    setup: async page => {
      await page.route('**/api/phone/capabilities', route => route.fulfill({ json: readyCaps }));
      await page.route('**/api/me/phone', route => route.fulfill({ json: selfView([]) }));
    },
    run: async page => {
      await page.getByRole('button', { name: t.phone_verify_send, exact: true, disabled: false }).waitFor();
    },
  });
  const code = pickScreen('profile-phone-code');
  if (code) {
    let challenges = [];
    const challengeId = '00000000-0000-4000-8000-0000000000c1';
    await scenarioShot(code, language, layla.token, {
      tall: true,
      setup: async page => {
        await page.route('**/api/phone/capabilities', route => route.fulfill({ json: readyCaps }));
        await page.route('**/api/me/phone', route => route.fulfill({ json: selfView(challenges) }));
        await page.route('**/api/me/phone/challenges', async route => {
          challenges = [{ id: challengeId, purpose: 'verify', delivery_state: 'accepted', effectiveDeliveryState: 'accepted', expires_at: Date.now() + 300000,
            attempts: 0, resend_at: Date.now() + 45000 }];
          await route.fulfill({ json: { challengeId, state: 'requested', expiresAt: Date.now() + 300000, resendAfterSeconds: 45, deliveryState: 'accepted' } });
        });
      },
      run: async page => {
        await page.getByRole('button', { name: t.phone_verify_send, exact: true }).click();
        await page.getByText(t.phone_state_accepted, { exact: true }).waitFor();
      },
    });
  }
  const change = pickScreen('profile-phone-change');
  if (change) await scenarioShot(change, language, layla.token, {
    tall: true,
    setup: async page => {
      await page.route('**/api/phone/capabilities', route => route.fulfill({ json: readyCaps }));
      await page.route('**/api/me/phone', route => route.fulfill({ json: selfView([]) }));
    },
    run: async page => {
      await page.getByRole('button', { name: t.phone_change, exact: true }).click();
      await page.getByText(t.phone_change_title, { exact: true }).waitFor();
    },
  });
  const recovery = pickScreen('sign-in-phone-recovery');
  if (recovery) await scenarioShot(recovery, language, null, {
    setup: async page => {
      await page.route('**/api/phone/capabilities', route => route.fulfill({ json: readyCaps }));
      await page.route('**/api/auth/phone/recovery/challenges', route => route.fulfill({ json: { challengeId: '00000000-0000-4000-8000-0000000000d1',
        state: 'request_recorded', expiresAt: Date.now() + 300000, resendAfterSeconds: 45, accountStateConcealed: true } }));
    },
    run: async page => {
      await page.getByRole('link', { name: t.phone_recovery_open, exact: true }).click();
      await page.getByRole('textbox', { name: t.phone, exact: true }).fill('0599000001');
      await page.getByRole('button', { name: t.phone_recovery_send, exact: true }).click();
      await page.getByText(t.phone_recovery_recorded, { exact: true }).waitFor();
    },
  });
}
// ---------- 4c. Narrow phones and large text: Go online stays in reach ----------
// Captures go to .screens/narrow (not docs/screens). Font scale multiplies every text node's computed size, which approximates
// the OS text setting on web; it does not prove a device's font-scale behaviour.
if (!audit && (!only || only.some(id => id.startsWith('driver-')))) {
  const base = `http://localhost:${WEB_PORT}`;
  const narrowDir = join(root, '.screens', 'narrow');
  mkdirSync(narrowDir, { recursive: true });
  // A fresh approved driver: the idle driver above logs out in an earlier step, which revokes its session.
  const narrowDriver = await register('0599000012', 'سمير نصار', { role: 'driver', vehicle: 'car', plate: '1-5540-N' });
  await call(`/admin/users/${narrowDriver.user.id}/approve`, boss.token, {});
  for (const language of ['ar', 'en']) for (const [width, scale] of [[360, 1], [360, 1.3], [320, 2], [390, 1]]) {
    const context = await browser.newContext({ viewport: { width, height: 780 }, deviceScaleFactor: 2,
      locale: language === 'ar' ? 'ar-PS' : 'en-GB', reducedMotion: 'reduce' });
    await context.addInitScript(({ token, language }) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.clear();
      localStorage.setItem('language', language);
      localStorage.setItem('onboarded', '1');
      localStorage.setItem('token', token);
    }, { token: narrowDriver.token, language });
    const page = await context.newPage();
    await page.goto(`${base}/driver`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: copy[language].presence_go_online, exact: true }).waitFor({ timeout: 15000 })
      .catch(async error => { await page.screenshot({ path: join(narrowDir, `debug-${language}.png`) }); throw error; });
    if (scale !== 1) {
      await page.evaluate(factor => {
        for (const element of document.querySelectorAll('body *')) {
          if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue;
          const computed = getComputedStyle(element); // line height scales too, as Android's font scale does
          element.style.fontSize = `${parseFloat(computed.fontSize) * factor}px`;
          if (computed.lineHeight !== 'normal') element.style.lineHeight = `${parseFloat(computed.lineHeight) * factor}px`;
        }
      }, scale);
      await page.waitForTimeout(400);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `${language} at ${width}px scale ${scale}: horizontal overflow ${overflow}px`);
    // A button whose label wraps is clipped by its fixed height: every visible button in the view must fit its own text.
    const clipped = await page.evaluate(() => [...document.querySelectorAll('[role="button"]')]
      .filter(b => b.getBoundingClientRect().bottom > 0 && b.getBoundingClientRect().top < innerHeight)
      .filter(b => b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1)
      .map(b => b.textContent.trim()));
    assert.deepEqual(clipped, [], `${language} at ${width}px scale ${scale}: clipped buttons`);
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true, 'reduced motion is active');
    const goOnline = page.getByRole('button', { name: copy[language].presence_go_online, exact: true });
    const box = await goOnline.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 780,
      `${language} scale ${scale}: Go online inside ${width}px: ${JSON.stringify(box)}`);
    await goOnline.click({ trial: true });
    const suffix = width === 360 ? `${Math.round(scale * 100)}` : `${width}-${Math.round(scale * 100)}`;
    await page.screenshot({ path: join(narrowDir, `driver-idle-${language}-${suffix}.png`) });
    await context.close();
  }
  console.log('Driver presence at 320, 360, and 390 px with up to 200% text: no horizontal overflow, Go online reachable, reduced motion active');
}
// ---------- 4d. Personal home address and sheet controls at 200% text ----------
if (!audit && (!only || only.includes('personal-home-narrow'))) {
  const base = `http://localhost:${WEB_PORT}`;
  const narrowDir = join(root, '.screens', 'narrow');
  mkdirSync(narrowDir, { recursive: true });
  for (const language of ['ar', 'en']) {
    const t = copy[language];
    const address = (language === 'ar' ? 'بجوار المدرسة عند التقاطع الثاني ' : 'Next to the school at the second junction ').repeat(10).slice(0, 200).trim();
    const pin = { latitude: 32.3102, longitude: 35.0299 };
    const context = await browser.newContext({ viewport: { width: 360, height: 620 }, reducedMotion: 'reduce' });
    await context.addInitScript(({ token, language, cart, cartKey }) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('token', token);
      localStorage.setItem('language', language);
      localStorage.setItem('onboarded', '1');
      if (cart) localStorage.setItem(cartKey, JSON.stringify(cart));
    }, { token: layla.token, language, cart: language === 'ar' ? exampleCart : null, cartKey: `wind.shopCart.v2.${layla.user.id}` });
    const page = await context.newPage();
    const selected = (await call('/me/places?shopDelivery=1', layla.token)).shopDelivery;
    assert.ok(selected, 'the customer has a confirmed Shop order');
    db.prepare('UPDATE orders SET dropoff_note=?,dropoff_lat=?,dropoff_lng=? WHERE id=?').run(address.trim(), pin.latitude, pin.longitude, selected.id);
    await page.goto(base, { waitUntil: 'load' });
    const scheduledTime = await page.evaluate(({ locale, stamp }) => new Date(stamp).toLocaleString(locale,
      { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Hebron' }),
    { locale: language === 'ar' ? 'ar-PS-u-nu-latn' : 'en-GB', stamp: scheduled.scheduledFor });
    const scheduledLabel = t.scheduledFor.replace('{t}', scheduledTime);
    // P-HomeActive (G3): live strips sit in the sheet's header, so they stay in the peek. At 620 px tall one fits; the
    // scheduled parcel and the other orders wait behind "Other current orders", which opens Orders.
    const moreLink = page.getByRole('link', { name: t.personalMoreActive.split(' (')[0] });
    await moreLink.waitFor({ state: 'visible' });
    // The live order is one whole line of at least 48 px between the grip and the service tabs, never a cut card.
    const wholeStrip = async scale => {
      const strips = page.getByRole('button', { name: /^[\u2066-\u2069]*W-/ });
      if (scale > 1 && !await strips.count()) return; // enlarged services can leave less than one line; the grip opens the list
      const strip = await strips.first().evaluate(node => {
        const { top, bottom, height } = node.getBoundingClientRect();
        const text = [...node.querySelectorAll('*')].filter(el => [...el.childNodes].some(child => child.nodeType === 3 && child.textContent.trim()))
          .map(el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, needed: el.scrollHeight, given: el.clientHeight }; });
        return { top, bottom, height, text };
      });
      const grip = await page.getByRole('button', { name: t.sheetExpand, exact: true }).boundingBox();
      const tabs = await page.getByRole('radiogroup', { name: t.personalServices, exact: true }).boundingBox();
      assert.ok(grip && tabs && strip.height >= 48 && strip.top >= grip.y + grip.height - 1 && strip.bottom <= tabs.y + 1 && strip.text.length
        && strip.text.every(line => line.top >= strip.top - 1 && line.bottom <= strip.bottom + 1 && line.needed <= line.given + 1),
      `${language}: the live order fits whole on a short Home at ${scale * 100}%: ${JSON.stringify({ strip, grip, tabs })}`);
    };
    await page.screenshot({ path: join(narrowDir, `home-short-${language}.png`) });
    await wholeStrip(1);
    assert.equal(await page.getByText(scheduledLabel).count(), 0, 'one strip fits this height; the scheduled parcel is not a second card');
    await page.getByRole('button', { name: t.sheetExpand, exact: true }).click();
    await page.getByRole('button', { name: t.sheetCollapse, exact: true }).click();
    await moreLink.waitFor({ state: 'visible' });
    await page.getByRole('radio', { name: t.personalShop, exact: true }).click();
    const entry = page.getByRole('button', { name: t.personalShopWhere.replace('{address}', address), exact: true });
    await entry.waitFor();
    await page.evaluate(() => {
      for (const element of document.querySelectorAll('body *')) {
        if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue;
        const style = getComputedStyle(element);
        element.style.fontSize = `${parseFloat(style.fontSize) * 2}px`;
        if (style.lineHeight !== 'normal') element.style.lineHeight = `${parseFloat(style.lineHeight) * 2}px`;
      }
    });
    await page.waitForFunction(() => !document.fonts || document.fonts.status === 'loaded');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.screenshot({ path: join(narrowDir, `home-shop-${language}-200.png`) });
    await wholeStrip(2);
    // The radio boxes can be disjoint even when their enlarged glyphs and labels spill into a neighbour.
    const services = page.getByRole('radiogroup', { name: t.personalServices, exact: true }).getByRole('radio');
    assert.equal(await services.count(), 3);
    const overflowing = await services.evaluateAll(tabs => tabs.filter(tab => {
      const r = tab.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(tab);
      return r.left < -1 || r.right > innerWidth + 1 || [...range.getClientRects()].some(box =>
        box.width > 0 && (box.left < r.left - 1 || box.right > r.right + 1));
    }).map(tab => tab.getAttribute('aria-label')));
    assert.deepEqual(overflowing, [], `${language}: service labels and icons fit their own tabs at 200%`);
    const roads = page.getByRole('button', { name: t.personalRoads, exact: true });
    const roadsFit = await roads.getByText(t.personalRoads, { exact: true }).evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      const chip = node.closest('[role="button"]').getBoundingClientRect();
      return rects.length === 1 && rects[0].left >= chip.left && rects[0].right <= chip.right;
    });
    assert.equal(roadsFit, true, `${language}: the Roads label fits inside its chip on one line at 200%`);
    const grip = page.getByRole('button', { name: t.sheetExpand, exact: true });
    await grip.click({ trial: true });
    await entry.click();
    await page.waitForURL(url => url.pathname === '/shop' && /^\d+$/.test(url.searchParams.get('destinationOrder') ?? ''));
    if (language === 'en') {
      await page.getByRole('button', { name: new RegExp(bakery.name) }).click();
      await page.getByRole('button', { name: t.shopAddItem.replace('{item}', cheese.nameEn), exact: true }).click();
    }
    await page.getByRole('button', { name: t.shopViewCart.split('{shop}')[0].trim() }).click();
    await page.waitForURL(url => url.pathname === '/shop/cart');
    const landmark = page.getByLabel(t.shopLandmark, { exact: true });
    await landmark.waitFor();
    assert.equal(await landmark.inputValue(), address.trim(), 'checkout carries the exact Home landmark');
    await page.reload();
    await page.getByRole('button', { name: t.shopPinChange, exact: true }).waitFor();
    assert.equal(await landmark.inputValue(), address.trim(), 'checkout restores the selected order before submission after reload');
    await page.route(url => url.pathname === '/api/orders', route => route.request().method() === 'POST'
      ? route.fulfill({ status: 409, json: { error: 'price_changed' } }) : route.fallback());
    const sent = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/orders');
    await page.getByRole('button', { name: new RegExp(`^${t.shopPlace}(?:\\s| ·|$)`) }).click();
    const body = (await sent).postDataJSON();
    assert.equal(body.dropoffCity, 'tulkarm');
    assert.deepEqual(body.dropoffPoint, pin, 'checkout carries the exact Home pin');
    assert.equal(body.dropoffNote, address.trim());
    assert.deepEqual(body.lines, [{ itemId: cheese.id, qtyMilli: language === 'ar' ? 500 : 1000, policy: 'ask_first',
      expectedUnitAgorot: 4500, expectedByWeight: true }]);
    await context.close();
  }
  console.log('Personal home at 360 × 620 and 200% text: sheet controls reachable and exact Shop pin and landmark restored after reload in Arabic and English');
}

// ---------- 4e. booking at 360 px and large text, same approximation as 4c: not a device's font-scale behaviour ----------
if (!audit && (!only || only.includes('booking-narrow'))) {
  const narrowDir = join(root, '.screens', 'narrow');
  mkdirSync(narrowDir, { recursive: true });
  const route = 'from=ramallah&to=nablus';
  // A waiting order of its own rider: the captain checks above may have accepted the first one, and a rider may have
  // only one open ride (ride_already_active).
  const narrowRider = await register('0599000014', 'ريم ناصر');
  const waiting = await smartOrder(narrowRider, { service: 'ride', option: '1', pickupCity: 'bireh', dropoffCity: 'tulkarm',
    pickupNote: 'مكتبة الجامعة', dropoffNote: 'مدخل السوق' });
  const views = [
    { id: 'book-parcel', path: `/book?service=parcel&${route}`, ready: t => t.need_pickup },
    { id: 'book-ride', path: `/book?service=ride&${route}`, ready: t => t.need_pickup_ride },
    { id: 'book-freight', path: `/book?service=freight&${route}`, ready: t => t.need_pickup },
    { id: 'order-searching', path: `/order/${waiting.id}`, who: narrowRider, ready: t => t.cancelOrder },
    { id: 'book-parcel-form', path: `/book?service=parcel&${route}`, service: 'parcel', ready: t => t.scheduleRequest },
    { id: 'book-ride-form', path: `/book?service=ride&${route}`, service: 'ride', ready: t => t.scheduleRequest },
    { id: 'book-freight-form', path: `/book?service=freight&${route}`, service: 'freight', ready: t => t.scheduleRequest },
    { id: 'order-scheduled', path: `/order/${scheduled.id}`, ready: t => t.saveTime, open: t => [t.sheetExpand, t.changeTime] },
  ];
  for (const language of ['ar', 'en']) for (const scale of [1, 1.3, 2]) for (const view of views) {
    if (scale === 2 && !view.id.startsWith('book-')) continue;
    const width = scale === 2 ? 320 : 360;
    const t = copy[language], where = `${view.id} ${language} at ${width}px scale ${scale}`;
    const context = await browser.newContext({ viewport: { width, height: 780 }, deviceScaleFactor: 2,
      locale: language === 'ar' ? 'ar-PS' : 'en-GB', reducedMotion: 'reduce' });
    await context.addInitScript(({ token, language }) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.clear();
      localStorage.setItem('language', language);
      localStorage.setItem('onboarded', '1');
      localStorage.setItem('token', token);
    }, { token: (view.who ?? layla).token, language });
    const page = await context.newPage();
    // A live order holds a long-poll open, so network idle may never come; the ready-button wait below decides.
    await page.goto(`http://localhost:${WEB_PORT}${view.path}`, { waitUntil: 'load' });
    for (const name of view.open?.(t) ?? []) await page.getByRole('button', { name, exact: true }).or(page.getByRole('radio', { name, exact: true })).first().click();
    if (view.service) {
      await page.getByRole('button', { name: new RegExp(`^${t.whenTitle}:`) }).click();
      const later = page.getByRole('radio', { name: t.later, exact: true });
      await later.and(page.locator(':not([aria-disabled="true"])')).click();
      await later.and(page.locator('[aria-checked="true"]')).waitFor({ timeout: 5000 });
      const textbox = name => page.getByRole('textbox', { name, exact: true });
      await textbox(view.service === 'ride' ? t.pickupNote_ride : t.pickupNote).fill('مدخل المبنى');
      await textbox(view.service === 'ride' ? t.dropoffNote_ride : t.dropoffNote).fill('الباب الرئيسي');
      if (view.service !== 'ride') {
        await textbox(t[`${view.service}Detail`]).fill('صندوق مغلق');
        await page.getByRole('checkbox', { name: t.prohibitedConfirm, exact: true }).check();
      } else {
        // The last field still has focus. Review appears only after the scheduled quote arrives.
        await page.getByRole('button', { name: t.bookingReviewFare, exact: true }).click();
      }
    }
    const ready = view.ready(t);
    const target = page.getByRole('button', typeof ready === 'string' ? { name: ready, exact: true } : { name: ready }).first();
    await target.waitFor({ timeout: 15000 }).catch(async error => { await page.screenshot({ path: join(narrowDir, `debug-${view.id}-${language}.png`) }); throw error; });
    // The Request button exists from first paint; the evidence must show a price, not "calculating".
    await page.getByText(t.quote_calculating, { exact: true }).first().waitFor({ state: 'hidden', timeout: 15000 });
    assert.equal(await page.getByText(t.quote_failed, { exact: true }).count(), 0, `${where}: the price failed, not a screenshot of a quoted form`);
    if (view.id.startsWith('book-')) assert.notEqual(await target.getAttribute('aria-disabled'), 'true', `${where}: Request is disabled by a specific quote or scope error`);
    if (scale !== 1) {
      await page.evaluate(factor => {
        for (const element of document.querySelectorAll('body *')) {
          if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue;
          const computed = getComputedStyle(element); // line height scales too, as Android's font scale does
          element.style.fontSize = `${parseFloat(computed.fontSize) * factor}px`;
          if (computed.lineHeight !== 'normal') element.style.lineHeight = `${parseFloat(computed.lineHeight) * factor}px`;
        }
      }, scale);
      await page.waitForTimeout(400);
    }
    if (view.service === 'parcel') {
      // Layla has Plus. The two rounded totals are 17 and 26, so changing size costs 9, not 10.
      const amount = value => formatMoney(value, language, '₪');
      const comparison = t.parcelTierSummary.replace('{local}', amount(9)).replace('{inter}', amount(17));
      assert.equal(await page.getByText(comparison, { exact: true }).count(), 1, where + ': Plus area prices');
      assert.equal(await page.getByText(t.parcelSizeLargeDesc.replace('{extra}', amount(9)), { exact: true }).count(), 1, where + ': Plus size difference');
      assert.equal(await page.getByText(t.plusApplied, { exact: true }).count(), 1, where + ': explain Plus once');
    }
    if (view.id.startsWith('book-') && view.service) {
      const terms = page.getByText(t.noChangeBook, { exact: true }).first();
      await terms.scrollIntoViewIfNeeded();
      assert.ok(await terms.evaluate(el => {
        const r = el.getBoundingClientRect();
        return document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2).some(hit => hit === el || el.contains(hit));
      }), where + ': the cash terms can be read before reaching Request');
      await target.scrollIntoViewIfNeeded();
    }
    await mapsReady(page, where);
    await page.screenshot({ path: join(narrowDir, `${view.id}-${language}-${Math.round(scale * 100)}.png`) });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `${where}: horizontal overflow ${overflow}px`);
    const clipped = await page.evaluate(() => [...document.querySelectorAll('[role="button"]')]
      .filter(b => b.getBoundingClientRect().bottom > 0 && b.getBoundingClientRect().top < innerHeight)
      .filter(b => b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1)
      // Its words must be what sticks out: the road line that joins two stops passes its own row's edge on purpose.
      .filter(b => {
        const box = b.getBoundingClientRect(), range = document.createRange(), words = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        while (words.nextNode()) {
          range.selectNodeContents(words.currentNode);
          if ([...range.getClientRects()].some(r => r.bottom > box.bottom + 1 || r.top < box.top - 1 || r.right > box.right + 1 || r.left < box.left - 1)) return true;
        }
        return false;
      })
      .map(b => `${b.textContent.trim()} (${b.scrollWidth}×${b.scrollHeight} in ${b.clientWidth}×${b.clientHeight})`));
    assert.deepEqual(clipped, [], `${where}: clipped buttons`);
    // A row of buttons wider than its card still fits the document: nothing inside a side-scrolling list may reach the screen edge.
    const atEdge = await page.evaluate(() => [...document.querySelectorAll('[role="button"]')]
      .filter(b => { const r = b.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0 && (r.right > innerWidth - 8 || r.left < 8); })
      .filter(b => { for (let p = b.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) return false; return true; })
      .map(b => b.textContent.trim()));
    assert.deepEqual(atEdge, [], `${where}: buttons past the screen gutter`);
    const box = await target.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 780, `${where}: main action inside viewport: ${JSON.stringify(box)}`);
    await context.close();
  }
  console.log('Booking at 360 px (100% and 130% text) and 320 px (200% text), Arabic and English: no horizontal overflow, no clipped button, main action inside the screen');
}
await browser.close();
await Promise.all([
  new Promise(resolve => server.close(resolve)),
  new Promise(resolve => web.close(resolve)),
  new Promise(resolve => osrm.close(resolve)),
]);
db.close();
rmSync(dbDir, { recursive: true, force: true });
if (audit) process.exit(audit.finish(screens, variants, only));

// ---------- 5. index for people and for Claude Code ----------
if (!only) {
  const rel = file => relative(outDir, file).split('\\').join('/');
  const rows = [];
  for (const screen of screens) {
    const pick = language => shots.filter(s => s.id === screen.id && s.language === language).map(s => rel(s.file));
    rows.push({ ...screen, route: screen.shown ?? screen.route, ar: pick('ar'), en: pick('en') });
  }
  const groups = [...new Set(rows.map(r => r.group))];
  const md = [
    '# Wind — every screen',
    '',
    `Generated by \`npm run screens\` on ${new Date().toISOString().slice(0, 10)}. Phone viewport ${phone.width}×${phone.height} @2x; long screens are captured to their full scroll height.`,
    'Data is seeded (customer ليلى with Wind Plus, approved driver أحمد with a car, pending driver سامي with a van, one admin).',
    '',
    'For Claude Code: open any PNG below with the Read tool to see the screen, then edit the file in the **Code** column. Re-run `npm run screens` (or `/screens`) after UI changes and compare.',
    '',
    ...groups.flatMap(group => [
      `## ${group}`, '',
      '| Screen | Route | Code | Arabic | English |', '|---|---|---|---|---|',
      ...rows.filter(r => r.group === group).map(r =>
        `| ${r.name} | \`${r.route}\` | \`${r.file}\` | ${r.ar.map(p => `[${p.split('/').pop()}](${p})`).join(' ')} | ${r.en.map(p => `[${p.split('/').pop()}](${p})`).join(' ')} |`),
      '',
    ]),
  ].join('\n');
  writeFileSync(join(outDir, 'README.md'), md + '\n');
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(rows.map(({ clicks, fresh, motion, holdSession, role, shown, ...r }) => ({ ...r, session: role })), null, 2) + '\n');

  const card = (label, paths) => paths.map(p => `<figure><img src="${p}" loading="lazy" alt="${label}"><figcaption>${label}</figcaption></figure>`).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wind screens</title><style>
body{margin:0;font:14px/1.5 system-ui,sans-serif;background:#F8F7F0;color:#182D27}main{max-width:1200px;margin:auto;padding:24px 16px}
h1{font-size:26px}h2{margin-top:40px;border-bottom:1px solid #DBE3D9;padding-bottom:6px}section{margin:18px 0 28px}
h3{margin:0 0 4px}code{background:#E7F0E8;padding:1px 6px;border-radius:6px;font-size:12px}.row{display:flex;gap:14px;overflow-x:auto;padding:8px 0}
figure{margin:0;flex:0 0 auto}img{width:220px;border-radius:18px;border:1px solid #DBE3D9;display:block;background:#fff}figcaption{font-size:12px;color:#627269;text-align:center;margin-top:4px}
</style></head><body><main><h1>Wind — every screen</h1><p>Arabic and English, seeded data. Regenerate with <code>npm run screens</code>.</p>
${groups.map(group => `<h2>${group}</h2>${rows.filter(r => r.group === group).map(r => `<section><h3>${r.name}</h3><code>${r.route}</code> · <code>${r.file}</code>
<div class="row">${card('العربية', r.ar)}${card('English', r.en)}</div></section>`).join('')}`).join('')}
</main></body></html>`;
  writeFileSync(join(outDir, 'index.html'), html);
}
console.log(`Saved ${shots.length} screenshots to ${relative(root, outDir)}`);
process.exit(0);
