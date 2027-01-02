// Slice 3 Captain Night & Dispatch/Earnings regressions (DOT-N4):
// Verifies canTake-aware parcel/shared capacity preservation, current-trip-first collapse,
// reachable explicit Offers path for allowed offers, row-first online jobs, idle dispatched timed offer auto-open,
// exhausted-capacity suppression of auto-opened blocked cards, Night elevated decision/hero surfaces,
// and long-text wrapping on Jobs and Earnings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sheet as sheetTokens, sizes } from '../src/theme.ts';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { copy } from '../src/copy.ts';
import * as model from '../src/model.ts';
import * as rideFlow from '../src/ride-flow.ts';
import { themeModules } from './theme-mock.mjs';

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function harness({ carrying = [], jobs = [], vehicle = 'car', tracking = 'sharing', presenceState = 'online', language = 'ar', accountProfile, backgroundEnabled = true, platform = 'android', cash } = {}) {
  let states = [], effects = [], cursor = 0, changed = false;
  const jsx = (type, props) => ({ type, props });
  const c = copy[language];
  const modules = {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: {
      useCallback: f => f,
      useEffect: (fn, deps) => {
        const i = cursor++;
        const prev = states[i];
        const run = !prev || !deps || deps.some((d, j) => !Object.is(d, prev[j]));
        states[i] = deps;
        if (run) effects.push(fn);
      },
      useRef: current => { const i = cursor++; return states[i] ??= { current }; },
      useState: initial => {
        const i = cursor++;
        if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
        return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; changed = true; }];
      },
    },
    'react-native': { Linking: { openSettings: async () => {}, openURL: async () => {}, sendIntent: async () => {} }, Platform: { OS: platform }, StyleSheet: { create: x => x, hairlineWidth: 1 }, View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    'expo-router': { router: { push() {} }, useFocusEffect() {} },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '../../api': { api: async () => ({}), ApiError: Error, apiSessionRevision: () => 1, SUPPORT_URL: '', useApi: path => path === '/driver/earnings' ? { data: { today: { net: 0, earnedNet: 0, jobs: 0 } }, reload: async () => {} } : path === '/driver/cash' && cash ? { data: cash, reload: async () => {} } : path?.startsWith('/jobs') ? { data: { version: 1, jobs, nextCursor: null }, reload: async () => {} } : { data: { eligibleForMatching: true }, reload: async () => {} } },
    '../../model': model,
    '../../map-sheet': { MapSheet: 'MapSheet', SIDE_SHEET: 340, useSideSheet: () => false },
    '../../driver-map': { DriverMap: 'DriverMap' },
     '../../art-scene': { EmptyScene: 'EmptyScene' },
    '../../pickup-location': { pickupLocation: async () => { throw new Error('unused'); } },
    '../../driver-work': { acceptPosition: async () => null, useDriverWork: () => ({ orders: carrying, known: true, tracking, presenceState, presenceConsentAccepted: true, presencePending: false, presenceError: null, permission: { granted: true, canAskAgain: true }, diagnostics: {}, reload: async () => {}, update() {}, prepareTracking: async () => true, enablePresence: async () => {}, disablePresence: async () => {}, requestBackgroundTracking: async () => 'granted' }) },
    '../../background-location': { backgroundLocationEnabled: () => backgroundEnabled },
    '../../freight-details': { FreightDetails: 'FreightDetails' },
    '../../ride-flow': rideFlow,
    '../../driver-presence-card': { BackgroundLocationAction: 'BackgroundLocationAction', useDriverPresencePanel: () => ({ status: null, disclosure: null, connect: null, disconnect: null }) },
    '../../captain-availability': { AvailabilitySign: 'AvailabilitySign' }, '../../order-plates': { FactRow: 'FactRow', Plate: 'Plate', PlateRow: 'PlateRow' }, '../../use-text-scale': { useTextScale: () => 1 },
    '../../captain-next-stop': { CaptainNextStop: 'CaptainNextStop', nextCaptainStop: orders => orders.length ? { order: orders[0], stage: orders[0].status === 'returning' ? 'return' : 'deliver' } : undefined },
    '../../captain-disclosure': { CaptainDisclosure: 'CaptainDisclosure' },
    '../../parts': { RouteLine: 'RouteLine', StarText: 'StarText', ServiceIcon: 'ServiceIcon', tripEnds: () => ['A', 'B'], tripTitle: () => 'Route', useFormat: () => ({ time: String }), VerifyEmailNudge: 'VerifyEmailNudge' },
    '../../use-second-tick': { useSecondTick: () => ({ now: 1_000_000, current: true }) },
    '../../local-alert': { localAlert() {}, useNewIds() {} },
    '../../use-once': { useOnce: () => work => work() },
    '../../session': { useSession: () => ({ me: { accountProfile, user: { id: 7, status: 'active', vehicle, phone: '0599000002' }, plan: 'plus', settings: model.defaultSettings, capabilities: { driverPresence: true } }, refresh: async () => {}, setCaptainOnline: async () => {} }) },
    '../../driver-support-card': { DriverSupportCard: 'DriverSupportCard' },
    '../../guide-coach': { CaptainOnlineGuide: 'CaptainOnlineGuide' },
    '../../driver-offer-clock': { OfferClock: 'OfferClock' },
    '../../offer-pricing-views': { CaptainOfferBreakdown: 'CaptainOfferBreakdown' },
    '../../ride-pricing-views': { CaptainSharedJobCard: 'CaptainSharedJobCard' },
    '../../shop-pricing-views': { CaptainShopFeePanel: 'CaptainShopFeePanel' },
    '../../profile-switch': { ProfileButton: 'ProfileButton', openProfiles() {}, profilesLabel: (_c, n) => n ? `Updates ${n}` : 'Profiles', useProfileUpdates: () => 0 },
    '../../ui': { BoundedFooter: 'BoundedFooter', Button: 'Button', ErrorText: 'ErrorText', Field: 'Field', FilterChips: 'FilterChips', fill: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k])), haptic: { success() {}, error() {} }, IconButton: 'IconButton', iconSize: { sm: 16, md: 20, lg: 22 }, ListRow: 'ListRow', Loading: 'Loading', Press: 'Press', Pulse: 'Pulse', Reason: 'Reason', Row: 'Row', Screen: 'Screen', Txt: 'Txt', useCopy: () => ({ c, market: { currency: { symbol: { ar: '₪', en: '₪' } } }, money: n => `₪ ${n}`, err: String, language, rtl: language === 'ar' }) },
    '../../wind-kit': { Banner: 'Banner', MapChip: 'MapChip', MapControls: 'MapControls', ProfileChip: 'ProfileChip', SignPanel: 'SignPanel', SkeletonList: 'SkeletonList', StopMark: 'StopMark' },
    ...themeModules('../../'),
  };
  const sandbox = { exports: {}, require: name => { assert.ok(name in modules, `missing stub: ${name}`); return modules[name]; }, AbortController };
  runInNewContext(ts.transpileModule(read('../src/app/driver/index.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText, sandbox);
  const render = () => {
    for (let pass = 0; pass < 4; pass++) {
      cursor = 0; changed = false; effects = [];
      const tree = sandbox.exports.default();
      for (const run of effects) run();
      if (!changed) return tree;
    }
    assert.fail('driver/index.tsx did not settle');
  };
  return { render };
}

function walk(node) {
  if (Array.isArray(node)) return node.flatMap(walk);
  if (!node?.props) return [];
  return [node, ...walk(node.props.header), ...walk(node.props.children), ...walk(node.props.footer)];
}

test('The captain profile reports account availability, independent of device presence', () => {
  for (const language of ['ar', 'en']) for (const captainOnline of [false, true]) {
    const accountProfile = { captainOnline, captain: { state: 'approved' } };
    const tree = harness({ language, accountProfile, presenceState: captainOnline ? 'offline' : 'online' }).render();
    const chip = walk(tree).find(n => n.type === 'ProfileChip');
    const state = walk(chip.props.state);
    const label = captainOnline ? copy[language].captainOnline : copy[language].captainOffline;
    assert.ok(chip.props.label.includes(label));
    assert.equal(state.find(n => n.type === 'Txt').props.children, label);
    assert.equal(state.some(n => n.type === 'Pulse'), captainOnline);
    if (!captainOnline) assert.ok(state.some(n => n.type === 'View' && n.props.style.backgroundColor));
  }
  assert.ok(!walk(harness().render()).some(n => n.type === 'Pulse'), 'no readiness pulse on the legacy board');
});

// D-4 captain board: what the screen says and leads with must be what the server will do.
const buttons = tree => walk(tree).filter(n => n.type === 'Button').map(n => n.props.title);
test('Refused papers never read as receiving jobs, because the server sends that captain none', () => {
  for (const language of ['ar', 'en']) for (const captainOnline of [true, false]) {
    const c = copy[language], tree = harness({ language, accountProfile: { captainOnline, captain: { state: 'approved' }, papersRefusal: 'driver_document_invalid' } }).render();
    assert.equal(walk(tree).find(n => n.type === 'AvailabilitySign').props.on, false);
    assert.ok(walk(tree).find(n => n.type === 'ProfileChip').props.label.includes(c.captainOffline));
    assert.ok(!walk(tree).some(n => n.type === 'CaptainOnlineGuide' || n.props.children === c.nearbyVisible), 'nothing says customers see this captain');
    assert.ok(!buttons(tree).includes(c.captainGoOnline), 'the switch could not bring a job');
    assert.equal(buttons(tree).includes(c.captainGoOffline), captainOnline);
    assert.ok(walk(tree).some(n => n.type === 'Banner' && n.props.action === c.support));
  }
});
test('A captain with a job in hand is led to it, online or not', () => {
  const accountProfile = { captainOnline: false, captain: { state: 'approved' } };
  const h = harness({ language: 'en', carrying: [makeOrder(1, 'parcel', { status: 'in_transit' })], accountProfile });
  const footer = walk(walk(h.render()).find(n => n.type === 'MapSheet').props.footer).filter(n => n.type === 'Button');
  assert.deepEqual(footer.map(n => n.props.title), [copy.en.activeOrder]);
  assert.equal(walk(h.render()).find(n => n.type === 'Button' && n.props.title === copy.en.captainGoOnline).props.variant, 'outline', 'going online stays one tap away');
  const idle = walk(walk(harness({ language: 'en', accountProfile }).render()).find(n => n.type === 'MapSheet').props.footer);
  assert.equal(idle.find(n => n.type === 'Button').props.title, copy.en.captainGoOnline, 'without a job it still leads');
});
test('Accept says when the job would pass the cash limit, before the server refuses it', () => {
  const job = makeOrder(1, 'parcel', { dispatch: undefined }), accountProfile = { captainOnline: true, captain: { state: 'approved' } }; // 40 at 15%: 6.00 to Wind
  for (const [exposureCents, held] of [[99_399, false], [99_400, false], [99_401, true], [100_000, true]]) {
    const h = harness({ language: 'en', jobs: [job], accountProfile, cash: { owedCents: 0, capCents: 100_000, exposureCents } });
    walk(h.render()).find(n => n.props.testID === 'captain-job-choice-1').props.children[0].props.onPress();
    const accept = walk(h.render()).find(n => n.type === 'Button' && n.props.title === copy.en.accept);
    assert.deepEqual([accept.props.disabled, accept.props.hint], [held, held ? copy.en.err_cash_cap_exceeded : undefined], String(exposureCents));
  }
  const shop = { goodsCapAgorot: 5_500, serviceFeeAgorot: 200 }; // a shop order also holds the most its door can collect
  assert.deepEqual([model.overCashCap(5_850, { shop }, 10, 0.15), model.overCashCap(5_849, { shop }, 10, 0.15), model.overCashCap(undefined, { shop }, 10, 0.15)], [false, true, false]);
});
test('Counteroffer cash cap checks the proposed price, not the posted fare', () => {
  const job = makeOrder(1, 'parcel', { dispatch: undefined, price: 40, recommendedPrice: 40 }); // 15% commission: 40 -> 600, 35 -> 525, 45 -> 675
  const accountProfile = { captainOnline: true, captain: { state: 'approved' } };
  const check = (exposureCents, proposed, acceptHeld, offerHeld) => {
    const h = harness({ language: 'en', jobs: [job], accountProfile, cash: { owedCents: 0, capCents: 100_000, exposureCents } });
    walk(h.render()).find(n => n.props.testID === 'captain-job-choice-1').props.children[0].props.onPress();
    const initial = walk(h.render());
    const accept = initial.find(n => n.type === 'Button' && n.props.title === copy.en.accept);
    assert.deepEqual([accept.props.disabled, accept.props.hint], [acceptHeld, acceptHeld ? copy.en.err_cash_cap_exceeded : undefined]);
    const openOffer = initial.find(n => n.type === 'Button' && n.props.title === copy.en.offerPrice);
    assert.equal(openOffer.props.disabled, false, 'opening counteroffer is never blocked by posted fare cash cap');
    openOffer.props.onPress();
    walk(h.render()).find(n => n.type === 'Field').props.onChangeText(String(proposed));
    const send = walk(h.render()).find(n => n.type === 'Button' && n.props.title === copy.en.sendOffer.replace('{p}', `₪ ${proposed}`));
    assert.deepEqual([send.props.disabled, send.props.hint], [offerHeld, offerHeld ? copy.en.err_cash_cap_exceeded : undefined], `${exposureCents}:${proposed}`);
  };
  check(99_450, 35, true, false); // 550 left: 40 posted blocked, 35 counteroffer allowed (525 <= 550)
  check(99_400, 45, false, true); // 600 left: 40 posted allowed, 45 counteroffer blocked (675 > 600)
});

const makeOrder = (id, service, extra = {}) => ({
  id, service, status: 'searching', pickupCity: 'ramallah', dropoffCity: 'nablus',
  pickupNote: 'دوار المنارة', dropoffNote: 'دوار الشهداء', price: 40, discount: 0,
  option: service === 'ride' ? '1' : 'small', shared: false, ...extra,
});

test('DOT-N4 fixture 1: active parcel load with one blocked ride + one allowed parcel puts current trip first and exposes explicit Offers path to the allowed parcel', () => {
  const activeParcel = makeOrder(1, 'parcel', { status: 'in_transit' });
  const blockedRide = makeOrder(2, 'ride', { shared: false, option: '2' });
  const allowedParcel = makeOrder(3, 'parcel');
  const h = harness({ carrying: [activeParcel], jobs: [blockedRide, allowedParcel] });
  const collapsed = h.render();
  const sheet = walk(collapsed).find(n => n.type === 'MapSheet');
  assert.equal(sheet.props.open, false, 'active trip stays collapsed over the Night map by default');
  assert.ok(walk(sheet.props.header).some(n => n.type === 'CaptainNextStop'), 'current trip leads the collapsed sheet');
  const openOffers = walk(sheet.props.header).find(n => n.props.testID === 'captain-open-offers');
  assert.ok(openOffers, 'explicit Offers path is reachable in the collapsed header when compatible capacity exists');
  const openRow = walk(openOffers).find(n => n.type === 'ListRow');
  assert.ok(openRow.props.label.includes('(1)'), 'counts only takeable offers');

  // Tap explicit Offers path -> sheet opens with the allowed parcel (id=3), NOT the blocked ride (id=2)
  openRow.props.onPress();
  const expanded = h.render();
  const expandedSheet = walk(expanded).find(n => n.type === 'MapSheet');
  assert.equal(expandedSheet.props.open, true);
  assert.ok(walk(expanded).some(n => n.props.testID === 'captain-job-decision-3'), 'allowed parcel is selected in decision card');
  assert.ok(walk(expanded).some(n => n.props.testID === 'captain-job-choice-2'), 'blocked ride remains inspectable as a secondary choice');
});

test('DOT-N4 fixture 2: active shared ride with free seats preserves compatible shared ride offers', () => {
  const activeShared = makeOrder(10, 'ride', { status: 'in_transit', shared: true, option: '1' });
  const blockedPrivate = makeOrder(11, 'ride', { shared: false, option: '1' });
  const allowedShared = makeOrder(12, 'ride', { shared: true, option: '1' });
  const h = harness({ carrying: [activeShared], jobs: [blockedPrivate, allowedShared], vehicle: 'car' });
  const tree = h.render();
  const sheet = walk(tree).find(n => n.type === 'MapSheet');
  assert.equal(sheet.props.open, false);
  const openOffers = walk(sheet.props.header).find(n => n.props.testID === 'captain-open-offers');
  assert.ok(openOffers, 'shared-seat capacity keeps explicit Offers reachable');
  walk(openOffers).find(n => n.type === 'ListRow').props.onPress();
  const opened = h.render();
  assert.ok(walk(opened).some(n => n.props.testID === 'captain-job-decision-12'), 'compatible shared ride is pre-selected');
});

test('DOT-N4 fixture 3: idle captain with dispatched timed offer still opens immediately on the offer decision card', () => {
  const timedOffer = makeOrder(20, 'ride', { dispatch: { state: 'open', myOffer: { offerId: 'o1', leaseNonce: 'n1', expiresAt: 1_030_000 } } });
  const h = harness({ carrying: [], jobs: [timedOffer] });
  const tree = h.render();
  const sheet = walk(tree).find(n => n.type === 'MapSheet');
  assert.equal(sheet.props.open, true, 'idle timed offer auto-opens');
  assert.equal(sheet.props.expandedRatio, sheetTokens.full, 'a dispatched offer uses the full decision sheet');
  assert.ok(walk(tree).some(n => n.props.testID === 'captain-job-decision-20'));
  assert.ok(walk(tree).some(n => n.type === 'OfferClock'));
});

test('C-Online keeps ordinary jobs row-first until a captain chooses one', () => {
  const job = makeOrder(21, 'parcel');
  const h = harness({ jobs: [job] });
  const initial = h.render();
  const sheet = walk(initial).find(n => n.type === 'MapSheet');
  assert.equal(sheet.props.open, true, 'the online board opens to the job list');
  assert.ok(sheet.props.expandedRatio < sheetTokens.full, 'the list keeps the map in view');
  assert.equal(walk(initial).find(n => n.props.testID === 'captain-job-decision-21'), undefined, 'a normal job does not become a decision card before selection');
  const row = walk(initial).find(n => n.props.testID === 'captain-job-choice-21');
  assert.ok(row, 'the ordinary job remains a selectable row');
  const rowPress = walk(row).find(n => n.type === 'Press');
  assert.ok(rowPress, 'the ordinary job row exposes a press target');
  rowPress.props.onPress();
  const selected = walk(h.render());
  assert.ok(selected.some(n => n.props.testID === 'captain-job-decision-21'), 'the decision card appears after selecting the row');
  assert.equal(selected.find(n => n.type === 'MapSheet').props.expandedRatio, sheetTokens.full, 'make room for Accept after the cash terms');
});

test('DOT-N4 fixture 4: exhausted capacity (active exclusive ride) keeps sheet collapsed, suppresses auto-selected blocked decision card, and preserves GPS diagnostics', () => {
  const activeRide = makeOrder(30, 'ride', { status: 'in_transit', shared: false, option: '2' });
  const blockedOffer = makeOrder(31, 'parcel');
  const h = harness({ carrying: [activeRide], jobs: [blockedOffer] });
  const tree = h.render();
  const sheet = walk(tree).find(n => n.type === 'MapSheet');
  assert.equal(sheet.props.open, false, 'exhausted capacity never auto-opens blocked offers');
  assert.equal(walk(sheet.props.header).find(n => n.props.testID === 'captain-open-offers'), undefined, 'no Offers shortcut when zero offers are takeable');
  assert.equal(walk(tree).find(n => n.props.testID === 'captain-job-decision-31'), undefined, 'blocked offer is not auto-expanded into a decision card');
  assert.ok(walk(tree).some(n => n.type === 'DriverSupportCard'), 'GPS diagnostics stay mounted and accessible');
});

test('DRV-01: previously granted permission is not consent for offline GPS polling', () => {
  const map = options => walk(harness(options).render()).find(n => n.type === 'DriverMap').props;
  for (const language of ['ar', 'en']) {
    const idle = map({ presenceState: 'offline', language });
    assert.equal(idle.active, false);
    assert.equal(idle.preview, null);
    assert.equal(map({ presenceState: 'online', language }).active, true);
    assert.equal(map({ presenceState: 'offline', language, carrying: [makeOrder(53, 'parcel', { status: 'in_transit' })] }).active, true);
  }
});

test('DRV-01: the real driver map never polls for an idle preview; leaving stops the interval and fences a late fix', async () => {
  const point = { latitude: 32.3116, longitude: 35.0279 };
  const requests = [], reports = [];
  const timers = new Set();
  const appListeners = new Set();
  let appState = 'active';
  let slots = [], cursor = 0, effectSlots = [], pendingEffects = [], dirty = false;
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const modules = {
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    'react-native': {
      AppState: {
        get currentState() { return appState; },
        addEventListener: (_e, fn) => { appListeners.add(fn); return { remove: () => appListeners.delete(fn) }; },
      },
    },
    react: {
      useState: initial => {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
        return [slots[i], next => {
          const v = typeof next === 'function' ? next(slots[i]) : next;
          if (!Object.is(v, slots[i])) { slots[i] = v; dirty = true; }
        }];
      },
      useRef: current => { const i = cursor++; return slots[i] ??= { current }; },
      useEffect: (fn, deps) => {
        const i = cursor++;
        const prev = effectSlots[i];
        if (!prev || !deps || !same(prev.deps, deps)) pendingEffects.push(() => { prev?.cleanup?.(); effectSlots[i] = { deps, cleanup: fn() }; });
      },
    },
    './model': model, './map-sheet': { useSideSheet: () => false }, './ui': { useCopy: () => ({ rtl: false }) },
    './scene-map': { SceneMap: 'SceneMap' },
    './pickup-location': { pickupLocation: (signal, prompt) => new Promise(resolve => requests.push({ signal, prompt, resolve })) },
  };
  const sandbox = { exports: {}, require: name => modules[name], AbortController,
    setInterval(fn, ms) { assert.equal(ms, 45_000); timers.add(fn); return fn; }, clearInterval: id => timers.delete(id) };
  runInNewContext(ts.transpileModule(read('../src/driver-map.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText, sandbox);
  const mount = (active, preview = null) => {
    slots = []; effectSlots = [];
    const render = () => {
      let tree;
      for (let pass = 0; pass < 4; pass++) {
        cursor = 0; dirty = false; pendingEffects = [];
        tree = sandbox.exports.DriverMap({ active, preview, bottom: 0, label: 'Test', onHere: p => reports.push(p) });
        for (const run of pendingEffects) run();
        if (!dirty) return tree;
      }
      assert.fail('DriverMap did not settle');
    };
    const tree = render();
    return {
      user: tree.props.user,
      setAppState: next => { appState = next; for (const fn of [...appListeners]) fn(next); render(); },
      leave: () => effectSlots.forEach(s => s?.cleanup?.()),
    };
  };
  const offline = mount(false, point);
  assert.equal(offline.user, point);
  assert.equal(requests.length, 0);
  assert.equal(timers.size, 0);
  offline.leave();
  assert.equal(appListeners.size, 0, 'AppState listener removed on unmount');
  const live = mount(true);
  assert.equal(timers.size, 1);
  assert.equal(requests[0].prompt, false);
  requests[0].resolve({ point });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reports.at(-1), point);
  [...timers][0]();
  // CL-05: backgrounding aborts in-flight pickupLocation and pauses the 45s interval; returning to active resumes.
  live.setAppState('background');
  assert.equal(timers.size, 0, 'background pauses DriverMap 45s interval');
  assert.ok(requests[1].signal.aborted, 'background aborts in-flight pickupLocation');
  requests[1].resolve({ point: { latitude: 31.9, longitude: 35.2 } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reports.at(-1), point, 'aborted fix is ignored while preserving last known position across brief inactive/background');
  live.setAppState('active');
  assert.equal(timers.size, 1, 'returning to active resumes DriverMap 45s interval');
  assert.equal(requests.length, 3, 'returning to active requests a fresh fix');
  live.leave();
  assert.equal(timers.size, 0);
  assert.equal(appListeners.size, 0);
  assert.ok(requests[2].signal.aborted);
  requests[2].resolve({ point });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reports.at(-1), null);
});

test('Fixture 5: with location off, the collapsed sheet still opens the active job (footer is Use location)', () => {
  const activeParcel = makeOrder(40, 'parcel', { status: 'in_transit' });
  const allowedParcel = makeOrder(41, 'parcel');
  const h = harness({ carrying: [activeParcel], jobs: [allowedParcel], tracking: 'off' });
  const c = copy.ar;
  const label = n => n.type === 'ListRow' && n.props.label === c.activeOrder;
  const tree = h.render();
  const sheet = walk(tree).find(n => n.type === 'MapSheet');
  assert.equal(sheet.props.open, false);
  assert.ok(walk(sheet.props.footer).some(n => n.type === 'Button' && n.props.title === c.locationTurnOn), 'turning location on is the primary action');
  const row = walk(sheet.props.header).find(n => n.props.testID === 'captain-active-order');
  assert.ok(row && walk(row).some(label), 'the active job stays one tap away in the collapsed header');
  assert.equal(walk(tree).filter(label).length, 1, 'one active-job row while collapsed');
  walk(sheet.props.header).find(n => n.props.testID === 'captain-open-offers').props.children.props.onPress();
  const opened = h.render();
  const openSheet = walk(opened).find(n => n.type === 'MapSheet');
  assert.equal(openSheet.props.open, true);
  assert.equal(walk(openSheet.props.header).find(n => n.props.testID === 'captain-active-order'), undefined);
  assert.equal(walk(opened).filter(label).length, 1, 'expanded, the row moves into the sheet body instead of repeating');
});

test('standard native builds hide background consent while web keeps its optional action', () => {
  const active = makeOrder(42, 'parcel', { status: 'in_transit' });
  assert.equal(walk(harness({ carrying: [active], backgroundEnabled: false }).render()).some(n => n.type === 'BackgroundLocationAction'), false);
  assert.equal(walk(harness({ carrying: [active], backgroundEnabled: false, platform: 'web' }).render()).some(n => n.type === 'BackgroundLocationAction'), true);
  // Standard build: the closed sheet's one status line tells the captain to stay in Wind; with background GPS it reports sharing.
  const says = (options, text) => JSON.stringify(walk(harness({ carrying: [active], ...options }).render()).filter(n => n.type === 'Txt').map(n => n.props.children)).includes(text);
  assert.ok(says({ backgroundEnabled: false }, 'أبقِ ويند مفتوحاً') && !says({ backgroundEnabled: false }, 'مشاركة الموقع نشطة'));
  assert.ok(says({}, 'مشاركة الموقع نشطة') && !says({}, 'أبقِ ويند مفتوحاً'));
});

test('C-ToPickup (G4): the next stop names the cash to collect, except on a return to the sender', () => {
  const c = copy.ar;
  const pays = n => n.type === 'Txt' && n.props.children === c.customerPays.replace('{p}', '₪ 40');
  const going = walk(harness({ carrying: [makeOrder(50, 'parcel', { status: 'in_transit' })] }).render());
  assert.ok(going.some(pays), 'a delivery shows what the customer pays');
  const returning = walk(harness({ carrying: [makeOrder(51, 'parcel', { status: 'returning' })] }).render());
  assert.ok(!returning.some(pays), 'a return goes back to the sender: no cash line');
});

test('Slice 3 Night surfaces, offline offer guard, and long-text wrap rules in Jobs and Earnings', () => {
  const jobs = read('../src/app/driver/index.tsx');
  const earnings = read('../src/app/driver/earnings.tsx');
  assert.match(jobs, /styles\.earnSign, assigned \? styles\.earnPlain : \{ backgroundColor: colors\.sign \}[\s\S]*?<Plate style=\{styles\.plate\}>/,
    'the opened job is a sign with its pay over a plate with its facts, by day and by night');
  assert.match(jobs, /disabled=\{busy !== null \|\| blocked\(selected\) \|\| !work\.known \|\| offline \|\| counterBlocked\}/,
    'Offer your price button respects offline and cash-ceiling guards without blocking lower counteroffers');
  assert.doesNotMatch(jobs.split('header={<View style={styles.summary}>')[1].split('</View>}>')[0], /c\.noChangeDriver/,
    'c.noChangeDriver moved out of sticky sheet header into decision card');
  assert.match(jobs, /offlineNotice: \{ marginBottom: space\[6\] \}/,
    'offline reason keeps a measured gap above the docked availability action');
  assert.match(earnings, /<SignPanel style=\{styles\.sign\}>[\s\S]*?<Txt variant="display" header[^\n]*money\(bucket\.earnedNet \?\? bucket\.net\)/,
    'the day’s earnings are the one figure on the sign');
  assert.match(earnings, /flexWrap: 'wrap', justifyContent: 'space-between', alignItems: strong \? 'center' : 'flex-start'/,
    'Earnings LedgerLine wraps cleanly at large text without clipping amounts');
  assert.match(earnings, /choice: \{ minHeight: sizes\.control/,
    'Earnings handover radio choices meet the 48dp touch floor');
  assert.ok(sizes.control >= 48, 'sizes.control is still at least 48dp');
});
