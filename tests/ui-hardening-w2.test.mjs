// Regression test for W2-T2 UI hardening: V2 web keyboard behavior, V5 web frame theme sync,
// V3 schedule row label + GPS search recovery, safe Linking.openURL calls, admin useOnce guards,
// RTL directional icon mirroring, aloud() safety, render-phase setState & JSON.stringify cleanup,
// token cleanup, and removal of dead exports Stat / markPresenceReconnecting.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// 1. SYSTEM.md §7.5 V2: MapSheet omits KeyboardAvoidingView padding on web; book.tsx supplements with useViewportHeight().
const mapSheet = read('src/map-sheet.tsx');
assert.match(
  mapSheet,
  /<KeyboardAvoidingView pointerEvents="box-none" style=\{\[StyleSheet\.absoluteFill, \{ zIndex: layers\.sheet \}\]\} behavior=\{Platform\.OS === 'web' \? undefined : 'padding'\}>/,
  'MapSheet disables KeyboardAvoidingView padding behavior on web',
);

const book = read('src/app/book.tsx');
assert.match(book, /useViewportHeight/, 'book.tsx imports and uses useViewportHeight for web keyboard detection');
assert.match(
  book,
  /const webKeyboardInset = Platform\.OS === 'web' && visibleHeight < windowHeight - 150/,
  'book.tsx detects mobile web/Safari keyboard shrink via visualViewport height',
);
assert.match(
  book,
  /const keyboardInset = Math\.max\(nativeKeyboardInset, webKeyboardInset\);/,
  'book.tsx combines native and web keyboard insets',
);

// 2. SYSTEM.md §7.5 V5: ThemeProvider syncs html/body background and meta theme-color on web.
const themeContext = read('src/theme-context.tsx');
assert.match(
  themeContext,
  /if \(Platform\.OS !== 'web' \|\| typeof document === 'undefined'\) return;/,
  'theme-context guards DOM writes for native and SSR/test environments',
);
assert.match(themeContext, /document\.documentElement\.style\.backgroundColor = bg;/, 'theme-context syncs documentElement backgroundColor');
assert.match(themeContext, /if \(document\.body\) document\.body\.style\.backgroundColor = bg;/, 'theme-context syncs document.body backgroundColor');
assert.match(themeContext, /document\.querySelector\('meta\[name="theme-color"\]'\)/, 'theme-context updates meta[name="theme-color"]');
assert.match(themeContext, /meta\.setAttribute\('content', bg\);/, 'theme-context sets meta theme-color content to palette.paper');

// 3. SYSTEM.md §7.5 V3 & weak-GPS fallback in book.tsx.
assert.match(
  book,
  /<ListRow icon="calendar-outline" label=\{c\.whenTitle\} multiline below=\{scheduledFor !== null \|\| windowWidth < 360 \|\| side\}\s+value=\{scheduledFor !== null \? time\(scheduledFor\) : c\.now\}/,
  'book.tsx schedule ListRow shows time/now without redundant service name',
);
assert.match(
  book,
  /!!locationError && !creditsOpen && !mapFailed && !locating && !pinMoving[\s\S]{0,450}label=\{c\.searchLabel\}[\s\S]{0,200}setStep\('search'\)/,
  'book.tsx offers an accessible Search action when GPS fails or times out',
);

// 4. Safe Linking.openURL: zero uncaught direct calls in hardened files.
for (const file of [
  'src/app/driver/index.tsx',
  'src/app/profiles.tsx',
  'src/app/_layout.tsx',
  'src/parts.tsx',
]) {
  assert.doesNotMatch(read(file), /Linking\.openURL\(/, `${file} routes external links through openLink instead of raw Linking.openURL`);
}

const orderScreen = read('src/app/order/[id].tsx');
const openUrlLines = orderScreen.split('\n').filter(line => line.includes('Linking.openURL('));
assert.ok(openUrlLines.length >= 2, 'order/[id].tsx keeps its map, share and emergency Linking.openURL paths');
for (const line of openUrlLines) {
  assert.match(line, /\.(?:catch|then)\(/, `order/[id].tsx handles Linking.openURL promise rejection: ${line.trim()}`);
}

// 5. Double-submit guards (useOnce) on all five admin screens.
for (const [file, minCalls] of [
  ['src/app/admin/approvals.tsx', 1],
  ['src/app/admin/orders.tsx', 2],
  ['src/app/admin/settings.tsx', 4],
  ['src/app/admin/subscriptions.tsx', 1],
  ['src/app/admin/support.tsx', 1],
]) {
  const src = read(file);
  assert.match(src, /import \{ useOnce \} from '\.\.\/\.\.\/use-once';/, `${file} imports useOnce`);
  const calls = src.match(/\buseOnce\(\)/g)?.length ?? 0;
  assert.ok(calls >= minCalls, `${file} instantiates at least ${minCalls} useOnce() guard(s), found ${calls}`);
}

// 6. RTL directional icon mirroring & aloud() safety.
assert.match(orderScreen, /icon=\{rtl \? 'arrow-forward-outline' : 'arrow-back-outline'\}/, 'order/[id].tsx mirrors returnRequest arrow icon');
assert.match(orderScreen, /icon=\{rtl \? 'arrow-back-circle-outline' : 'arrow-forward-circle-outline'\}/, 'order/[id].tsx mirrors advance arrow icon');
assert.match(read('src/welcome-carousel.tsx'), /icon=\{rtl \? 'arrow-back' : 'arrow-forward'\}/, 'welcome-carousel.tsx mirrors Next arrow icon');
const adminSettings = read('src/app/admin/settings.tsx');
assert.match(adminSettings, /\$\{rtl \? '←' : '→'\}/, 'admin/settings.tsx mirrors change review arrow');

assert.match(book, /announceForAccessibility\(aloud\(c\.fixMarked\)\)/, 'book.tsx wraps fixMarked announcement in aloud()');
const merchantSettings = read('src/merchant-settings.tsx');
assert.equal(merchantSettings.match(/announceForAccessibility\(aloud\(c\.saved\)\)/g)?.length ?? 0, 2, 'merchant-settings.tsx wraps both saved announcements in aloud()');
const ui = read('src/ui.tsx');
assert.match(ui, /window\.alert\(aloud\(failure\)\)[\s\S]*?Alert\.alert\('', aloud\(failure\)\)/, 'ui.tsx wraps launchLink failure alerts in aloud()');
assert.match(ui, /window\.confirm\(aloud\(message\)\)[\s\S]*?Alert\.alert\(aloud\(yes\), aloud\(message\), \[\{ text: aloud\(no\)/, 'ui.tsx wraps confirm dialog strings in aloud()');

// 7. No render-phase setState in hardened screens and no per-render JSON.stringify keys.
assert.doesNotMatch(read('src/app/driver/index.tsx'), /if \(!selectedOnPage && defaultJob\) setSelection/, 'driver/index.tsx moves auto-selection out of render');
assert.doesNotMatch(read('src/app/driver/earnings.tsx'), /if \(selected === null && pending\.length === 1\) setSelected/, 'driver/earnings.tsx moves auto-selection out of render');
assert.match(orderScreen, /useEffect\(\(\) => \{\s+if \(assignment && \(kept\?\.assignment !== assignment/, 'order/[id].tsx moves setKept into useEffect');
assert.match(orderScreen, /useEffect\(\(\) => \{\s+setProofInput\(/, 'order/[id].tsx moves setProofInput into useEffect');
assert.doesNotMatch(read('src/app/merchant/order/[id].tsx'), /setStateForId\(/, 'merchant/order/[id].tsx resets editor state by key remount instead of render-phase setState');

assert.doesNotMatch(read('src/app/(customer)/index.tsx'), /JSON\.stringify\(\[/, '(customer)/index.tsx uses scalar placeKey instead of JSON.stringify');
assert.doesNotMatch(book, /const consentKey = JSON\.stringify/, 'book.tsx uses scalar consentKey');
assert.doesNotMatch(book, /const priceKey = JSON\.stringify/, 'book.tsx uses scalar priceKey');

// 8. Token cleanup and dead export removal.
const flowViews = read('src/flow-views.tsx');
assert.doesNotMatch(flowViews, /marginBottom:\s*14\b|paddingHorizontal:\s*14\b|paddingVertical:\s*10\b|borderRadius:\s*12\b|borderRadius:\s*999\b/, 'flow-views.tsx uses space/radius/sizes tokens');
assert.match(orderScreen, /nav: \{ alignItems: 'center', gap: space\[3\], backgroundColor: palette\.forest, borderRadius: radius\.lg, paddingHorizontal: space\[3\], paddingVertical: space\[2\] \}/, 'order/[id].tsx nav uses theme tokens');
assert.match(orderScreen, /bubble: \{ maxWidth: '85%', borderRadius: radius\.lg, paddingHorizontal: space\[3\], paddingVertical: space\[2\], gap: 2 \}/, 'order/[id].tsx bubble uses theme tokens');
const placeSuggestion = read('src/place-suggestion.tsx');
assert.match(placeSuggestion, /map: \{ borderRadius: radius\.lg, overflow: 'hidden', marginBottom: space\[2\] \}/, 'place-suggestion.tsx map uses theme tokens');

assert.doesNotMatch(ui, /\bexport function Stat\b/, 'dead export Stat is removed from src/ui.tsx');
assert.doesNotMatch(read('src/driver-presence-runtime.ts'), /\bexport const markPresenceReconnecting\b/, 'dead export markPresenceReconnecting is removed from src/driver-presence-runtime.ts');

console.log('ui-hardening-w2 ok');
