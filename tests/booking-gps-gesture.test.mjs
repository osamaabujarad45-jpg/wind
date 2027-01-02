import assert from 'node:assert/strict';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { aloud, isServiceStop } from '../src/model.ts';
import { copy, fill } from '../src/copy.ts';
import { pinCaption } from '../src/place-search.ts';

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
      haptic: { tap: noop }, setSwapNotice: noop, setInvalid: noop, invalid: {}, fill: noop, isolate: text => text, c: {},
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
  AbortController, locationRequest: { current: null }, pickupTouched: { current: false }, pinPointRef: { current: null }, cancelIncomingShare() {}, step: 'pin', pinFor: 'pickup',
  pickupLocation: next => { signal = next; return new Promise(resolve => { resolveFix = resolve; }); },
  get locating() { return locating; }, mapReady: true, pinMoving: false, pinPoint: { latitude: 31.9, longitude: 35.2 }, pinServed: 'ramallah', pinNote: 'Manual',
  setLocating: value => { locating = value; }, setLocationError() {}, setPinMoved() {}, setPinMoving() {}, setPinLabel() {},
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
// Only an explicit confirmation can turn a stable, served preview into a selected stop.
for (const invalid of [{ mapReady: false }, { pinMoving: true }, { pinServed: null }, { pinPoint: null }]) {
  const next = { ...context, ...invalid, confirmPinSpot: undefined };
  runInNewContext(confirm + '\nconfirmPinSpot();', next);
  assert.equal(confirmed, 0, 'invalid preview cannot commit a stop');
}
context.confirmPinSpot();
assert.equal(confirmed, 1, 'one explicit confirmation commits the served point');
console.log('Booking manual map gesture cancels pending location and fences a late fix');

// Choosing manual placement is the intent change; it must not wait for the first map drag.
const manual = ts.transpileModule(source.slice(source.indexOf('  const applyPlace ='), source.indexOf('  const pinServed =')),
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
for (const enter of ['openPin', 'town', 'localityPickup', 'localityDropoff']) {
  let reply, requestSignal, loading = false, adopted = 0;
  const steps = [], previousPickup = { latitude: 31.9, longitude: 35.2 }, previousDropoff = { latitude: 32.22, longitude: 35.26 };
  const pin = {
    useEffectEvent: callback => callback, describeSeq: { current: 0 }, pinPointRef: { current: null },
    AbortController, locationRequest: { current: null }, pickupTouched: { current: false }, cancelIncomingShare() {}, step: 'search', pinFor: 'pickup',
    accountId: 1, localityPin: false, previewPoint: null,
    pickupErrorKey(error) { throw error; }, // this setup must not swallow a failed success path
    pickupLocation: next => { requestSignal = next; return new Promise(resolve => { reply = resolve; }); },
    pickupChosen: true, dropoffChosen: true, pickupPoint: previousPickup, dropoffPoint: previousDropoff, here: null,
    pickupCity: 'ramallah', dropoffCity: 'nablus', previewFrom: { latitude: 31.9, longitude: 35.2 },
    city: () => ({ latitude: 31.9, longitude: 35.2 }), isServiceStop,
    setError(value) { assert.equal(value, 'Place unavailable'); }, c: { placeUnavailable: 'Place unavailable' },
    setLocating: value => { loading = value; }, setLocationError() {}, setPinFor(value) { pin.pinFor = value; }, setPinNote() {},
    setLocalityPreview(value) { pin.localityPin = value; }, setPinMoved(value) { pin.pinMoved = value; },
    setPinCenter() {}, setPinPoint(value) { pin.previewPoint = value; }, setPinLabel() {}, setPinMoving() {},
    setStep(value) { steps.push(value); pin.step = value; },
    setHere() {}, rememberHere: async () => {}, setPickupNote() {}, setField() {}, adoptFix() { adopted++; },
  };
  runInNewContext(locate + manual + '\nglobalThis.locate = locate; globalThis.openPin = openPin; globalThis.applyPlace = applyPlace;', pin);
  const locatingRequest = pin.locate();
  pin.applyPlace('pickup', { city: 'gaza', point: null, note: 'Historic landmark' });
  assert.equal(requestSignal.aborted, false, 'an unavailable saved place does not replace the pickup intent');
  if (enter === 'openPin') pin.openPin('pickup');
  else if (enter === 'town') pin.applyPlace('pickup', { city: 'ramallah', point: null, note: 'Manual landmark' });
  else {
    const point = { latitude: 31.9, longitude: 35.2 };
    pin.openPin(enter === 'localityPickup' ? 'pickup' : 'dropoff', point, { ...point, name: 'Locality', detail: '' });
  }
  assert.equal(requestSignal.aborted, true, `${enter}: entering manual placement cancels GPS before a drag`);
  assert.equal(loading, false, `${enter}: manual placement releases GPS loading`);
  assert.equal(pin.pickupTouched.current, true, `${enter}: quiet startup GPS cannot replace the manual pickup`);
  reply({ city: 'ramallah', point: { latitude: 31.9, longitude: 35.2 }, accuracy: 10 });
  await locatingRequest;
  assert.equal(adopted, 0, `${enter}: the late GPS reply cannot replace the manual intent`);
  assert.deepEqual(steps, ['pin'], `${enter}: the late GPS reply cannot dismiss the pin screen`);
  assert.equal(pin.pickupPoint, previousPickup, 'confirmed pickup is not replaced by the preview');
  assert.equal(pin.dropoffPoint, previousDropoff, 'confirmed dropoff is not replaced by the preview');
  assert.equal(pin.localityPin, enter.startsWith('locality'));
  assert.equal(pin.pinMoved, false, `${enter}: initial preview starts untouched`);
  if (pin.localityPin) {
    const originalDraft = pin.previewPoint;
    const another = { latitude: 31.92, longitude: 35.21 };
    const gps = pin.locate();
    reply({ city: 'ramallah', point: another, accuracy: 8 });
    await gps;
    assert.notEqual(pin.previewPoint, originalDraft, 'Use my location may reposition the locality draft');
    assert.equal(pin.previewPoint, another);
    assert.equal(pin.pinMoved, true, 'Use my location marks locality draft moved so reverse lookup resolves the spot');
    assert.equal(adopted, 0, 'preview GPS does not apply the fix to the confirmed route');
    assert.equal(pin.pickupPoint, previousPickup);
    assert.equal(pin.dropoffPoint, previousDropoff);
  }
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
const mapRow = search.match(/choice\(c\.setOnMap, <Ionicons [^>]*\/>, (\(\) => \{[^\n]*?\}), field/)?.[1];
assert.ok(pick && mapRow, 'the two ways out of the search step must be present');
const order = [];
const leaving = {
  suggestSeqRef: { current: 0 }, setAnswer() {},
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

// Indexed localities wait for the existing map confirmation. Address-like and old untyped hits are unchanged.
{
  const start = search.indexOf('  const pickHit =');
  const end = search.indexOf('  const wideKey =', start);
  assert.ok(start >= 0 && end > start);
  const chosen = [], previews = [];
  const pickHit = ts.transpileModule(search.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = { ...leaving, setWider() {}, servedCity: () => 'ramallah',
    serviceCities: [{ id: 'nablus', ar: 'نابلس', en: 'Nablus' }], foldPlace: value => value.toLowerCase(),
    onMap(field, at, locality) { order.push('preview'); previews.push([field, at.latitude, locality]); },
    pick(place) { chosen.push(place); },
  };
  runInNewContext(pickHit + '\nglobalThis.pickHit = pickHit;', context);
  const at = { latitude: 31.9, longitude: 35.2, detail: 'Ramallah', name: 'Locality or point' };
  for (const kind of ['town', 'area']) {
    const hit = { ...at, kind };
    context.pickHit(hit);
    assert.deepEqual(order.splice(0), ['dismiss', 'preview'], 'map preview is not opened under the keyboard');
    assert.deepEqual(previews.pop(), ['pickup', at.latitude, hit], 'the search hit centers the draft, not the service town');
  }
  assert.equal(chosen.length, 0, 'a locality tap must not choose either stop');
  for (const kind of ['street', 'junction', 'poi', 'health', undefined]) context.pickHit({ ...at, kind });
  assert.equal(chosen.length, 5);
  assert.ok(chosen.every(place => place.point.latitude === at.latitude), 'precise and legacy untyped map hits retain the current pick path');
  context.servedCity = () => 'nablus';
  context.pickHit({ ...at, name: 'Nablus', kind: 'town' });
  assert.equal(JSON.stringify(chosen.pop()), JSON.stringify({ city: 'nablus', point: null, note: '' }), 'a service-city result keeps the city-level flow');
  assert.equal(order.splice(0).join(','), 'dismiss', 'city selection still dismisses the keyboard before leaving search');
}
// Preview state must not be a route, quote or reverse lookup input while untouched; repositioning restores reverse lookup and Confirm note.
{
  assert.match(source, /if \(step !== 'pin' \|\| !pinPoint \|\| pinMoving \|\| \(localityPin && !pinMoved\)\) return;/);
  assert.match(source, /road=\{localityPin \? undefined : preview\?\.line\}/);
  assert.match(source, /const pinParcelPrice = step === 'pin' && service === 'parcel' && !localityPin \? quote/);
  assert.match(source, /pinServed && pinParcelPrice !== null \? fill\(c.pinNeededUse, \{ p: money\(pinParcelPrice\) \}\)/,
    'only the applicable quote appears on Confirm, never a base price over the map');
  // Behavioral check on real book.tsx callbacks + reverse-lookup effect: untouched locality skips reverse lookup,
  // while drag (onGesture), keyboard pan (onMoving), or Locate resolves the settled spot and passes its label into Confirm.
  const onMovingSrc = source.slice(source.indexOf('onMoving={') + 'onMoving={'.length, source.indexOf('} onGesture={'));
  const onCenterSrc = source.match(/onCenter=\{([^\n]+)\}/)?.[1];
  const reverseEffectStart = source.indexOf('  useEffect(() => {\n    if (step !== \'pin\' || !pinPoint || pinMoving || (localityPin && !pinMoved))');
  const reverseEffectEnd = source.indexOf('  function confirmPinSpot()', reverseEffectStart);
  assert.ok(onMovingSrc && onCenterSrc && reverseEffectStart >= 0 && reverseEffectEnd > reverseEffectStart);
  const reverseBody = ts.transpileModule(
    source.slice(reverseEffectStart, reverseEffectEnd).replace(/^  useEffect\(\(\) => \{/, 'function runReverseEffect() {').replace(/\n  \}, \[[^\]]+\]\);\s*$/, '\n}'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  // Evaluate the real pin pill label, not a parallel formatter. The governorate qualifier is not the service town.
  const speech = source.match(/accessibilityLabel=\{(aloud\(mapFailed \?[\s\S]*?\))\}>/)?.[1];
  const caption = source.match(/const pinLine = pinCaption\([^;]+\);/)?.[0];
  assert.ok(caption && speech?.includes('pinCoordinatesSpoken'));
  for (const [language, field] of [['ar', 'pickup'], ['en', 'dropoff']]) for (const mode of ['untouched', 'gesture', 'keyboard', 'locate']) {
    const c = copy[language], title = field === 'pickup' ? c.setPickupTitle : c.setDropoffTitle;
    const described = [], applied = [];
    const bidya = { latitude: 32.11472, longitude: 35.07559, name: language === 'ar' ? 'بديا' : 'Bidya',
      detail: language === 'ar' ? 'محافظة سلفيت' : 'Salfit Governorate', kind: 'town' };
    const adjusted = { latitude: 32.1161, longitude: 35.0772 };
    const state = {
      AbortController, useEffectEvent: cb => cb, locationRequest: { current: null }, pickupTouched: { current: false },
      describeSeq: { current: 0 }, pinPointRef: { current: null }, cancelIncomingShare() {},
      step: 'search', field: 'dropoff', pinFor: 'dropoff', localityPreview: false, pinMoved: false,
      get localityPin() { return state.step === 'pin' && state.localityPreview; },
      pinPoint: null, pinCenter: null, pinLabel: null, pinNote: '', pinMoving: false, mapReady: true, locating: false,
      pinServed: 'salfit', language, accountId: 1, pickupChosen: false, dropoffChosen: false, here: null,
      pickupCity: 'ramallah', dropoffCity: 'salfit', previewFrom: { latitude: 31.9, longitude: 35.2 },
      city: () => ({ ar: 'سلفيت', en: 'Salfit', latitude: 32.085, longitude: 35.18 }), isServiceStop,
      setStep: v => { state.step = v; }, setField: v => { state.field = v; }, setPinFor: v => { state.pinFor = v; },
      setLocalityPreview: v => { state.localityPreview = v; }, setPinMoved: v => { state.pinMoved = v; },
      setPinCenter: v => { state.pinCenter = v; }, setPinPoint: v => { state.pinPoint = v; },
      setPinLabel: v => { state.pinLabel = v; }, setPinNote: v => { state.pinNote = v; },
      setPinMoving: v => { state.pinMoving = v; }, setLocating: v => { state.locating = v; },
      setLocationError() {}, setHere() {}, rememberHere: async () => {}, setPickupNote() {}, adoptFix() {},
      pickupLocation: async () => ({ city: 'salfit', point: adjusted, accuracy: 8 }),
      haptic: { success() {} },
      applyPlace: (which, place) => { applied.push([which, place]); },
      describe: async pt => { described.push(pt); return { name: 'Main Street Bidya', detail: 'Salfit', ...pt }; },
      setTimeout: fn => { fn(); return 1; }, clearTimeout() {},
    };
    runInNewContext(
      `${locate}\n${manual.replace('const applyPlace =', 'const _unusedApplyPlace =')}\n${confirm}\n${reverseBody}\n`
      + `globalThis.openPin = openPin; globalThis.locate = locate; globalThis.confirmPinSpot = confirmPinSpot;\n`
      + `globalThis.onMoving = ${onMovingSrc}; globalThis.onGesture = ${gesture}; globalThis.onCenter = ${onCenterSrc}; globalThis.runReverseEffect = runReverseEffect;`,
      state,
    );
    const spoken = (overrides = {}) => runInNewContext(`${caption}\n${speech}`, {
      ...state, mapFailed: false, c, fill, aloud, pinCaption, ...overrides,
    });
    state.openPin(field, { latitude: bidya.latitude, longitude: bidya.longitude }, bidya);
    state.runReverseEffect();
    assert.equal(described.length, 0, `${mode}: untouched locality preview does not reverse-geocode`);
    assert.equal(state.pinLabel?.name, bidya.name);
    const original = [title, bidya.name, bidya.detail, fill(c.pinCoordinatesSpoken, { lat: '32.11472', lng: '35.07559' })].join('. ');
    assert.equal(spoken(), original, 'read the localized qualifier once, without direction marks, before the coordinates');
    assert.equal(spoken({ pinNote: bidya.name }), original, 'a matching saved landmark is not read twice');
    assert.equal(spoken({ mapReady: false }), c.pin_wait);
    assert.equal(spoken({ locating: true }), c.locating);
    assert.equal(spoken({ pinServed: null }), c.pinOutsideArea);
    assert.equal(spoken({ mapFailed: true }), `${title}. ${c.pinUnavailable}`, 'the panel names the step and says why there is no map');
    if (mode === 'gesture') {
      state.onGesture();
      assert.equal(spoken(), c.pin_wait);
      assert.equal(state.pinLabel, null);
      state.onCenter(adjusted);
    } else if (mode === 'keyboard') {
      state.onMoving();
      assert.equal(spoken(), c.pin_wait);
      assert.equal(state.pinLabel, null);
      state.onCenter(adjusted);
    } else if (mode === 'locate') {
      await state.locate();
    }
    if (mode !== 'untouched') {
      assert.equal(spoken(), [title, state.city(state.pinServed)[language], fill(c.pinCoordinatesSpoken, { lat: '32.11610', lng: '35.07720' })].join('. '),
        `${mode}: the old qualifier is gone before reverse lookup, with no extra pause for a missing caption`);
    }
    state.runReverseEffect();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(state.localityPin, true, `${mode}: localityPin route/quote gate stays active until Confirm`);
    if (mode === 'untouched') {
      assert.equal(described.length, 0);
      state.confirmPinSpot();
      assert.equal(applied[0][1].note, bidya.name, 'untouched locality confirm preserves indexed locality name');
    } else {
      assert.equal(described.length, 1, `${mode}: repositioned locality pin runs reverse lookup once settled`);
      assert.deepEqual(described[0], adjusted);
      assert.equal(state.pinLabel?.name, 'Main Street Bidya', `${mode}: resolved label repopulates header`);
      assert.equal(spoken(), [title, 'Main Street Bidya', 'Salfit', fill(c.pinCoordinatesSpoken, { lat: '32.11610', lng: '35.07720' })].join('. '),
        `${mode}: a new label replaces the entire preview, including its qualifier`);
      state.confirmPinSpot();
      assert.deepEqual(JSON.parse(JSON.stringify(applied[0])), [field, { city: 'salfit', point: adjusted, note: 'Main Street Bidya' }],
        `${mode}: Confirm saves resolved place label, not generic served city`);
    }
  }
  const price = source.slice(source.indexOf('  const priceKey ='), source.indexOf('  const quoting ='));
  const road = source.slice(source.indexOf('  const previewFrom ='), source.indexOf('  const preview ='));
  for (const snippet of [price, road]) {
    assert.ok(snippet.includes('pickupPoint') && snippet.includes('dropoffPoint'));
    assert.doesNotMatch(snippet, /pinPoint|pinCenter|localityPin|pinLabel/);
  }
  const leaveStart = source.indexOf('    const leave =');
  const leaveEnd = source.indexOf('    if (!focused) return;', leaveStart);
  assert.ok(leaveStart >= 0 && leaveEnd > leaveStart);
  const exits = [];
  const controller = new AbortController();
  const scope = {
    step: 'pin', routeChosen: true, locationRequest: { current: controller },
    setLocating() {}, setStep(next) { exits.push(next); },
  };
  assert.equal(runInNewContext(source.slice(leaveStart, leaveEnd) + '\nleave()', scope), true);
  assert.equal(controller.signal.aborted, true);
  assert.deepEqual(exits, ['trip'], 'back to the prior route without applying the preview');
}
