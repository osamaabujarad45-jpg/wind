import { callReviewedMerchant } from './support/admin-merchants.mjs';
// A shop's exceptions to its weekly hours: a rush and whole days closed (src/merchant-schedule.ts, server/domain/merchant-day.ts).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hebronClock, nextDates, normalizeHolidayDates, openNow, prepNow } from '../src/merchant-schedule.ts';
import { nextScheduledOpening, windPause } from '../src/merchant-availability.ts';
import { apiCaller } from './support/api.mjs';

assert.deepEqual(normalizeHolidayDates(['2026-06-07', '2026-06-06', '2026-06-06']), ['2026-06-06', '2026-06-07']);
for (const bad of [['2026-02-30'], ['2026-13-01'], ['bad-date'], [5], 'x', Array(31).fill('2026-06-06')]) assert.equal(normalizeHolidayDates(bad), null);

// 21 December 2026 is a Monday, UTC+2 in Hebron.
const mon10 = Date.UTC(2026, 11, 21, 8), mon15 = Date.UTC(2026, 11, 21, 13), tue0130 = Date.UTC(2026, 11, 21, 23, 30);
const shifts = [{ weekday: 1, openMin: 540, closeMin: 840 }, { weekday: 1, openMin: 1200, closeMin: 180 }]; // 09–14, then 20–03
assert.deepEqual([mon10, mon15, tue0130].map(at => openNow(shifts, [], at)), [true, false, true]);
assert.equal(openNow(shifts, ['2026-12-21'], mon10), false, 'a day off closes the whole date');
assert.equal(openNow(shifts, ['2026-12-21'], tue0130), true, 'the date in Hebron decides, not the shift it began in');
assert.equal(openNow([], ['2026-12-21'], mon10), false, 'also for a shop with no hours recorded');
// Support can pause a shop whose licence is good for another year: it must not read that its licence expired.
assert.deepEqual([windPause({ status: 'paused', licenceExpiresAt: mon10 + 1 }, mon10), windPause({ status: 'paused', licenceExpiresAt: mon10 }, mon10), windPause({ status: 'active', licenceExpiresAt: mon10 + 1 }, mon10)],
  ['support', 'licence', null]);
const weekly = [{ weekday: 1, openMinute: 22 * 60, closeMinute: 2 * 60 }, { weekday: 3, openMinute: 10 * 60, closeMinute: 14 * 60 }];
assert.deepEqual(nextScheduledOpening(weekly, [], mon15), { date: '2026-12-21', minute: 22 * 60 });
assert.deepEqual(nextScheduledOpening(weekly, ['2026-12-21'], mon15), { date: '2026-12-22', minute: 0 }, 'the next local date resumes the overnight shift');
assert.deepEqual(nextScheduledOpening(weekly, ['2026-12-21', '2026-12-22'], mon15), { date: '2026-12-23', minute: 10 * 60 });
assert.deepEqual([prepNow(20, 15, mon10 + 1, mon10), prepNow(20, 15, mon10, mon10), prepNow(175, 45, mon10 + 1, mon10)], [35, 20, 180]);
assert.deepEqual(nextDates(Date.UTC(2026, 11, 30, 23), 3), ['2026-12-31', '2027-01-01', '2027-01-02'], '01:00 on the 31st in Hebron');
assert.equal(new Set(nextDates(Date.UTC(2026, 9, 20), 14)).size, 14, 'no date repeats over the autumn clock change');

const dir = mkdtempSync(join(tmpdir(), 'wind-shop-day-'));
process.env.DB_PATH = join(dir, 'day.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,shop';
delete process.env.WIND_SHOP_TOWN;
delete process.env.OSRM_URL;
const { server, db, promote, shutdown } = await import('../server/main.ts');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const err = async (path, options, status, code) => assert.equal((await call(path, { ...options, expect: status })).error, code, `${path} → ${code}`);

try {
  const register = (phone, name) => call('/auth/register', { body: { phone, name, password: 'secret1' } });
  await register('0599771100', 'Admin'); await promote('0599771100');
  const admin = await call('/auth/login', { body: { phone: '0599771100', password: 'secret1' } });
  const owner = await register('0599771101', 'Baker'), shopper = await register('0599771102', 'Shopper');
  const { merchant } = await call('/merchant/apply', { token: owner.token, body: { name: 'Bakery', category: 'bakery', city: 'tulkarm', point: { latitude: 32.312, longitude: 35.029 },
    phone: '0599771101', licenceNo: 'TL-1', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000 } });
  await callReviewedMerchant(call, `/admin/merchants/${merchant.id}`, { token: admin.token, body: { status: 'active', minOrderAgorot: 100, deliveryFeeAgorot: 1000, serviceFeeAgorot: 0, commissionBps: 500 } });
  const bread = await call('/merchant/items', { token: owner.token, body: { section: 'Bread', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 500 } });
  const save = body => call('/merchant/settings', { token: owner.token, body });
  const seen = async () => (await call(`/shop/merchants/${merchant.id}`, { token: shopper.token })).merchant;
  const listed = async () => (await call('/shop/merchants', { token: shopper.token })).merchants.find(m => m.id === merchant.id);
  const order = { service: 'shop', merchantId: merchant.id, lines: [{ itemId: bread.id, qtyMilli: 1000, policy: 'remove' }], dropoffCity: 'tulkarm',
    dropoffPoint: { latitude: 32.315, longitude: 35.025 }, dropoffNote: 'Gate', contact: '0599771102' };
  const place = () => call('/orders', { token: shopper.token, body: { ...order, requestId: randomUUID() } });
  await save({ prepMinutes: 20 });

  await err('/merchant/settings', { token: owner.token, body: { busyExtraMinutes: 17 } }, 400, 'invalid_input');
  await err('/merchant/settings', { token: owner.token, body: { busyExtraMinutes: 15, busyForMinutes: 600 } }, 400, 'invalid_input');
  await err('/merchant/settings', { token: owner.token, body: { daysOff: ['2026-02-30'] } }, 400, 'invalid_input');
  await err('/merchant/settings', { token: owner.token, body: { busyForMinutes: 30 } }, 400, 'invalid_input');

  // A rush: customers and new orders get the longer time; the shop's usual time is kept.
  const rushed = (await save({ busyExtraMinutes: 15 })).merchant;
  assert.deepEqual([rushed.prepMinutes, rushed.busyExtraMinutes], [20, 15]);
  assert.ok(rushed.busyUntil > Date.now() + 59 * 60_000 && rushed.busyUntil <= Date.now() + 60 * 60_000);
  assert.deepEqual([(await seen()).prepMinutes, (await listed()).prepMinutes], [35, 35]);
  assert.equal((await seen()).busyExtraMinutes, undefined, 'the rush itself is the shop\'s business');
  let placed = await place();
  assert.equal((await call(`/merchant/orders/${placed.id}/accept`, { token: owner.token, body: {} })).shop.prepMinutes, 35);
  // Support records who answers for an order only after it has ended or is held.
  await err(`/admin/orders/${placed.id}/shop/fault`, { token: admin.token, body: { result: 'none', note: 'Too early to say' } }, 409, 'shop_state');

  // It ends by itself.
  db.prepare('UPDATE merchant_kds_state SET busy_until = ? WHERE merchant_id = ?').run(Date.now() - 1, merchant.id);
  assert.equal((await seen()).prepMinutes, 20);
  placed = await place();
  assert.equal((await call(`/merchant/orders/${placed.id}/accept`, { token: owner.token, body: {} })).shop.prepMinutes, 20);

  // A day off: closed everywhere a customer looks, and at the till.
  const today = hebronClock(Date.now()).date;
  const waiting = await place();
  assert.equal((await save({ daysOff: [today] })).merchant.open, false);
  assert.deepEqual([(await seen()).open, (await seen()).dayOff, (await listed()).open], [false, true, false]);
  await err('/orders', { token: shopper.token, body: { ...order, requestId: randomUUID() } }, 409, 'shop_closed');
  await call(`/merchant/orders/${waiting.id}/accept`, { token: owner.token, body: {} }); // an order already placed is still the shop's to take
  await save({ prepMinutes: 25 });
  assert.equal((await seen()).open, false, 'saving something else keeps the day off');
  assert.deepEqual((await save({ busyExtraMinutes: 10 })).merchant.daysOff, [today], 'a rush keeps the day off too');
  await save({ busyExtraMinutes: 0 });
  await save({ daysOff: [] });
  assert.equal((await seen()).open, true);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
console.log('shop day: a rush and days off reach the storefront, checkout and the accept time');
