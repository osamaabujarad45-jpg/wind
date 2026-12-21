// Wave 4 Step 1 (Phases 35-36): Merchant KDS Split-Shift Hours, Ramadan Overnight Shifts,
// Eid/Holiday Closures, and Busy +15/+30/+45 min Rush-Hour Throttle API.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  evaluateMerchantSchedule,
  normalizeHolidayDates,
  validateShiftWindows,
} from '../src/merchant-schedule.ts';
import { apiCaller } from './support/api.mjs';

// 1. Split-shift validation catches overlaps and empty windows, accepts clean morning + evening + overnight shifts.
assert.equal(validateShiftWindows([
  { weekday: 1, openMin: 9 * 60, closeMin: 14 * 60 },
  { weekday: 1, openMin: 16 * 60, closeMin: 23 * 60 },
]), null);
assert.equal(validateShiftWindows([
  { weekday: 1, openMin: 9 * 60, closeMin: 15 * 60 },
  { weekday: 1, openMin: 14 * 60, closeMin: 22 * 60 },
]), 'overlapping_shifts');
// Cross-midnight Monday overnight (20:00->03:00) vs Tuesday early (02:00->04:00) and Sat->Sun wrap overlaps.
assert.equal(validateShiftWindows([
  { weekday: 1, openMin: 20 * 60, closeMin: 3 * 60 },
  { weekday: 2, openMin: 2 * 60, closeMin: 4 * 60 },
]), 'overlapping_shifts');
assert.equal(validateShiftWindows([
  { weekday: 6, openMin: 22 * 60, closeMin: 2 * 60 },
  { weekday: 0, openMin: 1 * 60, closeMin: 5 * 60 },
]), 'overlapping_shifts');
assert.equal(validateShiftWindows([
  { weekday: 1, openMin: 20 * 60, closeMin: 3 * 60 },
  { weekday: 2, openMin: 3 * 60, closeMin: 10 * 60 },
]), null, 'touching cross-midnight boundary (03:00 -> 03:00) is non-overlapping');
assert.equal(evaluateMerchantSchedule({ shifts: [], basePrepMinutes: 180, busyExtraMinutes: 15, busyUntilMs: Date.now() + 60_000 }).effectivePrepMinutes, 195, 'preserves full 180-min prep_minutes without 120-min truncation');
assert.equal(validateShiftWindows([{ weekday: 7, openMin: 540, closeMin: 1000 }]), 'invalid_weekday');
assert.equal(validateShiftWindows([{ weekday: 0, openMin: 600, closeMin: 600 }]), 'empty_shift');

// 2. Holiday date normalization rejects calendar-impossible dates (2026-02-30) and deduplicates sorted valid dates.
assert.deepEqual(normalizeHolidayDates(['2026-06-07', '2026-06-06', '2026-06-06']), ['2026-06-06', '2026-06-07']);
assert.equal(normalizeHolidayDates(['2026-02-30']), null);
assert.equal(normalizeHolidayDates(['bad-date']), null);

// 3. Asia/Hebron split-shift, Eid closure, Ramadan overnight shift, and busy +15 min expiration evaluation.
// 2026-12-21 is Monday (UTC+2 in Hebron): 10:00 Hebron = 08:00 UTC, 15:00 Hebron = 13:00 UTC, 01:30 Tue Hebron = 23:30 Mon UTC.
const mon10Hebron = Date.UTC(2026, 11, 21, 8, 0, 0);
const mon15Hebron = Date.UTC(2026, 11, 21, 13, 0, 0);
const tue0130Hebron = Date.UTC(2026, 11, 21, 23, 30, 0);

const shifts = [
  { weekday: 1, openMin: 9 * 60, closeMin: 14 * 60 },
  { weekday: 1, openMin: 20 * 60, closeMin: 3 * 60 }, // overnight Monday 20:00 -> Tuesday 03:00
];

const openMorning = evaluateMerchantSchedule({ shifts, busyExtraMinutes: 15, busyUntilMs: mon10Hebron + 20 * 60_000 }, mon10Hebron);
assert.equal(openMorning.open, true);
assert.equal(openMorning.reason, 'open');
assert.equal(openMorning.activeBusyExtraMinutes, 15);
assert.equal(openMorning.effectivePrepMinutes, 30);

const closedMidday = evaluateMerchantSchedule({ shifts }, mon15Hebron);
assert.equal(closedMidday.open, false);
assert.equal(closedMidday.reason, 'outside_hours');

const openOvernight = evaluateMerchantSchedule({ shifts }, tue0130Hebron);
assert.equal(openOvernight.open, true);
assert.equal(openOvernight.reason, 'open');

const holidayClosed = evaluateMerchantSchedule({ shifts, holidayDates: ['2026-12-21'] }, mon10Hebron);
assert.equal(holidayClosed.open, false);
assert.equal(holidayClosed.reason, 'holiday_closed');

const busyExpired = evaluateMerchantSchedule({ shifts, busyExtraMinutes: 30, busyUntilMs: mon10Hebron - 1000 }, mon10Hebron);
assert.equal(busyExpired.activeBusyExtraMinutes, 0);
assert.equal(busyExpired.effectivePrepMinutes, 15);

// 4. Live SQLite API test: 401 anonymous, 403 non-owner, merchant sets busy +15 & Eid dates -> reads -> clears -> user_version=3.
const dir = mkdtempSync(join(tmpdir(), 'wind-kds-'));
process.env.DB_PATH = join(dir, 'kds.db');
process.env.WIND_LOCAL_TEST = '1';
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_ENABLED_SERVICES = 'parcel,shop';
const { server, db, shutdown } = await import('../server/main.ts');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const call = apiCaller(() => `http://127.0.0.1:${port}/api`);
const raw = async (method, path, { token, body } = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

try {
  assert.equal((await raw('GET', '/merchant/kds')).status, 401);
  assert.equal((await raw('POST', '/merchant/busy', { body: { busyExtraMinutes: 15 } })).status, 401);

  const shopper = await call('/auth/register', { body: { phone: '0599771101', name: 'Shopper', email: 'kds1@example.test', password: 'Password_123', consent: true } });
  const owner = await call('/auth/register', { body: { phone: '0599771102', name: 'Owner', email: 'kds2@example.test', password: 'Password_123', consent: true } });

  // Non-merchant refused (403).
  assert.equal((await raw('GET', '/merchant/kds', { token: shopper.token })).status, 403);
  assert.equal((await raw('POST', '/merchant/busy', { token: shopper.token, body: { busyExtraMinutes: 15 } })).status, 403);

  // Seed active merchant owned by `owner` with base prep_minutes = 20.
  const now = Date.now();
  db.prepare(`INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,phone,status,paused_new,min_order_agorot,delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    owner.user.id, 'Ramallah Bakery', 'bakery', 'ramallah', 31.9038, 35.2034, '0599771102', 'active', 0, 2000, 1000, 0, 1000, 20, 'LIC-1', now + 30 * 86_400_000, now, now,
  );

  // Invalid busy step rejected (400).
  assert.equal((await raw('POST', '/merchant/busy', { token: owner.token, body: { busyExtraMinutes: 17 } })).status, 400);
  assert.equal((await raw('POST', '/merchant/busy', { token: owner.token, body: { holidayDates: ['2026-02-30'] } })).status, 400);

  // Set busy +15 min for 45 min + Eid holiday dates (effective prep = 20 + 15 = 35).
  const updated = await call('/merchant/busy', { token: owner.token, body: { busyExtraMinutes: 15, durationMinutes: 45, holidayDates: ['2027-03-20', '2027-03-21'] } });
  assert.equal(updated.busyExtraMinutes, 15);
  assert.equal(updated.schedule.activeBusyExtraMinutes, 15);
  assert.equal(updated.schedule.effectivePrepMinutes, 35);
  assert.deepEqual(updated.holidayDates, ['2027-03-20', '2027-03-21']);

  const readBack = await call('/merchant/kds', { token: owner.token });
  assert.equal(readBack.busyExtraMinutes, 15);
  assert.deepEqual(readBack.holidayDates, ['2027-03-20', '2027-03-21']);

  // Clear busy immediately (effective prep returns to 20).
  const cleared = await call('/merchant/busy', { token: owner.token, body: { busyExtraMinutes: 0 } });
  assert.equal(cleared.busyExtraMinutes, 0);
  assert.equal(cleared.busyUntil, null);
  assert.equal(cleared.schedule.effectivePrepMinutes, 20);

  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

console.log('merchant-kds-w4: ok');
