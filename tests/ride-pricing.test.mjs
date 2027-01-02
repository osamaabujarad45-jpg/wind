// Wind 4 Cash Pricing Group 4 (Rides): B-RideReview, D-JobsFix, D-SharedJob, R-ReceiptCash.
import assert from 'node:assert/strict';
import { copy } from '../src/copy.ts';
import { formatMoney } from '../src/format-money.ts';
import { CLOSED_MINUTES, defaultSettings, offerRange, sharedRideAllowed, sharedRideSummary, SLOW_MINUTES, smartPrice, smartPriceParts } from '../src/model.ts';
import { expectedMinutes } from '../server/domain/route-quality.ts';

// 1. B-RideReview pricing math & Tulkarm <-> Nablus shared launch corridor (7 Dec 2026 handoff).
const base = { service: 'ride', option: '1', pickupCity: 'tulkarm', dropoffCity: 'nablus', delayMinutes: 0, at: Date.UTC(2026, 11, 7, 10, 0) };
assert.equal(smartPrice(defaultSettings, { ...base, km: 21, minutes: 35, shared: false }), 31, 'Tulkarm -> An-Najah 21 km private = ₪ 31');
assert.equal(smartPrice(defaultSettings, { ...base, km: 21, minutes: 35, shared: true }), 9, 'Tulkarm -> An-Najah 21 km shared seat = ₪ 9');
assert.equal(smartPrice(defaultSettings, { ...base, km: 21, minutes: 35, shared: true, option: '2' }), 18, '2 shared seats = ₪ 18');
assert.deepEqual(offerRange(31, 1), [25, 38], 'private ₪ 31 offers ₪ 25–38');
assert.deepEqual(offerRange(9, 1), [8, 11], 'shared ₪ 9 seat offers ₪ 8–11');
assert.deepEqual(offerRange(18, 2), [16, 22], '2 shared seats at ₪ 9 offer ₪ 16–22');

assert.equal(sharedRideAllowed('tulkarm', 'nablus'), true, 'Tulkarm -> Nablus opens shared seats');
assert.equal(sharedRideAllowed('nablus', 'tulkarm'), true, 'Nablus -> Tulkarm opens shared seats');
assert.equal(sharedRideAllowed('ramallah', 'nablus'), false, 'Ramallah -> Nablus hides shared seats at launch');
assert.equal(sharedRideAllowed('tulkarm', 'ramallah'), false, 'Tulkarm -> Ramallah hides shared seats at launch');
assert.equal(sharedRideAllowed('tulkarm', 'tulkarm'), false, 'Intra-town hides shared seats at launch');

// 2. D-SharedJob multi-rider summary (2 booked + 2 free = ₪ 18 total, Wind 15% = ₪ 2.70, captain earns ₪ 15.30, offers ₪ 8–11/seat).
const carrying = [
  { id: 101, service: 'ride', shared: true, option: '1', price: 9, customerName: 'Nour', pickupArea: "Al-Sha'arawiya St", pickupNote: '', pickupKm: 1.2 },
];
const incoming = { id: 102, service: 'ride', shared: true, option: '1', price: 9 };
const summary = sharedRideSummary(incoming, carrying, 'car', defaultSettings.commission);
assert.equal(summary.totalSeats, 4);
assert.equal(summary.bookedSeats, 2);
assert.equal(summary.freeSeatsAfter, 2);
assert.equal(summary.perSeatPrice, 9);
assert.equal(summary.totalFare, 18);
assert.equal(summary.fee, 2.7);
assert.equal(summary.earn, 15.3);
assert.equal(summary.pct, 15);
assert.deepEqual(summary.seatOfferRange, [8, 11]);
assert.equal(summary.activeRiders.length, 1);

// Single incoming 2-seat shared booking with empty car gives identical totals and excludes non-shared / parcel orders from rider list.
const summary2 = sharedRideSummary(
  { id: 103, service: 'ride', shared: true, option: '2', price: 18 },
  [{ id: 201, service: 'parcel', shared: false, option: 'small', price: 20 }],
  'car',
  defaultSettings.commission,
);
assert.equal(summary2.activeRiders.length, 0);
assert.equal(summary2.bookedSeats, 2);
assert.equal(summary2.freeSeatsAfter, 2);
assert.equal(summary2.perSeatPrice, 9);
assert.equal(summary2.totalFare, 18);
assert.equal(summary2.earn, 15.3);

// Null vehicle reports 0 total & 0 free seats (consistent with canTake), and motorcycle reports 1 total seat.
const noVehicle = sharedRideSummary(incoming, [], null, defaultSettings.commission);
assert.equal(noVehicle.totalSeats, 0);
assert.equal(noVehicle.freeSeatsAfter, 0);
const moto = sharedRideSummary(incoming, [], 'motorcycle', defaultSettings.commission);
assert.equal(moto.totalSeats, 1);
assert.equal(moto.freeSeatsAfter, 0);

// Multi-seat Plus discount rounds after multiplying seats (25 km: 1 seat = ₪9, 2 seats = ₪19, offerRange uses authoritative ₪19).
const oneSeatPlus = smartPrice(defaultSettings, { ...base, km: 25, minutes: 35, shared: true, option: '1', plus: true });
const twoSeatsPlus = smartPrice(defaultSettings, { ...base, km: 25, minutes: 35, shared: true, option: '2', plus: true });
assert.equal(oneSeatPlus, 9);
assert.equal(twoSeatsPlus, 19);
assert.notEqual(oneSeatPlus * 2, twoSeatsPlus);
assert.deepEqual(offerRange(twoSeatsPlus, 2), [16, 22], 'authoritative two-seat Plus total drives offer range without seat-division drift');

// The captain's shared card must explain the exact booked/quoted total, not a whole-shekel re-rounded seat.
// Plus is applied after multiplying seats; a legitimate 2-seat total of 19 is 9.50/seat, not 10/seat.
// Offers explained per seat must use the same authoritative band as the server.
const pooledPlus = sharedRideSummary(
  { id: 104, service: 'ride', shared: true, option: '2', price: twoSeatsPlus },
  [], 'car', defaultSettings.commission,
);
assert.equal(pooledPlus.totalFare, 19);
assert.equal(pooledPlus.perSeatPrice, 9.5);
assert.deepEqual(pooledPlus.seatOfferRange, [8, 11]);
assert.equal(pooledPlus.fee, 2.85);
assert.equal(pooledPlus.earn, 16.15);
for (const language of ['en', 'ar']) assert.ok(formatMoney(pooledPlus.perSeatPrice, language, '₪').includes('9.50'));

// Release can preserve a previously agreed lower fare while the original recommendation still owns the server offer band.
// Both current payment and recommendation must stay distinct (server/main.ts uses recommendedPrice for its offer guard).
const released = { id: 105, service: 'ride', shared: true, option: '3', price: 21, recommendedPrice: 26 };
const releasedSummary = sharedRideSummary(released, [], 'car', defaultSettings.commission);
assert.equal(releasedSummary.totalFare, 21);
assert.equal(releasedSummary.perSeatPrice, 7);
assert.deepEqual(releasedSummary.seatOfferRange, [7, 10]);
assert.deepEqual(releasedSummary.seatOfferRange.map(n => n * 3), offerRange(released.recommendedPrice, 3));
assert.deepEqual(sharedRideSummary({ ...released, recommendedPrice: null }, [], 'car', defaultSettings.commission).seatOfferRange, [6, 8]);
assert.deepEqual(sharedRideSummary({ ...released, recommendedPrice: undefined }, [], 'car', defaultSettings.commission).seatOfferRange, [6, 8]);
// Nullish fallback, not truthiness: the model's bounded zero input behavior is kept without inventing a different recommendation.
assert.deepEqual(sharedRideSummary({ ...released, recommendedPrice: 0 }, [], 'car', defaultSettings.commission).seatOfferRange.map(n => n * 3), offerRange(0, 3));

// Exercise the actual published shared-fare formula at 1–4 seats, normal corridor distances and Plus on/off.
// The per-seat figure is an average (the presentation formatter may round it to a minor unit); the total is authoritative.
for (const km of [5, 10, 21, 25, 40, 75]) for (const plus of [false, true]) for (let count = 1; count <= 4; count++) {
  const option = String(count);
  const price = smartPrice(defaultSettings, { ...base, km, minutes: km * 1.4, shared: true, option, plus });
  const pooled = sharedRideSummary({ id: 200, service: 'ride', shared: true, option, price }, [], 'car', defaultSettings.commission);
  assert.ok(Math.abs(pooled.perSeatPrice * count - price) < 1e-9, `average matches fare at ${km}km/${count} seats/Plus ${plus}`);
  assert.deepEqual(pooled.seatOfferRange.map(value => value * count), offerRange(price, count), 'card explains the actual offer bounds');
  assert.equal(pooled.totalFare, price, 'no booked amount changes');
}

// 3. Copy parity & D-JobsFix single-verb Offer a price / عرض سعر.
assert.equal(copy.en.offerPrice, 'Offer a price');
assert.equal(copy.ar.offerPrice, 'عرض سعر');
for (const key of ['rideReviewTo', 'ridePrivateTitle', 'rideSharedTitle', 'rideReviewRule', 'rideRequestCash',
  'jobsNearCount', 'sharedJobFilling', 'sharedJobSeatsCount', 'sharedJobCommissionLine', 'sharedJobYouEarn',
  'sharedJobFootnote', 'receiptPaidCashTo', 'receiptPromo', 'receiptCashPaid', 'receiptTipNote', 'receiptRatePrompt', 'receiptRateDelivery', 'receiptSendRating']) {
  assert.ok(copy.en[key] && copy.ar[key], `both EN and AR define ${key}`);
}

// 4. Ticket #19 reference West Bank corridors: slow checkpoint delay is single-counted when perMinute > 0.
const corridors = [
  { pickupCity: 'ramallah', dropoffCity: 'nablus', km: 38, durationSec: 2700 },
  { pickupCity: 'tulkarm', dropoffCity: 'nablus', km: 21, durationSec: 1500 },
  { pickupCity: 'bethlehem', dropoffCity: 'hebron', km: 22, durationSec: 1620 },
  { pickupCity: 'ramallah', dropoffCity: 'jericho', km: 28, durationSec: 1800 },
  { pickupCity: 'nablus', dropoffCity: 'jenin', km: 35, durationSec: 2400 },
];
const metered = { ...defaultSettings, perMinute: 1 };
for (const corridor of corridors) {
  const rawMinutes = expectedMinutes(corridor.durationSec, 0);
  const delayedMinutes = expectedMinutes(corridor.durationSec, 1);
  assert.equal(delayedMinutes, rawMinutes + SLOW_MINUTES, `${corridor.pickupCity}->${corridor.dropoffCity} ETA adds SLOW_MINUTES once`);
  const input = { service: 'ride', option: '1', pickupCity: corridor.pickupCity, dropoffCity: corridor.dropoffCity, km: corridor.km, at: base.at, shared: false };
  const clearZero = smartPrice(defaultSettings, { ...input, minutes: rawMinutes, delayMinutes: 0 });
  const slowZero = smartPrice(defaultSettings, { ...input, minutes: rawMinutes, delayMinutes: SLOW_MINUTES });
  assert.equal(slowZero, clearZero, 'pilot perMinute=0 never charges checkpoint delay');
  const clearPaid = smartPrice(metered, { ...input, minutes: rawMinutes, delayMinutes: 0 });
  const slowPaid = smartPrice(metered, { ...input, minutes: rawMinutes, delayMinutes: SLOW_MINUTES });
  const doubleCounted = smartPrice(metered, { ...input, minutes: delayedMinutes, delayMinutes: SLOW_MINUTES });
  assert.equal(slowPaid - clearPaid, SLOW_MINUTES, `${corridor.pickupCity}->${corridor.dropoffCity} charges SLOW_MINUTES once`);
  assert.ok(doubleCounted > slowPaid, 'passing delayed minutes alongside delayMinutes would double-count');
  const parts = smartPriceParts(metered, { ...input, minutes: rawMinutes, delayMinutes: SLOW_MINUTES, night: false });
  assert.equal(parts.total, slowPaid, 'breakdown total matches metered fare');
  assert.equal(parts.parts.reduce((sum, part) => sum + part.amount, 0), slowPaid);
  const trappedPaid = smartPrice(metered, { ...input, minutes: rawMinutes, delayMinutes: CLOSED_MINUTES });
  assert.equal(trappedPaid - clearPaid, CLOSED_MINUTES, 'unavoidable closed checkpoint adds CLOSED_MINUTES once');
}

console.log('ride pricing group 4: ok');
