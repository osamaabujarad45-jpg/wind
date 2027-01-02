// Live map (SPEC-live-map.md): exact dropoff points with pickup-point visibility, driver heading/accuracy.
import assert from 'node:assert/strict';
import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import { compileStyle, liberty } from '../scripts/build-map-styles.mjs';
import { mapStyle } from '../scripts/map-style.mjs';
import { mkdirSync, rmSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultSettings, quote } from '../src/model.ts';
import { deadlineSeconds, noteResponseClock } from '../src/api-clock.ts';
import { arrivingNow, backtracks, bearing, ease, etaBucket, etaRange, fitBounds, fromLngLat, kmLabel, fromDriver, glideMs, glider, labelField, metersPerPixelAtCoordinate, nearLine, onRoad, overviewFrame, roadPath, routeFramePoints, shownApproach, toLngLat, turn, validPrivateApproach } from '../src/map-math.ts';
import { SIGNIFICANT_MOVEMENT_METRES, approachKey, canShowOnRenderer, googleApproachPath, resolveMapProvider, routeProvider, selectRenderer } from '../src/map-provider.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-map-'));
process.env.DB_PATH = join(dir, 'test.db');
// A database from before this module: driver_locations without heading/accuracy, orders without dropoff points.
const legacy = new DatabaseSync(process.env.DB_PATH);
legacy.exec('CREATE TABLE driver_locations (driver_id INTEGER PRIMARY KEY, lat REAL NOT NULL, lng REAL NOT NULL, updated_at INTEGER NOT NULL)');
legacy.close();
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { shutdown, server, db, promote, liveWatcherCount, webCspFor } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

const sceneMap = readFileSync(new URL('../src/scene-map.tsx', import.meta.url), 'utf8');
assert.match(sceneMap, /\.\.\.\(Number\.isFinite\(zoom\) && \{ zoom \}\)/, 'pin zoom changes cross the live map bridge');

const call = apiCaller(() => base);

try {
  const columns = table => db.prepare(`PRAGMA table_info(${table})`).all().map(r => r.name);
  assert.ok(['heading', 'accuracy'].every(c => columns('driver_locations').includes(c)), 'legacy driver_locations upgraded');
  assert.ok(['dropoff_lat', 'dropoff_lng'].every(c => columns('orders').includes(c)));

  const admin = await call('/auth/register', { body: { phone: '0599700001', name: 'Admin', password: 'secret1' } });
  await promote('0599700001');
  admin.token = (await call('/auth/login', { body: { phone: '0599700001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599700002', name: 'Lina', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599700003', name: 'Sami', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599700002', detail: 'Box' };
  const book = extra => call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), ...extra } });

  // AC5: malformed points are refused, absent ones are fine.
  for (const bad of [{ latitude: 91, longitude: 35 }, { latitude: '32', longitude: 35 }, { latitude: 32 }, 'nablus'])
    await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), dropoffPoint: bad }, expect: 400 });
  // A pin must sit within its city's service bound: 0,0 or another city's centre is refused, for the price and the order.
  for (const pickupPoint of [{ latitude: 0, longitude: 0 }, { latitude: 32.2211, longitude: 35.2544 }]) {
    assert.equal((await call('/price', { token: customer.token, body: { ...input, pickupPoint }, expect: 400 })).error, 'outside_area');
    assert.equal((await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input), pickupPoint }, expect: 400 })).error, 'outside_area');
  }
  assert.equal((await book({ pickupPoint: { latitude: 31.9107, longitude: 35.2164 } })).pickupCity, 'ramallah'); // Al-Bireh's centre, 1.5 km away
  await call('/price', { token: customer.token, body: { ...input, pickupPoint: { latitude: 31.9038, longitude: 35.0234 } } }); // ~17 km out: inside the 20 km bound, outside the old 15
  const plain = await book({});
  assert.equal(plain.dropoffPoint, null);
  await call(`/orders/${plain.id}/cancel`, { token: customer.token, body: {} });

  // AC2: both points stored and returned to the customer.
  const order = await book({ pickupPoint: { latitude: 31.9041, longitude: 35.2042 }, dropoffPoint: { latitude: 32.2215, longitude: 35.2601 } });
  assert.deepEqual(order.dropoffPoint, { latitude: 32.2215, longitude: 35.2601 });
  // Unassigned drivers browsing jobs see cities only, like pickupPoint.
  const job = (await call('/jobs', { token: driver.token })).find(j => j.id === order.id);
  assert.equal(job.dropoffPoint, null);
  await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  assert.deepEqual((await call(`/orders/${order.id}`, { token: driver.token })).dropoffPoint, order.dropoffPoint);
  // A fix captured 14 s before the accept is inside the grace window and must be stored; the
  // inline SQLite guard used to require assigned_at <= fixAt and silently dropped it.
  const assignedAt = Number(db.prepare('SELECT assigned_at FROM orders WHERE id = ?').get(order.id).assigned_at);
  const grace = await call('/location', { token: driver.token, body: { latitude: 31.95, longitude: 35.21, accuracy: 5, age: Date.now() - assignedAt + 14_000 } });
  assert.equal(grace.accepted, true, 'a fix 14 s before assignment is accepted');

  // Heading/accuracy: optional, validated, -1 means unknown.
  for (const bad of [{ heading: 361 }, { heading: 'n' }, { accuracy: -2 }, { accuracy: 9000 }])
    await call('/location', { token: driver.token, body: { latitude: 31.95, longitude: 35.21, ...bad }, expect: 400 });
  await call('/location', { token: driver.token, body: { latitude: 31.95, longitude: 35.21, heading: -1 } });
  let seen = (await call(`/orders/${order.id}`, { token: customer.token })).driverLocation;
  assert.equal(seen.heading, null);
  await call('/location', { token: driver.token, body: { latitude: 31.96, longitude: 35.22, heading: 12.5, accuracy: 8 } });
  seen = (await call(`/orders/${order.id}`, { token: customer.token })).driverLocation;
  assert.equal(seen.heading, 12.5);
  assert.equal(seen.accuracy, 8);
  // -1 accuracy means unknown; 0,0 and negative ages are refused; a fix over a minute old is ignored (still 2xx, so a
  // background task keeps running); an older fix uploaded late never wins.
  for (const bad of [{ latitude: 0, longitude: 0 }, { age: -1 }])
    await call('/location', { token: driver.token, body: { latitude: 31.95, longitude: 35.21, ...bad }, expect: 400 });
  assert.equal((await call('/location', { token: driver.token, body: { latitude: 31.95, longitude: 35.21, age: 60_001 } })).accepted, false);
  await call('/location', { token: driver.token, body: { latitude: 31.9601, longitude: 35.2201, accuracy: -1, age: 0 } });
  await call('/location', { token: driver.token, body: { latitude: 31.5, longitude: 35.5, age: 30_000 } });
  seen = (await call(`/orders/${order.id}`, { token: customer.token })).driverLocation;
  assert.deepEqual([seen.latitude, seen.accuracy], [31.9601, null]);
  // GPS outlier: a 5 km jump in a moment from a fix no more precise is ignored; a more precise one wins.
  assert.equal((await call('/location', { token: driver.token, body: { latitude: 32.0051, longitude: 35.2201, accuracy: 60 } })).accepted, false);
  assert.equal((await call('/location', { token: driver.token, body: { latitude: 32.0051, longitude: 35.2201, accuracy: 10 } })).accepted, true);
  await call('/location', { token: driver.token, body: { latitude: 31.9601, longitude: 35.2201, accuracy: 5, age: 0 } });
  assert.equal((await call(`/orders/${order.id}`, { token: customer.token })).driverLocation.latitude, 31.9601);
  seen = (await call(`/orders/${order.id}`, { token: customer.token })).driverLocation;

  // Live long-poll: a fix newer than `since` answers at once; otherwise the request holds until the driver's next
  // stored fix (a late, older upload does not wake it), and shutdown releases held requests instead of waiting.
  const live = `/orders/${order.id}/live`;
  const stranger = await call('/auth/register', { body: { phone: '0599700009', name: 'Omar', password: 'secret1' } });
  await call(live, { token: stranger.token, expect: 404 });
  assert.equal((await call(`${live}?since=0`, { token: customer.token })).driverLocation.updatedAt, seen.updatedAt);
  const pending = (since, ms = 300) => Promise.race([call(`${live}?since=${since}`, { token: customer.token }),
    new Promise(resolve => setTimeout(() => resolve('held'), ms))]);
  const held = call(`${live}?since=${seen.updatedAt}`, { token: customer.token });
  // If a later assertion fails, shutdown can close this request before it is awaited.
  // Mark its rejection handled now while still awaiting the original promise below.
  void held.catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 100));
  await call('/location', { token: driver.token, body: { latitude: 31.4, longitude: 35.4, age: 50_000 } }); // older: ignored
  assert.equal(await pending(seen.updatedAt), 'held');
  let at = Date.now();
  await call('/location', { token: driver.token, body: { latitude: 31.9602, longitude: 35.2202, accuracy: 5 } });
  const woke = (await held).driverLocation;
  assert.ok(Date.now() - at < 1_000, 'a new fix answers the held request within network latency');
  assert.equal(woke.latitude, 31.9602);

  // A live request authorized before logout cannot receive a new exact fix after its session is revoked.
  const revoked = call(`${live}?since=${woke.updatedAt}`, { token: customer.token, expect: 401 });
  await new Promise(resolve => setTimeout(resolve, 100));
  await call('/auth/logout', { token: customer.token, body: {} });
  await call(`/orders/${order.id}`, { token: customer.token, expect: 401 });
  await call('/location', { token: driver.token, body: { latitude: 31.9602, longitude: 35.2202, accuracy: 5 } });
  assert.equal((await revoked).error, 'unauthorized', 'held live request rechecks session authority before returning coordinates');
  customer.token = (await call('/auth/login', { body: { phone: '0599700002', password: 'secret1' } })).token;

  // Without OSRM_URL the road route is unavailable and clients keep straight lines (SPEC-routing-eta.md).
  await call('/route?from=31.9,35.2&to=32.2,35.26', { token: customer.token, expect: 503 });

  // The yardstick for the next fix is the last *plausible* fix: a wild fix that won on accuracy may be shown, but it
  // must not freeze the marker kilometres away when the real driver comes back.
  const driver2 = await call('/auth/register', { body: { phone: '0599700010', name: 'Nabil', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver2.user.id}/approve`, { token: admin.token, body: {} });
  const order2 = await book({});
  await call(`/jobs/${order2.id}/accept`, { token: driver2.token, body: {} });
  const here = { latitude: 31.9801, longitude: 35.2301, accuracy: 30 };
  assert.equal((await call('/location', { token: driver2.token, body: here })).accepted, true);
  assert.equal((await call('/location', { token: driver2.token, body: { latitude: 32.03, longitude: 35.2301, accuracy: 3 } })).accepted, true,
    'a more precise fix wins within a town');
  assert.deepEqual(await call('/location', { token: driver2.token, body: { latitude: 32.9, longitude: 35.9, accuracy: 3 } }),
    { ok: true, accepted: false, reason: 'outside_area' }, 'a place far outside the service area is never stored, however precise');
  assert.equal((await call('/location', { token: driver2.token, body: { ...here, accuracy: 60 } })).accepted, true,
    'the next real fix is measured against the plausible one, not the wild one');
  const back = (await call(`/orders/${order2.id}`, { token: customer.token })).driverLocation;
  assert.equal(Math.round(back.latitude * 1000), 31980, 'the marker is back where the driver is');

  // The live answer names the driver it belongs to: a fix from another car is never returned, so a reassignment
  // cannot show the previous driver's position under the new driver's name.
  const mine = (await call(`${live}?since=0&driver=${driver.user.id}`, { token: customer.token }));
  assert.equal(mine.driverKey, String(driver.user.id));
  assert.ok(mine.driverLocation);
  const other = (await call(`${live}?since=0&driver=999999`, { token: customer.token }));
  assert.equal(other.driverLocation, null, 'a fix for another driver is not sent');
  assert.equal(other.driverChanged, true);

  // A reassignment while a request is held: the new driver's position never reaches the watcher that asked
  // for the old one, and the watcher is woken instead of sleeping out its hold.
  const driver3 = await call('/auth/register', { body: { phone: '0599700011', name: 'Ameer', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${driver3.user.id}/approve`, { token: admin.token, body: {} });
  const swapOrder = await book({});
  await call(`/jobs/${swapOrder.id}/accept`, { token: driver2.token, body: {} });
  await call('/location', { token: driver2.token, body: { latitude: 31.9802, longitude: 35.2302, accuracy: 10 } });
  const current = (await call(`/orders/${swapOrder.id}`, { token: customer.token })).driverLocation;
  const heldSwap = call(`/orders/${swapOrder.id}/live?since=${current.updatedAt}&driver=${driver2.user.id}`, { token: customer.token });
  void heldSwap.catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 100));
  await call(`/orders/${swapOrder.id}/release`, { token: driver2.token, body: {} });
  const unassigned = await call(`/orders/${swapOrder.id}/live?driver=${driver2.user.id}`, { token: customer.token });
  assert.equal(unassigned.driverChanged, true, 'a released driver is cleared even before the next assignment');
  assert.equal(unassigned.driverKey, null);
  await call(`/jobs/${swapOrder.id}/accept`, { token: driver3.token, body: {} });
  await call('/location', { token: driver3.token, body: { latitude: 31.5, longitude: 35.5, accuracy: 10 } });
  const swapped = await heldSwap;
  assert.equal(swapped.driverLocation, null, 'the new driver position never reaches the old watcher');
  assert.equal(swapped.driverChanged, true);
  assert.equal(swapped.driverKey, String(driver3.user.id));

  // Pure helpers used by the map.
  assert.equal(Math.round(bearing({ latitude: 31.9, longitude: 35.2 }, { latitude: 32.9, longitude: 35.2 })), 0);
  assert.equal(Math.round(bearing({ latitude: 31.9, longitude: 35.2 }, { latitude: 31.9, longitude: 35.3 })), 90);
  assert.deepEqual(ease({ latitude: 0, longitude: 0 }, { latitude: 10, longitude: 20 }, 0.5), { latitude: 5, longitude: 10 });
  assert.deepEqual(ease({ latitude: 0, longitude: 0 }, { latitude: 10, longitude: 20 }, 2), { latitude: 10, longitude: 20 });
  assert.deepEqual(toLngLat({ latitude: 32, longitude: 35 }), [35, 32]);
  assert.deepEqual(fromLngLat([35, 32]), { latitude: 32, longitude: 35 });
  const privateEta = { serverTime: 100, eta: { serverTime: 100, validity: { expiresAt: 130 } }, line: [] };
  const remaining = (expiresAt, clock, at) => expiresAt - at + clock.serverTime - 100;
  assert.equal(validPrivateApproach(privateEta, 29_999, 100, remaining), privateEta, 'fresh fix and ETA are shown');
  assert.equal(validPrivateApproach(privateEta, 30_000, 100, remaining), undefined, 'the 30 second boundary drops ETA');
  assert.equal(validPrivateApproach(privateEta, -1, 100, remaining), undefined, 'negative fix age input is rejected');
  assert.equal(validPrivateApproach(privateEta, NaN, 100, remaining), undefined, 'unknown fix age is rejected');
  assert.equal(validPrivateApproach({ ...privateEta, eta: { ...privateEta.eta, validity: { expiresAt: 0 } } }, 1, 100, remaining), undefined, 'expired ETA is rejected');
  // WeakMap server-time anchor test: validPrivateApproach must pass the original eta envelope (by identity) to deadlineSeconds.
  const anchoredEta = { serverTime: 100_000, validity: { expiresAt: 130_000 } };
  noteResponseClock(anchoredEta, 500, 1_000);
  const anchoredApproach = { eta: anchoredEta, line: [] };
  assert.equal(
    validPrivateApproach(anchoredApproach, 1_000, 0, (expiresAt, clock, wall) => deadlineSeconds(expiresAt, clock, wall, 1_500)),
    anchoredApproach,
    'anchored ETA stays valid using monotonic server-time anchor even when wall clock is skewed',
  );
  assert.equal(
    validPrivateApproach(anchoredApproach, 1_000, 0, (expiresAt, clock, wall) => deadlineSeconds(expiresAt, clock, wall, 31_000)),
    undefined,
    'anchored ETA expires on monotonic elapsed time even when phone wall clock lags behind',
  );
  const legacyApproach = { serverTime: 0, line: [] };
  assert.equal(validPrivateApproach(legacyApproach, 29_999, 100, remaining), legacyApproach, 'legacy route remains available while fix is fresh');
  assert.equal(validPrivateApproach(legacyApproach, 30_000, 100, remaining), undefined, 'legacy route also expires with its fix');
  assert.deepEqual(fitBounds([{ latitude: 32, longitude: 35 }, { latitude: 31, longitude: 35.5 }]), [[35, 31], [35.5, 32]]);
  // A single point still produces a usable box instead of a zero-size one.
  const [[w, s], [e, n]] = fitBounds([{ latitude: 32, longitude: 35 }]);
  assert.ok(e - w > 0.005 && n - s > 0.005);
  // Exercise MapLibre itself, including null and type handling for missing tags.
  const evaluateLabel = (expression, properties) => {
    const parsed = createExpression(expression, 'layers.place.layout.text-field', { type: 'string', default: '' });
    assert.equal(parsed.result, 'success');
    return parsed.value.evaluate({}, { properties });
  };
  const arabicCases = [
    [{ name: 'شارع 60' }, 'شارع 60'], [{ name: 'مطعم KFC' }, 'مطعم KFC'],
    [{ 'name:ar': 'حوارة', name: 'Huwara' }, 'حوارة'], [{ name: 'RESHIT' }, ''],
    [{ name: 'OZ TSION' }, ''], [{ name: 'עוז ציון' }, ''], [{ name: 'גג' }, ''],
    [{ name: 'حوارة חווארה' }, ''], [{ name: '60' }, ''], [{}, ''],
    [{ name: 'رام الله;Ramallah' }, 'رام الله'],
    [{ name: 'البيرة ; Al-Bireh' }, 'البيرة'],
    [{ 'name:ar': 'نابلس ; Nablus' }, 'نابلس'],
    [{ 'name:ar': null, name: 'رام الله' }, 'رام الله'],
  ];
  const englishCases = [
    [{}, ''],
    [{ name: 'Ramallah;رام الله' }, 'Ramallah'],
    [{ name: 'Al-Bireh ; البيرة' }, 'Al-Bireh'],
    [{ 'name:en': 'Ramallah;Al-Bireh' }, 'Ramallah'],
    [{ 'name:latin': 'Bireh ; Al-Bireh' }, 'Bireh'],
    [{ name: 'עוז ציון' }, ''],
    [{ name: 'رام الله' }, 'رام الله'],
    [{ 'name:en': 'Nablus', name: 'نابلس' }, 'Nablus'],
    [{ 'name:en': null, 'name:latin': 'Bireh ; Al-Bireh', name: 'البيرة' }, 'Bireh'],
    [{ 'name:en': null, 'name:latin': null, name: 'Ramallah' }, 'Ramallah'],
  ];
  const html = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
  const expectedArabicLetters = [...Array.from({ length: 26 }, (_, i) => String.fromCharCode(0x621 + i)), ...Array.from({ length: 10 }, (_, i) => String.fromCharCode(0x641 + i))];
  assert.equal(expectedArabicLetters.length, 36);
  assert.equal([...new Set(expectedArabicLetters)].length, 36);
  assert.ok(expectedArabicLetters.every(letter => JSON.stringify(labelField('ar')).includes(letter)), 'src labelField has every Arabic letter');
  const compiledDayAr = compileStyle(liberty, 'day', 'ar', '/tiles/west-bank-ci.pmtiles');
  const arabic = compiledDayAr.layers.find(layer => layer.id === 'highway-name-major').layout['text-field'];
  assert.ok(expectedArabicLetters.every(letter => JSON.stringify(arabic).includes(letter)), 'compiled street names recognize every Arabic letter');
  const arabicRegex = /const ARABIC = \/([^/]+)\//.exec(html)?.[1];
  assert.equal(arabicRegex, '[\\u0621-\\u063A\\u0641-\\u064A]');
  const arabicPattern = new RegExp(arabicRegex);
  for (let codePoint = 0x0600; codePoint <= 0x06ff; codePoint++) {
    const letter = String.fromCodePoint(codePoint);
    assert.equal(arabicPattern.test(letter), expectedArabicLetters.includes(letter), `Arabic regex parity at U+${codePoint.toString(16).padStart(4, '0')}`);
  }
  const arExpression = labelField('ar');
  for (const [properties, expected] of arabicCases) assert.equal(evaluateLabel(arExpression, properties), expected, `Arabic label for ${JSON.stringify(properties)}`);
  const enExpression = labelField('en');
  for (const [properties, expected] of englishCases) assert.equal(evaluateLabel(enExpression, properties), expected, `English label for ${JSON.stringify(properties)}`);
  assert.equal(evaluateLabel(enExpression, { name: 'גג' }), '');
  assert.equal(evaluateLabel(enExpression, { name: 'Ramallah' }), 'Ramallah');
  assert.deepEqual(etaRange(10), [10, 15]);
  // "Less than N minutes" ladder on the upper bound: 0, 1, 2, the 3/5/10 edges, fractions either side, then no bucket at 10 and above.
  assert.deepEqual([0, 1, 2, 2.99, 3, 4, 4.99, 5, 9, 9.99, 10, 11, 1e9].map(m => etaBucket(m)), [3, 3, 3, 3, 5, 5, 5, 10, 10, 10, null, null, null]);
  // Missing, negative and non-finite input gets no bucket.
  assert.equal(etaBucket(undefined), null); assert.equal(etaBucket(null), null); assert.equal(etaBucket(NaN), null);
  assert.equal(etaBucket(Infinity), null); assert.equal(etaBucket(-1), null); assert.equal(etaBucket(-0.5), null);
  // Arrival is at most a minute away and never during a checkpoint delay: the one rule the chip and EtaLine share.
  assert.deepEqual([[0, false], [1, false], [1, true], [2, false], [0, true]].map(([m, slow]) => arrivingNow(m, slow)), [true, true, false, false, false]);
  assert.equal(kmLabel(0.84), '0.8'); assert.equal(kmLabel(9.96), '10'); assert.equal(kmLabel(12.6), '13');
  // Live marker: glides for the fix gap (continuous motion), catches up quickly after a long gap, turns the short way.
  assert.equal(glideMs(3_000), 3_000); assert.equal(glideMs(200), 600); assert.equal(glideMs(30_000), 1_200); assert.equal(glideMs(0), 1_200);
  assert.equal(turn(350, 10, 0.5), 0); assert.equal(turn(10, 350, 0.5), 0); assert.equal(turn(90, 180, 1), 180); assert.equal(turn(90, 180, 0), 90);
  // Interruptible glide (iOS drops a native glide request mid-flight; this never does): A→B, C lands halfway on a turn.
  const A = { latitude: 32, longitude: 35, rotation: 90 }, B = { latitude: 32, longitude: 35.01 }, C = { latitude: 32.01, longitude: 35.01 };
  const g = glider(A); g.fix(A, 1_000); g.fix(B, 4_000);
  const mid = g.frame(5_500).now; // 1500 of a 3000 ms glide: fractional seconds count
  assert.ok(Math.abs(mid.longitude - 35.005) < 1e-9 && mid.latitude === 32, 'halfway A→B at half the gap');
  g.fix(C, 5_500);
  assert.deepEqual(g.frame(5_500).now, mid, 'the new glide starts where the marker is drawn, not at A or B');
  let last = mid, worst = 0;
  for (let t = 5_516; t <= 7_100; t += 16) { const { now } = g.frame(t); worst = Math.max(worst, Math.hypot(now.latitude - last.latitude, now.longitude - last.longitude)); last = now; }
  const steady = Math.hypot(C.latitude - mid.latitude, C.longitude - mid.longitude) * 16 / 1_500; // 1500 ms: the C−B gap
  assert.ok(worst <= steady * 1.01, 'constant speed, no frame jumps'); assert.deepEqual([last.latitude, last.longitude], [C.latitude, C.longitude]);
  assert.equal(g.frame(7_100).done, true); assert.equal(glider(A).frame(0).done, true);
  const far = glider(A); far.fix(A, 1_000); far.fix({ latitude: 32.2, longitude: 35.2 }, 4_000);
  assert.deepEqual([far.frame(4_000).now.latitude, far.frame(4_000).now.longitude], [32.2, 35.2], 'a km-scale jump (new driver) snaps, never glides across the city');
  const still = glider(A); still.fix(A, 1_000, true); still.fix({ ...C, heading: 0 }, 4_000, true);
  assert.deepEqual(still.frame(4_000), { now: { ...C, rotation: 0 }, done: true }, 'reduced motion lands at once');
  // Only the marker can leave the road. The remaining line stays on provider geometry.
  const way = [[35.2, 32], [35.21, 32], [35.22, 32], [35.23, 32]];
  assert.deepEqual(onRoad({ latitude: 32.00018, longitude: 35.215 }, way), { latitude: 32, longitude: 35.215 }, '~20 m north snaps onto the straight street');
  assert.deepEqual(onRoad({ latitude: 32.0005, longitude: 35.215 }, way), { latitude: 32.0005, longitude: 35.215 }, '~55 m off-route wrong turn keeps the raw fix');
  assert.deepEqual(onRoad({ latitude: 32.0001, longitude: 35.2 }, [[35.2, 32]]), { latitude: 32, longitude: 35.2 }, 'single-point line within 40 m snaps');
  assert.deepEqual(onRoad({ latitude: 32.001, longitude: 35.2 }, [[35.2, 32]]), { latitude: 32.001, longitude: 35.2 }, 'single-point line beyond 40 m keeps raw');
  assert.deepEqual(onRoad({ latitude: 32.00018, longitude: 35.215 }, null), { latitude: 32.00018, longitude: 35.215 });
  assert.deepEqual(fromDriver(way, { latitude: 32.0001, longitude: 35.215 }), [[35.215, 32], [35.22, 32], [35.23, 32]]);
  assert.deepEqual(fromDriver(way, { latitude: 32.0005, longitude: 35.215 }), [[35.215, 32], [35.22, 32], [35.23, 32]], 'a wrong turn never draws a cross-country connector');
  assert.deepEqual(fromDriver(way, { latitude: 32, longitude: 35.199 }), way, 'before the start the whole verified road remains');
  for (const end of [{ latitude: 32, longitude: 35.23 }, { latitude: 32.0001, longitude: 35.2301 }])
    assert.ok(fromDriver(way, end).length >= 2, 'at or past the destination the approach stays a two-point LineString');
  // Approach ETA: fresh wins; the kept one only for the same stop; a failed refresh shows none, even with cached data.
  const kept = { stop: 'o1:32,35', route: 'kept' };
  assert.equal(shownApproach('fresh', false, kept, 'o1:32,35'), 'fresh');
  assert.equal(shownApproach(undefined, false, kept, 'o1:32,35'), 'kept');
  assert.equal(shownApproach(undefined, false, kept, 'o1:31,35'), undefined);
  assert.equal(shownApproach('stale', true, kept, 'o1:32,35'), undefined);
// Checkpoint-on-route test (SPEC-checkpoint-routing.md): a west-east segment along latitude 32.
const seg = [[35.20, 32.0], [35.22, 32.0]];
assert.ok(nearLine({ latitude: 32.001, longitude: 35.21 }, seg, 150), '~110 m north of the middle');
assert.ok(!nearLine({ latitude: 32.002, longitude: 35.21 }, seg, 150), '~220 m north');
assert.ok(!nearLine({ latitude: 32.0, longitude: 35.2225 }, seg, 150), '~236 m past the end (clamped to the end point)');
assert.ok(nearLine({ latitude: 32.0, longitude: 35.2214 }, [[35.2214, 32.0]], 10), 'single-point line');
assert.ok(nearLine({ latitude: 32.0005, longitude: 35.2 }, [[35.2, 32.0], [35.2, 32.0], [35.2, 32.01]], 100), 'repeated point then a segment');
// Out-and-back detours (via point on a dead end) are rejected; a straight drive or a short U-turn is not.
assert.ok(!backtracks([[35.2, 32.0], [35.21, 32.0], [35.22, 32.0]]), 'straight ~1.9 km');
assert.ok(backtracks([[35.2, 32.0], [35.21, 32.0], [35.22, 32.0], [35.21, 32.0], [35.23, 32.01]]), '~950 m out and back');
assert.ok(!backtracks([[35.2, 32.0], [35.201, 32.0], [35.2, 32.0001], [35.19, 32.0]]), '~190 m loop: a U-turn, not a spur');
assert.ok(!backtracks([[35.2, 32.0], [35.2, 32.0]]), 'too short to judge');
  assert.equal(roadPath({ latitude: 31.90381, longitude: 35.20341 }, { latitude: 32.2211, longitude: 35.2544 }), '/route?from=31.904,35.203&to=32.22110,35.25440');
  const local = labelField('en')[5];
  assert.equal(local[0], 'let');
  assert.equal(local[1], 'n');
  assert.equal(local[2][0], 'let');
  assert.equal(local[2][1], 's');
  assert.deepEqual(local[2][2], ['to-string', ['get', 'name']], 'missing name must coerce to string before index-of');
  assert.ok(JSON.stringify(local).includes('"index-of","ו"') && JSON.stringify(local).includes('"index-of","י"'));

  // T06: renderer capability and route provenance (tasks/maps-contract.md).
  // Each platform selects the renderer family actually baked into its binary; an unknown platform still
  // gets the safe baseline, never a renderer that may be absent from the build.
  assert.equal(selectRenderer('ios'), 'apple');
  assert.equal(selectRenderer('android'), 'maplibre');
  assert.equal(selectRenderer('web'), 'maplibre');
  assert.equal(selectRenderer('windows'), 'maplibre', 'an unknown platform chooses the safe baseline');
  assert.equal(selectRenderer(''), 'maplibre');
  // T10: a Google family is selectable only when the build actually baked it in for that platform.
  assert.equal(selectRenderer('android', { android: true }, 'google'), 'google');
  assert.equal(selectRenderer('android', { android: false }, 'google'), 'maplibre', 'a kill switch cannot enable a renderer absent from the binary');
  assert.equal(selectRenderer('android', undefined, 'google'), 'maplibre');
  assert.equal(selectRenderer('ios', { ios: true }, 'google'), 'google');
  assert.equal(selectRenderer('ios', { android: true }, 'google'), 'apple', 'another platform capability does not select Google');
  assert.equal(selectRenderer('web', { web: true }, 'google'), 'google');
  assert.equal(selectRenderer('unsupported-platform', { web: true }, 'google'), 'maplibre', 'web capability cannot enable Google on an unknown platform');
  const configured = { initialMapProvider: 'google', fallbackMapProviders: ['baseline'], missingProviderDefault: 'baseline' };
  assert.deepEqual(resolveMapProvider('android', { android: true }, { configuration: configured }),
    { provider: 'google', renderer: 'google', didFallback: false, error: null });
  assert.deepEqual(resolveMapProvider('android', {}, { configuration: configured }),
    { provider: 'baseline', renderer: 'maplibre', didFallback: true, error: 'map_provider_unavailable' });
  assert.deepEqual(resolveMapProvider('ios', { ios: true }, { configuration: configured, failed: ['google'] }),
    { provider: 'baseline', renderer: 'apple', didFallback: true, error: 'map_provider_unavailable' });
  assert.deepEqual(resolveMapProvider('web', {}, { configuration: { ...configured, initialMapProvider: 'invented' } }),
    { provider: 'baseline', renderer: 'maplibre', didFallback: true, error: 'map_provider_unknown' });
  assert.equal(resolveMapProvider('web', {}, { configuration: { ...configured, fallbackMapProviders: [] } }).renderer, null,
    'an explicit empty fallback set returns unavailable instead of inventing an allowed renderer');
  assert.equal(resolveMapProvider('web', { web: true }, { configuration: { ...configured, initialMapProvider: 'baseline' }, preference: 'google' }).renderer, 'google');
  assert.equal(resolveMapProvider('web', {}, { configuration: { ...configured, fallbackMapProviders: ['unknown', 'google'] } }).renderer, null);
  assert.equal(resolveMapProvider('web', {}, { configuration: null }).renderer, 'maplibre');
  assert.equal(selectRenderer('android', { android: true }, 'baseline'), 'maplibre');
  assert.equal(selectRenderer('android', { android: true }), 'maplibre', 'no preference keeps the baseline');
  // Baseline OSRM geometry renders everywhere; Google content only on a Google renderer; unknown provenance nowhere.
  for (const renderer of ['maplibre', 'apple', 'google']) assert.equal(canShowOnRenderer('osrm', renderer), true);
  assert.equal(canShowOnRenderer('google', 'google'), true);
  assert.equal(canShowOnRenderer('google', 'maplibre'), false, 'Google content cannot reach a MapLibre overlay');
  assert.equal(canShowOnRenderer('google', 'apple'), false, 'Google content cannot reach an Apple overlay');
  assert.equal(canShowOnRenderer('future-provider', 'google'), false, 'unknown provenance fails closed');
  // Provenance normalization: absent names baseline (legacy responses), Google proxy metadata maps to 'google'.
  assert.equal(routeProvider(undefined), 'osrm');
  assert.equal(routeProvider(null), 'osrm');
  assert.equal(routeProvider('osrm'), 'osrm');
  assert.equal(routeProvider('google-routes'), 'google');
  assert.deepEqual(routeProvider({ provider: 'google-routes' }), 'google');
  assert.equal(routeProvider(7), 'unknown');
  assert.equal(routeProvider({}), 'unknown');
  // A kept route/ETA is bound to order, driver, stop and provider: any change drops it.
  const target = { latitude: 32, longitude: 35 };
  const key = order => approachKey(order, target, 'osrm');
  assert.equal(key({ id: 7, driverId: 3 }), key({ id: 7, driverId: 3 }));
  assert.notEqual(key({ id: 7, driverId: 3 }), key({ id: 7, driverId: 4 }), 'a driver change drops the kept ETA');
  assert.notEqual(key({ id: 7, driverId: 3 }), key({ id: 8, driverId: 3 }), 'an order change drops the kept ETA');
  assert.notEqual(key({ id: 7, driverId: 3 }), approachKey({ id: 7, driverId: 3 }, { latitude: 32, longitude: 35.001 }, 'osrm'), 'a stop change drops the kept ETA');
  assert.notEqual(key({ id: 7, driverId: 3 }), approachKey({ id: 7, driverId: 3 }, target, 'google'), 'a provider change drops the kept ETA');
  assert.equal(approachKey({ id: 7, driverId: null }, target, 'osrm'), approachKey({ id: 7 }, target, 'osrm'), 'no driver means no driver, however it is spelled');
  // T14: tracking's approach bills as a first shown preview, then only for a significant foreground movement;
  // the client threshold mirrors the server's policy constant (kept in step by this source read).
  assert.equal(googleApproachPath({ latitude: 31.9, longitude: 35.2 }, { latitude: 32.2, longitude: 35.26 }, 0),
    '/route/google?from=31.90000,35.20000&to=32.20000,35.26000&trigger=preview&shown=1');
  assert.equal(googleApproachPath({ latitude: 31.9, longitude: 35.2 }, { latitude: 32.2, longitude: 35.26 }, 312.4),
    '/route/google?from=31.90000,35.20000&to=32.20000,35.26000&trigger=movement&foreground=1&metres=312');
  const serverRouting = readFileSync(new URL('../server/domain/google-routing.ts', import.meta.url), 'utf8');
  assert.match(serverRouting, /SIGNIFICANT_MOVEMENT_METRES = 250;/);
  assert.match(readFileSync(new URL('../src/map-provider.ts', import.meta.url), 'utf8'), /SIGNIFICANT_MOVEMENT_METRES = 250;/);
  const bookSource = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8');
  assert.ok(!bookSource.includes('/route/google'), 'the booking map is the baseline renderer: it never bills a Google preview');
  assert.ok(bookSource.includes('canShowOnRenderer'), 'the booking preview is provenance-guarded like every other line');
  // T14/T15: the road hook gates billable approach calls on foreground and movement, and the anonymous
  // tracking page forces the free baseline regardless of a Google-capable build.
  assert.ok(SIGNIFICANT_MOVEMENT_METRES === 250, 'the client keeps the server movement threshold');
  const trackSource = readFileSync(new URL('../src/app/track/[token].tsx', import.meta.url), 'utf8');
  assert.ok(trackSource.includes('<RouteMap forceBaseline'), 'public tracking draws the free baseline only');
  // The hook that fetches routes must pass provenance through the renderer guard (same style as the vendoring asserts).
  const roadSource = readFileSync(new URL('../src/road.tsx', import.meta.url), 'utf8');
  assert.ok(roadSource.includes('canShowOnRenderer'), 'useRoad must guard route lines by renderer capability');
  assert.ok(roadSource.includes('routeProvider'), 'useRoad must read provenance off the route data');
  assert.ok(roadSource.includes('approachKey'), 'useRoad must bind kept route state to order, driver, stop and provider');
  assert.ok(roadSource.includes('useApi<RoadRoute>(paidUrl, undefined, { refetchOnFocus: false })'), 'a Google approach is never polled and never re-bills on refocus');
  assert.ok(roadSource.includes('googleApproachPath(billed.fix'), 'the paid URL is built from the last billed fix, so stationary fixes cannot refetch');
  assert.ok(roadSource.includes('roadPath(steered.fix, target, 5'), 'a navigating driver gets a route from their own fix, not a 110 m grid cell, refreshed on movement');
  assert.ok(!readFileSync(new URL('../src/map-sheet.tsx', import.meta.url), 'utf8').includes('enabled={open}'), 'a closed sheet can hold a field, such as the handover code: the keyboard must lift it too');
  { const sheet = readFileSync(new URL('../src/map-sheet.tsx', import.meta.url), 'utf8');
    assert.ok(sheet.includes('!footer && !open &&') && /(?:16|space\[4\]) \+ \(footer \? 0 : padBottom\)/.test(sheet), 'open, the navigation-bar inset ends the content instead of leaving a band mid-sheet (A53)'); }
  { // A refused cancel changed nothing on screen: the error sat in the body of a closed sheet (A53).
    const screen = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
    const header = screen.slice(screen.indexOf('<MapSheet open={sheetShown}'), screen.indexOf('footer={focusedPanel ? undefined : accept && dockAccept ?'));
    assert.ok(header.includes('{codeSoon && <View>{codes}</View>}') && screen.includes('const codeSoon = codeAtDoor && (!etaLeads || !eta || eta[1] <= 10);') && screen.includes('{codeAtDoor && !codeSoon && <Plate>') && header.includes('<OrderCode digits={boardingPin}'), 'the handover and boarding codes stay visible in a closed sheet when needed');
    const code = screen.slice(screen.indexOf('function OrderCode'), screen.indexOf('const useStyles', screen.indexOf('function OrderCode')));
    assert.ok(code.includes('<CodeCells code={digits}') && code.indexOf('<CodeCells code={digits}') < code.indexOf('{hint}</Txt>'), 'the digits precede long instructions');
    assert.ok(screen.includes('footer={focusedPanel ? undefined : accept && dockAccept ? <BoundedFooter>{accept}</BoundedFooter>') &&
      screen.includes('const body = <>\n    {!dockAccept && !focusedPanel && accept}') && screen.includes("const sheetShown = sheetOpen ?? (isDriver && order.status === 'searching' && shortUpright"),
      'a captain sees the money and Accept: docked, or leading a sheet that opens itself on a short upright window');
    assert.ok(screen.includes("const cashLabel = order.shop && order.shop.state !== 'ready' ?"), 'a shop total that can still change reads as an estimate');
    assert.ok(screen.includes('const shortUpright = !side && windowHeight < 640;') && screen.includes('{!accept && <Txt variant="micro"'),
      'a waiting job shows the service next to Accept, leaving room for the map fallback at 200% text');
    assert.ok(screen.includes('<Txt variant="label">{order.service === \'ride\' ? fill(order.shared ? c.jobSharedSeats : c.jobPrivateRide'),
      'and beside Accept it then names the service, with a shared ride and its seats');
    assert.ok(screen.includes('{!codeAtDoor && codes}'), 'and in the body everywhere else');
    // Booking: a refused retry or offline save reads in the header beside the pending card, not after the last field (review 8 Nov).
    { const book = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8');
      const bookHeader = book.slice(book.indexOf('const bookingSummary ='), book.indexOf('if (!ready && (homeDestination || params.again)) return '));
      assert.equal(book.match(/<ErrorText>\{error\}<\/ErrorText>/g)?.length, 2, 'only the map and its shortcut loading screen render the booking error');
      assert.equal(bookHeader.match(/<ErrorText>\{error\}<\/ErrorText>/g)?.length, 1, 'the booking map shows its error once, in the sheet header');
      const shortcutLoading = book.slice(book.indexOf('if (!ready && (homeDestination || params.again)) return '), book.indexOf("return <View pointerEvents={mapHostActive() ? 'box-none' : 'auto'} style={{ flex: 1, backgroundColor: mapHostActive() ? 'transparent' : palette.paper }}>"));
      assert.ok(shortcutLoading.length > 0 && shortcutLoading.length < 4000, 'the shortcut loading screen sits just before the map screen');
      assert.equal(shortcutLoading.match(/<ErrorText>\{error\}<\/ErrorText>/g)?.length, 1, 'shortcut restoration shows its own error before the map mounts');
      assert.ok(book.includes("if (fixMarked.current && !Object.values(next).some(Boolean)) { fixMarked.current = false; setError(''); }") && book.includes('setError(c.fixMarked); fixMarked.current = true;'), 'and the fix-marked banner clears with the last marked field'); }
    // A booked-ahead order is neither finding nor active: its closed sheet showed a bare grip (A53, 8 Nov).
    assert.ok(header.includes('{!focusedPanel && !!booked && <Row') && screen.includes("const booked = order.status === 'searching' && order.scheduledFor && now < order.scheduledFor"), 'a closed sheet still says when a booked-ahead order is due');
    assert.ok(screen.includes('{!live && <Txt variant="h1">{fill(c.scheduledFor, { t: time(later) })}</Txt>}') && screen.includes("order.scheduledFor && (order.status === 'assigned' || order.status === 'at_pickup' || order.status === 'searching' && !booked)"),
      'and the open sheet does not say it twice, including the scheduled dispatch window');
    // The header's copy may carry a condition (a locked or paused ride drops the old "ask for the PIN"), never a second place.
    // Any ErrorText whose expression mentions the action error counts, however it is wrapped.
    const failures = /<ErrorText>\s*\{(?:(?!<\/ErrorText>)[\s\S])*?\bactionError\b(?:(?!<\/ErrorText>)[\s\S])*<\/ErrorText>/g;
    assert.ok(header.match(failures)?.length === 1 && header.includes('c.updatesPaused'), 'over the map, failures sit in the header, always on screen');
    assert.equal(screen.match(failures).length, 2, 'once over the map, once on the plain screen');
    // A part-typed code never starts a command: the recovery path refuses it unsent and the field used to stay locked.
    assert.ok(screen.includes("const codeShort = needsCode && !/^\\d{4}$/.test(code) && (code !== '' || rideAction === 'boarding' || needsParcelPickupCode);") && screen.includes("const advanceDisabled = !!busy || !!order.proofLocked || rideAction === 'locked' || codeShort || doorStep && !doorReady") && screen.includes('disabled={advanceDisabled}'), "a part-typed code waits; an empty one is the server's call");
    assert.ok(screen.includes('reason={advanceReason}') && screen.includes("<SayWhenShown text={advanceShown && advanceDisabled && !advanceLoading && advanceReason === c.codeFourDigits ? c.codeFourDigits : ''} />"), 'only the reason the button shows is announced');
    assert.ok(screen.includes("codeShort ? (code ? c.codeFourDigits : codeLabel)") && screen.includes("(!order.safetyHold || order.status === 'on_hold') && !goodsWithSupport"), 'a short code says four digits; a held order keeps its custody line during a pause');
    // During a pause or lock a refused PIN is still said (A11Y-04), without asking the captain to ask for it again.
    assert.ok(header.includes("(rideStep(order) === 'locked' || order.safetyHold) && actionError === c.err_wrong_boarding_code ? c.rideBoardingPinWrong : actionError"), 'only the request for the PIN is dropped, and only then');
    const book = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8');
    assert.ok(book.includes("approx = s === 'parcel' ? '' : '≈ '"), 'the parcel is a standard price, never an estimate'); }
  // The Android entry must choose the renderer from the baked capability plus the stored mode — never
  // unconditionally — and the Google renderer's readiness must come from loaded tiles, not initialization.
  const androidSource = readFileSync(new URL('../src/route-map.android.tsx', import.meta.url), 'utf8');
  // Every route/pin wrapper resolves through one provider boundary, which reads the baked capability and the stored mode.
  const boundarySource = readFileSync(new URL('../src/map-provider-boundary.tsx', import.meta.url), 'utf8');
  assert.ok(boundarySource.includes('const baked = Constants.expoConfig?.extra?.googleMaps;') && boundarySource.includes('effectiveMapProvider(platform, baked, mode, forceBaseline)') && boundarySource.includes('const forceBaseline = route?.forceBaseline ?? pin?.forceBaseline;'),
    'the provider boundary must resolve the renderer from baked capability and mode');
  assert.equal(androidSource.match(/<MapProviderBoundary platform="android"/g)?.length, 2, 'Android route and pin maps must resolve through the boundary');
  const iosSource = readFileSync(new URL('../src/route-map.native.tsx', import.meta.url), 'utf8');
  assert.equal(iosSource.match(/<MapProviderBoundary platform="ios"/g)?.length, 2, 'iOS route and pin maps must resolve through the boundary');
  assert.ok(iosSource.includes('AppleRouteMap'), 'the Apple baseline stays the iOS default');
  const googleSource = readFileSync(new URL('../src/google-map.native.tsx', import.meta.url), 'utf8');
  assert.ok(googleSource.includes('onMapLoaded'), 'Google readiness waits for loaded tiles');
  assert.ok(!googleSource.includes('onMapReady'), 'map initialization alone is not a readiness signal');
  assert.ok(googleSource.includes('provider={PROVIDER_GOOGLE}'), 'the Google renderer must actually select the Google provider');
  const modeSource = readFileSync(new URL('../src/map-mode.ts', import.meta.url), 'utf8');
  assert.ok(modeSource.includes('cached ?? effectiveRuntime().mapProviders.initialMapProvider'), 'an unreadable preference must use the validated runtime policy, whose default is baseline');
  // T12: the web entry resolves the renderer the same way, and the CSP opens Google origins only for a
  // deployment that configured the restricted browser key — a baseline deployment stays byte-identical.
  const webEntry = readFileSync(new URL('../src/route-map.tsx', import.meta.url), 'utf8');
  assert.equal(webEntry.match(/<MapProviderBoundary platform="web"/g)?.length, 2, 'web route and pin maps must resolve through the boundary');
  // Android: the page labels its own map, so the WebView is not wrapped in an accessible group that would hide Recenter.
  const androidMap = readFileSync(new URL('../src/route-map.android.tsx', import.meta.url), 'utf8'), mapPage = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
  const sceneMap = readFileSync(new URL('../src/scene-map.tsx', import.meta.url), 'utf8');
  assert.ok(!androidMap.includes('accessible={!!label}') && sceneMap.includes('label={`${c.routeOnMap}'), 'the route label travels in the page update');
  assert.ok(sceneMap.includes('fillIn(c.routeFromTo, { from: props.pickupTitle, to: props.dropoffTitle })') && !/[←→]/.test(sceneMap), 'the baseline route is described in words ("A to B"), never a spoken arrow');
  assert.ok(mapPage.includes('#rail { position: absolute; bottom: calc(var(--inset-bottom) + 12px); right: calc(var(--inset-right) + 12px)') && mapPage.includes('.maplibregl-ctrl-bottom-right { right: var(--inset-right)'), 'map controls clear a side sheet, or recenter is unreachable under it');
  const appleSource = readFileSync(new URL('../src/route-map.native.tsx', import.meta.url), 'utf8');
  assert.ok(appleSource.includes('!props.follow && stop') && appleSource.includes('fitBounds([driver, stop])') && appleSource.includes('fitToCoordinates(corners'), 'iOS frames the car with its next stop for anyone not driving');
  assert.ok(mapPage.includes("mapEl.setAttribute('aria-label', update.label)") && mapPage.indexOf('id="recenter"') > mapPage.indexOf('<div id="map"></div>'), 'map.html labels the map; Recenter is outside it');
  // Apple reports no isGesture: a touch (pinch included) must stop the route camera following, like every other renderer.
  assert.ok(readFileSync(new URL('../src/route-map.native.tsx', import.meta.url), 'utf8').includes('onTouchStart={() => setMoved(true)}'), 'an Apple pinch stops follow');
  // Every update ends in fade(), so a driver marker rebuilt while the fix is stale keeps its faded opacity.
  assert.match(mapPage.slice(mapPage.indexOf('window.wind = update'), mapPage.indexOf('function centerPin')), /\n  fade\(\);\r?\n\};/, 'each update refreshes the stale fade');
  assert.ok(webEntry.includes('BaselineRoute') && !webEntry.includes('maplibre-gl'), 'the web app draws map.html, the same page as Android');
  const googleWeb = readFileSync(new URL('../src/google-map.web.tsx', import.meta.url), 'utf8');
  const googleLoader = readFileSync(new URL('../src/google-maps-loader.ts', import.meta.url), 'utf8');
  assert.ok(googleLoader.includes("getElementById('wind-google-maps')"), 'the Maps JS script is guarded against duplicate tags');
  assert.ok(googleWeb.includes('l.remove()'), 'map listeners are removed on unmount');
  assert.ok(googleWeb.includes('setMap(null)'), 'overlays are detached from the map on unmount');
  assert.ok(!googleWeb.includes('GOOGLE_MAPS_SERVER_KEY'), 'the server route key never reaches the web renderer');
  const baselineCsp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
  assert.equal(webCspFor(false), baselineCsp, 'a baseline deployment keeps the exact installed CSP');
  const googleCsp = webCspFor(true);
  assert.match(googleCsp, /script-src 'self' https:\/\/maps\.googleapis\.com/);
  assert.match(googleCsp, /connect-src 'self' https:\/\/maps\.googleapis\.com/);
  assert.match(googleCsp, /img-src [^;]*https:\/\/\*\.googleapis\.com https:\/\/\*\.gstatic\.com/);
  assert.match(googleCsp, /font-src 'self' data: https:\/\/fonts\.gstatic\.com/);
  assert.ok(googleCsp.includes("frame-ancestors 'none'"), 'Google never weakens the framing guard');

  // The web map loads vendored copies of the installed library (versioned folder, immutable caching).
  const { version } = JSON.parse(readFileSync(new URL('../node_modules/maplibre-gl/package.json', import.meta.url), 'utf8'));
  for (const file of ['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css'])
    assert.equal(readFileSync(new URL(`../public/vendor/maplibre-${version}/${file}`, import.meta.url), 'utf8'),
      readFileSync(new URL(`../node_modules/maplibre-gl/dist/${file}`, import.meta.url), 'utf8'), `re-vendor ${file} after upgrading maplibre-gl`);

  // Android map page (SPEC-android-map.md): same vendored library, and its copy of the helpers behaves like map-math.ts.
  const page = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
  assert.equal(page.match(/\/vendor\/maplibre-[\d.]+\//g).filter(p => p !== `/vendor/maplibre-${version}/`).length, 0, `map.html must point at /vendor/maplibre-${version}`);
  const style = mapStyle(version);
  assert.equal(readFileSync(style.file, 'utf8').replaceAll('\r', ''), style.css, 'regenerate Wind artwork subset with node scripts/map-style.mjs');
  assert.ok(page.includes(`<link rel="stylesheet" href="${style.href}">`));
  assert.ok(!page.includes('/maplibre-gl.css'), 'do not transfer the unused toolbar art as well');
  assert.ok(style.css.includes('.maplibregl-ctrl-attrib-button{') && style.css.includes('.maplibregl-compact:after{'));
  assert.doesNotMatch(page, /maplibreLogo\s*:\s*true|cooperativeGestures\s*:|new ml\.(?:Popup|(?:Logo|Navigation|Geolocate|Globe|Terrain|Fullscreen|Scale)Control)\b/,
    'restore the relevant optional styles in scripts/map-style.mjs before mounting extra MapLibre controls');
  const helpers = page.slice(page.indexOf('// Same helpers'), page.indexOf('// End of helpers.'));
  const copy = new Function(`${helpers}; return { bearing, ease, fitBounds, glideMs, metersPerPixelAtCoordinate, onRoad, overviewFrame, routeFramePoints, turn };`)();
  assert.deepEqual(copy.onRoad({ latitude: 32.0002, longitude: 35.215 }, way), onRoad({ latitude: 32.0002, longitude: 35.215 }, way), 'map.html and map-math agree on road projection');
  assert.deepEqual(copy.onRoad({ latitude: 32.0005, longitude: 35.215 }, way), onRoad({ latitude: 32.0005, longitude: 35.215 }, way), 'map.html and map-math agree on wrong-turn threshold');
  assert.ok(page.includes("add({ id: 'stop-guard', type: 'symbol'") && page.includes("map.getSource('stop-guard')?.setData("), 'stop markers reserve collision space over base place labels');
  // Maps Item 2: raw first-party cold-map weight ceiling (map.html + vendored MapLibre + RTL text plugin <= 1.45 MB uncompressed).
  const coldRawBytes = ['../public/map.html', '../public/map-style-v1.mjs', '../public/vendor/pmtiles-4.5.0/pmtiles.mjs', '../public/vendor/mapbox-gl-rtl-text.js', `../public${style.href}`,
    ...['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs'].map(f => `../public/vendor/maplibre-${version}/${f}`)]
    .reduce((sum, relPath) => sum + readFileSync(new URL(relPath, import.meta.url)).byteLength, 0);
  assert.ok(coldRawBytes <= 1_450_000, `Cold map raw assets (${coldRawBytes} B) exceeded 1,450,000 B budget`);
  assert.ok(Math.abs(metersPerPixelAtCoordinate(0, 15, 2.8125) - 0.85) < 0.005, 'study A53 physical-pixel fixture at equator');
  assert.ok(Math.abs(metersPerPixelAtCoordinate(25, 15, 2.8125) - 0.77) < 0.005, 'study latitude/density fixture');
  assert.equal(metersPerPixelAtCoordinate(32, 16), metersPerPixelAtCoordinate(32, 15) / 2, 'one zoom level halves resolution');
  assert.equal(metersPerPixelAtCoordinate(32, 15, 2), metersPerPixelAtCoordinate(32, 15) / 2, 'physical pixel density is explicit');
  for (const latitude of [90, -90, 85.05112878, -85.05112878, 0, 31.9038]) {
    for (const zoom of [0, 15, 22]) for (const density of [1, 2.8125]) {
      const resolution = metersPerPixelAtCoordinate(latitude, zoom, density);
      assert.ok(Number.isFinite(resolution) && resolution > 0, 'polar resolution remains finite and positive');
      assert.equal(copy.metersPerPixelAtCoordinate(latitude, zoom, density), resolution, 'Android page and web projection agree');
    }
  }
  { // Expanded live-order sheets must hide the 3D/2D control in portrait, including their default-open states.
    const route = readFileSync(new URL('../src/route-preview.tsx', import.meta.url), 'utf8');
    const scene = readFileSync(new URL('../src/scene-map.tsx', import.meta.url), 'utf8');
    const screen = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
    assert.match(route, /shared\?: boolean; tilt\?: boolean; tiltHidden\?: boolean;/, 'route maps expose the sheet occlusion state');
    assert.match(scene, /shared=\{props\.shared\} tilt=\{props\.tilt\} tiltHidden=\{props\.tiltHidden\}/, 'BaselineRoute forwards tiltHidden to SceneMap');
    assert.match(screen, /<RouteMap fill shared tilt tiltHidden=\{sheetShown && !side\} pickup=\{pickup\}/, 'live order hides tilt under a portrait sheet, including default-open sheets');
    assert.match(screen, /scrollHeader=\{!focusedPanel && \(active \|\| finding\)\} compactFooter=\{compactSearch\}/,
      'short searching sheets retain the map budget while making room for the status');
  }
  assert.equal(metersPerPixelAtCoordinate(90, 15), metersPerPixelAtCoordinate(85.05112878, 15), 'Mercator clamps at square-world boundary');
  for (const args of [[NaN, 15], [32, Infinity], [32, 15, 0], [32, 15, -1], [32, 15, NaN], [32, 2000]]) {
    assert.throws(() => metersPerPixelAtCoordinate(...args), /invalid_map_resolution/);
    assert.throws(() => copy.metersPerPixelAtCoordinate(...args), /invalid_map_resolution/);
  }
  const a = { latitude: 31.9, longitude: 35.2 }, b = { latitude: 32.22, longitude: 35.26 };
  for (const frame of [overviewFrame, copy.overviewFrame]) {
    const initial = frame(null, 'pickup', a, b);
    assert.equal(frame(initial, 'pickup', { latitude: 31.91, longitude: 35.21 }, b), initial);
    const stopNorth = { latitude: 32.32, longitude: 35.02 }, car = { latitude: 32.30, longitude: 35.02 };
    const northFrame = frame(null, 'north', car, stopNorth);
    for (let i = 1; i <= 10; i++) assert.equal(frame(northFrame, 'north', {
      latitude: car.latitude + i * 0.0001, longitude: car.longitude + i * 0.0002,
    }, stopNorth), northFrame, 'ordinary lateral travel stays inside the fitted viewport');
    assert.notEqual(frame(initial, 'dropoff', a, b), initial, 'a different stop or visible area needs a fresh overview');
    assert.notEqual(frame(initial, 'pickup', b, b), initial, 'close to the stop the old wide overview can zoom in');
    assert.notEqual(frame(initial, 'pickup', { latitude: 31.89, longitude: 35.2 }, b), initial, 'a detour leaves the old frame');
  }
  assert.equal(copy.bearing(a, b), bearing(a, b));
  assert.deepEqual(copy.ease(a, b, 0.3), ease(a, b, 0.3));
  assert.deepEqual(copy.ease(a, b, 3), ease(a, b, 3));
  for (const points of [[a, b], [a]]) assert.deepEqual(copy.fitBounds(points), fitBounds(points));
  for (const language of ['ar', 'en']) {
    const compiled = compileStyle(liberty, 'day', language, '/tiles/west-bank-ci.pmtiles');
    assert.deepEqual(compiled.layers.find(layer => layer.id === 'label_city').layout['text-field'], labelField(language));
  }
  for (const gap of [0, 200, 3_000, 9_000]) assert.equal(copy.glideMs(gap), glideMs(gap));
  for (const [x, y, t] of [[350, 10, 0.5], [10, 350, 0.25], [90, 270, 1]]) assert.equal(copy.turn(x, y, t), turn(x, y, t));
  // Camera frame: live = driver, next stop and the road to it; otherwise both pins and the whole road.
  const d = { latitude: 31.95, longitude: 35.21 }, line = [[35.3, 32.3]], bend = { latitude: 32.3, longitude: 35.3 };
  const frames = [{ pickup: a, dropoff: b, road: line }, { pickup: a, dropoff: b, driver: d, focus: 'pickup', road: line, approach: line },
    { pickup: a, dropoff: b, driver: d, focus: 'dropoff', approach: null }, { pickup: a, dropoff: b, driver: d }];
  assert.deepEqual(frames.map(routeFramePoints), [[a, b, bend], [d, a, bend], [d, b], [d, a, b]]);
  for (const f of frames) assert.deepEqual(copy.routeFramePoints(f), routeFramePoints(f));
  // Served from the web root like the rest of the app (the APK loads it from the API origin).
  const web = join(dir, 'web');
  mkdirSync(web);
  writeFileSync(join(web, 'map.html'), page);
  // This server only hands out a file: on its own SQLite, also when the suite itself runs against PostgreSQL.
  const own = { ...process.env, WEB_ROOT: web, DB_PATH: join(web, 'w.db') };
  for (const key of ['WIND_DATABASE_URL', 'WIND_POSTGRES_TEST_GUARD', 'WIND_POSTGRES_TEST_ONLY', 'WIND_POSTGRES_TEST_SCHEMA']) delete own[key];
  const child = await promisify(execFile)(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e',
    `const { server, shutdown } = await import(${JSON.stringify(new URL('../server/main.ts', import.meta.url).href)}); server.listen(0, async () => {
      const r = await fetch('http://127.0.0.1:' + server.address().port + '/map.html'); console.log(r.status, r.headers.get('content-type'), r.headers.get('cache-control'), (await r.text()).includes('maplibre')); await shutdown(); });`],
    { env: own, encoding: 'utf8' });
  assert.equal(child.stdout.trim(), '200 text/html; charset=utf-8 no-cache true', child.stderr);

  // The production web build is tree-shaken (SPEC-web-bundle.md); losing the flags silently re-adds ~190 kB gzip.
  const docker = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  assert.match(docker, /EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH=1 EXPO_UNSTABLE_TREE_SHAKING=1/);

  // Web bundle part 2: only motion.native.ts may import Reanimated (web gets the CSS stand-in, motion.tsx), and both
  // files export the same names so a screen never works on one platform only.
  const { readdirSync } = await import('node:fs');
  const sources = readdirSync(new URL('../src', import.meta.url), { recursive: true }).filter(f => /\.tsx?$/.test(f));
  const importers = sources.filter(f => readFileSync(new URL(`../src/${f.replaceAll('\\', '/')}`, import.meta.url), 'utf8').includes("from 'react-native-reanimated'"));
  assert.deepEqual(importers, ['motion.native.ts'], 'import motion from ./motion instead of react-native-reanimated');
  const names = file => {
    const text = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    const reexport = text.match(/export \{([^}]+)\} from 'react-native-reanimated'/);
    return (reexport ? reexport[1].split(',').map(n => n.trim()) : [...text.matchAll(/^export (?:const|function|class) (\w+)/gm)].map(m => m[1])
      .concat(/^export default/m.test(text) ? ['default'] : [])).sort();
  };
  assert.deepEqual(names('motion.tsx'), names('motion.native.ts'));

  // At most 20 held watchers per driver (a public link must not pin sockets); the next one is answered at once.
  const future = `${live}?since=${Date.now() + 60_000}`;
  const previousDeadline = Date.now() + 13_000;
  while (liveWatcherCount(order.id) && Date.now() < previousDeadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(liveWatcherCount(order.id), 0, 'prior live requests finish before testing the cap');
  // One at a time: the cap is under test, not 20 simultaneous authentications racing a small CI connection pool.
  const holds = [], early = [];
  const watcherDeadline = Date.now() + 15_000;
  for (let index = 0; index < 20; index++) {
    const hold = call(future, { token: customer.token });
    void hold.then(() => early.push(`resolved:${index}`), error => early.push(`rejected:${index}:${error.message}`));
    holds.push(hold);
    while (liveWatcherCount(order.id) <= index && Date.now() < watcherDeadline) await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(liveWatcherCount(order.id), 20, `all 20 watchers registered before testing the cap; early outcomes: ${early.join(',')}`);
  assert.notEqual(await pending(Date.now() + 60_000), 'held', 'the 21st watcher is answered, not held');
  const draining = Promise.all(holds).then(all => all[0]);
  at = Date.now();
  await shutdown();
  assert.equal((await draining).driverLocation.latitude, 31.9602);
  assert.ok(Date.now() - at < 5_000, 'shutdown answers held live requests instead of waiting out the hold');
  console.log('map: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
