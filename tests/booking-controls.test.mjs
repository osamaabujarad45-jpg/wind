import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { sheet, face, layers, motion as themeMotion, radius, sizes, space, type as typeRole } from '../src/theme.ts';
import { maxScale } from '../src/text-scale.ts';
import { dayKey, HEBRON, scheduleSlots } from '../src/booking.ts';
import { copy, fill } from '../src/copy.ts';
import { aloud, city, isolate, ltr } from '../src/model.ts';

// Booking's shared controls: a real 48dp tap target on every control, a nameable choice group,
// and a route spine that names each end in the reader's own language.
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const ui = read('../src/ui.tsx');
const parts = read('../src/parts.tsx');
const book = read('../src/app/book.tsx');
const search = read('../src/trip-search.tsx');

// The object literal after a marker, braces counted, so the numbers below are the ones the app lays out.
const literal = (source, marker) => {
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `${marker} must be in the source`);
  const open = source.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error(`${marker} never closes`);
};
const between = (source, from, to) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${from} must come before ${to}`);
  return source.slice(start, end);
};

// The Day palette (src/theme.ts palettes.day; ui.tsx `palette` is its alias): the sizes below do not change with the theme.
const native = { StyleSheet: { hairlineWidth: 1 } };
const theme = read('../src/theme.ts');
const palette = runInNewContext(`(${literal(theme.slice(theme.indexOf('export const palettes')), 'day: {')})`);
const size = runInNewContext(`(${literal(ui, 'export const size =')})`, { sizes, radius, space });
const styles = runInNewContext(`(() => { const palette = ${JSON.stringify(palette)}; const face = ${JSON.stringify(face)}; const size = ${JSON.stringify(size)};
  const sizes = ${JSON.stringify(sizes)}; const radius = ${JSON.stringify(radius)}; const space = ${JSON.stringify(space)};
  const shadow = {}; const headingFont = new Proxy({}, { get: (_, weight) => 'heading-' + String(weight) });
  return (${literal(ui, 'StyleSheet.create(')}); })()`, native);
const motion = runInNewContext(`(() => { const palette = ${JSON.stringify(palette)}; const face = ${JSON.stringify(face)}; const size = ${JSON.stringify(size)};
  const sizes = ${JSON.stringify(sizes)}; const radius = ${JSON.stringify(radius)}; const space = ${JSON.stringify(space)}; const themeMotion = ${JSON.stringify(themeMotion)};
  const cubicBezier = () => 'ease'; const EASE_OUT = cubicBezier(...themeMotion.ease);
  return (${literal(ui, 'themedStyles(palette => css.create(')}); })()`);
const partStyles = runInNewContext(`(() => { const palette = ${JSON.stringify(palette)}; const face = ${JSON.stringify(face)}; const sizes = ${JSON.stringify(sizes)}; const radius = ${JSON.stringify(radius)}; const space = ${JSON.stringify(space)};
  return (${literal(parts, 'StyleSheet.create(')}); })()`, native);
const bookStyles = runInNewContext(`(() => { const palette = ${JSON.stringify(palette)}; const face = ${JSON.stringify(face)}; const layers = ${JSON.stringify(layers)}; const radius = ${JSON.stringify(radius)}; const sizes = ${JSON.stringify(sizes)}; const space = ${JSON.stringify(space)}; const sheet = ${JSON.stringify(sheet)}; const colors = {}; const sheetShadow = {};
  return (${literal(book, 'StyleSheet.create(')}); })()`, native);
const searchStyles = runInNewContext(`(() => { const sizes = ${JSON.stringify(sizes)}; const radius = ${JSON.stringify(radius)}; const space = ${JSON.stringify(space)}; const colors = {}; const shadow = {}; const palette = ${JSON.stringify(palette)}; const face = ${JSON.stringify(face)}; const layers = ${JSON.stringify(layers)}; const theme = { name: 'day', shadow: {} };
  return (${literal(search, 'StyleSheet.create(')}); })()`, native);

// ---------- the target is a box, not a slop over the neighbour ----------
// Android's smallest comfortable tap target is 48dp. hitSlop only widens the touch over the control
// beside it, and the sibling on top takes the tap, so the box itself has to carry the target.
const MIN = 48;
const atLeast = (value, what) => assert.ok(value >= MIN, `${what} is ${value}dp, Android wants ${MIN}dp`);
atLeast(styles.button.minHeight, 'Button');
atLeast(styles.buttonSmall.minHeight, 'the small Button');
atLeast(styles.iconButton.width, 'IconButton');
atLeast(styles.iconButton.height, 'IconButton');
atLeast(styles.stepperKey.width, 'a Stepper key');
atLeast(styles.stepperKey.height, 'a Stepper key');
atLeast(styles.input.minHeight, 'the Field');
atLeast(styles.chip.minHeight, 'a day or time chip');
atLeast(motion.choice.minHeight, 'a choice');
atLeast(partStyles.stop.minHeight, 'a route stop');
const schedule = between(book, '<ListRow icon="time-outline" label={c.whenTitle} multiline', '</Plate>');
assert.match(schedule, /onPress=\{\(\) => \{ if \(sheetOpen && scheduleOpen\) setScheduleOpen\(false\); else reveal\('schedule'\); \}\}/, 'the schedule row opens the schedule section');
assert.match(book, /<SceneMap fill shared inert=\{step === 'search'\} tilt=\{step === 'trip'\} tiltHidden=\{step === 'trip' && sheetOpen && !side\}/,
  'the expanded portrait review hides the 3D control without resetting the camera');
assert.deepEqual([
  ['the Booking schedule row', styles.listRow.minHeight],
  ['a promo, credit or saved-place row', bookStyles.textAction.minHeight],
  ['a pickup or destination search input', searchStyles.input.minHeight],
].filter(([, height]) => height < MIN), [], 'Booking-specific controls also need a real 48dp target');

const iconButton = between(ui, 'export function IconButton', 'export function Row');
const choices = between(ui, 'export function Choices', 'export function Stepper');
const stepper = between(ui, 'export function Stepper', 'export function Rail');
const chips = between(ui, 'export function FilterChips', 'export function Field');
for (const [name, source] of [['IconButton', iconButton], ['Choices', choices], ['FilterChips', chips]]) {
  assert.ok(!source.includes('hitSlop'), `${name} carries its own ${MIN}dp box instead of a slop over its neighbour`);
}

// ---------- the choice group can be named ----------
assert.match(choices, /label\?: string/, 'a choice group takes an optional name');
assert.match(choices, /accessibilityRole="radiogroup"/);
assert.match(choices, /accessibilityLabel=\{aloud\(label\)\}/, 'the name reaches the screen reader as the group name');
for (const label of ['size', 'loadingHelp', 'whenTitle']) assert.match(book, new RegExp(`<(?:Picture)?Choices label=\\{c\\.${label}\\}`), `Booking names the ${label} group`);
assert.match(chips, /label\?: string/, 'chip groups accept a translated name');
assert.match(chips, /accessibilityRole="radiogroup" accessibilityLabel=\{aloud\(label\)\}/);
// The "Tomorrow" chip must select the next Hebron date, even on a 23- or 25-hour day.
{
  const jsx = (type, props) => ({ type, props });
  const source = between(parts, 'const dateTimeFormatters =', 'export function ServiceIcon');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  for (const language of ['ar', 'en']) for (const [now, tomorrow] of [
    [Date.UTC(2026, 2, 27, 21, 58), '2026-03-28'], // 23:58 before spring forward
    [Date.UTC(2026, 9, 23, 21, 15), '2026-10-25'], // 00:15 on the long autumn day
    [Date.UTC(2026, 11, 31, 21, 58), '2027-01-01'],
  ]) {
    const c = copy[language];
    const ctx = { exports: {}, dayKey, HEBRON, Date: class extends Date { static now() { return now; } },
      useCopy: () => ({ c, language }), FilterChips: 'FilterChips', require: () => ({ jsx, jsxs: jsx }) };
    runInNewContext(code, ctx);
    const slots = scheduleSlots(now);
    let selected;
    const [days] = ctx.exports.SlotPicker({ slots, value: slots[0], onChange: s => { selected = s; } }).props.children;
    const choices = days.props.items.filter(item => item.label === c.tomorrow);
    assert.equal(choices.length, 1, language + ': one Tomorrow chip');
    days.props.onChange(choices[0].key);
    assert.equal(dayKey(selected), tomorrow, language + ': Tomorrow selects the next Hebron calendar date');
  }
}

const picker = between(parts, 'export function SlotPicker', 'export function ServiceIcon');
for (const label of ['scheduleDay', 'scheduleTime']) assert.match(picker, new RegExp(`<FilterChips label=\\{c\\.${label}\\}`));
assert.match(choices, /accessibilityState=\{\{ checked: on, disabled: off \}\}/, 'a choice reports its selected and disabled state, per option too');
assert.match(chips, /accessibilityState=\{\{ checked: item\.key === value, disabled: !!disabled \}\}/, 'a chip reports its selected and disabled state');
// react-native-web 0.21 drops accessibilityState: the browser only hears aria-checked.
assert.match(choices, /aria-checked=\{on\}/, 'a choice is checked on the web too');
assert.match(chips, /aria-checked=\{item\.key === value\}/, 'a chip is checked on the web too');
assert.match(iconButton, /accessibilityState=\{\{ disabled: !!disabled \}\}/, 'an icon button reports its disabled state');
assert.match(stepper, /accessibilityState=\{\{ disabled: disabled \|\| value <= min \}\}/, 'a stepper key reports its disabled state');
assert.match(ui, /accessibilityState=\{\{ busy: !!loading \}\}/, 'a busy button says so');

// The wrapper forwards state to native Pressable through RN's supported ARIA aliases.
const pressSource = between(ui, 'export function Press(', 'export function Button(');
assert.match(pressSource, /accessibilityState=\{accessibilityState\}/, 'Press forwards state to native Pressable');
const compiled = ts.transpileModule(pressSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const context = { exports: {}, aloud, useState: () => [false, () => {}], useTheme: () => ({ colors: { focus: '#1D5FA8' } }), keyboardFocus: false, focusRing: () => ({}), useReducedMotion: () => false, Pressable: 'Pressable', Animated: { View: 'Animated.View' }, motion: {},
  Platform: { OS: 'ios' }, require: id => { assert.equal(id, 'react/jsx-runtime'); return { jsx: (type, props) => ({ type, props }) }; } };
runInNewContext(compiled, context);
// Measure the style forwarded to the Pressable itself, even with only a small glyph or a short link inside.
const touchTarget = runInNewContext('(' + literal(ui, 'export const touchTarget =') + ')', { sizes });
for (const os of ['android', 'web', 'ios']) {
  context.Platform.OS = os;
  const control = context.exports.Press({ containerStyle: touchTarget, children: 'Terms' });
  const box = Object.assign({}, ...control.props.style.flat());
  atLeast(box.minHeight, os + ' press target height');
  atLeast(box.minWidth, os + ' press target width');
}
const auth = read('../src/app/auth.tsx');
for (const source of [auth, parts]) {
  assert.match(source, /accessibilityRole="link" accessibilityLabel=\{c\.privacy\} containerStyle=\{touchTarget\} onPress=\{\(\) => openLink\(privacyUrl\(language\)\)\}/);
}
assert.match(auth, /accessibilityRole="link" accessibilityLabel=\{c\.terms\} containerStyle=\{touchTarget\} onPress=\{\(\) => openLink\(TERMS_URL\)\}/);
const reveal = between(ui, '{canReveal && <Press', '</Press>');
assert.match(reveal, /accessibilityLabel=\{visible \? c\.hidePassword : c\.showPassword\}/);
assert.match(reveal, /containerStyle=\{touchTarget\}/);
for (const active of [false, true]) {
  const control = context.exports.Press({ children: 'Request', accessibilityLabel: 'Request parcel', disabled: active, accessibilityState: { busy: active, checked: active } });
  assert.equal(control.type, 'Pressable'); assert.equal(control.props.accessibilityLabel, 'Request parcel');
  for (const property of ['disabled', 'aria-disabled', 'aria-busy', 'aria-checked']) assert.equal(control.props[property], active, `Press forwards ${property}`);
}
// A hint (a disabled Button's reason) and a label's own language reach the native control; the web gets a lang attribute.
for (const os of ['ios', 'web']) {
  context.Platform.OS = os;
  const control = context.exports.Press({ children: 'English', accessibilityLabel: 'Language: English', accessibilityLanguage: 'en', accessibilityHint: 'Why it waits' });
  assert.equal(control.props.accessibilityHint, 'Why it waits', `${os}: Press forwards the hint`);
  assert.equal(control.props.accessibilityLanguage, 'en', `${os}: Press forwards the label language`);
  assert.equal(control.props.lang, os === 'web' ? 'en' : undefined, `${os}: lang only on the web`);
}
const tabBar = between(ui, 'export function TabBar(', 'export function SideRail(');
const sideRail = between(ui, 'export function SideRail(', 'export const tabIcon');
assert.match(tabBar, /accessibilityState=\{\{ selected: here \}\}/, 'the bottom tab reports native selection');
assert.match(sideRail, /accessibilityState=\{\{ selected: focused \}\}/, 'the side rail reports native selection');

// ---------- the route spine names each end in the reader's language ----------
const routeLine = between(parts, 'export function RouteLine', 'export function EtaLine');
// At 568×320 the old 30% limit is 96px. The actual two compact title rows at 200%
// need 58px + 59px (including the hairline). The second tap target must not be clipped.
{
  const expression = book.match(/<RoutePlate stacked=\{narrowRoute\} maxHeight=\{([^}]+)\}/)?.[1];
  assert.ok(expression, 'booking uses its bounded route plate');
  const declaration = book.match(/const routePlateMaxHeight = [\s\S]*?;/)?.[0] ?? '';
  const cap = (windowHeight, viewportHeight, side, os = 'web', safe = {top: 0, bottom: 0}) =>
    runInNewContext(declaration + '\n' + expression, { windowHeight, viewportHeight, side, Platform: { OS: os }, safe, sizes, typeRole, maxScale, space });
  const twoStops = 2 * Math.max(sizes.control, typeRole.title.line * maxScale) + 1;
  assert.equal(cap(320, 320, true), twoStops, 'short web side plate can show two 200% title rows without scrolling');
  assert.equal(cap(320, 320, true, 'web', {top: 20, bottom: 16}), twoStops);
  assert.equal(cap(400, 400, true), 120, 'preserve greater existing room');
  assert.equal(cap(140, 140, true, 'web', {top: 24, bottom: 24}), 76, 'tiny view keeps its existing internal scroll within available safe height');
  assert.equal(cap(1138, 1138, false), 341, 'ordinary portrait height cap unchanged');
  assert.equal(cap(669, 669, false), 201, 'short portrait height cap unchanged');
  assert.equal(cap(320, 320, true, 'android'), 96, 'native layout is unchanged by the web-specific repair');
}
assert.match(book, /<RoutePlate stacked=\{narrowRoute\} maxHeight=\{routePlateMaxHeight\}/, 'long stops never expand over the booking form');
assert.match(book, /from=\{\{ label: service === 'ride' \? c\.pickup_ride : c\.pickup, place: pickupTitle \|\| c\.whereFrom/, 'the plate names each end in the reader’s language');
assert.match(routeLine, /numberOfLines=\{1\} clamp=\{compact && Platform\.OS !== 'web' \? 1 : undefined\}/);
assert.match(routeLine, /compact \? <View accessible accessibilityLabel=\{aloud\(/, 'locked stops still speak their full name and role');
assert.match(routeLine, /ride \? c\.pickup_ride : c\.pickup/, 'the pickup word comes from the copy dictionary');
assert.match(routeLine, /ride \? c\.dropoff_ride : c\.dropoff/, 'the drop-off word comes from the copy dictionary');
assert.ok(!/['"]Pickup['"]|['"]Drop-off['"]|['"]Destination['"]|['"]Meeting point['"]/.test(routeLine),
  'no English literal can stand in for a translated word');
assert.match(routeLine, /<Txt variant="label">\{label\}<\/Txt>/, 'the word that names the end is readable, not a grey footnote');
assert.match(routeLine, /accessibilityLabel=\{`\$\{label\}: \$\{place\}`\}/, 'the stop reads as its word and its place');

for (const key of ['pickup', 'dropoff', 'pickup_ride', 'dropoff_ride', 'scheduleDay', 'scheduleTime']) {
  const ar = copy.ar[key], en = copy.en[key];
  assert.ok(ar && /[\u0600-\u06FF]/.test(ar), `the Arabic word for ${key} must be Arabic, not an English literal`);
  assert.ok(en && !/[\u0600-\u06FF]/.test(en), `the English word for ${key} must not be Arabic`);
}

// A Gaza or out-of-area saved stop stays removable but can never be picked; towns still show when it is the only one.
{
  const outside = between(search, 'outsideStops.map(', '/>)}');
  assert.match(search, /const outsideStops = places\.saved\.filter\(p => !isServiceStop\(p\.city, p\.point\)\)/);
  assert.ok(outside.includes('onForget={() => onForget(p.id)}'), 'an outside saved stop keeps its Remove control');
  assert.ok(!outside.includes('onPress'), 'an outside saved stop cannot be chosen for a booking');
  assert.ok(outside.includes('detail={c.placeOutsideArea}'), 'it says why, in a short bilingual row tag like placeNoPin');
  assert.ok(!search.includes('c.sharedLocationOutside'), 'the row uses a short tag, not the shared-link sentence, so the screen keeps its text budget');
  assert.match(search, /searchPlaces\(term, savedStops\)/, 'typing never offers an outside saved stop either');
  // Not a live button, and not a dimmed disabled one either: plain text in the AA secondary ink, with no button role.
  assert.match(search, /\{onPress \? <Press [^\n]*onPress=\{onPress\}[^\n]*\n\s*: <View accessible accessibilityLabel=\{aloud\(label\)\}/, 'a row without onPress is not a button');
  assert.doesNotMatch(search, /disabled=\{!onPress\}/, 'no 50% washed disabled row');
  assert.match(search, /\{!inputText && <>[\s\S]*?\{serviceCities\.map/, 'towns always show before typing, whatever is saved');
}

// Exercise both Ask Wind callbacks with the real draft formatter; support opens, nothing is sent.
{
  const views = read('../src/parcel-pricing-views.tsx');
  assert.match(book, /<RouteUnavailableCard mode=\{routeUnavailableMode\} tiers=\{service === 'parcel' \? parcelTiers : null\}/,
    'unavailable rides and freight never advertise parcel prices');
  assert.match(views, /tiers && mode !== 'closed' && <Card/, 'the route card omits the price comparison without parcel tiers');
  const formatter = between(views, 'function pinSupportDraft(', 'export function routeSupportDraft');
  const open = between(book, 'const openPinSupport =', 'const openRouteSupport =');
  const preview = between(book, '<IconButton icon="help-circle-outline" label={c.pinNeededAskWind}', '/>').match(/onPress=\{(.+)\}/)?.[1];
  const review = between(book, '<ParcelPinNeededCard', '/>').match(/onAskWind=\{(.+)\}/)?.[1];
  assert.ok(preview && review);
  const callbacks = ts.transpileModule(`${formatter}\n${open}\nglobalThis.ask = { preview: ${preview}, review: ${review} };`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const pinPoint = { latitude: 32.123456, longitude: 35.234567 };
  for (const language of ['ar', 'en']) {
    const c = copy[language];
    const name = language === 'ar' ? 'جلجيليا' : 'Jiljiliya';
    const prefix = language === 'ar' ? 'يرجى مراجعة موقع الطرد' : 'Please check this parcel pin';
    const ask = (action, state) => {
      const routes = [];
      const ctx = { c, city, language, fill, isolate, ltr, router: { push: route => routes.push(route) }, ...state };
      runInNewContext(callbacks, ctx);
      ctx.ask[action]();
      assert.equal(routes.length, 1);
      assert.equal(routes[0].pathname, '/support');
      assert.deepEqual(Object.keys(routes[0].params), ['draft']);
      return routes[0].params.draft;
    };
    for (const pinFor of ['pickup', 'dropoff']) {
      const previewState = { pinFor, pickupCity: 'ramallah', dropoffCity: 'nablus', pinServed: 'salfit', pinPoint, pinNote: '', pinLabel: { name } };
      const expected = `${prefix}: ${ltr('(32.12346, 35.23457)')}`;
      assert.equal(ask('preview', previewState), `${expected} ${isolate(name)}`, 'neither the prior stop nor the pricing area is the town');
      assert.equal(ask('preview', { ...previewState, pinLabel: null, pinServed: null }), expected, 'a bare pin uses coordinates only');
      assert.equal(ask('preview', { ...previewState, pinNote: ' Gate 7 ' }), `${expected} ${isolate('Gate 7')}`, 'the saved landmark wins');
    }
    const card = { pickupCity: 'nablus', dropoffCity: 'nablus', pickupNote: 'A', dropoffNote: 'B' };
    for (const pickupPoint of [null, pinPoint]) {
      assert.equal(ask('review', { ...card, pickupPoint }), fill(c.pinNeededSupportDraft, {
        city: city('nablus')[language], note: pickupPoint ? 'B' : 'A',
      }), 'the same-town review card keeps the correct missing stop');
    }
  }
}

console.log('Booking controls carry a 48dp box, a named choice group and a translated route spine');
