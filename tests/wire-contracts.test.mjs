import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readOrder, readDriverReceipt, readPriceQuote, validateApiResponse } from '../src/wire-contracts.ts';
import { configureApi, request, ApiError } from '../src/api-client.ts';
const order = { id: 1, customerId: 2, driverId: null, service: 'parcel', status: 'searching', pickupCity: 'ramallah', dropoffCity: 'nablus',
  price: 20, createdAt: 1, updatedAt: 1, pickupNote: '', dropoffNote: '' };
assert.deepEqual(readOrder({ ...order, futureAdditiveField: true }).futureAdditiveField, true);
const merchantOrder = { ...order, service: 'shop', shop: { pickupCode: '0123', returnCode: null } };
for (const [path, method] of [['orders/1', 'GET'], ['merchant/orders', 'GET'], ['merchant/orders/1/ready', 'POST'], ['merchant/orders/1/lines/2', 'POST']]) {
  const check = shop => {
    const row = { ...merchantOrder, shop };
    validateApiResponse('https://wind.invalid/api/' + path, path === 'merchant/orders' ? { orders: [row] } : row, method, 1);
  };
  check(merchantOrder.shop);
  check({ pickupCode: null, returnCode: '4321' });
  check({});
  for (const field of ['pickupCode', 'returnCode']) {
    for (const code of [1234, ['1234'], '123', '12345', 'abcd']) assert.throws(() => check({ [field]: code }), /invalid_response/);
  }
}
// Horizon 2 Pillar 4: the booked rail is one of the known rails; an older server that omits it still reads (as cash).
assert.equal(readOrder(order).paymentMethod, undefined);
for (const rail of ['cash', 'card', 'apple_pay', 'google_pay', 'mada']) assert.equal(readOrder({ ...order, paymentMethod: rail }).paymentMethod, rail);
for (const rail of ['crypto', '', null, 1, 'CASH', { id: 'cash' }]) assert.throws(() => readOrder({ ...order, paymentMethod: rail }), /invalid_response/, String(rail));
for (const changes of [{ status: 'teleported' },{ price: NaN },{ driverId: -1 },{ pickupCity: 'unknown' },{ recovery: { schemaVersion: 2, version: 1, assignmentEpoch: 0 } },
  { ride: { arrivedAt: null, graceUntil: null, boardingRequired: true, boardingLocked: false, boardingCode: 'private-text' } },
  // A11 door cash shown to the driver and admins: integer cents, and a reason that is null or on the approved list.
  { collected: { cents: 4900 } }, { collected: { cents: 4900, reason: 'tip' } }, { collected: { cents: 4900.5, reason: null } }, { collected: { cents: '4900', reason: null } }]) assert.throws(() => readOrder({ ...order, ...changes }), /invalid_response/);
assert.deepEqual(readOrder({ ...order, collected: { cents: 4400, reason: 'PARTIAL_PAYMENT' } }).collected, { cents: 4400, reason: 'PARTIAL_PAYMENT' });
assert.deepEqual(readOrder({ ...order, collected: { cents: 4900, reason: null } }).collected, { cents: 4900, reason: null });
assert.throws(() => readOrder({ ...order, dispatch: { roundId: randomUUID(), state: 'unknown', deadlineAt: 1 } }));
assert.equal(readOrder({ ...order, dispatch: { roundId: randomUUID(), state: 'matched', deadlineAt: 1 } }).dispatch.state, 'matched', 'the actual server matched state stays valid after acceptance');
assert.equal(readDriverReceipt({ schemaVersion: 1, orderId: 1, requestId: randomUUID(), state: 'unknown' }).state, 'unknown');
assert.throws(() => readDriverReceipt({ schemaVersion: 1, orderId: 1, requestId: randomUUID(), state: 'rejected' }));
const quote = { price: 20, km: 1, minutes: 5, delayMinutes: 0, estimated: true, slow: [], closed: [], avoids: [] };
assert.equal(readPriceQuote(quote).price, 20);
assert.equal(readPriceQuote({ ...quote, parts: [{ key: 'base', amount: 15 }, { key: 'distance', amount: 10, km: 1 }, { key: 'plus', amount: -5 }] }).parts.length, 3);
assert.throws(() => readPriceQuote({ ...quote, parts: [] }), /invalid_response/);
assert.throws(() => readPriceQuote({ ...quote, parts: [{ key: 'base', amount: 15 }, { key: 'distance', amount: 10, km: 1 }] }), /invalid_response/);
assert.throws(() => readPriceQuote({ ...quote, parts: [{ key: 'bogus', amount: 20 }] }), /invalid_response/);
assert.throws(() => readPriceQuote({ ...quote, quoteId: randomUUID(), currency: 'USD', quoteExpiresAt: 1, priceMinor: 2000, commissionMinor: 300 }));
assert.throws(() => readPriceQuote({ ...quote, quoteId: randomUUID(), currency: 'ILS', quoteExpiresAt: 1, priceMinor: 2**54, commissionMinor: 300 }));
const cases = [
  ['/me/places', { saved: [], recent: [], shopDelivery: null }, { saved: [], recent: [{ city: 'nowhere' }] }],
  ['/me/places', { saved: [{ city: 'tulkarm' }], recent: [] }, { saved: [{ city: 'nowhere' }], recent: [] }, 'POST'],
  ['/me/places/7', { saved: [], recent: [] }, { saved: [], recent: [{ city: 'nowhere' }] }, 'DELETE'],
  ['/me/recipients', { recipients: [{ name: 'Ali', phone: '0599720101', lastUsedAt: 1 }] }, { recipients: [{ name: 'Ali', phone: 42, lastUsedAt: 1 }] }],
  ['/me/recipients', { recipients: [] }, { recipients: Array.from({ length: 6 }, () => ({ name: '', phone: '0599720101', lastUsedAt: 1 })) }],
  ['/me/recipients/remove', { ok: true }, { ok: false }, 'POST'],
  ['/me/wallet',
    { marketId: 'ps', currency: { code: 'ILS', minorUnit: 100, exponent: 2, symbol: { ar: '₪', en: '₪' } }, availableMinor: 1000, availableMajor: 10, creditCount: 1, nextExpiryAt: 100, credits: [{ code: 'R1', kind: 'referral_reward', amountMinor: 1000, amountMajor: 10, expiresAt: 100 }] },
    { marketId: 'ps', currency: { code: 'ILS', minorUnit: 100, exponent: 2, symbol: { ar: '₪', en: '₪' } }, availableMinor: 1000, availableMajor: 10, creditCount: 2, nextExpiryAt: 100, credits: [{ code: 'R1', kind: 'referral_reward', amountMinor: 1000, amountMajor: 10, expiresAt: 100 }] }],
  ['/me/wallet',
    { marketId: 'ps', currency: { code: 'ILS', minorUnit: 100, exponent: 2, symbol: { ar: '₪', en: '₪' } }, availableMinor: 1000, availableMajor: 10, creditCount: 1, nextExpiryAt: 100, credits: [{ code: 'R1', kind: 'referral_reward', amountMinor: 1000, amountMajor: 10, expiresAt: 100 }] },
    { marketId: 'ps', currency: { code: 'ILS', minorUnit: 100, exponent: 2, symbol: { ar: '₪', en: '₪' } }, availableMinor: 1000, availableMajor: 10, creditCount: 1, nextExpiryAt: 100, credits: [{ code: 'R1', kind: ['referral_reward'], amountMinor: 1000, amountMajor: 10, expiresAt: 100 }] }],
  ['/me/wallet',
    { marketId: 'jo', currency: { code: 'JOD', minorUnit: 1000, exponent: 3, symbol: { ar: 'د.أ', en: 'JOD' } }, availableMinor: 0, availableMajor: 0, creditCount: 0, nextExpiryAt: null, credits: [] },
    { marketId: 'jo', currency: { code: 'JOD', minorUnit: 100, exponent: 3, symbol: { ar: 'د.أ', en: 'JOD' } }, availableMinor: 0, availableMajor: 0, creditCount: 0, nextExpiryAt: null, credits: [] }],
  ['/me/wallet',
    { marketId: 'ps', currency: { code: 'ILS', minorUnit: 100, exponent: 2, symbol: { ar: '₪', en: '₪' } }, availableMinor: 1500, availableMajor: 15, creditCount: 2, nextExpiryAt: 100, credits: [{ code: 'R1', kind: 'referral_reward', amountMinor: 1000, amountMajor: 10, expiresAt: 100 }, { code: 'C2', kind: 'goodwill_credit', amountMinor: 500, amountMajor: 5, expiresAt: 200 }] },
    { marketId: 'ps', currency: { code: 'ILS', minorUnit: 100, exponent: 2, symbol: { ar: '₪', en: '₪' } }, availableMinor: 1500, availableMajor: 99, creditCount: 2, nextExpiryAt: 100, credits: [{ code: 'R1', kind: 'referral_reward', amountMinor: 1000, amountMajor: 10, expiresAt: 100 }, { code: 'C2', kind: 'goodwill_credit', amountMinor: 500, amountMajor: 5, expiresAt: 200 }] }],
  ['/track/synthetic', { pickupCity: 'tulkarm', dropoffCity: 'tulkarm' }, { pickupCity: 'tulkarm', dropoffCity: 'nowhere' }],
  ['/orders/1/destination/quote', { city: 'tulkarm' }, { city: 'nowhere' }, 'POST'],
  ['/roads', [{ cities: ['tulkarm'] }], [{ cities: ['nowhere'] }]],
  ['/shop/merchants', { town: 'tulkarm', merchants: [{ city: 'tulkarm' }] }, { town: 'tulkarm', merchants: [{ city: 'nowhere' }] }],
  ['/shop/merchants/1', { merchant: { city: 'tulkarm' } }, { merchant: { city: 'nowhere' } }],
  ['/orders/1/shop/again', { merchant: { city: 'tulkarm' } }, { merchant: { city: 'nowhere' } }, 'POST'],
  ['/admin/merchants', { merchants: [{ city: 'tulkarm' }] }, { merchants: [{ city: 'nowhere' }] }],
  ['/admin/shop/attention', { orders: [order] }, { orders: [{ ...order, dropoffCity: 'nowhere' }] }],
];
for (const [path, valid, invalid, method = 'GET'] of cases) {
  const url = 'https://fixture.invalid/api' + path;
  assert.doesNotThrow(() => validateApiResponse(url, valid, method, 0), path);
  assert.throws(() => validateApiResponse(url, invalid, method, 0), /invalid_response/, path);
}
assert.throws(() => readOrder({ ...order, destinationChange: { city: 'nowhere' } }), /invalid_response/);
const oldFetch = globalThis.fetch;
try {
  configureApi('synthetic', () => {});
  const shops = 'https://fixture.invalid/api/admin/merchants';
  const created = { merchant: { id: 13, city: 'tulkarm', status: 'pending', hours: [], futureField: true } };
  const listed = { merchants: [created.merchant] };
  const invalidShop = error => error instanceof ApiError && error.message === 'invalid_response';
  globalThis.fetch = async () => Response.json(created);
  assert.deepEqual(await request(shops, { name: 'Weekly bakery' }), created);
  await assert.rejects(request(shops + '?status=pending'), invalidShop);
  globalThis.fetch = async () => Response.json(listed);
  assert.deepEqual(await request(shops + '?status=pending'), listed);
  await assert.rejects(request(shops, {}), invalidShop);
  for (const change of [{ city: 'nowhere' }, { id: 0 }, { status: 'active' }]) {
    globalThis.fetch = async () => Response.json({ merchant: { ...created.merchant, ...change } });
    await assert.rejects(request(shops, {}), invalidShop);
  }
  globalThis.fetch = async () => new Response(JSON.stringify({ ...order, status: 'unknown' }));
  await assert.rejects(request('https://fixture.invalid/api/orders/1'), e => e instanceof ApiError && e.status === 502 && e.message === 'invalid_response');
  globalThis.fetch = async () => new Response(JSON.stringify(order));
  assert.equal((await request('https://fixture.invalid/api/orders/1')).id, 1);
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'offer_expired', offerFailure: {
    schemaVersion: 1, verb: 'accept', code: 'offer_expired', category: 'conflict', recovery: 'refresh' } }), {status:409});
  await assert.rejects(request('https://fixture.invalid/api/jobs/1/accept?journeyProtocol=1', {}),
    e=>e instanceof ApiError && e.status===409 && e.offerFailure.recovery==='refresh');
} finally { globalThis.fetch = oldFetch; configureApi(null, () => {}); }
console.log('Wire enum, amount, lease, proof, schema-version and actual fetch-boundary validation passed');
