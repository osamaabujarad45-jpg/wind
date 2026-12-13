import assert from 'node:assert/strict';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isServiceStop } from '../src/model.ts';

// Exercise the real booking callbacks with a GPS provider that replies after cancellation.
const source = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// A slow GPS label must not become the landmark of a swapped pickup.
{
  const handlers = source.slice(source.indexOf('  const describe ='), source.indexOf('  async function locate()'))
    + source.slice(source.indexOf('  const swapStops ='), source.indexOf('  const edit_ ='));
  const code = ts.transpileModule(handlers + '\nglobalThis.handlers = { adoptFix, swapStops };',
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const fail of [false, true]) for (const dropoffNote of ['', 'Nablus landmark']) {
    const point = { latitude: 31.9, longitude: 35.2 };
    const reply = Promise.withResolvers();
    const noop = () => {};
    let note = '';
    const ctx = {
      useRef: current => ({ current }), reversePlace: () => reply.promise, city: en => ({ en }), language: 'en',
      pickupNow: { current: { city: 'ramallah', chosen: true } }, pickupTouched: { current: true },
      pickupCity: 'ramallah', dropoffCity: 'nablus', pickupChosen: true, dropoffChosen: true, pickupNote: '', dropoffNote,
      pickupPoint: point, dropoffPoint: { latitude: 32.22, longitude: 35.26 }, pickupTitle: '', dropoffTitle: '',
      setPickupCity: noop, setPickupChosen: noop, setPickupPoint: noop, setGpsPoint: noop,
      setPickupNote: value => { note = typeof value === 'function' ? value(note) : value; },
      setDropoffCity: noop, setDropoffChosen: noop, setDropoffPoint: noop, setDropoffNote: noop,
      haptic: { tap: noop }, setSwapNotice: noop, setInvalid: noop, invalid: {}, fill: noop, c: {},
    };
    runInNewContext(code, ctx);
    ctx.handlers.adoptFix({ city: 'ramallah', point, accuracy: 9 });
    ctx.handlers.swapStops();
    if (fail) reply.reject(new Error('offline')); else reply.resolve({ name: 'Ramallah old market' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(note, dropoffNote, 'the old GPS label or town fallback cannot change the swapped pickup');
  }
}

const locate = source.slice(source.indexOf('  async function locate() {'), source.indexOf('  // Opening the screen reuses consent'));
const confirm = source.slice(source.indexOf('  function confirmPinSpot() {'), source.indexOf('  useEffect(() => {\n    const leave', source.indexOf('  function confirmPinSpot() {')));
const gesture = source.match(/onGesture=\{(\(\) => \{[^\n]*\})\}/)?.[1];
assert.ok(locate.includes('pickupLocation') && confirm.includes('applyPlace') && gesture, 'booking callbacks must be present');
let resolveFix, signal, cameraWrites = 0, confirmed = 0, locating = false;
const context = {
  AbortController, locationRequest: { current: null }, pickupTouched: { current: false }, cancelIncomingShare() {}, step: 'pin', pinFor: 'pickup',
  pickupLocation: next => { signal = next; return new Promise(resolve => { resolveFix = resolve; }); },
  get locating() { return locating; }, mapReady: true, pinMoving: false, pinPoint: { latitude: 31.9, longitude: 35.2 }, pinServed: 'ramallah', pinNote: 'Manual',
  setLocating: value => { locating = value; }, setLocationError() {}, setPinMoving() {}, setPinLabel() {},
  setHere() {}, rememberHere: async () => {}, setPinCenter() { cameraWrites++; }, setPickupNote() {}, adoptFix() {},
  haptic: { success() {} }, applyPlace() { confirmed++; }, setPinNote() {},
};
runInNewContext(locate + confirm + `\nglobalThis.locate = locate; globalThis.confirmPinSpot = confirmPinSpot; globalThis.gesture = ${gesture};`, context);
const pending = context.locate();
assert.equal(locating, true);
context.confirmPinSpot();
assert.equal(confirmed, 0, 'a pending GPS request cannot confirm an unseen fallback pin');
context.gesture();
assert.equal(signal.aborted, true, 'a manual map drag cancels the outstanding location request');
assert.equal(context.pickupTouched.current, true, 'a manual pickup choice wins over a quiet startup fix');
assert.equal(locating, false, 'manual selection releases the loading state');
resolveFix({ city: 'ramallah', point: { latitude: 31.9, longitude: 35.2 }, accuracy: 10 });
await pending;
assert.equal(cameraWrites, 0, 'a late GPS response cannot move the manual pin');
console.log('Booking manual map gesture cancels pending location and fences a late fix');

// Choosing manual placement is the intent change; it must not wait for the first map drag.
const manual = source.slice(source.indexOf('  const applyPlace ='), source.indexOf('  const pinServed ='))
  .replaceAll('which: TripField', 'which').replaceAll('place: TripPlace', 'place').replaceAll('shared?: Point', 'shared');
for (const enter of ['openPin', 'town']) {
  let reply, requestSignal, loading = false, adopted = 0;
  const steps = [];
  const pin = {
    useEffectEvent: callback => callback, describeSeq: { current: 0 },
    AbortController, locationRequest: { current: null }, pickupTouched: { current: false }, cancelIncomingShare() {}, step: 'search', pinFor: 'pickup',
    pickupLocation: next => { requestSignal = next; return new Promise(resolve => { reply = resolve; }); },
    pickupChosen: true, dropoffChosen: true, pickupPoint: null, dropoffPoint: null, here: null,
    pickupCity: 'ramallah', dropoffCity: 'nablus', previewFrom: { latitude: 31.9, longitude: 35.2 },
    city: () => ({ latitude: 31.9, longitude: 35.2 }), isServiceStop,
    setError(value) { assert.equal(value, 'Place unavailable'); }, c: { placeUnavailable: 'Place unavailable' },
    setLocating: value => { loading = value; }, setLocationError() {}, setPinFor() {}, setPinNote() {}, setPinTools() {},
    setPinCenter() {}, setPinPoint() {}, setPinLabel() {}, setPinMoving() {}, setStep: value => steps.push(value),
    setHere() {}, rememberHere: async () => {}, setPickupNote() {}, setField() {}, adoptFix() { adopted++; },
  };
  runInNewContext(locate + manual + '\nglobalThis.locate = locate; globalThis.openPin = openPin; globalThis.applyPlace = applyPlace;', pin);
  const locatingRequest = pin.locate();
  pin.applyPlace('pickup', { city: 'gaza', point: null, note: 'Historic landmark' });
  assert.equal(requestSignal.aborted, false, 'an unavailable saved place does not replace the pickup intent');
  if (enter === 'openPin') pin.openPin('pickup');
  else pin.applyPlace('pickup', { city: 'ramallah', point: null, note: 'Manual landmark' });
  assert.equal(requestSignal.aborted, true, `${enter}: entering manual placement cancels GPS before a drag`);
  assert.equal(loading, false, `${enter}: manual placement releases GPS loading`);
  assert.equal(pin.pickupTouched.current, true, `${enter}: quiet startup GPS cannot replace the manual pickup`);
  reply({ city: 'ramallah', point: { latitude: 31.9, longitude: 35.2 }, accuracy: 10 });
  await locatingRequest;
  assert.equal(adopted, 0, `${enter}: the late GPS reply cannot replace the manual intent`);
  assert.deepEqual(steps, ['pin'], `${enter}: the late GPS reply cannot dismiss the pin screen`);
}

// A cached personal point is a short-lived preview, not a lasting place choice.
{
  const cached = { point: { latitude: 32.3116, longitude: 35.0279 }, accuracy: 13, capturedAt: 1_000, city: 'tulkarm' };
  const live = { ...cached, capturedAt: 120_000, accuracy: 8 };
  const startup = source.slice(source.indexOf('    const known = rememberedHere(accountId);'), source.indexOf('    return () => request.abort();', source.indexOf('    const known = rememberedHere(accountId);')));
  assert.ok(startup.includes('firstFix.current(fix)'));
  for (const picked of [false, true]) {
    const dots = [], stops = [];
    const scope = {
      accountId: 1, rememberedHere: () => cached, rememberHere() {}, pickupTouched: { current: picked },
      request: new AbortController(), setHere: hint => dots.push(hint), firstFix: { current: fix => stops.push(fix) },
      pickupLocation: async () => live,
    };
    runInNewContext(startup, scope);
    assert.equal(stops.length, 0, 'the 119-second-old cached hint must never auto-select a pickup');
    assert.equal(dots[0]?.capturedAt, picked ? undefined : cached.capturedAt);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(stops, picked ? [] : [live], 'only a live fix and untouched pickup may change the route');
    assert.equal(dots.at(-1).capturedAt, live.capturedAt);
  }
}

// A deferred search must not retain a temporary GPS coordinate in its closure when timers resume.
{
  const near = source.match(/<TripSearch [^\n]+near=\{([^}]+)\}/)?.[1];
  assert.ok(near);
  const point = { latitude: 32.3116, longitude: 35.0279 };
  const scope = { here: point, pickupChosen: false, located: false, previewFrom: point };
  const value = () => runInNewContext(near, scope);
  assert.equal(value(), null, 'a typed search cannot capture a temporary hint');
  scope.pickupChosen = scope.located = true;
  assert.equal(value(), null, 'an automatic GPS draft is not a proximity override');
  scope.located = false;
  assert.equal(value(), point, 'an explicitly selected pickup still provides proximity');
  const suggestion = source.slice(source.indexOf('        const selected = target ==='), source.indexOf("        router.push({ pathname: '/place-suggest'"));
  const selected = (pickupPoint, gpsPoint) => runInNewContext(suggestion + '\npoint', { target: 'pickup', pickupPoint, gpsPoint, here: point });
  assert.equal(selected(null, null), null);
  assert.equal(selected(point, point), null);
  assert.equal(selected(point, null), point);
}

// On the phone, a place picked with the keyboard up left it open over the map pin, hiding the confirm button.
// Dismiss has to run before the step changes: once the search field is unmounted there is nothing left to blur.
const search = readFileSync(new URL('../src/trip-search.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const pick = search.match(/const pick = (\(place[^\n]*\});/)?.[1]?.replace(": TripPlace", "");
const mapRow = search.match(/<Button title=\{c\.setOnMap\} icon="pin-outline" onPress=\{(\(\) => \{[^\n]*\})\} \/>/)?.[1];
assert.ok(pick && mapRow, 'the two ways out of the search step must be present');
const order = [];
const leaving = {
  suggestSeq: { current: 0 }, setAnswer() {},
  Keyboard: { dismiss() { order.push('dismiss'); } }, haptic: { tap() {} }, field: 'pickup', setQuery() {},
  onPick() { order.push('leave'); }, onMap() { order.push('leave'); },
};
runInNewContext(`globalThis.pick = ${pick}; globalThis.mapRow = ${mapRow};`, leaving);
leaving.pick({ city: 'ramallah', point: null, note: '' });
assert.deepEqual(order.splice(0), ['dismiss', 'leave'], 'picking a place closes the keyboard first');
leaving.mapRow();
assert.deepEqual(order.splice(0), ['dismiss', 'leave'], 'choosing on the map closes the keyboard first');

// Android keeps a view disabled when `disabled` goes from true to undefined: the pin's confirm looked ready while the
// accessibility tree still said disabled. Press always sends an explicit boolean.
const ui = readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
assert.ok(ui.includes('disabled={!!disabled} accessibilityRole={accessibilityRole}') && ui.includes('aria-disabled={!!disabled}'), 'Press sends an explicit disabled state');
// focus() during mount leaves the keyboard down on Android; autoFocus opens it, so "Where to?" is ready to type.
assert.ok(search.includes('autoFocus={which === field}'), 'the active search field opens the keyboard on arrival');
