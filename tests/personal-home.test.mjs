import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { shopAddressForOrder } from '../src/personal-services.ts';

// Render the real route functions with deterministic hooks and inspect their controls. Navigation,
// storage and the order feed are boundaries; selecting a control runs the route's own event handler.
function harness(opts = {}) {
  const { enabled = ['ride', 'parcel', 'freight', 'shop'], initial = {}, places = undefined, error = undefined, reload = () => {}, userId = 1, profiles = false, updates = 0 } = opts;
  const orders = 'orders' in opts ? opts.orders : [];
  const modules = new Map(), effects = [], pushes = [], saved = new Map(Object.entries(initial));
  let state = [], cursor = 0, continued = 0, writes = 0;
  const cleanups = [];
  const clock = opts.clock ?? { now: Date.now(), timers: new Map(), subscribers: new Set() };
  const appState = { addEventListener(_, fn) {
    clock.subscribers.add(fn);
    return { remove: () => clock.subscribers.delete(fn) };
  } };
  const languages = [];
  let writeGate, readGate;
  const element = (type, props) => ({ type, props });
  const passthrough = new Proxy({}, { get: (_, key) => key });
  const stub = {
    react: {
      useState(initial) {
        const i = cursor++;
        if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
        return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
      },
      useRef(current) { const i = cursor++; return state[i] ??= { current }; },
      useMemo: f => f(),
      useEffect(run, deps) {
        const i = cursor++;
        if (!deps || !state[i] || deps.some((d, k) => !Object.is(d, state[i][k]))) effects.push(() => {
          cleanups[i]?.(); cleanups[i] = run();
        });
        state[i] = deps;
      },
      useCallback: f => f,
    },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    'react-native': { AppState: appState, ...{ View: 'View', Text: 'Text', Pressable: 'Pressable', ScrollView: 'ScrollView', Image: 'Image' },
      ...kit({ FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent, ListFooterComponent, refreshControl }) => {
        const part = value => typeof value === 'function' ? value() : value ?? null;
        const rows = data?.length ? data.map((item, index) => renderItem({ item, index })) : [part(ListEmptyComponent)];
        return element('FlatList', { refreshControl, children: [part(ListHeaderComponent), ...rows, part(ListFooterComponent)] });
      } }),
      StyleSheet: { create: x => x, hairlineWidth: 1, absoluteFill: {} },
      PanResponder: { create: config => ({ panHandlers: {}, config }) }, useWindowDimensions: () => opts.dims ?? { width: 390, height: 844, fontScale: 1 } },
    'expo-router': { router: { push: arg => pushes.push(arg), navigate: arg => pushes.push(arg) }, useFocusEffect: run => opts.focus?.push(run) },
    'react-native-safe-area-context': new Proxy(
      { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => opts.insets ?? { top: 0, right: 0, bottom: 0, left: 0 } },
      { get: (target, key) => (key in target ? target[key] : key) },
    ),
    'expo-status-bar': passthrough,
    '@expo/vector-icons': passthrough, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    'src/light-filter.tsx': { LightFilter: 'LightFilter' },
    'src/ui.tsx': { ...Object.fromEntries(['Appear', 'BoundedFooter', 'Button', 'Card', 'Choices', 'Empty', 'FilterChips', 'InstallLink', 'ListGroup', 'Logo', 'Press', 'Row', 'Screen', 'Txt'].map(name => [name, name])),
      screenContentStyle: {}, screenScrollStyle: {}, usePullRefresh: () => undefined,
      iconSize: {}, headingFont: {}, haptic: { tap() {} }, fill: (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]), useLines: n => n,
      useCopy: () => ({ c: load('src/copy.ts').copy.en, row: 'row', language: 'en', rtl: false }) },
    'src/theme-context.tsx': { useTheme: () => ({ palette: {} }), themedStyles: make => () => make({}, {}) },
    'src/parts.tsx': { OrderRow: 'OrderRow', ServiceIcon: 'ServiceIcon', useOrders: () => ({ data: orders }), tripTitle: () => 'Route', needsVerifyEmailNudge: () => !!opts.emailNudge },
    'src/api.ts': { useApi: (path, pollMs, gate) => {
      if (gate?.canLoad) opts.polls?.push({ path, pollMs, gate });
      return path === '/orders' ? { data: orders, error, reload } : path?.startsWith('/me/places') ? { data: places, reload: () => {} } : { data: undefined };
    } },
    'src/session.tsx': { useSession: () => ({ me: { user: { id: opts.userId ?? userId, name: 'Layla Haddad' }, settings: {}, capabilities: { enabledServices: enabled }, ...(profiles && { accountProfile: 'personal' }) }, language: 'en', finishOnboarding: () => { continued++; },
      setLanguage: language => languages.push(language) }) },
    'src/install-link.tsx': { InstallLink: 'InstallLink' },
    'src/art.tsx': { Art: 'Art' },
    'src/art-scene.tsx': { ArtScene: 'ArtScene', DoneArt: 'DoneArt' },
    'src/storage.ts': { storage: {
      get: async key => { if (readGate && key.startsWith('wind.homePlaces.')) await readGate; return saved.get(key) ?? null; },
      set: async (key, value) => { if (writeGate) await writeGate; if (key.startsWith('wind.homePlaces.')) writes++; saved.set(key, value); },
      exclusive: (run, key) => load('src/serial-lock.ts').inProcess(key, run),
    } },
    'src/map-sheet.tsx': { MapSheet: 'MapSheet', useSideSheet: () => false },
    'src/profile-switch.tsx': { openProfiles: () => pushes.push('/profiles'), useProfileUpdates: () => updates,
      profilesLabel: (c, n) => n ? `${c.profiles}, ${n} waiting` : c.profiles },
    'src/pickup-location.ts': opts.pickup ?? { pickupLocation: async () => { throw Error('permission'); }, rememberedHere: () => null },
    'src/use-text-scale.ts': { useTextScale: () => opts.fontScale ?? 1 },
    'src/motion.tsx': { default: { View: 'Animated' }, useReducedMotion: () => true },
    // The kit drawn one level deep with the semantics wind-kit.tsx gives it (checked against the source at the end of this file).
    'src/wind-kit.tsx': kit({
      lineArt: { ride: 'car', send: 'parcel', shop: 'basket' },
      Banner: ({ text, action, onAction }) => element('Banner', { text, action, onAction }),
      LiveStrip: 'LiveStrip',
      QuickChips: ({ items, onPress }) => element('View', { children: items.map(item => element('Pressable', { accessibilityLabel: item.accessibilityLabel, onPress: () => onPress(item) })) }),
      ServiceTiles: ({ label, value, onChange, items, size }) => element('View', { size, accessibilityRole: 'radiogroup', accessibilityLabel: label,
        children: items.map(item => element('Pressable', { accessibilityRole: 'radio', accessibilityLabel: item.label, accessibilityState: { checked: item.line === value }, 'aria-checked': item.line === value, onPress: () => onChange(item.line) })) }),
      SearchPill: ({ label, accessibilityLabel, onPress }) => element('Press', { accessibilityLabel: accessibilityLabel ?? label, onPress, children: element('Txt', { children: label }) }),
      MapChip: ({ label, accessibilityLabel, onPress, leading }) => onPress
        ? element('Press', { accessibilityLabel: accessibilityLabel ?? label, onPress, children: element('Txt', { children: label }) })
        : element('View', { accessible: !!accessibilityLabel, accessibilityLabel, children: [leading, element('Txt', { children: label })] }),
      ProfileChip: ({ label, name, onPress }) => element('Press', { accessibilityLabel: label, onPress, children: element('Txt', { children: name }) }),
      SkeletonList: 'SkeletonList',
    }),
  };
  function load(path) {
    if (path in stub) return stub[path];
    if (modules.has(path)) return modules.get(path);
    const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
    const mod = { exports: {} };
    const require = name => {
      if (!name.startsWith('.')) return stub[name];
      const local = new URL(name, `file:///${path}`).pathname.slice(1);
      if (/\.tsx?$/.test(local)) return load(local);
      for (const ext of ['.ts', '.tsx']) {
        try { return load(local + ext); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      return passthrough;
    };
    const runtime = path === 'src/customer-location.ts' ? {
      Date: { now: () => clock.now },
      setTimeout: (fn, ms) => { clock.timers.set(fn, ms); return fn; }, clearTimeout: fn => clock.timers.delete(fn),
    } : {};
    runInNewContext(outputText, { module: mod, exports: mod.exports, require, AbortController, ...runtime });
    modules.set(path, mod.exports);
    return mod.exports;
  }
  return {
    // `deep` also renders the welcome tour the route returns, so its controls can be selected.
    async render(route, { deep = false } = {}) {
      const component = load(`src/app/${route}.tsx`).default;
      const draw = () => { if (opts.focus) opts.focus.length = 0; const tree = component(); return deep && typeof tree?.type === 'function' ? tree.type(tree.props) : tree; };
      cursor = 0; draw();
      for (const effect of effects.splice(0)) effect();
      await new Promise(resolve => setImmediate(resolve));
      cursor = 0; return draw();
    },
    remount() { cleanups.splice(0).forEach(fn => fn?.()); state = []; effects.length = 0; },
    holdWrites() { let release; writeGate = new Promise(resolve => { release = resolve; }); return release; },
    holdReads() { let release; readGate = new Promise(resolve => { release = resolve; }); return release; },
    stored: saved, get writes() { return writes; },
    pushes, languages, get continued() { return continued; },
  };
}

// Kit stubs are expanded where they are drawn, so their controls can be selected like the route's own.
function kit(parts) {
  for (const part of Object.values(parts)) if (typeof part === 'function') part.kit = true;
  return parts;
}
function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree?.props) return [];
  if (tree.type?.kit) return nodes(tree.type(tree.props));
  return [tree, ...nodes(tree.props.header), ...nodes(tree.props.children), ...nodes(tree.props.footer)];
}
const home = '(customer)/index';

const ordersTab = '(customer)/orders';
const choices = tree => nodes(tree).filter(n => n.type === 'Choices' || n.type === 'FilterChips' || n.type === 'LightFilter').map(n => n.props);
const radios = tree => nodes(tree).filter(n => n.props.accessibilityRole === 'radio').map(n => n.props);
const selected = tree => radios(tree).find(p => p.accessibilityState.checked)?.accessibilityLabel;
const labels = tree => nodes(tree).map(n => n.props.accessibilityLabel);
const visibleOrderIds = tree => nodes(tree).filter(n => n.type === 'OrderRow').map(n => n.props.order.id);

test('Continuously focused Home expires a 119s hint before any further nearby poll, including a suspended clock', async () => {
  for (const mode of ['timer', 'resume', 'rollback']) {
    const clock = { now: 1_000_000, timers: new Map(), subscribers: new Set() };
    const sample = { point: { latitude: 32.3116, longitude: 35.0279 }, city: 'tulkarm', accuracy: 14, capturedAt: clock.now - 119_000 };
    const focus = [], polls = [];
    const h = harness({ clock, focus, polls, pickup: {
      rememberedHere: () => sample,
      pickupLocation: async () => { throw Error('unavailable'); },
    } });
    const dot = tree => nodes(tree).find(n => n.props.mode === 'browse' && 'user' in n.props).props.user;
    await h.render(home);
    const cleanup = focus.map(run => run());
    assert.equal(dot(await h.render(home)).accuracy, 14);
    const poll = polls.find(p => p.path?.startsWith('/drivers/nearby?'));
    assert.equal(poll.pollMs, 15_000);
    assert.equal(poll.gate.canLoad(), true);
    assert.deepEqual([...clock.timers.values()], [1_000]);
    clock.now = mode === 'rollback' ? sample.capturedAt - 1 : clock.now + (mode === 'timer' ? 1000 : 5000);
    // A poll or foreground callback may run before React handles the timer.
    assert.equal(poll.gate.canLoad(), false);
    if (mode === 'timer') [...clock.timers.keys()][0]();
    else for (const check of clock.subscribers) check('active');
    polls.length = 0;
    assert.equal(dot(await h.render(home)), null);
    assert.ok(polls.length && polls.every(p => p.path === null));
    assert.equal(clock.subscribers.size, 0);
    assert.equal(clock.timers.size, 0);
    cleanup.forEach(leave => leave?.());
  }
});

test('Home clears another account’s point and ignores both automatic and manual callbacks after blur', async () => {
  const requests = [], writes = [], focus = [];
  const point = { latitude: 32.3116, longitude: 35.0279 };
  const fix = { point, accuracy: 14, city: 'tulkarm', capturedAt: Date.now() };
  const options = { userId: 7, focus, pickup: {
    rememberedHere: id => id === 7 ? fix : null,
    rememberHere: (id, sample) => writes.push([id, sample]),
    pickupLocation: (signal, prompt = true) => new Promise(resolve => requests.push({ signal, prompt, resolve })),
  } };
  const h = harness(options);
  const enter = async () => {
    await h.render(home);
    const cleanup = focus.map(run => run());
    const tree = await h.render(home);
    return { tree, blur: () => cleanup.forEach(leave => leave?.()) };
  };
  const dot = tree => nodes(tree).find(n => n.props.mode === 'browse' && 'user' in n.props).props.user;
  const first = await enter();
  assert.equal(dot(first.tree).accuracy, 14);
  assert.deepEqual(requests.map(r => r.prompt), [false]);
  nodes(first.tree).find(n => n.props.icon === 'locate').props.onPress();
  assert.deepEqual(requests.map(r => r.prompt), [false, true]);
  assert.ok(requests[0].signal.aborted);
  first.blur();
  assert.ok(requests[1].signal.aborted);
  options.userId = 8;
  const second = await enter();
  assert.equal(dot(second.tree), null);
  requests[0].resolve(fix);
  requests[1].resolve(fix);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(dot(await h.render(home)), null);
  assert.deepEqual(writes, []);
  requests[2].resolve(fix);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(dot(await h.render(home)).accuracy, 14);
  assert.deepEqual(writes, [[8, fix]]);
  second.blur();
});

test('Personal home remembers the chosen service across mounts and opens its booking flow', async () => {
  const h = harness();
  const tree = await h.render(home);
  assert.equal(selected(tree), 'Ride', 'Ride is the first available service');
  const completeWrite = h.holdWrites();
  radios(tree).find(p => p.accessibilityLabel === 'Send').onPress();
  assert.equal(selected(await h.render(home)), 'Send', 'the tap changes the current input before storage completes');
  h.remount();
  await h.render(home); // this new mount starts its read while the last write is still pending
  completeWrite();
  const reopened = await h.render(home);
  assert.equal(selected(reopened), 'Send');
  nodes(reopened).find(n => n.props.accessibilityLabel === 'Where are you sending it?').props.onPress();
  assert.equal(h.pushes.at(-1).params.service, 'parcel');
});

test('Personal home only shows enabled lines and sends freight through Send', async () => {
  const h = harness({ enabled: ['freight', 'shop'], initial: { 'wind.homeService': 'ride' } });
  const tree = await h.render(home);
  assert.deepEqual(radios(tree).map(p => p.accessibilityLabel), ['Send', 'Shop']);
  assert.equal(selected(tree), 'Send');
  assert.ok(!labels(tree).includes('Large load'));
  nodes(tree).find(n => n.props.accessibilityLabel === 'Where are you sending it?').props.onPress();
  assert.equal(h.pushes.at(-1).params.service, 'freight');
  const disabled = await harness({ enabled: [] }).render(home);
  assert.deepEqual(radios(disabled), []);
  assert.ok(!labels(disabled).includes('Where to?'));
  assert.ok(labels(tree).includes('Roads'), 'the Roads button has the visible label in its accessible name');
});

test('Personal home leads with the order that needs the customer, then a live ride before other live work', async () => {
  const trip = { pickupCity: 'ramallah', dropoffCity: 'nablus' };
  const parcel = { ...trip, id: 3, service: 'parcel', status: 'assigned' };
  const shop = { ...trip, id: 2, service: 'shop', status: 'requested', shop: { state: 'awaiting_approval' } };
  const ride = { ...trip, id: 1, service: 'ride', status: 'in_transit' };
  const search = { ...trip, id: 4, service: 'parcel', status: 'searching' };
  const later = { ...trip, id: 5, service: 'parcel', status: 'searching', scheduledFor: Date.now() + 3_600_000 };
  const stripIds = tree => nodes(tree).filter(n => typeof n.type === 'function' && n.type.name === 'LiveOrderStrip').map(n => n.props.order.id);
  const moreLink = tree => nodes(tree).find(n => n.props.accessibilityRole === 'link' && /Other current orders|طلبات جارية أخرى/.test(n.props.accessibilityLabel ?? ''));
  const single = harness({ orders: [search], places: { saved: [], recent: [] } });
  const one = nodes(await single.render(home)).find(n => n.type === 'MapSheet');
  assert.equal(one.props.expandable, true, 'even one order needs a grip when large text consumes the peek');
  one.props.onOpenChange(true);
  assert.deepEqual(Array.from(stripIds(nodes(await single.render(home)).find(n => n.type === 'MapSheet').props.children)), [4]);
  const h = harness({ orders: [later, search, parcel, shop, ride] });
  nodes(await h.render(home)).find(n => n.type === 'MapSheet').props.onPeekSpace(240);
  const first = await h.render(home);
  assert.deepEqual(stripIds(first), [2, 1], 'two live strips lead: the timed consent, then the live ride (not the assigned parcel)');
  assert.deepEqual(visibleOrderIds(first), [], 'no full order card competes with the strips');
  const more = moreLink(first);
  assert.ok(more, 'the rest are one link away');
  more.props.onPress();
  assert.equal(h.pushes.at(-1), '/orders');
  nodes(first).find(n => n.type === 'MapSheet').props.onOpenChange(true);
  const expanded = nodes(await h.render(home)).find(n => n.type === 'MapSheet');
  assert.equal(expanded.props.open, true);
  assert.deepEqual(stripIds(expanded.props.header), [], 'the capped header cannot slice a second live order');
  assert.deepEqual(Array.from(stripIds(expanded.props.children)), [2, 1], 'expanded orders scroll with Home');
  const phone = harness({ orders: [parcel, shop] });
  nodes(await phone.render(home)).find(n => n.type === 'MapSheet').props.onPeekSpace(240);
  const second = await phone.render(home);
  assert.deepEqual(stripIds(second), [2, 3]);
  assert.equal(moreLink(second), undefined, 'no more link when every live order has a strip');
  const sheet = nodes(second).find(n => n.type === 'MapSheet');
  sheet.props.onPeekSpace(110); // OPPO CPH2127, 360dp wide, measured after the service footer
  const peek = await phone.render(home);
  assert.deepEqual(stripIds(peek), [2], 'only the urgent order fits above the tabs');
  const stripGroup = tree => nodes(nodes(tree).find(n => n.type === 'MapSheet').props.header).find(n => n.props.onLayout && stripIds(n).length && n.type === 'View');
  stripGroup(peek).props.onLayout({ nativeEvent: { layout: { height: 64 } } });
   assert.equal(stripGroup(await phone.render(home)).props.style[1].marginBottom, 46);
  sheet.props.onPeekSpace(85);
  const short = await phone.render(home);
  assert.equal(stripGroup(short).props.style[1].marginBottom, 21, 'no half link at the scroll boundary');
  moreLink(short).props.onPress();
  assert.equal(phone.pushes.at(-1), '/orders');
  sheet.props.onPeekSpace(27);
  const enlarged = nodes(await phone.render(home)).find(n => n.type === 'MapSheet');
  assert.deepEqual(stripIds(enlarged.props.header), [], 'the enlarged footer leaves no sliver of a card');
  assert.deepEqual(stripIds(enlarged.props.footer), [2], 'the urgent order leads the services instead of disappearing');
  sheet.props.onOpenChange(true);
  assert.deepEqual(stripIds(await phone.render(home)), [2, 3], 'both orders appear when expanded');
  sheet.props.onOpenChange(false);
  sheet.props.onPeekSpace(240);
  assert.deepEqual(stripIds(await phone.render(home)), [2, 3], 'a taller peek restores both orders');
});

test('Orders filters current and past work by service, including old loads under Send', async () => {
  const h = harness({ orders: [
    { id: 4, service: 'shop', status: 'in_transit' }, { id: 3, service: 'ride', status: 'searching' },
    { id: 2, service: 'freight', status: 'returned' }, { id: 1, service: 'ride', status: 'completed' },
  ] });
  const initial = await h.render(ordersTab);
  assert.deepEqual(visibleOrderIds(initial), [4, 3]);
  assert.ok(nodes(initial).filter(n => n.type === 'OrderRow').every(n => n.props.grounded), 'the list uses grounded rows');
  choices(initial)[1].onChange('ride');
  const rides = await h.render(ordersTab);
  assert.deepEqual(visibleOrderIds(rides), [3]);
  choices(rides)[0].onChange('past');
  const past = await h.render(ordersTab);
  assert.deepEqual(visibleOrderIds(past), [1]);
  choices(past)[1].onChange('send');
  assert.deepEqual(visibleOrderIds(await h.render(ordersTab)), [2]);
});

test('Empty current Orders offers Home in the footer and past history has no primary action', async () => {
  const h = harness();
  const current = await h.render(ordersTab);
  assert.equal(current.props.footer.type, 'Button');
  assert.equal(current.props.footer.props.title, 'Home');
  current.props.footer.props.onPress();
  assert.equal(h.pushes.at(-1), '/');
  choices(current)[0].onChange('past');
  assert.equal((await h.render(ordersTab)).props.footer, undefined);
});

test('Orders hides unavailable filters and keeps orders from disabled services reachable', async () => {
  const h = harness({ enabled: ['parcel'], orders: [
    { id: 3, service: 'parcel', status: 'assigned' }, { id: 2, service: 'ride', status: 'completed' },
  ] });
  const current = await h.render(ordersTab);
  const filters = tree => Array.from(choices(tree)[1].items, item => item.key);
  assert.deepEqual(filters(current), ['all', 'send']);
  choices(current)[0].onChange('past');
  const past = await h.render(ordersTab);
  assert.deepEqual(filters(past), ['all', 'ride', 'send']);
  choices(past)[1].onChange('ride');
  const formerRides = await h.render(ordersTab);
  assert.deepEqual(visibleOrderIds(formerRides), [2]);
  choices(formerRides)[0].onChange('current');
  const active = await h.render(ordersTab);
  assert.equal(choices(active)[1].value, 'all');
  assert.deepEqual(visibleOrderIds(active), [3]);
});

test('Welcome (Wind 4) is one screen: the line, one sentence, the three lines, and Let\'s go completes onboarding immediately', async () => {
  const h = harness({ enabled: ['parcel'] });
  const tree = await h.render('welcome');
  assert.ok(nodes(tree).some(n => n.type === 'StatusBar' && n.props.style === 'dark'), 'the pale sky takes dark status bar icons');
  assert.equal(nodes(tree).filter(n => n.type === 'Card').length, 0, 'no card: the sheet is the screen');
  assert.ok(!nodes(tree).some(n => n.props.accessibilityRole === 'radio'));
  // The hero illustration is decoration: screen readers skip it.
  assert.ok(nodes(tree).some(n => n.type === 'Image' && n.props.accessible === false && n.props.importantForAccessibility === 'no'));
  // The switch is named in the language it switches to, and tagged with that language.
  const language = nodes(tree).find(n => n.props.accessibilityLabel === 'اللغة: العربية' && n.props.accessibilityLanguage === 'ar');
  assert.ok(language);
  language.props.onPress();
  assert.deepEqual(h.languages, ['ar']);
  assert.ok(nodes(tree).some(n => typeof n.props.children === 'string' && n.props.children === 'The road between us'));
  assert.ok(nodes(tree).some(n => typeof n.props.children === 'string' && n.props.children.startsWith('Intercity parcels')));
  assert.ok(nodes(tree).some(n => n.type === 'InstallLink'), 'the install link stays on the first launch');
  nodes(tree).find(n => n.type === 'Button' && n.props.title === "Let's go").props.onPress();
  assert.equal(h.continued, 1);
});

test('Nearby places explains its loading, empty and failed states', () => {
  const source = readFileSync(new URL('../src/app/(customer)/index.tsx', import.meta.url), 'utf8');
  assert.match(source, /nearbyPlaces\.error && err\(nearbyPlaces\.error\)/);
  assert.match(source, /!nearbyPlaces\.data && \(nearbyPlaces\.error \? <Loading failed onRetry=\{nearbyPlaces\.reload\} \/> : <SkeletonList/);
  assert.match(source, /const bookable = nearbyPlaces\.data\?\.hits\.filter\(hit => servedCity\(hit\)\)/, 'only places that can be booked are listed');
  assert.match(source, /\{bookable\?\.length === 0/);
  assert.match(source, /Promise\.all\(\[reload\(\), reloadPlaces\(\), nearbyPlaces\.reload\(\)\]\)/);
  assert.match(source, /placePhone\(hit\)/);
  assert.match(source, /placeWebsite\(hit\)/);
  assert.match(source, /c\.mapCredit/);
});

test('An order-ID shortcut restores only this account’s usable Shop delivery', () => {
  const point = { latitude: 32.3102, longitude: 35.0299 };
  const order = { id: 17, customerId: 3, service: 'shop', status: 'completed', dropoffCity: 'tulkarm', dropoffNote: 'Blue door', dropoffPoint: point };
  assert.deepEqual(shopAddressForOrder(order, 3), { id: 17, city: 'tulkarm', note: 'Blue door', point });
  assert.equal(shopAddressForOrder(order, 4), null);
  assert.equal(shopAddressForOrder(undefined, 3), null);
  assert.equal(shopAddressForOrder({ ...order, status: 'cancelled' }, 3), null);
  assert.equal(shopAddressForOrder({ ...order, dropoffCity: 'gaza', dropoffPoint: { latitude: 31.5017, longitude: 34.4668 } }, 3), null);
});

test('The kit gives Home the semantics this harness draws it with', () => {
  const source = readFileSync(new URL('../src/wind-kit.tsx', import.meta.url), 'utf8');
  const tabs = source.slice(source.indexOf('export function ServiceTiles'), source.indexOf('export function SearchPill'));
  assert.match(tabs, /accessibilityRole="radiogroup" accessibilityLabel=\{aloud\(groupLabel\)\}/, 'ServiceTiles is a named radio group');
  assert.match(tabs, /accessibilityRole="radio" accessibilityLabel=\{aloud\(label\)\} accessibilityState=\{\{ checked: on \}\}/, 'each line is a radio named by its label');
  assert.match(tabs, /onPress=\{\(\) => onChange\(line\)\}/);
  assert.match(tabs, /aria-checked=\{on\}/, 'react-native-web reads the checked state from aria-checked');
  assert.match(tabs, /large \? styles\.serviceLarge : styles\.serviceEqual/, 'equal or word-sized tiles, never both (native flex: 1 overrides flexBasis auto)');
  assert.doesNotMatch(source.slice(source.indexOf('  service: {'), source.indexOf('  serviceEqual:')), /flex: 1/, 'the shared tile styles have no flex: 1');
  const pill = source.slice(source.indexOf('export function SearchPill'), source.indexOf('export function StateMark'));
  assert.match(pill, /<Press onPress=\{onPress\} accessibilityLabel=\{accessibilityLabel \?\? label\}/, 'the search pill is named by its question, or by its spoken form');
  const chip = source.slice(source.indexOf('export function MapChip'), source.indexOf('export function ServiceTiles'));
  assert.match(chip, /\? <Press onPress=\{onPress\} accessibilityLabel=\{accessibilityLabel \?\? label\}/, 'a pressable MapChip is named by its label');
  assert.match(chip, /: <View accessible=\{!!accessibilityLabel\}[^>]*accessibilityLabel=\{aloud\(accessibilityLabel\)\}>/, 'a MapChip without an action is not a control and speaks only a given label');
  const profile = source.slice(source.indexOf('export function ProfileChip'), source.indexOf('const useStyles'));
  assert.match(profile, /<Press onPress=\{onPress\} accessibilityLabel=\{label\}/, 'ProfileChip is named by its label');
});

test('Home names the profile chip and Roads without bidi marks, and both open their screens', async () => {
  const bidi = /[⁦-⁩]/;
  const h = harness({ profiles: true, updates: 2 });
  const tree = await h.render(home);
  const chip = nodes(tree).find(n => n.props.accessibilityLabel === 'Layla. Profiles, 2 waiting');
  assert.ok(chip, 'the profile chip says the first name and the waiting updates');
  assert.ok(labels(tree).filter(Boolean).every(label => !bidi.test(label)), 'no spoken name carries bidi marks');
  chip.props.onPress();
  assert.equal(h.pushes.at(-1), '/profiles');
  nodes(tree).find(n => n.props.accessibilityLabel === 'Roads').props.onPress();
  assert.equal(h.pushes.at(-1), '/roads');

  const plain = await harness().render(home);
  const identity = nodes(plain).find(n => n.type === 'View' && n.props.accessible === false && n.props.children?.[1]?.props?.children === '⁨Layla⁩');
  assert.ok(identity, 'without profiles the name is a plain chip: isolated on screen, not a control');
  assert.equal(identity.props.onPress, undefined);
});

test('Home hydrates cached saved/shop shortcuts immediately when offline and shows Wind 4 Banner on updates paused', async () => {
  const ramallah = { latitude: 31.9038, longitude: 35.2034 };
  const snapshot = {
    schemaVersion: 1,
    accountId: 1,
    savedAt: Date.now(),
    saved: [{ id: 11, label: 'home', city: 'ramallah', note: 'Al-Manara', point: ramallah }],
    recent: [{ orderId: 22, city: 'nablus', note: 'Clock Tower', point: null }],
    shopDelivery: { id: 33, city: 'ramallah', note: 'Blue Gate', point: ramallah },
  };
  let reloads = 0;
  const h = harness({
    userId: 1,
    orders: undefined,
    places: undefined,
    error: 'network',
    reload: () => { reloads++; },
    initial: { 'wind.homePlaces.v1.1': JSON.stringify(snapshot) },
  });
  await h.render(home);
  const tree = await h.render(home);
  const banner = nodes(tree).find(n => n.type === 'Banner');
  assert.ok(banner, 'collapsed Home peek shows Wind 4 Banner when updates fail');
  assert.equal(banner.props.action, 'Try again');
  banner.props.onAction();
  assert.equal(reloads, 1);

   const homeShortcut = nodes(tree).find(n => n.props.accessibilityLabel === 'Home');
  assert.ok(homeShortcut, 'cached Home shortcut renders immediately offline');
  homeShortcut.props.onPress();
  assert.equal(h.pushes.at(-1).pathname, '/book');
  assert.equal(h.pushes.at(-1).params.saved, '11');

  radios(tree).find(p => p.accessibilityLabel === 'Shop').onPress();
  const shopTree = await h.render(home);
  assert.ok(labels(shopTree).some(l => l?.includes('Blue Gate')), 'cached Shop delivery address renders in SearchPill immediately');

  // Another account cannot see user 1's cached shortcuts.
  const other = harness({
    userId: 2,
    orders: undefined,
    places: undefined,
    initial: { 'wind.homePlaces.v1.1': JSON.stringify(snapshot) },
  });
  await other.render(home);
  const otherTree = await other.render(home);
  assert.ok(!labels(otherTree).some(l => l?.includes('Al-Manara')), 'per-account isolation prevents cross-account home shortcut leakage');
});

test('Home defers cache writes until hydration completes and preserves cached fields on partial live loads', async () => {
  const ramallah = { latitude: 31.9038, longitude: 35.2034 };
  const snapshot = {
    schemaVersion: 1,
    accountId: 1,
    savedAt: Date.now(),
    saved: [{ id: 11, label: 'home', city: 'ramallah', note: 'Al-Manara', point: ramallah }],
    recent: [{ orderId: 22, city: 'nablus', note: 'Clock Tower', point: null }],
    shopDelivery: { id: 33, city: 'ramallah', note: 'Blue Gate', point: ramallah },
  };
  const key = 'wind.homePlaces.v1.1';

  // Case 1: Both /orders (no shop order) and /me/places (without shopDelivery) are already present on first render.
  // While cache hydration is still in flight, zero cache writes occur; once hydrated, cached shopDelivery is preserved.
  const bothLoaded = harness({
    userId: 1,
    orders: [],
    places: { saved: snapshot.saved, recent: [] },
    initial: { [key]: JSON.stringify(snapshot) },
  });
  const releaseRead = bothLoaded.holdReads();
  await bothLoaded.render(home);
  assert.equal(bothLoaded.writes, 0, 'no cache write occurs before disk hydration settles');
  releaseRead();
  await new Promise(resolve => setImmediate(resolve));
  await bothLoaded.render(home);
  await bothLoaded.render(home);
  const afterBoth = JSON.parse(bothLoaded.stored.get(key));
  assert.equal(afterBoth.shopDelivery?.note, 'Blue Gate', 'cached shopDelivery survives ride-mode /me/places load');

  // Case 2: Only /orders resolves while /me/places is still pending; cached saved & shopDelivery survive.
  const ordersOnly = harness({
    userId: 1,
    orders: [{ id: 44, service: 'ride', status: 'completed', pickupCity: 'ramallah', dropoffCity: 'bethlehem', dropoffNote: 'Manger Sq', dropoffPoint: null }],
    places: undefined,
    initial: { [key]: JSON.stringify(snapshot) },
  });
  await ordersOnly.render(home);
  await ordersOnly.render(home);
  const afterOrdersOnly = JSON.parse(ordersOnly.stored.get(key));
  assert.equal(afterOrdersOnly.saved[0]?.note, 'Al-Manara', 'cached saved places survive orders-only partial load');
  assert.equal(afterOrdersOnly.shopDelivery?.note, 'Blue Gate', 'cached shopDelivery survives orders-only partial load');
  assert.equal(afterOrdersOnly.recent[0]?.note, 'Manger Sq', 'live orders refresh recent destinations');

  // Case 3: Only /me/places resolves while /orders is still pending; cached recent & shopDelivery survive.
  const placesOnly = harness({
    userId: 1,
    orders: undefined,
    places: { saved: [{ id: 12, label: 'work', city: 'ramallah', note: 'Office', point: ramallah }], recent: [] },
    initial: { [key]: JSON.stringify(snapshot) },
  });
  await placesOnly.render(home);
  await placesOnly.render(home);
  const afterPlacesOnly = JSON.parse(placesOnly.stored.get(key));
  assert.equal(afterPlacesOnly.saved[0]?.note, 'Office', 'live /me/places updates saved places');
  assert.equal(afterPlacesOnly.recent[0]?.note, 'Clock Tower', 'cached recent destinations survive places-only partial load');
  assert.equal(afterPlacesOnly.shopDelivery?.note, 'Blue Gate', 'cached shopDelivery survives places-only partial load');
});

test('Home sheet stays non-expandable when body is empty and never offers a 3D view of a map with nothing to follow', async () => {
  const emptyHome = harness({ orders: [], places: { saved: [], recent: [] } });
  const emptyTree = await emptyHome.render(home);
  const emptySheet = nodes(emptyTree).find(n => n.type === 'MapSheet');
  assert.equal(emptySheet?.props.expandable, false, 'empty Home sheet does not expand into a blank cream screen');
  assert.equal(emptySheet?.props.open, false);

  const withPlaces = harness({
    orders: [],
    places: { saved: [{ id: 1, label: 'home', city: 'ramallah', note: 'Al-Manara', point: { latitude: 31.9038, longitude: 35.2034 } }], recent: [] },
  });
  let tree = await withPlaces.render(home);
  const sheet = nodes(tree).find(n => n.type === 'MapSheet');
  assert.equal(sheet?.props.expandable, true, 'Home sheet expands when saved places exist');
  const mapNode = t => nodes(t).find(n => n.type === 'SceneMap' || n.type?.name === 'SceneMap');
  assert.ok(!mapNode(tree)?.props.tilt, 'Home has one map control, locate');
  sheet.props.onOpenChange(true);
  tree = await withPlaces.render(home);

  // Switching to Shop when no nudge/error/cars exist collapses and locks expansion cleanly.
  const shopTab = nodes(tree).find(n => n.type === 'Pressable' && n.props.accessibilityLabel === 'Shop');
  shopTab.props.onPress();
  tree = await withPlaces.render(home);
  assert.equal(nodes(tree).find(n => n.type === 'MapSheet')?.props.expandable, false, 'Shop tab with empty body is not expandable');
  assert.equal(nodes(tree).find(n => n.type === 'MapSheet')?.props.open, false, 'switching to empty Shop tab closes open sheet');
});


test('Home compacts service tiles only when the measured closed-sheet room is short', async () => {
  const cases = [
    [{ height: 800, width: 360, fontScale: 1 }, { top: 36, bottom: 0 }, 692, 'medium', 'OPPO 360x800'],
    [{ height: 844, width: 390, fontScale: 1 }, { top: 0, bottom: 0 }, 780, 'tall', '390x844 web'],
    [{ height: 844, width: 390, fontScale: 1 }, { top: 47, bottom: 0 }, 746, 'tall', '390x844 iOS'],
    [{ height: 740, width: 360, fontScale: 1 }, { top: 0, bottom: 0 }, 676, 'tall', '360x740 web'],
    [{ height: 740, width: 360, fontScale: 1.3 }, { top: 0, bottom: 0 }, 676, 'medium', '360x740 web at 1.3x text'],
    [{ height: 620, width: 360, fontScale: 1 }, { top: 0, bottom: 0 }, 556, 'flat', '360x620 web'],
  ];
  for (const [dims, insets, containerHeight, expected, label] of cases) {
    const h = harness({ dims, insets, fontScale: dims.fontScale });
    let tree = await h.render(home);
    tree.props.onLayout({ nativeEvent: { layout: { height: containerHeight } } });
    tree = await h.render(home);
    const tiles = nodes(tree).find(node => node.props.accessibilityRole === 'radiogroup');
    assert.equal(tiles?.props.size, expected, label);
  }
});
