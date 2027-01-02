import assert from 'node:assert/strict';
import test from 'node:test';
import { readBooking } from '../src/booking.ts';
import { bookingProblems, buildBookingCommand, classifyBookingApiError, quoteHoldExpired } from '../src/booking-submit.ts';

const base = {
  pending: false,
  service: 'parcel',
  pickupNote: 'Gate',
  dropoffNote: 'Door',
  detail: 'Box',
  contact: '0599222211',
  recipientPhone: '',
  recipientName: '',
  goodsOk: true,
  forOtherRide: false,
  riderPhone: '',
  riderOk: false,
  fieldRequired: 'required',
  prohibitedNeeded: 'goods',
  invalidPhone: 'phone',
};

test('bookingProblems keeps field rules independent from the screen', () => {
  assert.deepEqual(bookingProblems({ ...base, pickupNote: '', contact: 'bad', recipientName: 'N', recipientPhone: 'bad', goodsOk: false }), {
    pickupNote: 'required', dropoffNote: undefined, detail: undefined, contact: 'phone', recipientPhone: 'phone',
    goods: 'goods', riderPhone: undefined, rider: undefined,
  });
  assert.equal(bookingProblems({ ...base, pending: true, goodsOk: false }).goods, undefined);
  for (const service of ['parcel', 'freight']) assert.equal(bookingProblems({ ...base, service, detail: ' ' }).detail, 'required', `${service} needs its contents`);
  assert.equal(bookingProblems({ ...base, service: 'ride', detail: '' }).detail, undefined);
  assert.equal(bookingProblems({ ...base, service: 'ride', forOtherRide: true, riderPhone: 'bad' }).riderPhone, 'phone');
});

test('bookingProblems asks for a recipient phone only when a new delivery names a recipient', () => {
  const named = { ...base, recipientName: 'N' };
  assert.equal(bookingProblems(named).recipientPhone, 'phone', 'a name without a phone is refused');
  assert.equal(bookingProblems({ ...base, recipientPhone: 'bad' }).recipientPhone, 'phone', 'a wrong phone without a name is refused too');
  assert.equal(bookingProblems({ ...named, recipientPhone: '0599222212' }).recipientPhone, undefined);
  assert.equal(bookingProblems(base).recipientPhone, undefined, 'the recipient is optional');
  assert.equal(bookingProblems({ ...named, pending: true }).recipientPhone, undefined, 'a replay is never blocked by its own disabled field');
  assert.equal(bookingProblems({ ...named, service: 'ride' }).recipientPhone, undefined);
});

test('bookingProblems asks for rider details only on a new ride for someone else', () => {
  const ride = { ...base, service: 'ride', forOtherRide: true, riderPhone: '0599222212' };
  assert.equal(bookingProblems(ride).rider, 'required');
  assert.equal(bookingProblems({ ...ride, riderOk: true }).rider, undefined);
  const replay = bookingProblems({ ...ride, riderPhone: 'bad', pending: true });
  assert.deepEqual([replay.riderPhone, replay.rider], [undefined, undefined]);
});

test('buildBookingCommand sends the rail and cash payer that match the payment choice', () => {
  const sent = change => buildBookingCommand({ ...baseCommand(), ...change }).payload;
  assert.equal('paymentMethod' in sent({}), false, 'cash sends the body it always had');
  assert.equal(sent({ cashPayer: 'recipient' }).cashPayer, 'recipient');
  for (const selectedRail of ['card', 'apple_pay', 'google_pay', 'mada'])
    assert.equal(sent({ payCash: false, selectedRail }).paymentMethod, selectedRail, 'the command carries exactly the chosen rail');
  for (const service of ['ride', 'freight']) {
    assert.equal('cashPayer' in sent({ service }), false, `${service} has no cash payer choice`);
    assert.equal('pieceCount' in sent({ service }), false, `${service} has no piece count`);
  }
  const plain = sent({ smart: null, applied: null, recipientPhone: ' ' });
  for (const key of ['pricing', 'quoteId', 'promoCode', 'expectedDiscount', 'recipientName', 'recipientPhone', 'scheduledFor', 'declaredScope', 'dropoffPoint'])
    assert.equal(key in plain, false, `${key} is absent when it was not chosen`);
});

test('a built command survives storage with its promo, quote and recipient intact', () => {
  const quoteId = '00000000-0000-4000-8000-000000000001';
  const command = buildBookingCommand({ ...baseCommand(), smart: { quoteId } });
  assert.equal(command.payload.promoCode, 'WELCOME');
  assert.equal(command.payload.expectedDiscount, 3, 'the server can refuse a discount that changed');
  assert.equal(command.payload.recipientPhone, '0599222212');
  assert.equal(command.payload.quoteId, quoteId);
  assert.deepEqual(readBooking(JSON.stringify(command)), command);
  const free = buildBookingCommand({ ...baseCommand(), smart: { quoteId }, applied: { code: 'ZERO', discount: 0 } });
  assert.equal(free.payload.expectedDiscount, 0, 'a zero discount is still sent');
  assert.deepEqual(readBooking(JSON.stringify(free)), free);
});

test('buildBookingCommand keeps retry identity and first-send payload policy', () => {
  const pending = { requestId: 'same', payload: { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: null,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599222211', detail: 'Box', option: 'small', loadingHelp: false,
    shared: false, quotedPrice: 20 }, attemptedAt: 1 };
  assert.deepEqual(buildBookingCommand({ ...baseCommand(), pending, attemptedAt: 2 }), { ...pending, attemptedAt: 2 });
  const command = buildBookingCommand(baseCommand());
  assert.equal(command.payload.service, 'parcel');
  assert.equal(command.payload.cashPayer, 'sender');
  assert.equal(command.payload.pieceCount, 2);
  assert.equal(command.payload.promoCode, 'WELCOME');
  assert.equal(command.payload.pricing, 'smart');
  assert.equal(command.payload.quoteId, 'quote-1');
});

test('buildBookingCommand preserves rail, priority, schedule, scope and ride consent policies', () => {
  const card = buildBookingCommand({ ...baseCommand(), payCash: false, selectedRail: 'card', cashPayer: 'recipient' });
  assert.equal(card.payload.paymentMethod, 'card');
  assert.equal('cashPayer' in card.payload, false);
  const blockedSameDay = buildBookingCommand({ ...baseCommand(), priority: 'same_day', sameDayAllowed: false });
  assert.equal('priority' in blockedSameDay.payload, false);
  const sameDay = buildBookingCommand({ ...baseCommand(), priority: 'same_day', sameDayAllowed: true });
  assert.equal(sameDay.payload.priority, 'same_day');
  const ride = buildBookingCommand({ ...baseCommand(), service: 'ride', pieceCount: 4, scheduledFor: 1234,
    askCaptainOffline: true, forOtherRide: true, riderPhone: ' 0599222212 ', applied: null, smart: null });
  assert.equal(ride.payload.confirmCaptainOffline, true);
  assert.equal(ride.payload.pickupContact, '0599222212');
  assert.equal(ride.payload.riderConsent, true);
  assert.equal(ride.payload.scheduledFor, 1234);
  assert.equal('pieceCount' in ride.payload, false);
  const freight = buildBookingCommand({ ...baseCommand(), service: 'freight', declaredScope: {
    itemCount: 1, lengthMm: 100, widthMm: 100, heightMm: 100, massGrams: 1000, crewCount: 1,
    loadingAfter: 1, loadingBefore: 2, equipment: [], accessConstraints: [], declaredValueMinor: 5000,
  } });
  assert.equal(freight.payload.declaredScope.declaredValueMinor, 5000);
});

test('booking error classification preserves retry safety and recovery actions', () => {
  const refusal = classifyBookingApiError('price_changed', 409, false);
  assert.equal(refusal.clearSavedCommand, true);
  assert.equal(refusal.refreshAfterPriceChange, true);
  assert.equal(refusal.recheckPending, false);
  const retry = classifyBookingApiError('server_error', 503, false);
  assert.equal(retry.clearSavedCommand, false);
  assert.equal(retry.recheckPending, true);
  assert.equal(classifyBookingApiError('captain_confirm_offline', 409, false).confirmOffline, true);
  assert.equal(classifyBookingApiError('rider_consent_needed', 400, false).consentNeeded, true);
});

test('booking error classification keeps uncertain replies and retry policy durable', () => {
  for (const status of [0, undefined]) {
    const uncertain = classifyBookingApiError('server_refusal', status, false);
    assert.equal(uncertain.clearSavedCommand, false);
    assert.equal(uncertain.recheckPending, true);
  }
  for (const status of [401, 408, 426, 429]) {
    assert.equal(classifyBookingApiError('server_refusal', status, false).clearSavedCommand, false);
  }
  assert.equal(classifyBookingApiError('idempotency_conflict', 409, false).clearSavedCommand, false);
  assert.equal(classifyBookingApiError('booking_command_expired', 409, false).clearSavedCommand, false);
  assert.equal(classifyBookingApiError('priority_cutoff', 409, true).clearSavedCommand, true);
  assert.equal(classifyBookingApiError('server_refusal', 409, true).clearSavedCommand, false);
  for (const code of ['quote_expired', 'quote_consumed', 'itinerary_changed', 'quote_not_found']) {
    assert.equal(classifyBookingApiError(code, 409, false).requoteAfterExpiry, true, code);
    assert.equal(classifyBookingApiError(code, 409, true).requoteAfterExpiry, false, `${code} on a retry keeps the sent quote`);
  }
  for (const code of ['invalid_promo', 'promo_used', 'invite_first_order_only', 'promo_wrong_service']) {
    assert.equal(classifyBookingApiError(code, 400, false).refreshPromo, true, code);
    assert.equal(classifyBookingApiError(code, 400, true).refreshPromo, false, code);
  }
  for (const code of ['server_refusal', undefined]) {
    const plain = classifyBookingApiError(code, 400, false);
    assert.deepEqual([plain.requoteAfterExpiry, plain.refreshPromo, plain.reapplyPromo, plain.refreshAfterPriceChange], [false, false, false, false]);
  }
  assert.equal(classifyBookingApiError('promo_changed', 409, false).reapplyPromo, true);
  assert.equal(classifyBookingApiError('captain_confirm_offline', 409, true).confirmOffline, false);
});

test('quoteHoldExpired ignores recovery commands and expired quote holds', () => {
  assert.equal(quoteHoldExpired({ requestId: 'same', payload: {} }, { quoteId: 'quote-1', quoteExpiresAt: Date.now() - 1 }), false);
  assert.equal(quoteHoldExpired(null, { quoteId: 'quote-1', quoteExpiresAt: Date.now() - 1 }), true);
  assert.equal(quoteHoldExpired(null, { quoteId: 'quote-1', quoteExpiresAt: Date.now() + 60_000 }), false);
});

test('quoteHoldExpired requires a complete quote and forwards the server ETA clock anchor', () => {
  let seen;
  const remaining = (deadline, eta) => { seen = [deadline, eta]; return 0; };
  assert.equal(quoteHoldExpired(null, { quoteId: 'quote-1', quoteExpiresAt: 42, eta: 19 }, remaining), true);
  assert.deepEqual(seen, [42, 19]);
  assert.equal(quoteHoldExpired(null, { quoteExpiresAt: 42, eta: 19 }, remaining), false);
  assert.equal(quoteHoldExpired(null, { quoteId: 'quote-1', eta: 19 }, remaining), false);
  assert.equal(quoteHoldExpired(null, null, remaining), false);
});

function baseCommand() {
  return {
    pending: null,
    attemptedAt: 10,
    service: 'parcel',
    pickupCity: 'ramallah',
    dropoffCity: 'nablus',
    pickupPoint: { latitude: 31.9, longitude: 35.2 },
    dropoffPoint: null,
    pickupNote: 'Gate',
    dropoffNote: 'Door',
    contact: '0599222211',
    detail: 'Box',
    option: 'small',
    loadingHelp: false,
    sharedSeats: false,
    quotedPrice: 20,
    declaredScope: null,
    askCaptainOffline: false,
    priority: 'standard',
    sameDayAllowed: false,
    payCash: true,
    cashPayer: 'sender',
    selectedRail: 'cash',
    pieceCount: 2,
    recipientName: 'N',
    recipientPhone: '0599222212',
    scheduledFor: null,
    forOtherRide: false,
    riderPhone: '',
    applied: { code: 'WELCOME', discount: 3 },
    smart: { quoteId: 'quote-1' },
  };
}
