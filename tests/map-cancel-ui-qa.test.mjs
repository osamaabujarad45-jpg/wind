// Regression tests for Wave 1 (map, MapSheet, cancel, order-again, pin overlays) and Wave 2 (non-map UI/state) fixes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { sheet } from '../src/theme.ts';
import { themeModules } from './theme-mock.mjs';
import { aloud } from '../src/model.ts';
import { recordPayout } from '../server/domain/shop-money.ts';
import * as mapSheetGeometry from '../src/map-sheet-geometry.ts';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// 1. MapSheet PEEK_MAX, Math.min headerLimit, and topClearance expanded cap
{
  const GRIP = 48; // COMPONENTS.md §4: the physical grip owns 48dp, not the old 28dp rail.
  assert.equal(sheet.grip.area, GRIP);
  assert.equal(sheet.grip.touch, GRIP);
  assert.equal(sheet.peekMax, 0.45, 'sheet.peekMax token matches MAP.md §1 (45%)');

  const hooks = [];
  let cursor = 0;
  const layoutEffects = [], passiveEffects = [];
  function schedule(queue, fn, deps) {
    const slot = cursor++;
    const previous = hooks[slot];
    if (!previous || !deps || !previous.deps || deps.length !== previous.deps.length ||
        deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
      queue.push(() => { previous?.cleanup?.(); hooks[slot] = { deps, cleanup: fn() }; });
    }
  }
  const flush = queue => { while (queue.length) queue.shift()(); };
  const dims = { width: 390, height: 844 };
  const copy = { sheetCollapse: 'Collapse', sheetExpand: 'Expand' };
  const element = (type, props, key) => ({ type, key, props: { ...props, children: props?.children } });
  const flatten = s => Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean).map(flatten)) : s ?? {};
  const mocks = {
    react: {
      useState(init) { const i = cursor++; hooks[i] ??= { v: typeof init === 'function' ? init() : init }; return [hooks[i].v, n => { hooks[i].v = typeof n === 'function' ? n(hooks[i].v) : n; }]; },
      useRef(init) { const i = cursor++; hooks[i] ??= { current: init }; return hooks[i]; },
      useEffect(fn, deps) { schedule(passiveEffects, fn, deps); },
      useLayoutEffect(fn, deps) { schedule(layoutEffects, fn, deps); },
      useSyncExternalStore(subscribe, getSnapshot) {
        schedule(layoutEffects, () => subscribe(() => {}), [subscribe]);
        return getSnapshot();
      },
      useMemo: fn => fn(),
    },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    'react-native': {
      Animated: { Value: class { constructor(v) { this.value = v; } setValue(v) { this.value = v; } interpolate() { return 0; } }, View: 'Animated.View', spring: (v, o) => ({ start: () => v.setValue(o.toValue) }) },
      BackHandler: { addEventListener: () => ({ remove() {} }) },
      KeyboardAvoidingView: 'KeyboardAvoidingView', PanResponder: { create: () => ({ panHandlers: {} }) },
      Platform: { OS: 'web' }, Pressable: 'Pressable', RefreshControl: 'RefreshControl', ScrollView: 'ScrollView',
      StyleSheet: { create: s => s, absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }, hairlineWidth: 1, flatten },
      View: 'View', useWindowDimensions: () => dims,
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    'expo-router': { useIsFocused: () => true },
    './motion': { useReducedMotion: () => true },
    ...themeModules('./'),
    './map-sheet-geometry': mapSheetGeometry,
    './ui': { useCopy: () => ({ c: copy, rtl: false, language: 'en' }), useViewportHeight: () => dims.height },
    './model': { aloud },
  };
  const compiled = ts.transpileModule(read('src/map-sheet.tsx'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(id => mocks[id] ?? {}, mod, mod.exports);
  const { MapSheet } = mod.exports;
  const childrenOf = n => (Array.isArray(n?.props?.children) ? n.props.children : [n?.props?.children]).flat(Infinity).filter(x => x && typeof x === 'object');
  const find = (n, pred) => pred(n) ? n : childrenOf(n).reduce((acc, ch) => acc ?? find(ch, pred), null);
  const render = props => { cursor = 0; const tree = MapSheet(props); flush(layoutEffects); flush(passiveEffects); return tree; };

  // Closed sheet with tall footer (180px) on 844px screen: headerLimit must stay <= 45% budget (379 - 48 - 180 = 151px)
  const props = { header: 'hdr', footer: 'ftr', children: 'body', open: false, scrollHeader: true, topClearance: 76, onOpenChange() {}, onPeek() {} };
  let tree = render(props);
  const room = find(tree, n => n.type === 'View' && flatten(n.props.style).justifyContent === 'flex-end');
  const sheetView = find(tree, n => n.type === 'Animated.View');
  const headerWrap = childrenOf(childrenOf(sheetView)[0])[1];
  const footerWrap = childrenOf(room)[1];
  room.props.onLayout({ nativeEvent: { layout: { height: 844 } } });
  headerWrap.props.onLayout({ nativeEvent: { layout: { height: 151 } } });
  footerWrap.props.onLayout({ nativeEvent: { layout: { height: 180 } } });
  tree = render(props);
  const headerScroll = find(childrenOf(find(tree, n => n.type === 'Animated.View'))[0], n => n.type === 'ScrollView');
  const closedMaxH = flatten(headerScroll.props.style).maxHeight;
  assert.ok(closedMaxH <= Math.floor(844 * 0.45) - GRIP - 180, `closed headerLimit (${closedMaxH}) must respect 45% PEEK_MAX`);
  assert.ok(GRIP + closedMaxH + 180 <= Math.floor(844 * 0.45), 'closed sheet total footprint stays within 45% PEEK_MAX');
  assert.equal(flatten(footerWrap.props.style).maxHeight, Math.floor(844 * 0.45) - GRIP - 48, 'footer container caps at the peek budget minus the grip and one header row');

  // Extreme: 320x568 at 200% text with a tall footer (200px). The header keeps one 48dp row, the footer scrolls in the rest, and
  // the closed sheet stays inside the 45% budget so the map strip survives (15 Dec review: strip fell to 16-27%).
  dims.width = 320; dims.height = 568;
  room.props.onLayout({ nativeEvent: { layout: { height: 568 } } });
  footerWrap.props.onLayout({ nativeEvent: { layout: { height: 200 } } });
  headerWrap.props.onLayout({ nativeEvent: { layout: { height: 0 } } });
  tree = render(props);
  const extremeScroll = find(childrenOf(find(tree, n => n.type === 'Animated.View'))[0], n => n.type === 'ScrollView');
  const extremeMax = flatten(extremeScroll.props.style).maxHeight;
  assert.ok(extremeMax < 64, 'closed header yields below the old 64dp floor when the footer exceeds the budget');
  const extremeFooter = flatten(childrenOf(find(tree, n => n.type === 'View' && flatten(n.props.style).justifyContent === 'flex-end'))[1].props.style).maxHeight;
  assert.equal(extremeMax, 48, 'the header row stays');
  assert.equal(GRIP + extremeMax + Math.min(200, extremeFooter), Math.floor(568 * 0.45), 'closed sheet never exceeds 45% even with a tall footer');
  dims.width = 390; dims.height = 844;
  room.props.onLayout({ nativeEvent: { layout: { height: 844 } } });
  headerWrap.props.onLayout({ nativeEvent: { layout: { height: 151 } } });
  footerWrap.props.onLayout({ nativeEvent: { layout: { height: 180 } } });

  // Landscape side sheet (915x412, footer 160px): full-height side column keeps header readable instead of collapsing to 0-6px.
  dims.width = 915; dims.height = 412;
  room.props.onLayout({ nativeEvent: { layout: { height: 412 } } });
  footerWrap.props.onLayout({ nativeEvent: { layout: { height: 160 } } });
  headerWrap.props.onLayout({ nativeEvent: { layout: { height: 120 } } });
  tree = render(props);
  const sideScroll = find(childrenOf(find(tree, n => n.type === 'Animated.View'))[0], n => n.type === 'ScrollView');
  const sideMax = flatten(sideScroll.props.style).maxHeight;
  assert.ok(sideMax >= 120, `landscape side-sheet headerLimit (${sideMax}) must stay readable for errors and recovery cards`);
  assert.equal(flatten(find(tree, n => n.type === 'Animated.View').props.style).right, 0, 'landscape LTR side-sheet stays pinned to right:0');
  dims.width = 390; dims.height = 844;
  room.props.onLayout({ nativeEvent: { layout: { height: 844 } } });
  headerWrap.props.onLayout({ nativeEvent: { layout: { height: 151 } } });
  footerWrap.props.onLayout({ nativeEvent: { layout: { height: 180 } } });

  // Expanded sheet with topClearance = 76 on 844px screen: expanded height must stay <= 844 - 76 = 768 (never overlapping topBar)
  tree = render({ ...props, open: true });
  const expandedHeight = flatten(find(tree, n => n.type === 'Animated.View').props.style).height;
  assert.equal(expandedHeight, 844 - 76, 'expanded MapSheet stops cleanly below topClearance');

  // A tab navigator leaves a shorter content root below its tab bar. The expanded sheet must use that
  // root height, otherwise its viewport-sized sheet rises over the floating top controls.
  room.props.onLayout({ nativeEvent: { layout: { height: 778 } } });
  tree = render({ ...props, open: true, topClearance: 64 });
  const tabRootExpandedHeight = flatten(find(tree, n => n.type === 'Animated.View').props.style).height;
  assert.equal(tabRootExpandedHeight, 778 - 64, 'expanded MapSheet stays below top chrome inside a tab root');
  room.props.onLayout({ nativeEvent: { layout: { height: 844 } } });

  // Empty-header sheet with a footer (e.g. Home before/without active orders) must still measure from footerHeight and snap y synchronously when header grows asynchronously.
  hooks.length = 0;
  cursor = 0;
  let emptyTree = render({ ...props, header: null, open: false });
  const emptyRoom = find(emptyTree, n => n.type === 'View' && flatten(n.props.style).justifyContent === 'flex-end');
  const emptySheet = find(emptyTree, n => n.type === 'Animated.View');
  const emptyHeaderWrap = childrenOf(childrenOf(emptySheet)[0])[1];
  const emptyFooterWrap = childrenOf(emptyRoom)[1];
  emptyRoom.props.onLayout({ nativeEvent: { layout: { height: 844 } } });
  emptyHeaderWrap.props.onLayout({ nativeEvent: { layout: { height: 0 } } });
  emptyFooterWrap.props.onLayout({ nativeEvent: { layout: { height: 140 } } });
  emptyTree = render({ ...props, header: null, open: false });
  const yAfterFooter = flatten(find(emptyTree, n => n.type === 'Animated.View').props.style).transform[0].translateY.value;
  assert.equal(yAfterFooter, (844 - 76) - (GRIP + 0 + 140), 'footer-only sheet snaps y to closed detent even when headerHeight is 0');
  // Now async active orders arrive in header (148px): onLayout snaps y immediately before the next commit/paint.
  emptyHeaderWrap.props.onLayout({ nativeEvent: { layout: { height: 148 } } });
  assert.equal(flatten(find(emptyTree, n => n.type === 'Animated.View').props.style).transform[0].translateY.value, (844 - 76) - (GRIP + 148 + 140), 'async header growth snaps closed sheet y synchronously in onLayout');

  // Same-pass sibling onLayouts (room -> header -> footer without an intermediate render) must keep both fresh heights.
  hooks.length = 0;
  cursor = 0;
  const passTree = render({ ...props, open: false });
  const passRoom = find(passTree, n => n.type === 'View' && flatten(n.props.style).justifyContent === 'flex-end');
  const passSheet = find(passTree, n => n.type === 'Animated.View');
  const passHeaderWrap = childrenOf(childrenOf(passSheet)[0])[1];
  const passFooterWrap = childrenOf(passRoom)[1];
  passRoom.props.onLayout({ nativeEvent: { layout: { height: 844 } } });
  passHeaderWrap.props.onLayout({ nativeEvent: { layout: { height: 148 } } });
  passFooterWrap.props.onLayout({ nativeEvent: { layout: { height: 140 } } });
  assert.equal(flatten(passSheet.props.style).transform[0].translateY.value, (844 - 76) - (GRIP + 148 + 140), 'same-pass header+footer onLayouts preserve both heights without overwriting y');

  // Peek-only sheet (expandable=false, e.g. PlaceSheet): shrinking header and footer must keep y === 0 both synchronously and after re-render.
  hooks.length = 0;
  cursor = 0;
  const peekOnlyProps = { ...props, expandable: false, open: false };
  let peekTree = render(peekOnlyProps);
  const peekRoom = find(peekTree, n => n.type === 'View' && flatten(n.props.style).justifyContent === 'flex-end');
  const peekSheet = find(peekTree, n => n.type === 'Animated.View');
  const peekHeaderWrap = childrenOf(childrenOf(peekSheet)[0])[1];
  const peekFooterWrap = childrenOf(peekRoom)[1];
  peekRoom.props.onLayout({ nativeEvent: { layout: { height: 844 } } });
  peekHeaderWrap.props.onLayout({ nativeEvent: { layout: { height: 200 } } });
  peekFooterWrap.props.onLayout({ nativeEvent: { layout: { height: 120 } } });
  peekTree = render(peekOnlyProps);
  const peekSheetAfter = find(peekTree, n => n.type === 'Animated.View');
  childrenOf(childrenOf(peekSheetAfter)[0])[1].props.onLayout({ nativeEvent: { layout: { height: 120 } } });
  childrenOf(find(peekTree, n => n.type === 'View' && flatten(n.props.style).justifyContent === 'flex-end'))[1].props.onLayout({ nativeEvent: { layout: { height: 60 } } });
  assert.equal(flatten(peekSheetAfter.props.style).transform[0].translateY.value, 0, 'expandable=false header+footer shrink keeps y === 0 synchronously');
  peekTree = render(peekOnlyProps);
  assert.equal(flatten(find(peekTree, n => n.type === 'Animated.View').props.style).transform[0].translateY.value, 0, 'expandable=false header+footer shrink keeps y === 0 after re-render');

  // 1g. Portrait tablet (>640dp) centers MapSheet & footer (no left:0/right:0 overriding alignSelf:'center'); landscape side-sheet stays edge-pinned
  const portraitRoomStyle = flatten(find(tree, n => n.type === 'View' && flatten(n.props.style).justifyContent === 'flex-end').props.style);
  const portraitSheetStyle = flatten(find(tree, n => n.type === 'Animated.View').props.style);
  const portraitFooterStyle = flatten(childrenOf(find(tree, n => n.type === 'View' && flatten(n.props.style).justifyContent === 'flex-end'))[1].props.style);
  assert.equal(portraitRoomStyle.alignItems, 'center', 'MapSheet portrait container centers sheets narrower than wide tablets');
  assert.equal(portraitSheetStyle.left, undefined, 'Portrait MapSheet omits left:0 so maxWidth centers instead of pinning left');
  assert.equal(portraitSheetStyle.right, undefined, 'Portrait MapSheet omits right:0 so maxWidth centers instead of pinning left');
  assert.equal(portraitFooterStyle.left, undefined, 'Portrait MapSheet footer omits left:0 so maxWidth centers instead of pinning left');
  assert.equal(portraitFooterStyle.right, undefined, 'Portrait MapSheet footer omits right:0 so maxWidth centers instead of pinning left');

  console.log('PASS MapSheet PEEK_MAX (45%), landscape side-sheet header floor, Math.min headerLimit, topClearance cap, portrait tablet centering, and footer-only/async-header/peek-only snap');
}

// 2. Order cancel / problem / safety focused panel mode + CancelOrderCard spinner
{
  const orderSrc = read('src/app/order/[id].tsx');
  assert.match(orderSrc, /const focusedPanel = cancelOpen \|\| problemOpen \|\| safetyOpen \|\| chatPanel;/, 'order screen isolates focused decision panels');
  assert.match(orderSrc, /const openChat = canChat \? \(\) => openPanel\('chat'/, 'the chat takes the sheet through the same panel path');
  assert.match(orderSrc, /const showEta = [^\n]*!atPickup && !arrived;/, 'no minutes to a stop the captain already reached');
  assert.match(orderSrc, /problemSheet\.mode === 'no_show' && rideNoShow/, 'NoShow focusedPanel gates on live rideNoShow eligibility so wait extension releases focusedPanel');
  assert.match(orderSrc, /if \(problemSheet\?\.id === id && !problemOpen\) setProblemSheet\(null\);/, 'ineligible panel clears stale problemSheet so later grace expiry cannot re-enter focusedPanel while closed');
  assert.match(orderSrc, /footer=\{focusedPanel \? undefined :/, 'focused cancel/problem/safety panels suppress competing footer buttons');
  assert.match(orderSrc, /!focusedPanel && finding && !accept/, 'focused cancel/problem/safety panels suppress competing offers header');
  assert.match(orderSrc, /!focusedPanel && activeStatuses\.includes\(order\.status\)/, 'focused panels suppress competing live summary header');
  assert.match(orderSrc, /topClearance=\{topBar\}/, 'order MapSheet clears top bar');
  assert.match(orderSrc, /\{!focusedPanel && <>/, 'focused cancel/problem/safety panels suppress competing order body sections');
  assert.match(orderSrc, /expandedRatio=\{cancelOpen \|\| problemOpen \? 0\.66 : sheet\.full\}/, 'cancel and problem panels keep map visible above the sheet');
  assert.match(orderSrc, /insets=\{\{ top: topBar, bottom: peek \+ space\[6\]/, 'order map reserves one label line above the sheet on tablets');
  assert.match(orderSrc, /fallbackInsets=\{\{ top: topBar, bottom: peek,/, 'order fallback keeps its retry column flush with the sheet');
  assert.match(orderSrc, /params: \{ again: String\(order\.id\), service: order\.service \}/, 'Order again passes order service immediately');
  assert.match(orderSrc, /const handleSheetOpenChange = \(next: boolean\) => \{[\s\S]*setCancelSheet\(\{ id, open: false \}\)/, 'collapsing MapSheet resets cancel/problem/safety panel state');

  const flowSrc = read('src/flow-views.tsx');
  assert.match(flowSrc, /\{busy && <ActivityIndicator size="small" color=\{palette\.error\} \/>\}/, 'CancelOrderCard shows a spinner while cancel POST is in flight');
  console.log('PASS Order focused cancel/problem/safety isolation and CancelOrderCard busy spinner');
}

// 3. Book Order Again compact closed footer, Pin overlays, same-day cutoff, pending goodsOk, stale schedule
{
  const bookSrc = read('src/app/book.tsx');
  assert.match(bookSrc, /topClearance=\{topBar\}/, 'Book MapSheet clears floating top Route card');
  assert.match(bookSrc, /\{!!pending && <View style=\{styles\.pendingTrip\}>\s*<RouteLine/, 'Book closed peek footer omits duplicate RouteLine already shown in top card');
  assert.match(bookSrc, /setPriority\(f\.priority === 'same_day' && canSameDay \? 'same_day' : 'standard'\)/, 'Order again normalizes same_day after cutoff');
  assert.match(bookSrc, /if \(p\.service !== 'ride'\) setGoodsOk\(true\)/, 'Pending parcel/freight recovery restores goodsOk');
  assert.match(bookSrc, /const chosen = slot !== null \? slot : slots\[0\] \?\? null;/, 'Aged-out manual schedule slot is not silently remapped');
  assert.match(bookSrc, /<IconButton icon="help-circle-outline" label=\{c\.pinNeededAskWind\}\s*\n\s*onPress=\{\(\) => openPinSupport\(/, 'a parcel pin keeps its way to ask Wind, beside the address');

  const parcelSrc = read('src/parcel-pricing-views.tsx');
  assert.doesNotMatch(parcelSrc, /boundaryRing|pinChips|ParcelPinOverlay/, 'the pin has no simulated town boundary or duplicate base prices');
  assert.doesNotMatch(bookSrc, /ParcelPinOverlay|parcelPinBottom/, 'Book keeps the parcel quote on Confirm without a second floating price');
  assert.match(parcelSrc, /parcelTierSummary[\s\S]*?pinNeededBody/, 'area comparisons remain in booking review');
  assert.match(bookSrc, /!locating && !creditsOpen && !locationError && !shortLandscape && pinScale <= 1\.3 && <PinDragCoach/, 'a first-use tip never competes with map credits, errors, a sideways phone or large text');
  console.log('PASS Book compact closed footer, Pin overlay clearance, and booking state regressions');
}

{
  for (const file of ['src/native-push-row.tsx', 'src/parts.tsx']) {
    assert.match(read(file), /<ListRow[^>]*label=\{c\.pushRow\}[^>]*multiline/, file + ' wraps the device notification label beside its state');
  }
}

// 4. Wave 2 non-map UI & state regressions
{
  const offersSrc = read('src/offer-pricing-views.tsx');
  assert.match(offersSrc, /expired/, 'Offer views disable expired captain offers at 0:00');
  const trackSrc = read('src/app/track/[token].tsx');
  assert.match(trackSrc, /\.trim\(\)\.toLowerCase\(\)/, 'Track screen normalizes uppercase hex tokens');
  const merchantsSrc = read('src/app/admin/merchants.tsx');
  assert.match(merchantsSrc, /commission\.trim\(\)/, 'Admin merchant approval rejects empty commission field');
  const supportSrc = read('src/app/admin/support.tsx');
  assert.match(supportSrc, /BackHandler/, 'Admin support intercepts hardware Back on phone');
  const welcomeSrc = read('src/app/welcome.tsx');
  assert.match(welcomeSrc, /0\.52/, 'Welcome hero caps height by viewport on landscape/short screens');
  assert.match(welcomeSrc, /<StatusBar\s+style="dark"\s*\/>/, 'Welcome has a pale sky in both themes: dark status bar icons');
  assert.equal((welcomeSrc.match(/color: INK/g) ?? []).length, 2, 'the brand and the language switch are ink on that sky, not white');
  const roadsSrc = read('src/app/roads.tsx');
  assert.match(roadsSrc, /road_need_cities/, 'Roads admin Add button distinguishes missing cities from missing name');
  assert.match(roadsSrc, /disabled=\{!!busy \|\| \(!on && draft\.cities\.length >= 3\)\}/, 'Roads city chips lock while Add is in flight');
  console.log('PASS Wave 2 non-map UI/state regression checks');
}

// 5. Wave 4 full-app audit regressions (frontend + backend concurrency/money/staff-scope invariants)
{
  const offersSrc = read('src/offer-pricing-views.tsx');
  assert.match(offersSrc, /const firstLive = sorted\.findIndex/, 'CustomerOffersPanel promotes the cheapest still-live offer when the cheapest expires');
  assert.match(offersSrc, /\{expired && <Reason>\{c\.err_offer_expired\}<\/Reason>\}/, 'ReassignedHigherOfferCard shows expired feedback without raising text-budget');

  const driverMapSrc = read('src/driver-map.tsx');
  assert.match(driverMapSrc, /top = 60/, 'DriverMap accepts measured top inset');
  const driverIndexSrc = read('src/app/driver/index.tsx');
  assert.match(driverIndexSrc, /<DriverMap[^>]*top=\{topBar \|\| 60\}/, 'Driver Jobs forwards measured topBar inset to DriverMap');

  const uiSrc = read('src/ui.tsx');
  assert.match(uiSrc, /const offset = React\.useRef<number \| null>\(null\)/, 'Rail tracks current scroll offset so tapping a visible chip never yanks the rail back');
  assert.match(uiSrc, /contentContainerStyle=\{\[\{ flexDirection: row, gap, flexGrow: 1 \}, contentStyle\]\}/, 'Rail stretches short content so RTL FilterChips align to the right edge');
  assert.match(uiSrc, /screenGround: \{ flex: 1, backgroundColor: palette\.paper \}/, 'Screen fills outer tablet margins beyond contentMax with palette.paper');
  assert.match(uiSrc, /items\.some\(item => item\.key === value\)/, 'FilterChips ignores stale layout boxes for aged-out values');
  assert.match(uiSrc, /input: \{[^}]*minWidth: 0/, 'Field TextInput allows flex shrinking so side-by-side inputs never overlap or clip at 390dp');

  const parcelPricingSrc = read('src/parcel-pricing-views.tsx');
  assert.match(parcelPricingSrc, /<Txt variant="caption" style=\{\{ flex: 1, minWidth: 160 \}\}>[\s\S]{0,120}parcelTierSummary/, 'Parcel tier summary uses flex:1 minWidth:160 so Android 9 never clips dual-isolate Arabic money');

  const merchOrderSrc = read('src/app/merchant/order/[id].tsx');
  assert.match(merchOrderSrc, /if \(idRef\.current !== sentId\) return;/, 'MerchantOrder ignores stale in-flight response after switching orders');

  const profilesSrc = read('src/app/profiles.tsx');
  assert.match(profilesSrc, /label=\{c\.profileEndSessions\}[^\n]*disabled=\{busy\}/, 'Profiles End Sessions row locks while busy');
  assert.match(profilesSrc, /disabled=\{busy \|\| workInHand\}/, 'Profiles Open Update button disables while work is in hand');

  const layoutSrc = read('src/app/_layout.tsx');
  assert.match(layoutSrc, /<Stack\.Protected guard=\{!!me\}>[\s\S]*<Stack\.Screen name="support" \/>/, 'Support screen is guarded behind authentication in root Stack');
  const supportSrc = read('src/app/support.tsx');
  assert.match(supportSrc, /<KeyboardAvoidingView/, 'Support screen wraps composer in KeyboardAvoidingView for iOS');

  const serverSrc = read('server/main.ts');
  assert.match(serverSrc, /pg_advisory_xact_lock\(hashtextextended\('wind_referral:'/, 'Referral reward cap serializes concurrent completions per inviter on PostgreSQL');
  assert.match(serverSrc, /if \(row\.status === 'cancelled'\) return false;/, 'cancelBeforePickup returns idempotently on concurrent duplicate cancels');
  assert.match(serverSrc, /route\('POST', '\/api\/admin\/promos',[\s\S]{0,160}needStaff\(/, 'Promo creation requires finance/platform staff authority');

  const shopSrc = read('server/domain/shop.ts');
  // Exercise the replay decision itself, including the stored reference's
  // normalized equivalent. Neither replay is allowed to check funds or write.
  const requestId = '00112233-4455-4677-8899-aabbccddeeff';
  const payout = { actorId: 7, merchantId: 24, amount: 500, reference: 'PAY-43' };
  const context = {
    db: { async one(_sql, key) {
      assert.equal(key, 'shop-payout-' + requestId);
      return { actor_id: 7, merchant_id: 24, amount_agorot: -500, reference: 'pay-42' };
    } },
    fail(status, message) { throw Object.assign(new Error(message), { status }); },
  };
  const replay = reference => recordPayout(context, { requestId }, { ...payout, reference }, assert.fail);
  await assert.rejects(replay(payout.reference), { status: 409, message: 'idempotency_conflict' });
  assert.equal(await replay('PAY\u200b-42'), false);
  const apply = shopSrc.split("route('POST', '/api/merchant/apply'")[1].split("route('GET', '/api/merchant'")[0];
  assert.match(apply, /return inTx\(async \(\) => \{\s+if \(db\.backend === 'postgres'\) await db\.one\('SELECT id FROM users WHERE id = \? FOR UPDATE', user\.id\);\s+const prior = await applicationTarget\(user, body, true\);/, 'recheck the application after acquiring the user lock');
  const target = shopSrc.split('const applicationTarget =')[1].split("route('POST', '/api/merchant/apply'")[0];
  assert.match(target, /WHERE owner_user_id = \?\$\{lock \? forUpdate : ''\}/, 'lock the existing shop when rechecking');
  assert.match(target, /if \(current\.status !== 'pending' \|\| current\.rejected_at == null\) fail\(409, 'merchant_exists'\)/, 'concurrent registration returns 409 instead of a duplicate insert');

  const paySrc = read('server/domain/payments.ts');
  assert.match(paySrc, /SELECT collected_cents FROM orders WHERE id=\?/, 'Card settlementGate checks door cash recorded in orders.collected_cents');
  console.log('PASS Wave 4 full-app audit frontend & backend regression checks');
}
