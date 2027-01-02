import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { bookingQuoteHoldCases } from './support/booking-quote-hold-cases.mjs';
import { newBooking, orderRequest, pendingKey, readBooking } from '../src/booking.ts';
import { bookingProblems, buildBookingCommand, classifyBookingApiError, quoteHoldExpired } from '../src/booking-submit.ts';
import { deadlineMilliseconds } from '../src/api-clock.ts';
import { aloud, isValidPhone } from '../src/model.ts';

// Reproduction for the booking submit/promo guards (pilot 22526cc, src/app/book.tsx).
// Completing the contact field now returns to fare review. The promo keyboard still calls applyPromo
// directly, bypassing the Apply button's disabled guard. These checks run the REAL callbacks
// sliced out of book.tsx and transpiled with the installed TypeScript — no guard logic is
// reimplemented here. On the pilot baseline the guard cases FAIL (that is the reproduction); the
// happy-path cases pass, proving the harness drives the real code.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning tests/booking-submit-guards.test.mjs
const source = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
assert.match(source, /<Field label=\{c.contact\}[^\n]*onSubmitEditing=\{Keyboard.dismiss\}/, 'the contact keyboard returns to cash review without calling submit');
assert.doesNotMatch(source, /onSubmitEditing=\{submit\}/, 'no input can bypass cash review and request the booking');
assert.ok(source.includes('onSubmitEditing={() => applyPromo(promoInput)}'), 'the promo keyboard go-key wires straight to applyPromo');
assert.ok(source.includes('disabled={submitBlocked || scopeIncomplete}'), 'the Request button uses the callback submission guard');
const guards = [...source.matchAll(/^  const (?:submitBlocked|promoBlocked) = [^\n]+;/gm)].map(match => match[0]).join('\n');
assert.ok(guards.includes('submitBlocked') && guards.includes('promoBlocked'), 'callbacks and controls share their guards');

const applyPromoSrc = source.slice(source.indexOf('  async function applyPromo(code: string) {'), source.indexOf('  function switchService'));
const submitSrc = source.slice(source.indexOf('  async function submit() {'), source.indexOf('  /** Drop a command'));
assert.ok(applyPromoSrc.includes('/promos/check') && submitSrc.includes("'/orders'") && submitSrc.includes('storage.set') && submitSrc.includes('buildBookingCommand'),
  'the real applyPromo and submit callbacks must be extracted from book.tsx');
const extracted = ts.transpileModule(guards + '\n' + applyPromoSrc + '\n' + submitSrc + '\nglobalThis.applyPromo = applyPromo;\nglobalThis.submit = submit;',
  { compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 } }).outputText;

const POINT_A = { latitude: 31.9522, longitude: 35.2332 }, POINT_B = { latitude: 32.2211, longitude: 35.3684 };
// A slot the form sat past: a fresh submit rejects slots under an hour ahead (book.tsx line 403).
const pastSlot = Date.now() - 60 * 60_000;

function pendingCommand() {
  return newBooking({ service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: POINT_A, dropoffPoint: POINT_B,
    pickupNote: 'Gate 3', dropoffNote: 'Door B', contact: '0599123456', detail: 'Fragile box', option: 'small',
    loadingHelp: false, shared: false, quotedPrice: 48, scheduledFor: pastSlot, promoCode: 'SAVE5', expectedDiscount: 5 });
}

// Minimal closure for the sliced callbacks: real command helpers from src/booking.ts, recording
// mocks for storage/api/navigation, and every state flag the screen derives (locked mirrors
// book.tsx line 124) so a guard added to the callbacks finds its variables.
function harness(overrides = {}) {
  const state = {
    ready: true, available: true, pending: null, busy: false, locating: false, quoting: false, quoteFailed: false,
    parcelNeedsPin: false, routeClosedNow: false,
    checking: false, resolving: false, scopeInvalid: false, freightPinsMissing: false, routeChosen: true, pickupChosen: true, scheduledFor: null,
    service: 'parcel', priority: 'standard', cashPayer: 'sender', sameDayOpen: true, payCash: true, selectedRail: 'cash', pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: POINT_A, dropoffPoint: POINT_B,
    pickupNote: 'Gate 3', dropoffNote: 'Door B', detail: 'Fragile box', contact: '0599123456', recipientPhone: '', recipientName: '', goodsOk: true, forOther: false, riderPhone: '', riderOk: false,
    option: 'small', pieceCount: 1, loadingHelp: false, sharedSeats: false, askCaptainOffline: false, declaredScope: undefined, price: 48, applied: null, smart: null, error: '',
    ...overrides,
  };
  // Derived like book.tsx: same day is booked now, never with a scheduled slot.
  state.scopeIncomplete = state.scopeInvalid || state.freightPinsMissing;
  state.forOtherRide = state.service === 'ride' && state.forOther;
  state.sameDayAllowed ??= state.sameDayOpen && state.scheduledFor == null;
  const calls = { writes: [], posts: [], setChecking: [], setPromo: [], navigations: [] };
  const context = {
    sending: { current: false }, settled: { current: false }, latest: { current: state.pending }, scrollRef: { current: null }, fixMarked: { current: false },
    alive: { current: true }, apiSessionRevision: () => 0,
    savedKey: pendingKey(101),
    storage: { set: async (key, value, secure) => { calls.writes.push({ key, value, secure }); } },
    // structuredClone pulls VM-realm arguments into this realm so deepStrictEqual prototypes match.
    api: async (path, body) => { calls.posts.push({ path, body: body === undefined ? undefined : structuredClone(body) });
      if (path === '/orders') return { id: 555 };
      if (path === '/promos/check') return { code: body.code, discount: 5 };
      throw new Error('unexpected api call ' + path); },
    ApiError: class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } },
    errorCode: e => (e && typeof e === 'object' && 'code' in e) ? e.code : undefined,
    isValidPhone, newBooking, orderRequest, bookingProblems, buildBookingCommand, classifyBookingApiError, quoteHoldExpired, deadlineMilliseconds,
    router: { replace: url => { calls.navigations.push(url); } },
    refresh: async () => {}, requote: () => {},
    haptic: { error() {}, success() {}, tap() {} },
    Platform: { OS: 'web' }, AccessibilityInfo: { announceForAccessibility() {} }, aloud,
    fill: template => template, money: value => `${value}NIS`, err: e => (typeof e === 'string' ? e : e?.message ?? String(e)),
    c: new Proxy({}, { get: (_t, key) => String(key) }),
    setError: () => {}, setField: () => {}, setPriority: () => {}, setStep: () => {}, setSlot: () => {}, setSheetOpen: () => {}, setInvalid: () => {}, setForOther: () => {},
    setBusy: () => {}, setOutcome: () => {}, setPromoInput: () => {}, setPromoError: () => {}, setCredits: () => {},
    setPending: value => { state.pending = value; }, setPromo: v => { calls.setPromo.push(structuredClone(v)); },
    setChecking: v => { calls.setChecking.push(v); state.checking = v; },
  };
  for (const key of Object.keys(state)) Object.defineProperty(context, key, { get: () => state[key], set: v => { state[key] = v; }, configurable: true });
  Object.defineProperty(context, 'locked', { get: () => state.busy || !!state.pending || !state.ready || state.locating || !state.available, configurable: true });
  runInNewContext(extracted, context);
  return { context, calls, state, submit: context.submit, applyPromo: context.applyPromo };
}

const failures = [];
async function check(name, fn) {
  try { await fn(); console.log('ok    ' + name); }
  catch (e) { failures.push(name); console.log('FAIL  ' + name + ' :: ' + (e && e.message ? e.message : e)); }
}
const noWrites = h => {
  assert.equal(h.calls.writes.length, 0, 'no storage write may happen');
  assert.equal(h.calls.posts.length, 0, 'no order POST / api call may happen');
};

// Keyboard bypass: the go-key path must not write or POST while the button would be disabled.
await check('submit while a fresh quote is calculating: zero storage writes, zero POSTs', async () => { const h = harness({ quoting: true }); await h.submit(); noWrites(h); });
await check('submit after a failed quote: zero storage writes, zero POSTs', async () => { const h = harness({ quoteFailed: true }); await h.submit(); noWrites(h); });
await check('submit while same-town parcel needs pins: zero storage writes, zero POSTs', async () => { const h = harness({ parcelNeedsPin: true }); await h.submit(); noWrites(h); });
await check('submit while parcel route is closed now: zero storage writes, zero POSTs', async () => { const h = harness({ routeClosedNow: true }); await h.submit(); noWrites(h); });
await check('submit while a promo check runs: zero storage writes, zero POSTs', async () => { const h = harness({ checking: true }); await h.submit(); noWrites(h); });
await check('submit while locating: zero storage writes, zero POSTs', async () => { const h = harness({ locating: true }); await h.submit(); noWrites(h); });
await check('SHIP-16: a parcel without the prohibited-goods confirmation: zero storage writes, zero POSTs', async () => { const h = harness({ goodsOk: false }); await h.submit(); noWrites(h); });
await check('pending replay while locating: zero storage writes, zero POSTs (retry button is disabled then)', async () => {
  const cmd = pendingCommand(), h = harness({ pending: cmd, scheduledFor: pastSlot, locating: true }); await h.submit(); noWrites(h);
});
// Existing guards must keep holding.
await check('submit while a send is in flight does nothing', async () => { const h = harness(); h.context.sending.current = true; await h.submit(); noWrites(h); });
await check('submit before the form is ready does nothing', async () => { const h = harness({ ready: false }); await h.submit(); noWrites(h); });
await check('submit for an unavailable service without pending does nothing', async () => { const h = harness({ available: false }); await h.submit(); noWrites(h); });

await check('same-day submit after the cutoff: zero storage writes, zero POSTs', async () => { const h = harness({ priority: 'same_day', sameDayOpen: false }); await h.submit(); noWrites(h); });
await check('same-day with a scheduled slot posts standard (same day is booked now)', async () => {
  const h = harness({ priority: 'same_day', scheduledFor: Date.now() + 3 * 60 * 60_000 });
  await h.submit();
  assert.equal(h.calls.posts.length, 1);
  assert.equal(h.calls.posts[0].body.priority, undefined, 'no same_day on a scheduled booking');
});
// Horizon 2 Pillar 4: cash sends the body cash bookings always had; a non-cash rail is saved and sent, without a cash payer.
await check('a cash booking stores and posts no payment method, with its cash payer', async () => {
  const h = harness();
  await h.submit();
  const stored = readBooking(h.calls.writes[0].value);
  assert.equal(stored.payload.paymentMethod, undefined);
  assert.equal(stored.payload.cashPayer, 'sender');
  assert.deepEqual(h.calls.posts, [{ path: '/orders', body: orderRequest(stored) }]);
});
await check('a card booking stores and posts its rail and no cash payer', async () => {
  const h = harness({ payCash: false, selectedRail: 'card' });
  await h.submit();
  const stored = readBooking(h.calls.writes[0].value);
  assert.equal(stored.payload.paymentMethod, 'card');
  assert.equal(stored.payload.cashPayer, undefined);
  assert.equal(h.calls.posts[0].body.paymentMethod, 'card');
  assert.equal('cashPayer' in h.calls.posts[0].body, false);
});
await check('same-day submit before the cutoff stores and posts the attribute', async () => {
  const h = harness({ priority: 'same_day' });
  await h.submit();
  const stored = readBooking(h.calls.writes[0].value);
  assert.equal(stored.payload.priority, 'same_day');
  assert.deepEqual(h.calls.posts, [{ path: '/orders', body: orderRequest(stored) }]);
});
// G-U-04: a ride for someone else needs a valid rider phone and the booker's consent before anything is stored or sent.
const rideFor = { service: 'ride', option: '1', detail: '', goodsOk: false, cashPayer: undefined, forOther: true };
await check('G-U-04: a ride for someone else without a rider phone: zero storage writes, zero POSTs', async () => { const h = harness({ ...rideFor, riderOk: true }); await h.submit(); noWrites(h); });
await check('G-U-04: a ride for someone else with an invalid rider phone: zero storage writes, zero POSTs', async () => { const h = harness({ ...rideFor, riderPhone: '12345', riderOk: true }); await h.submit(); noWrites(h); });
await check('G-U-04: a ride for someone else without consent: zero storage writes, zero POSTs', async () => { const h = harness({ ...rideFor, riderPhone: '0599740101' }); await h.submit(); noWrites(h); });
await check('G-U-04: a ride for someone else sends the rider phone and consent; a ride for oneself sends neither', async () => {
  const h = harness({ ...rideFor, riderPhone: ' 0599740101 ', riderOk: true });
  await h.submit();
  const stored = readBooking(h.calls.writes[0].value);
  assert.equal(stored.payload.pickupContact, '0599740101');
  assert.equal(stored.payload.riderConsent, true);
  assert.deepEqual(h.calls.posts, [{ path: '/orders', body: orderRequest(stored) }]);
  assert.equal(h.calls.posts[0].body.riderConsent, true);
  const self = harness({ ...rideFor, forOther: false, riderPhone: '0599740101', riderOk: true });
  await self.submit();
  const own = readBooking(self.calls.writes[0].value);
  assert.ok(!('pickupContact' in own.payload) && !('riderConsent' in own.payload), 'switched off: no rider travels');
  const parcel = harness({ forOther: true, riderPhone: '0599740101', riderOk: true });
  await parcel.submit();
  const sent = readBooking(parcel.calls.writes[0].value);
  assert.ok(!('pickupContact' in sent.payload) && !('riderConsent' in sent.payload), 'a parcel never carries a rider');
  // Recovery validation: malformed or empty persisted pickupContact must be rejected by readBooking even with riderConsent: true.
  const validSaved = JSON.parse(h.calls.writes[0].value);
  for (const badPhone of ['', '   ', '12345', 'not-a-phone']) {
    const tampered = JSON.stringify({ ...validSaved, payload: { ...validSaved.payload, pickupContact: badPhone, riderConsent: true } });
    assert.throws(() => readBooking(tampered), /invalid_pending_booking/, `readBooking rejects invalid persisted rider phone ${JSON.stringify(badPhone)}`);
  }
  // Server rider_consent_needed error reveals the rider section, marks rider invalid, and shows c.riderAgreed (no generic fallback).
  const shown = { forOther: null, invalid: null, error: null, announced: [] };
  const consentH = harness({ ...rideFor, riderPhone: '0599740101', riderOk: true });
  consentH.context.api = async () => { throw new consentH.context.ApiError('rider_consent_needed', 400); };
  consentH.context.errorCode = e => e?.message;
  consentH.context.Platform = { OS: 'android' };
  consentH.context.setForOther = v => { shown.forOther = v; };
  consentH.context.setInvalid = fn => { shown.invalid = typeof fn === 'function' ? fn({}) : fn; };
  consentH.context.setError = v => { shown.error = v; };
  consentH.context.AccessibilityInfo = { announceForAccessibility: v => shown.announced.push(v) };
  await consentH.submit();
  assert.equal(shown.forOther, true, 'rider_consent_needed reveals rider section');
  assert.equal(shown.invalid?.rider, 'fieldRequired', 'rider_consent_needed marks rider consent invalid');
  assert.equal(shown.error, 'fixMarked', 'rider_consent_needed shows actionable fixMarked error without affirming consent');
  assert.equal(shown.announced.length, 1, 'rider_consent_needed announces error for screen readers');
});

// Legitimate valid submission.
await check('valid submission: command stored, POST /orders with its exact wire body, slot cleared, navigates', async () => {
  const h = harness();
  await h.submit();
  assert.equal(h.calls.writes[0].key, pendingKey(101));
  assert.equal(h.calls.writes[0].secure, true);
  const stored = readBooking(h.calls.writes[0].value);
  assert.equal(stored.payload.service, 'parcel');
  assert.equal(stored.payload.cashPayer, 'sender');
  assert.equal(stored.payload.pieceCount, 1);
  assert.equal(stored.payload.quotedPrice, 48);
  assert.equal(stored.payload.contact, '0599123456');
  assert.deepEqual(h.calls.posts, [{ path: '/orders', body: orderRequest(stored) }]);
  assert.deepEqual(h.calls.writes[1], { key: pendingKey(101), value: null, secure: true });
  assert.deepEqual(h.calls.navigations, ['/order/555']);
  assert.equal(h.context.sending.current, false);
});

// Frozen pending replay: expired schedule is allowed and fresh quote/promo guards must not block it.
await check('pending replay with an expired slot keeps exact command identity/payload and ignores fresh quote/promo guards', async () => {
  const cmd = pendingCommand(), h = harness({ pending: cmd, scheduledFor: pastSlot, quoting: true, checking: true });
  await h.submit();
  assert.ok(pastSlot < Date.now() + 60 * 60_000, 'precondition: the slot is expired for a fresh submit');
  assert.equal(h.calls.posts.length, 1);
  assert.equal(h.calls.posts[0].path, '/orders');
  assert.deepEqual(h.calls.posts[0].body, orderRequest(cmd), 'the POST replays the frozen command, not the edited form');
  assert.equal(h.calls.posts[0].body.requestId, cmd.requestId);
  assert.equal(h.calls.posts[0].body.scheduledFor, pastSlot);
  const stored = readBooking(h.calls.writes[0].value);
  assert.equal(stored.requestId, cmd.requestId, 'same command identity');
  assert.deepEqual(stored.payload, cmd.payload, 'same frozen payload');
});

for (const [status, code] of [[409, 'too_many_searching'], [403, 'pending_approval'], [409, 'quote_expired'], [409, 'booking_command_expired']]) {
  await check(`pending retry ${status} ${code} keeps recovery and checks its receipt`, async () => {
    const cmd = pendingCommand(), h = harness({ pending: cmd, scheduledFor: pastSlot });
    const checks = [];
    h.context.checkPending = async command => { checks.push(command.requestId); };
    h.context.api = async () => { const error = new h.context.ApiError(code, status); error.code = code; throw error; };
    await h.submit();
    assert.equal(h.calls.writes.some(write => write.value === null), false, 'a retry refusal cannot prove an earlier POST did not commit');
    assert.equal(h.state.pending.requestId, cmd.requestId);
    assert.deepEqual(checks, [cmd.requestId]);
  });
}
await check('a fresh definitive refusal can clear its never-retried command', async () => {
  const h = harness();
  h.context.api = async () => { const error = new h.context.ApiError('too_many_searching', 409); error.code = 'too_many_searching'; throw error; };
  await h.submit();
  assert.equal(h.calls.writes.at(-1).value, null);
  assert.equal(h.state.pending, null);
});

// applyPromo must not start while the form is locked or a quote/promo check state is live.
for (const [label, overrides] of [
  ['locked: busy', { busy: true }], ['locked: pending', { pending: pendingCommand() }], ['locked: not ready', { ready: false }],
  ['locked: locating', { locating: true }], ['locked: service unavailable', { available: false }],
  ['route not chosen', { routeChosen: false }], ['invalid freight scope', { scopeInvalid: true }], ['missing freight pins', { freightPinsMissing: true }],
  ['quoting', { quoting: true }], ['quoteFailed', { quoteFailed: true }], ['checking (shared by the request footer controls)', { checking: true }],
]) {
  await check(`applyPromo cannot start while ${label}: no /promos/check, checking never set`, async () => {
    const h = harness(overrides);
    await h.applyPromo('SAVE5');
    assert.equal(h.calls.posts.some(p => p.path === '/promos/check'), false, 'no promo check may start');
    assert.equal(h.calls.setChecking.includes(true), false, 'checking must not be set');
  });
}
await check('applyPromo checks the typed code against the current price and service', async () => {
  const h = harness();
  await h.applyPromo('SAVE5');
  assert.deepEqual(h.calls.posts, [{ path: '/promos/check', body: { code: 'SAVE5', price: 48, service: 'parcel' } }]);
  assert.deepEqual(h.calls.setPromo, [{ code: 'SAVE5', discount: 5, price: 48, service: 'parcel' }]);
  assert.deepEqual(h.calls.setChecking, [true, false]);
});

await bookingQuoteHoldCases({ source, harness, check, pendingCommand });

if (failures.length) {
  console.error(`\n${failures.length} guard check(s) FAIL on this checkout:`);
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log('\nBooking submit/promo guard checks all passed');
