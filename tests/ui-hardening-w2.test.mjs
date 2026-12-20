// Regression test for W2-T2 UI hardening: V2 web keyboard behavior, V5 web frame theme sync,
// V3 schedule row label, safe Linking.openURL calls, admin useOnce/per-row guards,
// RTL directional icon safety (Button mirrors logical icons once), aloud() multiline safety,
// render-phase setState & JSON.stringify cleanup, token cleanup, and dead export removal.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// 1. SYSTEM.md §7.5 V2: MapSheet omits KeyboardAvoidingView padding on web; book.tsx compares visualViewport vs layout height with focus & zoom guards.
const mapSheet = read('src/map-sheet.tsx');
assert.match(
  mapSheet,
  /<KeyboardAvoidingView pointerEvents="box-none" style=\{\[StyleSheet\.absoluteFill, \{ zIndex: layers\.sheet \}\]\} behavior=\{Platform\.OS === 'web' \? undefined : 'padding'\}>/,
  'MapSheet disables KeyboardAvoidingView padding behavior on web',
);

const book = read('src/app/book.tsx');
assert.match(
  book,
  /const focusedInput = !!el && \(el\.tagName === 'INPUT' \|\| el\.tagName === 'TEXTAREA' \|\| el\.isContentEditable\);/,
  'book.tsx gates web keyboard detection on active input focus',
);
assert.match(
  book,
  /const layoutH = Math\.max\(window\.innerHeight \|\| 0, document\.documentElement\?\.clientHeight \|\| 0\);/,
  'book.tsx compares visualViewport height against layout height rather than RN Web Dimensions',
);
assert.match(
  book,
  /setWebKeyboardInset\(focusedInput && scale <= 1\.05 && shrink > 120 \? Math\.round\(shrink\) : 0\);/,
  'book.tsx ignores pinch-zoom and small browser bar chrome changes',
);

// 2. SYSTEM.md §7.5 V5: ThemeProvider syncs html/body background and ALL meta[name="theme-color"] tags on web.
const themeContext = read('src/theme-context.tsx');
assert.match(
  themeContext,
  /if \(Platform\.OS !== 'web' \|\| typeof document === 'undefined'\) return;/,
  'theme-context guards DOM writes for native and SSR/test environments',
);
assert.match(themeContext, /document\.documentElement\.style\.backgroundColor = bg;/, 'theme-context syncs documentElement backgroundColor');
assert.match(themeContext, /if \(document\.body\) document\.body\.style\.backgroundColor = bg;/, 'theme-context syncs document.body backgroundColor');
assert.match(themeContext, /document\.querySelectorAll\('meta\[name="theme-color"\]'\)/, 'theme-context updates all media-specific meta[name="theme-color"] tags');

// 3. SYSTEM.md §7.5 V3 in book.tsx (no redundant service name; no duplicate Search button inside pinHelp).
assert.match(
  book,
  /<ListRow icon="calendar-outline" label=\{c\.whenTitle\} multiline below=\{scheduledFor !== null \|\| windowWidth < 360 \|\| side\}\s+value=\{scheduledFor !== null \? time\(scheduledFor\) : c\.now\}/,
  'book.tsx schedule ListRow shows time/now without redundant service name',
);
assert.doesNotMatch(book, /!!locationError && !creditsOpen && !mapFailed && !locating && !pinMoving/, 'book.tsx avoids duplicating the existing top Search button in pinHelp');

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

// 5. Double-submit guards (useOnce / per-row Set) on all five admin screens.
for (const [file, minCalls] of [
  ['src/app/admin/approvals.tsx', 1],
  ['src/app/admin/orders.tsx', 2],
  ['src/app/admin/settings.tsx', 3],
  ['src/app/admin/subscriptions.tsx', 1],
  ['src/app/admin/support.tsx', 1],
]) {
  const src = read(file);
  assert.match(src, /import \{ useOnce \} from '\.\.\/\.\.\/use-once';/, `${file} imports useOnce`);
  const calls = src.match(/\buseOnce\(\)/g)?.length ?? 0;
  assert.ok(calls >= minCalls, `${file} instantiates at least ${minCalls} useOnce() guard(s), found ${calls}`);
}
assert.match(read('src/app/admin/approvals.tsx'), /finally \{ await reload\(\); setBusy\(null\); \}/, 'approvals.tsx keeps busy set through reload completion');
const adminSettings = read('src/app/admin/settings.tsx');
assert.match(adminSettings, /const stoppingIds = useRef<Set<number>>\(new Set\(\)\);/, 'settings.tsx guards promo deactivation per row');

// 6. RTL directional icons: Button already mirrors directional icons once (scaleX: -1); callers pass logical names.
const ui = read('src/ui.tsx');
assert.match(ui, /scaleX:\s*-1/, 'ui.tsx Button mirrors directional icons once in RTL');
assert.match(orderScreen, /icon="arrow-back-outline"/, 'order/[id].tsx passes logical arrow-back-outline to Button');
assert.match(orderScreen, /icon="arrow-forward-circle-outline"/, 'order/[id].tsx passes logical arrow-forward-circle-outline to Button');
assert.match(read('src/welcome-carousel.tsx'), /icon="arrow-forward"/, 'welcome-carousel.tsx passes logical arrow-forward to Button');
assert.match(adminSettings, /\$\{rtl \? '←' : '→'\}/, 'admin/settings.tsx mirrors change review arrow');

assert.match(book, /announceForAccessibility\(aloud\(c\.fixMarked\)\)/, 'book.tsx wraps fixMarked announcement in aloud()');
const merchantSettings = read('src/merchant-settings.tsx');
assert.equal(merchantSettings.match(/announceForAccessibility\(aloud\(c\.saved\)\)/g)?.length ?? 0, 2, 'merchant-settings.tsx wraps both saved announcements in aloud()');
assert.match(ui, /window\.alert\(aloud\(failure\)\)[\s\S]*?Alert\.alert\('', aloud\(failure\)\)/, 'ui.tsx wraps launchLink failure alerts in aloud()');
assert.match(ui, /const aloudLines = \(value: string\) => value\.split\('\\n'\)\.map\(aloud\)\.join\('\\n'\);/, 'ui.tsx preserves multiline boundaries in confirm dialogs');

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
