import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildHomePlacesCache,
  clearHomePlacesCache,
  HOME_PLACES_CACHE_MAX_AGE_MS,
  homePlacesCacheKey,
  loadHomePlacesCache,
  readHomePlacesCache,
  saveHomePlacesCache,
} from '../src/home-places-cache.ts';
import { clearHomeDestination, readHomeDestination, rememberHomeDestination } from '../src/personal-services.ts';

const ramallah = { latitude: 31.9038, longitude: 35.2034 };
const nablus = { latitude: 32.2211, longitude: 35.2544 };
const tulkarm = { latitude: 32.3116, longitude: 35.0279 };
const gaza = { latitude: 31.5017, longitude: 34.4668 };

function memoryStorage() {
  const map = new Map();
  let chain = Promise.resolve();
  return {
    map,
    store: {
      exclusive(run) {
        const next = chain.then(run, run);
        chain = next.catch(() => {});
        return next;
      },
      async get(key) {
        return map.get(key) ?? null;
      },
      async set(key, value) {
        if (value === null) map.delete(key);
        else map.set(key, value);
      },
    },
  };
}

const makeOrder = (overrides = {}) => ({
  id: 1,
  customerId: 10,
  driverId: 20,
  service: 'parcel',
  shared: false,
  pickupCity: 'ramallah',
  dropoffCity: 'nablus',
  pickupPoint: ramallah,
  dropoffPoint: nablus,
  pickupNote: 'Pickup gate',
  dropoffNote: 'Al-Najah',
  contact: '0599000001',
  pickupContact: null,
  detail: 'Parcel',
  option: 'small',
  loadingHelp: false,
  price: 20,
  commission: 3,
  status: 'completed',
  handoverCode: null,
  returnCode: null,
  exceptionReason: null,
  exceptionDetail: null,
  dispute: null,
  sharing: false,
  scheduledFor: null,
  discount: 0,
  safetyHold: false,
  safetyReport: null,
  createdAt: 1000,
  updatedAt: 2000,
  ...overrides,
});

test('homePlacesCacheKey scopes keys per account ID', () => {
  assert.equal(homePlacesCacheKey(7), 'wind.homePlaces.v1.7');
  assert.notEqual(homePlacesCacheKey(7), homePlacesCacheKey(8));
});

test('buildHomePlacesCache caps saved at 12, recent at 3, deduplicates against saved, and resolves shopDelivery', () => {
  const now = 1_700_000_000_000;
  const saved = [
    { id: 1, label: 'home', city: 'ramallah', note: '  My Home  ', point: ramallah, pinSaved: true },
    { id: 2, label: 'work', city: 'nablus', note: 'My Office', point: nablus },
    { id: 3, label: 'other', city: 'gaza', note: 'Inactive city', point: gaza },
    { id: 4, label: 'gym', city: 'ramallah', note: 'Bad label', point: ramallah },
    { id: 5, label: 'other', city: 'ramallah', note: '   ', point: ramallah },
    ...Array.from({ length: 15 }, (_, i) => ({
      id: 100 + i,
      label: 'other',
      city: 'ramallah',
      note: `Saved ${i + 1}`,
      point: ramallah,
    })),
  ];

  const orders = [
    makeOrder({ id: 10, status: 'in_transit', dropoffCity: 'nablus', dropoffNote: 'Still open' }),
    makeOrder({ id: 11, status: 'cancelled', dropoffCity: 'nablus', dropoffNote: 'Cancelled stop' }),
    makeOrder({ id: 12, status: 'completed', dropoffCity: 'ramallah', dropoffNote: 'My Home' }), // matches saved
    makeOrder({ id: 13, status: 'completed', dropoffCity: 'gaza', dropoffNote: 'Gaza stop', dropoffPoint: gaza }),
    makeOrder({ id: 14, status: 'completed', dropoffCity: 'nablus', dropoffNote: '  First Recent  ', dropoffPoint: nablus }),
    makeOrder({ id: 15, status: 'completed', dropoffCity: 'nablus', dropoffNote: 'First Recent', dropoffPoint: nablus }), // duplicate recent
    makeOrder({ id: 16, status: 'returned', dropoffCity: 'tulkarm', dropoffNote: 'Second Recent', dropoffPoint: null }),
    makeOrder({ id: 17, status: 'completed', dropoffCity: 'ramallah', dropoffNote: 'Third Recent', dropoffPoint: ramallah }),
    makeOrder({ id: 18, status: 'completed', dropoffCity: 'ramallah', dropoffNote: 'Fourth Recent', dropoffPoint: ramallah }),
    makeOrder({ id: 19, service: 'shop', status: 'completed', dropoffCity: 'tulkarm', dropoffNote: 'Shop Gate', dropoffPoint: tulkarm }),
  ];

  // shopDelivery === undefined falls back to lastShopAddress(orders)
  const withOrderFallback = buildHomePlacesCache(42, { saved, recent: [] }, orders, now);
  assert.equal(withOrderFallback.schemaVersion, 1);
  assert.equal(withOrderFallback.accountId, 42);
  assert.equal(withOrderFallback.savedAt, now);
  assert.equal(withOrderFallback.saved.length, 12);
  assert.equal(withOrderFallback.saved[0].note, 'My Home');
  assert.deepEqual(withOrderFallback.recent, [
    { orderId: 14, city: 'nablus', note: 'First Recent', point: nablus },
    { orderId: 16, city: 'tulkarm', note: 'Second Recent', point: null },
    { orderId: 17, city: 'ramallah', note: 'Third Recent', point: ramallah },
  ]);
  assert.deepEqual(withOrderFallback.shopDelivery, {
    id: 19,
    city: 'tulkarm',
    note: 'Shop Gate',
    point: tulkarm,
  });

  // Explicit shopDelivery: null overrides order fallback
  const withExplicitNull = buildHomePlacesCache(42, { saved, recent: [], shopDelivery: null }, orders, now);
  assert.equal(withExplicitNull.shopDelivery, null);

  // Explicit shopDelivery with mismatched servedCity is rejected
  const withMismatchedShop = buildHomePlacesCache(
    42,
    { saved: [], recent: [], shopDelivery: { id: 50, city: 'ramallah', note: 'Far', point: tulkarm } },
    orders,
    now,
  );
  assert.equal(withMismatchedShop.shopDelivery, null);
});

test('readHomePlacesCache fails closed on account mismatch, TTL expiry, future skew, invalid cities/coords, and malformed JSON', () => {
  const now = 1_700_000_000_000;
  const valid = buildHomePlacesCache(
    5,
    {
      saved: [{ id: 1, label: 'home', city: 'ramallah', note: 'Home gate', point: ramallah }],
      recent: [],
      shopDelivery: { id: 9, city: 'tulkarm', note: 'Shop door', point: tulkarm },
    },
    [makeOrder({ id: 2, dropoffCity: 'nablus', dropoffNote: 'Work annex', dropoffPoint: nablus })],
    now,
  );
  const raw = JSON.stringify(valid);

  assert.deepEqual(readHomePlacesCache(raw, 5, now), valid);
  assert.equal(readHomePlacesCache(raw, 6, now), null, 'account B cannot read account A snapshot');
  assert.equal(readHomePlacesCache(raw, 0, now), null, 'non-positive accountId fails closed');
  assert.equal(readHomePlacesCache(raw, 1.5, now), null, 'non-integer accountId fails closed');
  assert.equal(readHomePlacesCache(null, 5, now), null);
  assert.equal(readHomePlacesCache('{not-json', 5, now), null);
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, schemaVersion: 2 }), 5, now), null);
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, savedAt: 'bad' }), 5, now), null);

  // Expiry and future clock skew
  assert.ok(readHomePlacesCache(raw, 5, now + HOME_PLACES_CACHE_MAX_AGE_MS), 'exact 7-day boundary stays valid');
  assert.equal(readHomePlacesCache(raw, 5, now + HOME_PLACES_CACHE_MAX_AGE_MS + 1), null, 'past 7 days fails closed');
  assert.ok(readHomePlacesCache(raw, 5, now - 5 * 60_000), 'within 5m future skew stays valid');
  assert.equal(readHomePlacesCache(raw, 5, now - 5 * 60_000 - 1), null, 'over 5m future skew fails closed');

  // Invalid cities, coordinates, bounds, and notes fail closed
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, saved: [{ id: 1, label: 'home', city: 'gaza', note: 'Gaza', point: gaza }] }), 5, now), null);
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, recent: [{ orderId: 2, city: 'gaza', note: 'Gaza', point: gaza }] }), 5, now), null);
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, saved: [{ id: 1, label: 'home', city: 'ramallah', note: 'Bad lat', point: { latitude: 95, longitude: 35 } }] }), 5, now), null);
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, saved: [{ id: 1, label: 'home', city: 'ramallah', note: 'NaN lat', point: { latitude: Number.NaN, longitude: 35 } }] }), 5, now), null);
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, saved: [{ id: 1, label: 'home', city: 'ramallah', note: 'x'.repeat(201), point: ramallah }] }), 5, now), null);
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, shopDelivery: { id: 9, city: 'ramallah', note: 'Wrong town', point: tulkarm } }), 5, now), null);
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, saved: 'bad' }), 5, now), null);
  assert.equal(readHomePlacesCache(JSON.stringify({ ...valid, recent: 'bad' }), 5, now), null);
});

test('save/load/clearHomePlacesCache enforce per-account isolation and clearHomeDestination wipes tap memory', async () => {
  const { store, map } = memoryStorage();
  const now = 1_700_000_000_000;
  const snapA = buildHomePlacesCache(11, { saved: [{ id: 1, label: 'home', city: 'ramallah', note: 'Villa', point: ramallah }], recent: [] }, [], now);

  await saveHomePlacesCache(11, snapA, store);
  assert.ok(map.has(homePlacesCacheKey(11)));
  assert.deepEqual(await loadHomePlacesCache(11, store, now), snapA);
  assert.equal(await loadHomePlacesCache(12, store, now), null);

  // Tampering account 11's slot with account 12's payload fails closed for both
  await store.set(homePlacesCacheKey(12), JSON.stringify(snapA));
  assert.equal(await loadHomePlacesCache(12, store, now), null);

  await clearHomePlacesCache(11, store);
  assert.equal(await loadHomePlacesCache(11, store, now), null);
  assert.equal(map.has(homePlacesCacheKey(11)), false);

  rememberHomeDestination(11, 'saved:1', { city: 'ramallah', note: 'Villa', point: ramallah });
  assert.deepEqual(readHomeDestination(11, 'saved:1'), { city: 'ramallah', note: 'Villa', point: ramallah });
  assert.equal(readHomeDestination(12, 'saved:1'), null);
  clearHomeDestination();
  assert.equal(readHomeDestination(11, 'saved:1'), null);
});
