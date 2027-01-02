import assert from 'node:assert/strict';
import { captainShareOf, commissionOn, goodsCapFor, defaultSettings as s, distanceKm, canTake, city, isNight, latinDigits, licenceExpiryFromText, typedNumber, tariffNumber, minorFromText, PARCEL_LOAD, nearestCity, nextStatus, normalizePhone, offerRange, quote, roadAlerts, runSheet, servedCity, smartPrice, smartPriceParts, cashMeter, statusFlow, varianceAllowed, varianceReasons, vehicleServices, vehicles, exceptionReasons, exceptionNextAction, suggestedNextAction, isolate, ltr, listSep, aloud } from '../src/model.ts';
// BE-10: half an agora rounds up even when binary multiplication falls just below the midpoint.
for (const [price, rate, expected] of [[7, 0.035, 0.25], [3, 0.115, 0.35], [29, 0.015, 0.44]]) assert.equal(commissionOn(price, rate), expected);
assert.equal(goodsCapFor(50, 0.15), 58);
assert.equal(goodsCapFor(125, 0.14), 143);
assert.equal(goodsCapFor(100000, 0.12345), 112345);
// Free text is isolated and cannot carry its own marks: a stray PDI or override would close or flip the line around it.
assert.equal(isolate('سائق'), '\u2068سائق\u2069');
assert.equal(isolate('a\u2069\u202eb\u200f'), '\u2068ab\u2069');

for (const ok of ['0599123456', '056-912-3456', '+970599123456', '00970569123456', '٠٥٩٩١٢٣٤٥٦']) assert.equal(normalizePhone(ok)?.length, 10, ok);
for (const bad of ['', '0521234567', '059912345', '+9705991234567']) assert.equal(normalizePhone(bad), null, bad);
// +970 and +972 are the same West Bank line: every written form signs in to one account.
for (const same of ['0597127547', '+972597127547', '+970597127547', '00972597127547', '972597127547', '+972 (59) 712.7547', '\u200e+972 59 712 7547\u200f', '٠٥٩٧١٢٧٥٤٧', String.fromCharCode(0x200b) + '0597127547' + String.fromCharCode(0xfeff)])
  assert.equal(normalizePhone(same), '0597127547', same);
for (const bad of ['+972541234567', '+9725971275470', '+971597127547']) assert.equal(normalizePhone(bad), null, bad); // Israeli carrier, too long, wrong country

const km = distanceKm(city('ramallah'), city('nablus'));
assert.ok(km > 40 && km < 50, `ramallah-nablus ${km}km`);
const trip = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false };
// SPEC-parcel-standard.md: ₪20 intercity, ₪30 intercity large, Plus 15% off.
assert.equal(quote(s, trip), 20);
assert.equal(quote(s, { ...trip, pickupCity: 'hebron', dropoffCity: 'jenin' }), 20);
assert.equal(quote(s, { ...trip, option: 'large' }), 30);
assert.equal(quote(s, { ...trip, plus: true }), 17);
const rideTrip = { service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus', option: '1', shared: false };
assert.equal(quote(s, rideTrip), Math.max(10, Math.floor(s.rideBase + s.ridePerKm * km + 0.5)));
assert.ok(quote(s, { ...rideTrip, plus: true }) < quote(s, rideTrip));
const ride = { service: 'ride', pickupCity: 'hebron', dropoffCity: 'hebron', shared: true };
assert.equal(quote(s, { ...ride, option: '3' }), 15); // ₪5 minimum per shared seat × 3 seats
assert.equal(quote(s, { ...ride, option: '3', shared: false }), 10); // ₪10 minimum private ride

assert.equal(nextStatus('completed'), 'completed');
assert.equal(nextStatus('cancelled'), 'cancelled');
assert.equal(nextStatus('assigned'), 'at_pickup');
assert.equal(new Set(statusFlow).size, statusFlow.length);
assert.equal(nearestCity({ latitude: 31.9038, longitude: 35.2034 }), 'ramallah');
// A pin belongs to a city only within its 20 km service bound.
assert.equal(servedCity({ latitude: 31.90, longitude: 35.19 }), 'ramallah');
assert.equal(servedCity({ latitude: 0, longitude: 0 }), null);
assert.equal(servedCity({ latitude: 31.9038, longitude: 35.0734 }), 'ramallah'); // 12 km as the crow flies (16 by road)
assert.equal(servedCity({ latitude: 31.9038, longitude: 35.0234 }), 'ramallah'); // ~17 km: inside 20, outside the old 15
assert.equal(servedCity({ latitude: 30.5, longitude: 34.4 }), null); // Sinai: nearest is Rafah, but 90 km out
// Arabic keyboards type Arabic-Indic or Persian digits.
assert.equal(latinDigits('٧١ ۴۵'), '71 45');
assert.equal(licenceExpiryFromText('٢٠٢٨٠٢٢٩'), Date.UTC(2028, 1, 29));
assert.equal(licenceExpiryFromText('۲۰۲۷-۱۲-۳۱'), Date.UTC(2027, 11, 31));
assert.ok(Number.isNaN(licenceExpiryFromText('2027-02-29')));
assert.deepEqual([typedNumber(' ٢٠ '), typedNumber('٠٫٥'), typedNumber('1,5'), typedNumber('12')], [20, 0.5, 1.5, 12]);
// Money typed by a cashier is exact agorot: 1.15 and 4.35 are the classic float traps (1.15*100 = 114.99999999999999).
assert.deepEqual(['12', '12.5', '12.05', '1.15', '4.35', ' ٢٠٫٥٠ ', '0,07', '-3', '-0.5', '٠', '.5', '5.', '۱۲٫۵', '\u200f12\u060c5', '\u22123'].map(minorFromText),
  [1200, 1250, 1205, 115, 435, 2050, 7, -300, -50, 0, 50, 500, 1250, 1250, -300]);
assert.ok(Object.is(minorFromText('-0'), 0), '-0 is zero, not negative zero');
// A11 door cash (owner decision 14 Nov): exact takes no reason; over takes only INCORRECT_CASH/OTHER_ADMIN_REVIEW;
// CUSTOMER_DID_NOT_PAY means 0 collected, PARTIAL_PAYMENT means some but less than due.
assert.equal(varianceReasons.length, 6);
assert.equal(varianceAllowed(4900, 4900, null), true);
for (const r of varianceReasons) assert.equal(varianceAllowed(4900, 4900, r), false, `exact + ${r}`);
assert.deepEqual(varianceReasons.filter(r => varianceAllowed(5200, 4900, r)), ['INCORRECT_CASH', 'OTHER_ADMIN_REVIEW']);
assert.deepEqual(varianceReasons.filter(r => varianceAllowed(4000, 4900, r)), ['PARTIAL_PAYMENT', 'APPROVED_DISCOUNT', 'RETURNED_ITEMS', 'INCORRECT_CASH', 'OTHER_ADMIN_REVIEW']);
assert.deepEqual(varianceReasons.filter(r => varianceAllowed(0, 4900, r)), ['CUSTOMER_DID_NOT_PAY', 'APPROVED_DISCOUNT', 'RETURNED_ITEMS', 'INCORRECT_CASH', 'OTHER_ADMIN_REVIEW']);
assert.equal(varianceAllowed(4000, 4900, null), false, 'a difference never passes without a reason');
// The captain's share: the fare less the commission booked on it; a fare nobody paid leaves only what Wind's promo covers.
assert.equal(captainShareOf({ price: 49, discount: 5, commission: 7.35 }, 0.1), 41.65);
assert.equal(captainShareOf({ price: 49, discount: 0, commission: null }, 0.1), 44.1, 'before a captain is set, at the viewer\'s rate');
assert.equal(captainShareOf({ price: 49, discount: 0, commission: 0, fareUnpaid: { commissionCents: 735 } }, 0.15), 0);
assert.equal(captainShareOf({ price: 49, discount: 5, commission: 0, fareUnpaid: { commissionCents: 735 } }, 0.15), 5);
assert.equal(varianceAllowed(4000, 4900, 'customer_short'), false, 'retired vocabulary is refused');
for (const bad of ['', ' ', '.', '-', '1.234', '1.2.3', '1,000.5', '1,000', '1.000', '1 000', 'abc', '12a', '--1', '+1', '1e3', '0x10', 'Infinity', '99999999999999'])
  assert.ok(Number.isNaN(minorFromText(bad)), `refused: ${JSON.stringify(bad)}`);
assert.deepEqual(vehicles, ['motorcycle', 'bicycle', 'car', 'van', 'truck']);
assert.deepEqual(vehicleServices.motorcycle, ['parcel', 'ride', 'shop']);
assert.deepEqual(vehicleServices.bicycle, ['parcel', 'shop'], 'bicycles never carry passengers; shop orders stay in one town');
assert.deepEqual(vehicleServices.truck, ['freight'], 'no shop delivery by truck (SRS §2.3)');
assert.ok(Number.isNaN(tariffNumber('4,500')), 'a grouped amount must not silently become 4.5');
assert.equal(tariffNumber('0.9'), 0.9);
assert.equal(tariffNumber('٠٫٩'), 0.9);
// Group 3 (D-Collect / D-TripCode): captain cash collection breakdown matches 7 Dec handoff numbers.
{
  const { collectCashSummary } = await import('../src/model.ts');
  assert.deepEqual(collectCashSummary({ price: 18, discount: 2, commission: null, service: 'parcel' }, 0.15),
    { agreed: 18, goods: 0, serviceFee: 0, promo: 2, collect: 16, fee: 2.7, earn: 15.3, pct: 15 });
  assert.deepEqual(collectCashSummary({ price: 31, discount: 0, commission: 4.65, service: 'ride' }, 0.15),
    { agreed: 31, goods: 0, serviceFee: 0, promo: 0, collect: 31, fee: 4.65, earn: 26.35, pct: 15 });
  assert.deepEqual(collectCashSummary({
    price: 8, discount: 0, commission: null, service: 'shop',
    shop: { goodsAgorot: 4000, deliveryFeeAgorot: 800, serviceFeeAgorot: 0, cashAgorot: 4800 },
  }, 0.15), { agreed: 8, goods: 40, serviceFee: 0, promo: 0, collect: 48, fee: 1.2, earn: 6.8, pct: 15 });
}
console.log('Model checks passed');

// Delivery exceptions: a held order waits for an admin; a return ends in `returned`; no state is both active and finished.
{
  const { activeStatuses, finishedStatuses, nextStatus } = await import('../src/model.ts');
  assert.equal(nextStatus('on_hold'), 'on_hold');
  assert.equal(nextStatus('returning'), 'returned');
  assert.ok(activeStatuses.every(s => !finishedStatuses.includes(s)));
}

// Road-aware ETA (SPEC-road-aware-eta.md): only slow/closed checkpoints touching either trip city.
const road = (id, status, cities) => ({ id, name: `c${id}`, cities, status, note: '', reportedAt: 1, agreeing: 1 });
const roads = [road(1, 'closed', ['nablus']), road(2, 'slow', ['ramallah', 'bireh']), road(3, 'open', ['nablus']), road(4, null, ['ramallah']), road(5, 'closed', ['hebron'])];
assert.deepEqual(roadAlerts(roads, 'ramallah', 'nablus').map(r => r.id), [1, 2]);
assert.deepEqual(roadAlerts(roads, 'jenin', 'jenin'), []);

// Smart recommended price (SPEC-driver-offers.md). Noon and 23:30 Palestine time (UTC+3 in October).
const noon = Date.UTC(2026, 9, 6, 9, 0), night = Date.UTC(2026, 9, 6, 20, 30);
assert.ok(!isNight(noon) && isNight(night) && isNight(Date.UTC(2026, 9, 6, 2, 59)) && !isNight(Date.UTC(2026, 9, 6, 3, 0)));
const trip60 = { service: 'ride', option: '1', km: 53.3, minutes: 61, delayMinutes: 0, at: noon };
const ride60 = Math.max(10, Math.floor(s.rideBase + s.ridePerKm * 53.3 + 0.5));
assert.equal(smartPrice(s, trip60), ride60); // intercity at 50+ km/h: distance only
assert.equal(smartPrice(s, { ...trip60, minutes: 80 }), ride60); // pilot cash pricing: no time surcharge
assert.equal(smartPrice(s, { ...trip60, delayMinutes: 15 }), ride60); // pilot cash pricing: no checkpoint delay surcharge
assert.ok(smartPrice(s, { ...trip60, km: 60 }) > smartPrice(s, trip60)); // a detour costs its km
// Cash pricing demo numbers (7 Dec 2026 handoff): 3 km, 21 km (Tulkarm → An-Najah), 50 km.
assert.equal(smartPrice(s, { ...trip60, km: 3, minutes: 5 }), 11);
assert.equal(smartPrice(s, { ...trip60, km: 3, minutes: 5, shared: true }), 5);
assert.equal(smartPrice(s, { ...trip60, km: 21, minutes: 35 }), 31);
assert.equal(smartPrice(s, { ...trip60, km: 21, minutes: 35, shared: true }), 9);
assert.equal(smartPrice(s, { ...trip60, km: 21, minutes: 35, shared: true, option: '2' }), 18);
assert.equal(smartPrice(s, { ...trip60, km: 50, minutes: 60 }), 63);
assert.equal(smartPrice(s, { ...trip60, km: 50, minutes: 60, shared: true }), 19);
// FLOWS S12: the breakdown shown before confirm adds up to the recommended price, for every service, option and multiplier.
for (let i = 0; i < 400; i++) {
  const service = ['ride', 'freight'][i % 2], option = service === 'ride' ? String(1 + (i % 4)) : ['small', 'large'][i % 2 ? 1 : 0];
  const at = Date.UTC(2026, 11, 5, i % 24, 7), trip = { service, option, loadingHelp: i % 3 === 0, km: (i * 7.3) % 90 + 0.5, minutes: (i * 11) % 140, delayMinutes: (i % 5) * 15,
    shared: i % 4 === 1, plus: i % 6 === 2 };
  const out = smartPriceParts(s, { ...trip, night: isNight(at) });
  assert.equal(out.total, smartPrice(s, { ...trip, at, pickupCity: 'ramallah', dropoffCity: 'nablus' }), JSON.stringify(trip));
  assert.equal(out.parts[0].key, 'base');
  assert.equal(out.parts.reduce((sum, part) => sum + part.amount, 0), out.total, 'the lines add up to the price');
  assert.ok(out.parts.every(part => Number.isInteger(part.amount)), 'whole-shekel lines');
  assert.ok(out.parts.find(part => part.key === 'distance').amount >= 0, 'distance line stays non-negative');
}
assert.equal(smartPriceParts(s, { service: 'parcel', option: 'small', km: 5, minutes: 10, delayMinutes: 0, night: false }), null);
const sharedNight = smartPriceParts(s, { service: 'ride', option: '2', km: 40, minutes: 40, delayMinutes: 0, night: true, shared: true });
assert.deepEqual(sharedNight.parts.map(p => p.key), ['base', 'distance', 'shared']);
assert.equal(sharedNight.parts.find(p => p.key === 'shared').seats, 2);
const nightConfigured = smartPriceParts({ ...s, nightExtra: 0.2 }, { service: 'ride', option: '2', km: 40, minutes: 40, delayMinutes: 0, night: true, shared: true });
assert.deepEqual(nightConfigured.parts.map(p => p.key), ['base', 'distance', 'night', 'shared']);
// Plus on and off give different totals, and each breakdown matches its own price (book.tsx re-quotes on a plan change).
const plusTrip = { service: 'ride', option: '1', km: 30, minutes: 30, delayMinutes: 0, night: false };
const plusOn = smartPriceParts(s, { ...plusTrip, plus: true }), plusOff = smartPriceParts(s, plusTrip);
assert.notEqual(plusOn.total, plusOff.total);
assert.equal(plusOn.parts.at(-1).key, 'plus');
assert.ok(plusOn.parts.at(-1).amount < 0, 'the Plus line takes money off');
assert.ok(!plusOff.parts.some(p => p.key === 'plus'));
// The captain's cash-limit meter: clamped, short of full until the cap, amber from 75%, and its spoken value is what is left.
assert.equal(cashMeter(undefined, 100000), undefined);
assert.equal(cashMeter(5000, undefined), undefined);
assert.equal(cashMeter(5000, 0), undefined);
assert.equal(cashMeter(5000, -1), undefined);
assert.equal(cashMeter(5000, NaN), undefined);
assert.deepEqual(cashMeter(25000, 100000), { used: 0.25, warn: false, fillPercent: 25, usedPercent: 25 });
assert.deepEqual(cashMeter(75000, 100000), { used: 0.75, warn: true, fillPercent: 75, usedPercent: 75 });
assert.deepEqual(cashMeter(-500, 100000), { used: 0, warn: false, fillPercent: 0, usedPercent: 0 });
assert.deepEqual(cashMeter(NaN, 100000), { used: 0, warn: false, fillPercent: 0, usedPercent: 0 });
assert.deepEqual(cashMeter(99900, 100000), { used: 0.999, warn: true, fillPercent: 99, usedPercent: 99 }); // room left: never 100%, fill matches announced value
assert.deepEqual(cashMeter(100000, 100000), { used: 1, warn: true, fillPercent: 100, usedPercent: 100 });
assert.deepEqual(cashMeter(250000, 100000), { used: 1, warn: true, fillPercent: 100, usedPercent: 100 });
assert.equal(smartPrice(s, { ...trip60, at: night }), ride60); // pilot cash pricing: no night surcharge
assert.equal(smartPrice(s, { ...trip60, plus: true }), Math.floor(ride60 * (1 - s.plusDiscount) + 0.5));
// Parcels ignore distance, time, checkpoints and night: the standard price.
const parcel60 = { ...trip60, service: 'parcel', option: 'small' };
for (const extra of [{}, { km: 97 }, { minutes: 200 }, { delayMinutes: 45 }, { at: night }]) assert.equal(smartPrice(s, { ...parcel60, ...extra }), 20);
assert.equal(smartPrice(s, { ...parcel60, option: 'large' }) - smartPrice(s, parcel60), s.parcelLarge);
assert.equal(smartPrice(s, { service: 'freight', option: 'small', loadingHelp: true, km: 10, minutes: 12, delayMinutes: 0, at: noon }),
  Math.round(s.freightBase + s.freightPerKm * 10 + s.loadingHelp));
assert.equal(smartPrice({ ...s, rideBase: 0, ridePerKm: 0 }, { ...trip60, km: 0, minutes: 0 }), 10); // private ride floor ₪10
assert.equal(smartPrice({ ...s, parcelPrice: 0 }, parcel60), 1);

// A courier carries many parcels; a ride or freight load is exclusive and never mixed with parcels.
const p = { service: 'parcel' }, r = { service: 'ride' };
assert.ok(canTake([], 'ride') && canTake([], 'parcel') && canTake([p, p, p], 'parcel'));
assert.ok(!canTake([p], 'ride') && !canTake([r], 'parcel') && !canTake([r], 'freight'));
assert.ok(!canTake(Array(PARCEL_LOAD).fill(p), 'parcel') && canTake(Array(PARCEL_LOAD - 1).fill(p), 'parcel'));
assert.ok(PARCEL_LOAD >= 100);
assert.deepEqual(offerRange(31), [25, 38], 'Tulkarm → An-Najah ₪31 offers 80–125% inward');
assert.deepEqual(offerRange(20), [16, 25], 'inter-town parcel ₪20 offers 80–125% inward');
assert.deepEqual(offerRange(9), [8, 11], 'shared seat ₪9 offers 80–125% inward');
assert.deepEqual(offerRange(18, 2), [16, 22], '2-seat shared booking rounds per-seat ₪8–11 then multiplies by 2 (rejects ₪15)');
assert.equal(smartPrice({ ...s, rideBase: 8, ridePerKm: 1.14 }, { service: 'ride', option: '1', km: 75, minutes: 80, delayMinutes: 0, at: Date.parse('2026-10-06T09:00:00Z') }), 94, 'decimal tie 8 + 1.14 * 75 = 93.50 rounds half up to 94 despite float drift');
assert.deepEqual(offerRange(55), [44, 68]);
assert.deepEqual(offerRange(1), [1, 1]);
// Run sheet (SPEC-run-sheet.md): stage first, then the biggest city group, ids ascending; finished orders left out.
const o = (id, status, pickupCity, dropoffCity) => ({ id, status, pickupCity, dropoffCity });
const sheet = runSheet([o(9, 'in_transit', 'ramallah', 'nablus'), o(3, 'assigned', 'ramallah', 'jenin'), o(4, 'returning', 'hebron', 'nablus'),
  o(5, 'on_hold', 'ramallah', 'nablus'), o(6, 'in_transit', 'ramallah', 'jenin'), o(7, 'completed', 'ramallah', 'nablus'), o(8, 'at_pickup', 'bireh', 'nablus'),
  o(2, 'in_transit', 'bireh', 'nablus')]);
assert.deepEqual(sheet.map(g => [g.stage, g.city, g.orders.map(x => x.id)]), [
  ['pickup', 'bireh', [8]], ['pickup', 'ramallah', [3]], ['deliver', 'nablus', [2, 5, 9]], ['deliver', 'jenin', [6]], ['return', 'hebron', [4]]]);
assert.deepEqual(runSheet([]), []);
assert.deepEqual(runSheet([{ ...o(4, 'returning', 'hebron', 'nablus'), supportHasGoods: true }, o(9, 'returning', 'hebron', 'nablus'),
  { ...o(2, 'returning', 'ramallah', 'nablus'), supportHasGoods: true }]).map(g => [g.stage, g.orders.map(x => x.id)]),
  [['return', [9]], ['support', [2, 4]]], 'goods that support holds are no stop on the run');
console.log('Run sheet checks passed');
// PROD-06: every delivery-failure type has a next action, and none of them is a cash-variance reason (A11 keeps those).
assert.deepEqual(Object.keys(exceptionNextAction).sort(), [...exceptionReasons].sort());
for (const reason of exceptionReasons) assert.ok(['reattempt', 'return'].includes(exceptionNextAction[reason]), reason);
// Holds written by support or scope checks, and reasons from another build, carry no suggestion (the card then shows none
// and keeps reattempt as the default button).
for (const reason of ['support', 'scope_mismatch', 'lost_in_space', 'toString', '', null, undefined]) assert.equal(suggestedNextAction(reason), undefined, String(reason));
assert.equal(suggestedNextAction('refused'), 'return');
assert.equal(suggestedNextAction('rescheduled'), 'reattempt');
assert.equal(exceptionNextAction.access_blocked, 'reattempt');
assert.equal(exceptionNextAction.damaged, 'return');

// Lists use the reading language's comma: Arabic "، ", English ", ".
assert.equal(listSep('ar'), '\u060C ');
assert.equal(listSep('en'), ', ');
// A screen reader gets the words without direction marks; visible text keeps them.
assert.equal(aloud(`⁨Layla⁩ ⁦TK-12⁩‏  ·‎\u061c 3`), 'Layla TK-12 · 3');
assert.equal(aloud(undefined), undefined);
assert.equal(aloud(isolate('رام الله')), 'رام الله');
assert.equal(isolate(''), '');
assert.equal(isolate('\u200e\u2069'), '');
assert.equal(isolate('\u061c'), '');
assert.equal(ltr(''), '');
assert.equal(ltr('\u061c'), '');
assert.equal(ltr('W-00001'), '\u2066W-00001\u2069');

// Wind 4 quick counter-price presets and bounds stay finite, integer, unique, inside offerRange() (80–125%), and below any cash ceiling minus open goods COD.
{
  const { captainEarningsBreakdown, counterOfferBounds, counterPresets, offerCustomerCash, offerRange, offerRangeChips, overCashCeiling, sharedRideAllowed } = await import('../src/model.ts');
  assert.equal(offerCustomerCash(18, 2), 16, 'O-Offers: ₪18 offer with ₪2 promo -> ₪16 cash');
  assert.equal(offerCustomerCash(10, 50), 1, 'O-Offers: promo never drops cash below ₪1');
  assert.deepEqual(captainEarningsBreakdown(18, 0.15), { price: 18, fee: 2.7, earn: 15.3 }, 'D-OfferRange: ₪18 at 15% -> ₪2.70 fee, ₪15.30 earn');
  assert.deepEqual(offerRangeChips(16, 25, 20), [16, 18, 20, 22, 25], 'D-OfferRange: ₪20 parcel chips match 16/18/20/22/25');
  assert.deepEqual(offerRangeChips(8, 11, 9), [8, 9, 10, 11], 'D-OfferRange: narrow range lists every whole shekel');
  assert.equal(sharedRideAllowed('tulkarm', 'nablus'), true);
  assert.equal(sharedRideAllowed('nablus', 'tulkarm'), true);
  assert.equal(sharedRideAllowed('ramallah', 'nablus'), false);
  assert.deepEqual(counterOfferBounds(18, 500, 0, 2), [16, 22], '2-seat shared ride counter bounds use per-seat band');
  assert.deepEqual(counterOfferBounds(499, 500, 0), [400, 500]);
  assert.deepEqual(counterOfferBounds(400, 500, 40_000), [320, 100], '₪400 goods COD under ₪500 ceiling leaves hi < lo');
  assert.deepEqual(counterOfferBounds(400, 500, 10_000), [320, 400], '₪100 goods COD under ₪500 ceiling caps counter offers at ₪400');
  assert.deepEqual(counterOfferBounds(500, 500, 1), [400, 499], '1 agora COD lowers whole-shekel ceiling by ₪1');
  assert.deepEqual(counterOfferBounds(400, 499.999, 10_000), [320, 399], 'fractional ceiling 499.999 + ₪100 COD rejects ₪400 just like guardCashCeiling');
  assert.deepEqual(counterOfferBounds(400, 500.009, 10_001), [320, 399], 'fractional ceiling 500.009 + ₪100.01 COD rejects ₪400 just like guardCashCeiling');
  assert.deepEqual(counterOfferBounds(40, 50.29, 29), [32, 50], 'IEEE-754 subtraction drift (50.29 - 0.29) still allows ₪50 when 50 + 0.29 <= 50.29');
  assert.deepEqual(counterOfferBounds(499, 200, 0), [400, 200], 'lowered ceiling below offerRange floor produces hi < lo');
  for (const [rec, ceiling, codMinor] of [[400, 499.999, 10_000], [400, 500.009, 10_001], [40, 50.29, 29], [40, 50.14, 14], [100, 100.3, 30], [500, 500, 1]]) {
    const [lo, hi] = counterOfferBounds(rec, ceiling, codMinor);
    const cod = codMinor / 100;
    if (hi >= lo) assert.equal(overCashCeiling({ orderCashCeiling: ceiling }, hi + cod), false, `hi=${hi} accepted by server for ${ceiling}/${cod}`);
    assert.equal(overCashCeiling({ orderCashCeiling: ceiling }, hi + 1 + cod), true, `hi+1=${hi + 1} rejected by server for ${ceiling}/${cod}`);
  }
  assert.deepEqual(counterPresets(34), [32, 34, 36, 38]);
  assert.deepEqual(counterPresets(60), [55, 60, 65, 70]);
  assert.deepEqual(counterPresets(499, 500), [494, 499]);
  assert.deepEqual(counterPresets(400, 500, 40_000), [], 'goods COD past ceiling room returns no presets');
  assert.deepEqual(counterPresets(33.6), [32, 34, 36, 38]);
  for (const bad of [Infinity, -Infinity, NaN, 0, -10]) {
    assert.deepEqual(counterPresets(bad), [], `reject ${bad}`);
    assert.ok(counterOfferBounds(bad)[1] < counterOfferBounds(bad)[0], `bounds reject ${bad}`);
  }
  assert.deepEqual(counterPresets(600, 200), [], 'ceiling below offerRange floor returns empty');
  for (const r of [1, 2, 5, 15, 34, 40, 120]) {
    const [lo, hi] = offerRange(r);
    const presets = counterPresets(r);
    assert.ok(presets.length >= 1 && presets.length <= 4, `presets count for ${r}`);
    assert.ok(presets.every(p => Number.isInteger(p) && p >= lo && p <= hi), `presets in range for ${r}: ${presets}`);
    assert.equal(new Set(presets).size, presets.length, `presets unique for ${r}`);
  }
}
