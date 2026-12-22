// Wave 4: the welcome tour (src/welcome-carousel.tsx), the first-time guides (src/guides.ts, src/guide-coach.tsx) and the float
// shadow and sheet depth tokens. The real TSX runs with React, React Native and the app's primitives replaced by inspectable
// elements; the tour's scenes render with the real Day and Night tokens.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { copy } from '../src/copy.ts';
import { aloud } from '../src/model.ts';
import { isExplanation } from '../scripts/design-check.mjs';
import { colors, layers, lines, palettes, sheetDepth, shadows } from '../src/theme.ts';
import { themeContextMock, themeKit } from './theme-mock.mjs';

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');
const transpile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;

/** Hooks keyed by call order, like React, for one component tree per render. */
function hooks() {
  let state = [], cursor = 0;
  const effects = [];
  return {
    react: {
      useState(initial) {
        const i = cursor++;
        if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
        return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
      },
      useRef(current) { const i = cursor++; return state[i] ??= { current }; },
      useEffect(run, deps) {
        const i = cursor++;
        const previous = state[i];
        if (!deps || !previous || deps.some((d, k) => !Object.is(d, previous[k]))) effects.push(run);
        state[i] = deps;
      },
      useCallback: f => f,
    },
    reset() { cursor = 0; },
    flush() { for (const run of effects.splice(0)) run(); },
    remount() { state = []; cursor = 0; effects.length = 0; },
  };
}

function load(file, modules, globals = {}) {
  const mod = { exports: {} };
  runInNewContext(transpile(read(`../src/${file}`)), { ...globals, module: mod, exports: mod.exports, require: name => {
    assert.ok(name in modules, `${file}: missing stub ${name}`);
    return modules[name];
  } });
  return mod.exports;
}

// ---------- the tour ----------
function tour({ language = 'en', me = null, publicEnabledServices = null, theme = 'day', dims = { width: 390, height: 844, fontScale: 1 } } = {}) {
  const h = hooks(), pans = [], switched = [], taps = [];
  const element = (type, props) => ({ type, props });
  const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
  const ui = Object.fromEntries(['Button', 'Logo', 'Press', 'Row', 'Txt'].map(name => [name, name]));
  const exports = load('welcome-carousel.tsx', {
    react: h.react,
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    'react-native': {
      ScrollView: 'ScrollView', View: 'View', StyleSheet: { create: x => x, absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } },
      PanResponder: { create: config => { pans.push(config); return { panHandlers: { 'data-pan': true } }; } },
      useWindowDimensions: () => dims,
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    './install-link': { InstallLink: 'InstallLink' }, './art-scene': { ArtScene: 'ArtScene' },
    './model': { aloud },
    './session': { useSession: () => ({ me, publicEnabledServices, language, setLanguage: next => switched.push(next) }) },
    './ui': { ...ui, fill, haptic: { tap: () => taps.push(1) }, useCopy: () => ({ c: copy[language], language, rtl: language === 'ar' }) },
    './theme-context': themeContextMock(theme),
  });
  let done = 0;
  const props = { mode: 'onboarding', onDone: () => { done++; } };
  return {
    exports, pans, switched, taps, get done() { return done; },
    props,
    render(over = {}) { h.reset(); const tree = exports.WelcomeCarousel({ ...props, ...over }); h.flush(); return tree; },
  };
}
function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree?.props) return [];
  return [tree, ...nodes(tree.props.children)];
}
/** Render nested function components too (the scene and its blocks have no hooks of their own). */
function expand(tree) {
  if (Array.isArray(tree)) return tree.map(expand);
  if (!tree?.props) return tree;
  if (typeof tree.type === 'function') return expand(tree.type(tree.props));
  return { ...tree, props: { ...tree.props, children: expand(tree.props.children) } };
}
const flat = style => Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean).map(flat)) : style ?? {};
const texts = tree => nodes(tree).map(n => n.props.children).filter(child => typeof child === 'string');
const button = (tree, title) => nodes(tree).find(n => n.type === 'Button' && n.props.title === title);
const labelled = (tree, label) => nodes(tree).find(n => n.props.accessibilityLabel === label);

test('the tour shows a slide per enabled line and closes with cash and the live map', () => {
  const t = tour();
  const tourSlides = enabled => [...t.exports.tourSlides(enabled)]; // copied out of the module's realm
  assert.deepEqual(tourSlides(undefined), ['cash'], 'signed out with unknown lines fails closed to cash & live map');
  assert.deepEqual(tourSlides(['parcel']), ['parcel', 'cash']);
  assert.deepEqual(tourSlides(['freight']), ['parcel', 'cash'], 'a large load is Send too');
  assert.deepEqual(tourSlides(['ride', 'shop']), ['ride', 'shop', 'cash']);
  assert.deepEqual(tourSlides([]), ['cash']);
});

test('Next, Back, Skip and the last button walk the four slides in English', () => {
  const allLines = ['ride', 'parcel', 'shop'];
  const t = tour({ publicEnabledServices: allLines });
  let tree = t.render();
  assert.ok(texts(tree).includes('West Bank rides'));
  assert.ok(texts(tree).includes('See the price before you confirm'));
  assert.ok(labelled(tree, 'Slide 1 of 4'), 'the step indicator is named');
  assert.equal(button(tree, 'Back'), undefined, 'no Back on the first slide');
  const skip = labelled(tree, 'Skip');
  assert.ok(flat(skip.props.style).minHeight >= 44, 'Skip is a 44 px target');
  const lang = labelled(tree, 'اللغة: العربية');
  assert.equal(lang.props.accessibilityLanguage, 'ar', 'the switch speaks the language it switches to');
  assert.ok(flat(lang.props.style).minHeight >= 44);
  lang.props.onPress();
  assert.deepEqual(t.switched, ['ar']);

  button(tree, 'Next').props.onPress();
  tree = t.render();
  assert.ok(texts(tree).includes('Inter-city parcels'));
  assert.ok(labelled(tree, 'Slide 2 of 4'));
  button(tree, 'Back').props.onPress();
  tree = t.render();
  assert.ok(texts(tree).includes('West Bank rides'), 'Back returns');
  for (const title of ['Inter-city parcels', 'Local shop delivery', 'Pay cash, track live']) {
    button(tree, 'Next').props.onPress();
    tree = t.render();
    assert.ok(texts(tree).includes(title), title);
  }
  assert.equal(labelled(tree, 'Skip'), undefined, 'Skip is hidden on the last slide');
  assert.equal(button(tree, 'Next'), undefined);
  assert.ok(nodes(tree).some(n => n.type === 'InstallLink'), 'first launch keeps the install link, at the end');
  assert.equal(t.done, 0);
  button(tree, 'Get started').props.onPress();
  assert.equal(t.done, 1);
  assert.equal(t.taps.length, 5, 'each page turn is felt once');

  const replay = t.render({ mode: 'replay' });
  assert.ok(button(replay, 'Done'), 'the replay ends with Done');
  assert.ok(!nodes(replay).some(n => n.type === 'InstallLink'), 'the replay is only the tour');

  const skipper = tour({ publicEnabledServices: allLines });
  labelled(skipper.render(), 'Skip').props.onPress();
  assert.equal(skipper.done, 1, 'Skip finishes at once');
});

test('swipes turn the page in the reading direction: right advances in Arabic, left in English', () => {
  const allLines = ['ride', 'parcel', 'shop'];
  const { swipeStep } = tour().exports;
  assert.equal(swipeStep(-80, 0, false), 1);
  assert.equal(swipeStep(80, 0, false), -1);
  assert.equal(swipeStep(80, 0, true), 1);
  assert.equal(swipeStep(-80, 0, true), -1);
  assert.equal(swipeStep(10, 2, false), 0, 'a nudge is not a swipe');
  assert.equal(swipeStep(-30, -0.8, false), 1, 'a short fast flick is');
  assert.equal(swipeStep(-30, -0.1, false), 0);

  const ar = tour({ language: 'ar', publicEnabledServices: allLines });
  let tree = ar.render();
  assert.ok(texts(tree).includes('مشوارك في الضفة'));
  assert.ok(labelled(tree, 'Language: English'), 'the Arabic screen offers English, named in English');
  assert.equal(labelled(tree, 'Language: English').props.accessibilityLanguage, 'en');
  const [pan] = ar.pans;
  assert.equal(pan.onMoveShouldSetPanResponder({}, { dx: 30, dy: 4 }), true, 'a sideways drag is the tour\'s');
  assert.equal(pan.onMoveShouldSetPanResponder({}, { dx: 8, dy: 40 }), false, 'a vertical drag scrolls the words');
  pan.onPanResponderRelease({}, { dx: 90, vx: 0.2 });
  tree = ar.render();
  assert.ok(texts(tree).includes('طرود بين المدن'), 'swiping right advances in Arabic');
  assert.ok(labelled(tree, 'الشريحة 2 من 4'));
  pan.onPanResponderRelease({}, { dx: -90, vx: -0.2 });
  assert.ok(texts(ar.render()).includes('مشوارك في الضفة'), 'swiping left goes back in Arabic');

  const en = tour({ publicEnabledServices: allLines });
  en.render();
  en.pans[0].onPanResponderRelease({}, { dx: 90, vx: 0.2 });
  assert.ok(texts(en.render()).includes('West Bank rides'), 'swiping right on the first English slide stays put');
  en.pans[0].onPanResponderRelease({}, { dx: -90, vx: -0.2 });
  assert.ok(texts(en.render()).includes('Inter-city parcels'), 'swiping left advances in English');
});

test('the scene is hidden from screen readers, shrinks under large text or a short window, and the words are announced', () => {
  const allLines = ['ride', 'parcel', 'shop'];
  const stage = tree => nodes(tree).find(n => n.props.accessibilityElementsHidden === true);
  const full = stage(tour({ publicEnabledServices: allLines }).render());
  assert.equal(full.props.importantForAccessibility, 'no-hide-descendants');
  assert.equal(flat(full.props.style).width, 200);
  assert.equal(flat(stage(tour({ publicEnabledServices: allLines, dims: { width: 320, height: 844, fontScale: 2 } }).render()).props.style).width, 128, '200% text');
  assert.equal(flat(stage(tour({ publicEnabledServices: allLines, dims: { width: 390, height: 600, fontScale: 1 } }).render()).props.style).width, 128, 'short window');
  const narrow = tour({ publicEnabledServices: allLines, dims: { width: 320, height: 844, fontScale: 2 } }).render();
  assert.ok(!texts(narrow).includes('Wind'), 'at 320 px and 200% the name yields to the pills');
  assert.equal(nodes(narrow).find(n => n.type === 'Logo').props.decorative, false, 'and the logo is named instead');
  assert.ok(texts(tour({ publicEnabledServices: allLines }).render()).includes('Wind'));
  const { stageSize } = tour().exports;
  assert.equal(stageSize(1.5, 640), 200);
  assert.equal(stageSize(1.51, 900), 128);
  const tree = tour({ publicEnabledServices: allLines }).render();
  const live = nodes(tree).find(n => n.props.accessibilityLiveRegion === 'polite');
  assert.ok(texts(live).includes('West Bank rides'), 'the live region holds the slide words');
  assert.ok(nodes(tree).some(n => n.props['data-pan']), 'the swipe area carries the pan handlers');
});

test('every scene draws only theme colours, in Day and in Night, and mirrors its route in Arabic', () => {
  const allLines = ['ride', 'parcel', 'shop'];
  for (const theme of ['day', 'night']) {
    const kit = themeKit(theme);
    const allowed = new Set([...Object.values(palettes[theme]), ...Object.values(lines[theme]).flatMap(l => [l.color, l.tint])].map(v => v.toUpperCase()));
    for (const language of ['en', 'ar']) {
      const t = tour({ theme, language, publicEnabledServices: allLines });
      let tree = t.render();
      for (let slide = 0; slide < 4; slide++) {
        const scene = expand(nodes(tree).find(n => n.props.accessibilityElementsHidden === true));
        const used = nodes(scene).flatMap(n => {
          const s = flat(n.props.style);
          return [s.backgroundColor, s.borderColor, n.props.color].filter(Boolean);
        });
        assert.ok(used.length >= 4, `${theme} ${language} slide ${slide} draws a scene`);
        for (const value of used) assert.ok(allowed.has(String(value).toUpperCase()), `${theme} ${language} slide ${slide}: ${value} is not a theme token`);
        // the floating badges lift with the theme's float shadow
        if (slide > 0) assert.ok(nodes(scene).some(n => flat(n.props.style).boxShadow === kit.floatShadow.boxShadow), `${theme} slide ${slide} badge`);
        const next = button(tree, language === 'ar' ? 'التالي' : 'Next');
        if (next) { next.props.onPress(); tree = t.render(); }
      }
    }
  }
  const ring = language => {
    const scene = expand(nodes(tour({ language, publicEnabledServices: allLines }).render()).find(n => n.props.accessibilityElementsHidden === true));
    return flat(nodes(scene).find(n => flat(n.props.style).borderWidth >= 3).props.style).left;
  };
  assert.equal(ring('en') + ring('ar') + 18, 200, 'the pickup ring sits at the mirrored start in Arabic');
});

test('tour and guide strings are short, unpunctuated and never count as explanations', () => {
  const keys = Object.keys(copy.en).filter(key => /^(tour|guide(PinDrag|CaptainOnline|Ios))/.test(key) || key === 'appTour');
  assert.ok(keys.length >= 17);
  const words = text => text.trim().split(/\s+/).length;
  for (const key of keys) for (const language of ['ar', 'en']) {
    const text = copy[language][key];
    assert.ok(text?.trim(), `${language}.${key}`);
    assert.doesNotMatch(text, /[.…]$/, `${language}.${key} ends without a full stop`);
    assert.equal(isExplanation(text), false, `${language}.${key} is not an explanation`);
    if (/Title$/.test(key) && key.startsWith('tour')) assert.ok(words(text) >= 2 && words(text) <= 4, `${language}.${key}: two to four words`);
    else if (/Body$/.test(key)) assert.ok(words(text) >= 4 && words(text) <= 7, `${language}.${key}: four to seven words`);
    else assert.ok(words(text) <= 7, `${language}.${key}: seven words at most`);
  }
  for (const gone of ['ob1Body', 'ob2Body', 'ob3Body']) assert.equal(copy.en[gone], undefined, `${gone} is retired`);
});

// ---------- the guides ----------
function guides({ initial, failRead = false, failWrite = false } = {}) {
  const saved = new Map(initial === undefined ? [] : [['wind.guides.v1', initial]]);
  const h = hooks();
  const chains = new Map();
  const exports = load('guides.ts', {
    react: h.react,
    './serial-lock': { inProcess: (lock, run) => { const next = (chains.get(lock) ?? Promise.resolve()).then(run, run); chains.set(lock, next.catch(() => {})); return next; } },
    './storage': { storage: {
      get: async key => { if (failRead) throw new Error('blocked'); return saved.get(key) ?? null; },
      set: async (key, value) => { if (failWrite) throw new Error('full'); if (value === null) saved.delete(key); else saved.set(key, value); },
    } },
  });
  return { ...exports, saved, h };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('guides: flags live under wind.guides.v1, independently, and survive corrupt or failing storage', async () => {
  const g = guides();
  assert.equal(g.GUIDES_KEY, 'wind.guides.v1');
  assert.deepEqual([...g.guideIds], ['pin_drag', 'captain_online', 'ios_a2hs']);
  const parse = raw => ({ ...g.parseGuides(raw) }); // the module runs in its own realm: copy its objects into this one
  assert.deepEqual(parse('{not json'), {});
  assert.deepEqual(parse('[1,2]'), {});
  assert.deepEqual(parse('null'), {});
  assert.deepEqual(parse(JSON.stringify({ pin_drag: 5, other: 9, captain_online: 'yes', ios_a2hs: -1 })), { pin_drag: 5 });

  assert.equal(await g.hasSeenGuide('pin_drag'), false);
  await Promise.all([g.markGuideSeen('pin_drag', 100), g.markGuideSeen('captain_online', 200)]);
  assert.deepEqual(JSON.parse(g.saved.get('wind.guides.v1')), { pin_drag: 100, captain_online: 200 }, 'two marks together keep both');
  assert.equal(await g.hasSeenGuide('captain_online'), true);
  assert.equal(await g.hasSeenGuide('ios_a2hs'), false, 'each guide has its own flag');
  await g.markGuideSeen('pin_drag', 999);
  assert.equal(JSON.parse(g.saved.get('wind.guides.v1')).pin_drag, 100, 'the first time is kept');
  await g.resetGuides();
  assert.equal(g.saved.has('wind.guides.v1'), false);
  assert.equal(await g.hasSeenGuide('pin_drag'), false, 'reset shows every guide again');

  const corrupt = guides({ initial: '{"pin_drag":' });
  assert.equal(await corrupt.hasSeenGuide('pin_drag'), false, 'corrupt JSON reads as nothing seen');
  await corrupt.markGuideSeen('ios_a2hs', 300);
  assert.deepEqual(JSON.parse(corrupt.saved.get('wind.guides.v1')), { ios_a2hs: 300 }, 'the next write repairs it');

  const blocked = guides({ failRead: true, failWrite: true });
  assert.equal(await blocked.hasSeenGuide('pin_drag'), false, 'a blocked store reads as not seen');
  await blocked.markGuideSeen('pin_drag');
  assert.equal(await blocked.hasSeenGuide('pin_drag'), true, 'a failed write still holds for this launch');
});

test('useGuide shows a guide once per device and dismiss hides it', async () => {
  const g = guides();
  const mount = () => { g.h.reset(); const value = g.useGuide('pin_drag'); g.h.flush(); return value; };
  assert.equal(mount().show, false, 'nothing until the flag is read');
  await settle(); await settle();
  const shown = mount();
  assert.equal(shown.show, true);
  assert.ok(JSON.parse(g.saved.get('wind.guides.v1')).pin_drag > 0, 'shown counts as seen, even without a dismissal');
  shown.dismiss();
  assert.equal(mount().show, false);
  g.h.remount();
  mount(); await settle(); await settle();
  assert.equal(mount().show, false, 'a later mount does not show it again');
});

test('guide screens: the pin pill leaves on the first drag, the captain line has a 44 px close, the iPhone sheet is modal', async () => {
  const h = hooks();
  const element = (type, props) => ({ type, props });
  const seen = new Set();
  let opened = '';
  const shared = {
    react: h.react, 'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    './ui': { Button: 'Button', Press: 'Press', Row: 'Row', Txt: 'Txt', iconSize: { sm: 16, md: 18, xl: 22 }, useCopy: () => ({ c: copy.en }) },
    './theme-context': themeContextMock('day'),
  };
  const coach = load('guide-coach.tsx', {
    ...shared,
    'react-native': { Linking: { openURL: async url => { opened = url; } }, Modal: 'Modal', Pressable: 'Pressable', ScrollView: 'ScrollView', View: 'View', StyleSheet: { create: x => x, absoluteFill: {} } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 20 }) },
    './api': { API_URL: 'https://wind.example' },
    './guides': { useGuide: id => { const show = !seen.has(id); return { show, dismiss: () => seen.add(id) }; } },
    './motion': { useReducedMotion: () => true },
  });
  const draw = (fn, props) => { h.reset(); return fn(props); };
  const pill = draw(coach.PinDragCoach, { moving: false });
  assert.equal(pill.props.accessibilityLabel, 'Drag the map');
  assert.ok(flat(pill.props.style).minHeight >= 44);
  assert.equal(flat(pill.props.style).position, undefined, 'the guide flows beside help without a separate map overlay');
  assert.equal(draw(coach.PinDragCoach, { moving: true }), null, 'the drag puts it away');
  assert.equal(draw(coach.PinDragCoach, { moving: false }), null, 'and it stays away after the drag ends');
  h.remount();
  draw(coach.PinDragCoach, { moving: false }).props.onPress();
  assert.ok(seen.has('pin_drag'), 'a tap dismisses it');

  const line = draw(coach.CaptainOnlineGuide, {});
  const rendered = line.type(line.props);
  assert.ok(texts(rendered).includes('Accept a job or name your price'));
  const close = labelled(rendered, 'Close');
  assert.ok(flat(close.props.style).minHeight >= 44 && flat(close.props.style).minWidth >= 44);
  close.props.onPress();
  assert.equal(draw(coach.CaptainOnlineGuide, {}), null);

  let closed = 0;
  const sheet = draw(coach.IosInstallSheet, { visible: true, onClose: () => { closed++; } });
  assert.equal(sheet.type, 'Modal');
  assert.equal(sheet.props.animationType, 'none', 'reduced motion: the sheet appears without sliding');
  const modal = nodes(sheet).find(n => n.props.accessibilityViewIsModal);
  assert.ok(modal, 'the sheet is modal to screen readers');
  assert.deepEqual(texts(sheet).filter(text => /^In Safari|^Choose|^Enable|^Tap/.test(text)),
    ['In Safari, tap Share', 'Choose Add to Home Screen', 'Enable “Open as Web App” if shown', 'Tap Add']);
  await button(sheet, 'View illustrated steps').props.onPress();
  assert.equal(opened, 'https://wind.example/install.html#iphone');
  button(sheet, 'Close').props.onPress();
  assert.equal(closed, 1);
});

test('iPhone and touch iPad browsers show installation once per entry, installed apps omit it', () => {
  for (const language of ['ar', 'en']) {
    const c = copy[language];
    for (const [userAgent, maxTouchPoints] of [['iPhone', 5], ['Macintosh', 5]]) {
      for (const mode of ['browser', 'safari-installed', 'standalone']) {
        const h = hooks();
        const element = (type, props) => ({ type, props });
        const { InstallLink } = load('install-link.tsx', {
          react: h.react, 'react/jsx-runtime': { Fragment: 'Fragment', jsx: element, jsxs: element },
          'react-native': { Platform: { OS: 'web' } }, './api': {}, './guide-coach': { IosInstallSheet: 'Sheet' },
          './guides': { markGuideSeen() {} }, './ui': { Button: 'Button', useCopy: () => ({ c }) },
        }, {
          navigator: { userAgent, maxTouchPoints, standalone: mode === 'safari-installed' },
          window: { matchMedia: query => ({ matches: query === '(display-mode: standalone)' && mode === 'standalone' }) },
        });
        const first = InstallLink();
        if (mode !== 'browser') { assert.equal(first, null); continue; }
        button(first, c.installIphone).props.onPress();
        h.reset();
        assert.equal(nodes(InstallLink()).find(n => n.type === 'Sheet').props.visible, true);
      }
    }
  }
});

test('float shadow and sheet depth tokens, in Day and Night, reach every screen through useTheme()', () => {
  assert.match(shadows.day.float, /rgba\(26,22,18,/);
  assert.ok(shadows.night.float.includes(colors.night.line), 'Night floats with the line edge, as cards do');
  assert.equal(sheetDepth.dim, 'rgba(26,22,18,0.18)');
  assert.equal(sheetDepth.rim.night, colors.night.line);
  const context = read('../src/theme-context.tsx');
  assert.match(context, /floatShadow: ViewStyle;/);
  assert.match(context, /floatShadow: \{ boxShadow: shadows\[name\]\.float \}/);
  for (const theme of ['day', 'night']) assert.equal(themeKit(theme).floatShadow.boxShadow, shadows[theme].float);
});

test('the routes: Welcome finishes onboarding, /tour goes back, and Help links the tour for everyone', () => {
  const welcome = read('../src/app/welcome.tsx');
  assert.match(welcome, /onPress=\{finishOnboarding\}/);
  const tourRoute = read('../src/app/tour.tsx');
  assert.match(tourRoute, /<WelcomeCarousel mode="replay" onDone=\{leave\} \/>/);
  assert.match(tourRoute, /router\.canGoBack\(\)\) router\.back\(\)/);
  const layout = read('../src/app/_layout.tsx');
  const open = layout.slice(layout.lastIndexOf('</Stack.Protected>'));
  assert.match(open, /<Stack\.Screen name="tour"/, 'the tour is outside every guard, like Help');
  assert.match(read('../src/app/help.tsx'), /<ListRow label=\{c\.appTour\} icon="compass-outline" onPress=\{\(\) => router\.push\('\/tour'\)\} \/>/);
  const book = read('../src/app/book.tsx');
  assert.match(book, /<View pointerEvents="box-none" style=\{\[styles\.pinHelp,[\s\S]*?mapReady && !mapFailed && !locating && !creditsOpen && !locationError && !side && !shortPin && pinScale <= 1\.3 && <PinDragCoach moving=\{pinMoving\} \/>[\s\S]*?<\/View>/,
    'PinDragCoach stays in the pinHelp action dock and yields while locating, reporting an error, in short landscape, or at large text');
  const driver = read('../src/app/driver/index.tsx');
  assert.match(driver, /\{profile\?\.captainOnline && !assigned && <CaptainOnlineGuide \/>\}/);
  // MapSheet scrim (layers.mapOverlay = 1) stays behind floating top bars (layers.topBar = 4) and below the sheet container (layers.sheet = 5).
  assert.ok(layers.mapOverlay < layers.topBar && layers.topBar < layers.sheet, 'layers stacking order preserves scrim < topBar < sheet');
  const sheetSrc = read('../src/map-sheet.tsx');
  assert.match(sheetSrc, /testID="map-sheet-dim"[\s\S]*?zIndex:\s*layers\.mapOverlay\b/);
  assert.match(sheetSrc, /<KeyboardAvoidingView pointerEvents="box-none" style=\{\[StyleSheet\.absoluteFill,\s*\{\s*zIndex:\s*layers\.sheet\s*\}\]/);
  for (const rel of ['../src/app/(customer)/index.tsx', '../src/app/book.tsx', '../src/app/driver/index.tsx', '../src/app/order/[id].tsx']) {
    assert.match(read(rel), /(?:top|topBar):\s*\{[^}]*zIndex:\s*layers\.topBar\b/, `${rel} top bar floats above MapSheet scrim`);
  }
  const coachSrc = read('../src/guide-coach.tsx');
  assert.doesNotMatch(coachSrc, /numberOfLines=\{2\}/, 'PinDragCoach does not clip at 320px/1.3x');
  assert.match(coachSrc, /maxHeight:\s*'85%'/, 'IosInstallSheet bounds height for 200% text');
  const install = read('../src/install-link.tsx');
  assert.match(install, /<IosInstallSheet visible=\{steps\}/);
  assert.match(install, /markGuideSeen\('ios_a2hs'\)/);
});
