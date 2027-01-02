import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { againForm, newBooking, orderRequest, pendingOutcome, pendingReleasable, pendingSettlesAt, pickupForm, readBooking } from '../src/booking.ts';
import { deadlineMilliseconds, noteServerDate } from '../src/api-clock.ts';
import { copy, fill } from '../src/copy.ts';
import { offlineSummary, readOfflineSummary } from '../src/offline-summary.ts';
import { receiptActions } from '../src/receipt-actions.ts';
import { doorCashStep, receiptPaymentSummary, receiptTotal } from '../src/receipt-payment.ts';
import { clampParcelPieceCount, isServiceStop, isValidPhone, sameDayBookingOpen } from '../src/model.ts';
import { bookingProblems, buildBookingCommand, classifyBookingApiError, quoteHoldExpired } from '../src/booking-submit.ts';

const source = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const slice = (from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${from} must come before ${to}`);
  return source.slice(start, end);
};
const restore = slice('  useEffect(() => {\n    let mounted = true;', 'storageAttempt]);');
const retry = source.match(/^  const retryStorage = [^\n]+;/m)?.[0];
const availability = slice('  async function retryAvailability() {', '  // Per-field problems');
const reconcile = slice('  const checkPending = useCallback(', '  useEffect(() => {\n    let mounted = true;');
const actions = slice('  async function submit() {', '  const located');

// Screen readers hear the recovery state change (checking → until → absent) without moving focus (review 8 Nov).
assert.match(source, /<View accessibilityLiveRegion="polite"><Txt variant="caption" style=\{\{ marginTop: 4 \}\}>\{resolving \? c\.bookingRecoveryChecking/, 'the recovery status line is a live region');

// A refused retry leaves the answer unknown until the command's deadline; the card names that time and re-checks by itself.
{
  const command = newBooking({ service: 'parcel' });
  const settles = pendingSettlesAt(command);
  assert.equal(pendingOutcome({ orderId: null }, command, settles - 1).state, 'unknown', 'still unknown just before the settle time');
  assert.equal(pendingOutcome({ orderId: null }, command, settles + 1).state, 'absent', 'a real absence just after it');
  assert.equal(pendingSettlesAt({}), null, 'a command without a deadline never claims a time');
  assert.match(source, /setTimeout\(recheck, Math\.max\(0, settlesAt - Date\.now\(\)\) \+ 1_000\)/, 'the screen re-checks at the deadline');
  assert.match(source, /again = setInterval\(recheck, 15_000\)/, 'and keeps re-checking while the answer stays unknown');
  assert.match(source, /clearTimeout\(timer\); clearInterval\(again\);/, 'both timers stop with the screen');
  // A skewed device clock: the deadline is server time, the timer runs on the device.
  noteServerDate(new Date(Date.now() + 60_000).toUTCString(), Date.now());
  assert.ok(Math.abs(pendingSettlesAt(command) - (settles - 60_000)) < 2_000, 'a device a minute behind the server unlocks a minute earlier on its own clock');
  noteServerDate(new Date().toUTCString(), Date.now()); // back to no skew for the checks below
  assert.match(source, /fill\(c\.bookingRecoveryUntil, \{ t: time\(settlesAt\) \}\)/, 'the card says when Edit and Discard unlock');
}
const compile = text => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const pending = newBooking({ service: 'parcel', option: 'small', pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: null,
  pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599123456', detail: 'Box', loadingHelp: false, shared: false, quotedPrice: 20 });
const legacy = { requestId: pending.requestId, payload: { ...pending.payload, dropoffCity: 'gaza', pricing: 'smart' } };
const settle = async () => { for (let n = 0; n < 16; n++) await Promise.resolve(); };
class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }

function screen(saved = null, params = { again: '42' }, homeDestination = null) {
  const state = { ready: false, copyFailed: false, error: '', refreshingAvailability: false, attempts: 0, copies: 0, checks: 0, quotes: 0,
    applied: [], navigated: [], posted: [], outcome: null, pending: null, cashPayer: 'sender' };
  let effect, held, heldStorage, failCopy = true, failRefresh = false;
  let receipt = async () => ({ orderId: null });
  let old = { id: 42, ...pending.payload, pickupPoint: null, dropoffPoint: null };
  let post = async () => ({ id: 42 });
  let cachedPlaces = null;
  const context = {
    takeFormDraft: async () => null, readBookingDraft: () => null, servicesNow: () => ['ride', 'parcel'],
    readBooking, newBooking, pendingOutcome, orderRequest, bookingProblems, buildBookingCommand, classifyBookingApiError, quoteHoldExpired, deadlineMilliseconds,
    clampParcelPieceCount, isServiceStop, isValidPhone, ApiError, errorCode: error => error.message,
    scopeIncomplete: false, routeChosen: true, scheduledFor: null, sameDayOpen: true, sameDayAllowed: true,
    sharedSeats: false, price: 22, declaredScope: null, askCaptainOffline: false, applied: null, smart: null,
    readHomeDestination: () => null, loadHomePlacesCache: async () => cachedPlaces, accountId: 1, savedKey: 'booking.1', params, homeDestination,
    copied: { current: null }, latest: { current: null }, pickupTouched: { current: false },
    placesRequest: { current: Promise.resolve({ saved: [{ id: 3, city: 'nablus', note: 'Saved gate' }] }) },
    applyHomeDestination: place => { state.applied.push(place.note); },
    useEffect: fn => { effect = fn; },
    useCallback: fn => fn, apiSessionRevision: () => 0, reading: { current: false }, settled: { current: false },
    storage: { get: async () => { if (heldStorage) await heldStorage; return saved; }, set: async (_key, value) => { saved = value; } },
    api: async (path, body) => {
      if (path === '/orders') { state.posted.push(body); return post(body); }
      if (path.startsWith('/orders/commands/')) { state.checks++; return receipt(decodeURIComponent(path.slice('/orders/commands/'.length))); }
      state.copies++;
      if (failCopy) throw new Error('network');
      return old;
    },
    router: { replace: path => { state.navigated.push(path); } },
    againForm, pickupForm, freightDraftFromScope: () => ({}), sameDayBookingOpen, serverOffset: () => 0,
    c: { orderAgainFailed: 'copy failed', bookingStorageError: 'storage failed', placeUnavailable: 'place unavailable',
      err_invalid_city: 'invalid city', bookingOfflineSaved: 'saved offline' }, err: error => error.message,
    get pending() { return state.pending; },
    get forOtherRide() { return state.service === 'ride' && !!state.forOther; },
    get releasable() { return pendingReleasable(state.outcome); },
    busy: false, sending: { current: false }, alive: { current: true },
    submitBlocked: false, fixMarked: { current: false }, haptic: { tap() {}, error() {}, success() {} },
    setOutcome: value => { state.outcome = value; }, setResolving: () => {}, setBusy: () => {}, setSheetOpen: () => {}, setInvalid: () => {},
    get refreshingAvailability() { return state.refreshingAvailability; },
    refresh: async report => { assert.equal(report, true); if (held) await held; if (failRefresh) throw new Error('offline'); },
    requote: () => { state.quotes++; },
    setReady: value => { state.ready = value; }, setCopyFailed: value => { state.copyFailed = value; }, setError: value => { state.error = value; }, get cashPayer() { return state.cashPayer; }, setCashPayer: value => { state.cashPayer = value; }, setShared: () => {},
    payCash: true, selectedRail: 'cash', setRailChoice: value => { state.railChoice = value; }, // Horizon 2 Pillar 4: Palestine books cash
    setRefreshingAvailability: value => { state.refreshingAvailability = value; }, setStorageAttempt: fn => { state.attempts = fn(state.attempts); },
  };
  for (const name of ['Pending', 'Service', 'PickupCity', 'DropoffCity', 'PickupChosen', 'DropoffChosen', 'Step', 'PickupPoint', 'DropoffPoint',
    'PickupNote', 'DropoffNote', 'Contact', 'Detail', 'Option', 'PieceCount', 'LoadingHelp', 'Freight', 'LoadingHours', 'RecipientName', 'RecipientPhone',
    'ForOther', 'RiderPhone', 'RiderOk', 'GoodsOk', 'Priority', 'OfflineAskedFor', 'When', 'Slot', 'SameFrom', 'CopiedFrom', 'Field']) {
    const key = name[0].toLowerCase() + name.slice(1);
    if (name !== 'Pending') Object.defineProperty(context, key, { get: () => state[key] });
    context[`set${name}`] = value => { state[key] = value; };
  }
  runInNewContext(compile(`${reconcile}\n${actions}\n${retry}\n${availability}
    Object.assign(globalThis, { retry: retryStorage, availability: retryAvailability, submit, release, checkPending });\n${restore}`), context);
  return { state, context, mount: () => effect(), allowCopy: (record = old) => { failCopy = false; old = record; },
    failRefresh: () => { failRefresh = true; }, hold: promise => { held = promise; }, holdStorage: promise => { heldStorage = promise; },
    discardStorage: () => { saved = null; }, saved: () => saved, receipt: value => { receipt = async () => value; }, readReceipt: handler => { receipt = handler; }, post: handler => { post = handler; },
    setCachedPlaces: value => { cachedPlaces = value; } };
}

let releaseStorage;
const abandoned = screen(); abandoned.state.copyFailed = true;
abandoned.holdStorage(new Promise(resolve => { releaseStorage = resolve; }));
const cleanup = abandoned.mount();
assert.equal(abandoned.state.copyFailed, true, 'mount does not synchronously reset copy state before storage returns');
cleanup(); releaseStorage(); await settle();
assert.equal(abandoned.state.copyFailed, true, 'late storage cannot reset an unmounted form');
assert.equal(abandoned.state.copies, 0);

const failed = screen(); failed.mount(); await settle();
assert.equal(failed.state.ready, true, 'a failed copy still allows manual entry');
assert.equal(failed.state.copyFailed, true, 'the failed copy exposes its own Retry');
failed.context.retry();
assert.equal(failed.state.ready, false, 'Retry locks editing until pending storage has been checked again');
failed.allowCopy(); failed.mount(); await settle();
assert.equal(failed.state.copyFailed, false);
assert.equal(failed.state.copies, 2);
assert.equal(failed.context.copied.current, '42:undefined');

const recovery = screen(JSON.stringify(pending)); recovery.mount(); await settle();
assert.equal(recovery.state.copies, 0, 'stored commands take precedence over order-again copying');
assert.equal(recovery.state.checks, 1);
await recovery.context.availability();
assert.equal(recovery.state.quotes, 0, 'availability Retry cannot re-quote a frozen command');

// G-U-04: a pending ride for someone else comes back with the rider's phone and the booker's consent, still frozen.
const forOther = newBooking({ service: 'ride', option: '1', pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: null,
  pickupNote: 'Gate', dropoffNote: 'Square', contact: '0599123456', detail: '', loadingHelp: false, shared: false, quotedPrice: 20,
  pickupContact: '0599740101', riderConsent: true });
const riderRecovery = screen(JSON.stringify(forOther)); riderRecovery.mount(); await settle();
assert.equal(riderRecovery.state.checks, 1, 'the stored ride command is recovered');
assert.deepEqual([riderRecovery.state.forOther, riderRecovery.state.riderPhone, riderRecovery.state.riderOk], [true, '0599740101', true]);
const plainRecovery = screen(JSON.stringify(pending)); plainRecovery.mount(); await settle();
assert.deepEqual([plainRecovery.state.forOther, plainRecovery.state.riderPhone, plainRecovery.state.riderOk], [false, '', false],
  'a command without a rider restores the section off');
for (const bad of [{ pickupContact: '0599740101' }, { riderConsent: true }, { pickupContact: '0599740101', riderConsent: 'yes' }])
  assert.throws(() => readBooking(JSON.stringify({ ...forOther, payload: { ...forOther.payload, pickupContact: undefined, riderConsent: undefined, ...bad } })),
    /invalid_pending_booking/, `a rider phone never restores without consent, nor consent without a phone: ${JSON.stringify(bad)}`);
assert.throws(() => readBooking(JSON.stringify({ ...pending, payload: { ...pending.payload, pickupContact: '0599740101', riderConsent: true } })),
  /invalid_pending_booking/, 'only a ride carries a rider');

const shortcut = screen(JSON.stringify(pending), { saved: '3' }, 'saved:3');
shortcut.mount(); await settle();
assert.equal(shortcut.state.checks, 1);
assert.deepEqual(shortcut.state.applied, [], 'the pending command wins over the Home shortcut');
shortcut.discardStorage(); // Edit released the pending command, then changing language restarts hydration.
shortcut.mount(); await settle();
assert.deepEqual(shortcut.state.applied, [], 'changing language cannot apply a shortcut after Edit');

const missing = screen(null, { saved: '4' }, 'saved:4');
missing.mount(); await settle();
missing.context.placesRequest.current = Promise.resolve({ saved: [{ id: 4, city: 'nablus', note: 'Late gate' }] });
missing.mount(); await settle();
assert.deepEqual(missing.state.applied, [], 'a missing shortcut cannot apply later, after the search becomes editable');

const offlineSaved = screen(null, { saved: '9' }, 'saved:9');
offlineSaved.context.placesRequest.current = Promise.reject(new Error('network'));
offlineSaved.setCachedPlaces({
  schemaVersion: 1, accountId: 1, savedAt: Date.now(),
  saved: [{ id: 9, label: 'home', city: 'ramallah', note: 'Cached Home', point: { latitude: 31.9038, longitude: 35.2034 } }],
  recent: [], shopDelivery: null,
});
offlineSaved.mount(); await settle();
assert.deepEqual(offlineSaved.state.applied, ['Cached Home'], 'offline saved shortcut falls back to per-account home places cache');
assert.equal(offlineSaved.state.error, '');

const offlineBadSaved = screen(null, { saved: '10' }, 'saved:10');
offlineBadSaved.context.placesRequest.current = Promise.reject(new Error('network'));
offlineBadSaved.setCachedPlaces({
  schemaVersion: 1, accountId: 1, savedAt: Date.now(),
  saved: [{ id: 10, label: 'other', city: 'gaza', note: 'Inactive city', point: { latitude: 31.5017, longitude: 34.4668 } }],
  recent: [], shopDelivery: null,
});
offlineBadSaved.mount(); await settle();
assert.deepEqual(offlineBadSaved.state.applied, [], 'cached saved place in inactive city is refused');
assert.equal(offlineBadSaved.state.error, 'place unavailable');

const recent = screen(null, { again: '42', keep: 'dropoff' }, '42:dropoff');
recent.allowCopy({ id: 42, ...legacy.payload });
recent.mount(); await settle();
assert.equal(recent.state.error, 'place unavailable');
assert.equal(recent.state.copyFailed, false, 'an excluded recent destination offers manual entry');
assert.deepEqual(recent.state.applied, []);

const recentSupported = screen(null, { again: '42', keep: 'dropoff' }, '42:dropoff');
recentSupported.allowCopy(); recentSupported.mount(); await settle();
assert.deepEqual(recentSupported.state.applied, ['Door'], 'a supported recent destination still carries over');

for (const edit of [true, false]) {
  const excluded = screen(JSON.stringify(legacy), {});
  excluded.mount(); await settle();
  assert.equal(excluded.state.outcome.state, 'unknown', 'an older server’s missing receipt leaves the legacy command frozen');
  excluded.post(async () => { throw new ApiError(400, 'invalid_city'); });
  await excluded.context.submit(); await settle();
  assert.equal(excluded.state.outcome.state, 'unknown', 'the POST error alone cannot settle an earlier attempt');
  await excluded.context.release(edit);
  assert.ok(excluded.saved(), 'Edit and Discard wait for authoritative absence');
  excluded.post(async () => {
    excluded.receipt({ orderId: null, rejection: 'invalid_city' });
    throw new ApiError(undefined, 'network');
  });
  await excluded.context.submit(); await settle();
  assert.equal(excluded.state.outcome.state, 'absent', 'the confirmed rejection unlocks after a lost response');
  assert.deepEqual(excluded.state.posted, [orderRequest(legacy), orderRequest(legacy)], 'each retry preserves the legacy wire payload');
  await excluded.context.release(edit);
  assert.equal(excluded.saved(), null);
  if (edit) {
    assert.equal(excluded.state.pickupCity, 'ramallah');
    assert.equal(excluded.state.pickupChosen, true);
    assert.equal(excluded.state.dropoffChosen, false);
    assert.equal(excluded.state.field, 'dropoff');
    assert.equal(excluded.state.step, 'search');
  } else assert.deepEqual(excluded.state.navigated, ['/']);
}

const known = screen(JSON.stringify(legacy), {});
known.receipt({ orderId: 81 }); known.mount(); await settle();
assert.deepEqual(known.state.navigated, ['/order/81'], 'a historical Gaza command still recovers its committed order');
assert.equal(known.saved(), null);
assert.deepEqual(known.state.posted, []);

const ordinary = screen(JSON.stringify(pending), {});
ordinary.mount(); await settle();
await ordinary.context.submit();
assert.deepEqual(ordinary.state.posted, [orderRequest(pending)]);
assert.deepEqual(ordinary.state.navigated, ['/order/42']);
assert.equal(ordinary.saved(), null);

const unavailable = screen(); unavailable.failRefresh(); await unavailable.context.availability();
assert.equal(unavailable.state.error, 'offline', 'explicit Retry makes network failure visible');
assert.equal(unavailable.state.refreshingAvailability, false);
let release; const switched = screen(); switched.hold(new Promise(resolve => { release = resolve; }));
const refreshing = switched.context.availability(); switched.context.alive.current = false; release(); await refreshing;
assert.equal(switched.state.quotes, 0, 'a late refresh cannot change the unmounted account form');

assert.match(source, /onRetry=\{[^\n]*copyFailed[^\n]*retryStorage/);
assert.match(source, /copyFailed && !pending/);
assert.match(source, /onPress=\{retryAvailability\}/);
console.log('Booking recovery, copy and availability checks passed');


// Exercise the real Book actions from a new submit, not only a hand-built pending fixture. A new VM per
// relaunch gets only the persisted bytes; the synthetic authority sees the actual wire commands.
for (const { firstCommitted, cashPayer } of [{ firstCommitted: true, cashPayer: 'recipient' }, { firstCommitted: false, cashPayer: 'sender' }]) {
  test(`parcel Gate A: ${firstCommitted ? 'committed reply lost; reopen and recover without POST' : 'transport lost before commit; replay the same wire command'}`, async () => {
    const first = screen(null, {});
    const unmount = first.mount();
    await settle();
    assert.equal(first.state.ready, true);
    const parcel = {
      service: 'parcel', option: 'small', pickupCity: 'ramallah', dropoffCity: 'nablus',
      pickupPoint: { latitude: 31.9038, longitude: 35.2034 },
      dropoffPoint: { latitude: 32.2211, longitude: 35.2544 },
      pickupNote: 'Fixture Gate', dropoffNote: 'Fixture Door', detail: 'Fixture Box', contact: '0599000001',
      recipientName: 'Fixture Recipient', recipientPhone: '0599000002',
      pieceCount: 2, cashPayer, loadingHelp: false,
    };
    Object.assign(first.state, parcel, { priority: 'standard', goodsOk: true, pickupChosen: true, dropoffChosen: true });
    let online = false;
    let firstWire;
    const orders = new Map();
    const committed = wire => {
      if (!orders.has(wire.requestId)) orders.set(wire.requestId, { ...wire, id: 81, customerId: 1, price: 22, discount: 0, status: 'searching' });
      return orders.get(wire.requestId);
    };
    const readReceipt = async id => {
      assert.equal(id, firstWire.requestId, 'receipt lookup is keyed to this exact command');
      if (!online) throw new ApiError(undefined, 'network');
      return { orderId: orders.get(id)?.id ?? null };
    };
    first.readReceipt(readReceipt);
    first.post(async wire => {
      firstWire = wire;
      assert.deepEqual(orderRequest(readBooking(first.saved())), wire, 'save the fully formed command before it can go out');
      assert.equal(wire.cashPayer, cashPayer);
      assert.equal(wire.pieceCount, 2);
      assert.equal(wire.quotedPrice, 22);
      assert.equal(wire.paymentMethod, undefined, 'cash never needs a digital rail in this flow');
      if (firstCommitted) committed(wire);
      throw new ApiError(undefined, 'network');
    });
    await first.context.submit();
    await settle();
    assert.equal(first.state.error, 'saved offline');
    assert.equal(first.state.outcome.state, 'unknown');
    assert.deepEqual(first.state.navigated, []);
    const durableBytes = first.saved();
    assert.ok(durableBytes);
    unmount();
    first.context.alive.current = false;

    const reopened = screen(durableBytes, {});
    let connectedRetry = 0;
    reopened.readReceipt(readReceipt);
    reopened.post(async wire => {
      assert.equal(online, true, 'mount/reconciliation must not make a POST');
      assert.deepEqual(wire, firstWire, 'a retry keeps the same id, expiry, stops, cash payer and amount');
      assert.deepEqual(orderRequest(readBooking(reopened.saved())), wire, 'retry is persisted before sending too');
      connectedRetry++;
      return committed(wire);
    });
    reopened.mount();
    await settle();
    assert.equal(reopened.state.outcome.state, 'unknown');
    assert.equal(reopened.state.checks, 1);
    assert.deepEqual(reopened.state.posted, []);
    assert.deepEqual(reopened.state.navigated, []);
    for (const [key, value] of Object.entries(parcel)) assert.deepEqual(reopened.state[key], value, `offline relaunch restores ${key}`);
    assert.equal(reopened.saved(), durableBytes);
    await reopened.context.release(true);
    await reopened.context.release(false);
    assert.equal(reopened.saved(), durableBytes, 'unreachable receipt is not permission to Edit or Discard');

    online = true;
    await reopened.context.checkPending(reopened.state.pending);
    if (!firstCommitted) {
      assert.equal(reopened.state.outcome.state, 'unknown', 'an empty receipt before the deadline still cannot release the draft');
      assert.equal(orders.size, 0);
      assert.deepEqual(reopened.state.navigated, []);
      await reopened.context.submit();
    }
    assert.equal(connectedRetry, firstCommitted ? 0 : 1);
    assert.equal(orders.size, 1);
    assert.deepEqual(reopened.state.navigated, ['/order/81'], 'open only the original authoritative order');
    assert.equal(reopened.saved(), null);
    await reopened.context.checkPending(readBooking(durableBytes));
    assert.deepEqual(reopened.state.navigated, ['/order/81'], 'a late/repeated receipt cannot navigate again');

    const order = orders.get(firstWire.requestId);
    const now = 1_800_000_000_000;
    const bytes = JSON.stringify(offlineSummary(1, 'customer', [order], now));
    const onlySummary = [{ id: 81, service: 'parcel', status: 'searching', pickupCity: 'ramallah', dropoffCity: 'nablus', scheduledFor: null }];
    assert.deepEqual(JSON.parse(bytes).orders, onlySummary);
    assert.deepEqual(readOfflineSummary(JSON.parse(bytes), now + 1, 60_000).orders, onlySummary,
      'the confirmed offline reopen is an order/city/status summary, not the precise draft or a payable receipt');
    assert.equal(readOfflineSummary(JSON.parse(bytes), now + 60_000, 60_000), null);

    const ended = { ...order, status: 'completed' };
    assert.equal(receiptTotal(ended), 22);
    assert.equal(doorCashStep({ ...order, status: 'at_pickup' }, true), cashPayer === 'sender');
    assert.equal(doorCashStep({ ...order, status: 'in_transit' }, true), cashPayer === 'recipient');
    for (const language of ['en', 'ar']) {
      const c = copy[language], money = value => `₪${value}`;
      assert.equal(receiptPaymentSummary(c, 'customer', ended, money, fill, language).line, c.paymentUnconfirmed,
        'an order and a cash total do not themselves prove cash collection');
      const collected = { ...ended, collected: { cents: 2200, reason: null } };
      assert.equal(receiptPaymentSummary(c, 'customer', collected, money, fill, language).line, fill(c.cashRecordedByDriver, { a: money(22) }));
    }
    const again = receiptActions(ended, 'customer').again;
    assert.deepEqual(again, { kind: 'book', href: { pathname: '/book', params: { again: '81', service: 'parcel' } } });
    const newDraft = screen(null, again.href.params);
    newDraft.allowCopy(ended);
    newDraft.mount();
    await settle();
    assert.equal(newDraft.state.ready, true);
    assert.equal(newDraft.state.copiedFrom, order.id);
    assert.equal(newDraft.state.pickupNote, parcel.pickupNote);
    assert.equal(newDraft.state.dropoffNote, parcel.dropoffNote);
    assert.equal(newDraft.state.pieceCount, 1, 'Order Again starts a fresh order, unlike Retry');
    assert.equal(newDraft.state.pending, null);
    assert.equal(newDraft.saved(), null);
    assert.deepEqual(newDraft.state.posted, [], 'merely opening Order Again does not issue a new order or collect money');
  });
}
