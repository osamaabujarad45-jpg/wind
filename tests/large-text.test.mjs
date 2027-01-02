import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { curvedScale, lineHeightFor, linesFor, maxScale, spToDp, tailRoom, wrapAbove } from '../src/text-scale.ts';

// X-01 large text: text scales up to Android's largest step (maxScale); past wrapAbove a line cap is dropped so text wraps;
// every <Text> and <TextInput> in src carries a cap (or opts out); and no text container pins a height that a bigger font clips.
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const problems = [];

// 1. The threshold is a pure function of the line cap and the scale.
assert.equal(maxScale, 2, "Android's largest font step");
assert.equal(wrapAbove, 1.35);
assert.equal(linesFor(3, 1), 3);
assert.equal(linesFor(3, 1.35), 3, 'at the threshold the cap still holds');
assert.equal(linesFor(3, 1.36), undefined, 'past it the cap goes and the text wraps');
assert.equal(linesFor(3, 2), undefined);
assert.equal(linesFor(undefined, 2), undefined);

// A final ر or ز inks past its advance; Android 15+ fits lines to ink, so a label sized to its word lost that letter at 200%
// ("مشوار" read "مشوا" on the A53). On Android the label gets a no-break space after it; web and iOS text is unchanged.
const nbsp = '\u00A0';
assert.equal(tailRoom('مشوار', true), `مشوار${nbsp}`);
assert.equal(tailRoom('أرسل الرمز', true), `أرسل الرمز${nbsp}`);
assert.equal(tailRoom('إضافة حاجز', true), `إضافة حاجز${nbsp}`);
assert.equal(tailRoom('إرسال', true), 'إرسال');
assert.equal(tailRoom('Ride', true), 'Ride');
assert.equal(tailRoom('', true), '');
assert.equal(tailRoom('مشوار', false), 'مشوار', 'web and iOS draw the label exactly as written');

// Android 14+ text curve (AOSP FontScaleConverterFactory, android14/15/16-release). Measured on the A53 (API 36) at 200%:
// a 14 sp label drew at 26 dp on a 36 dp line (24 sp), so the dots under a final ي were cut. Line heights now keep the
// designed ratio of the size Android draws, on each release's own curve.
assert.equal(spToDp(14, 2, 36), 26);
assert.equal(spToDp(24, 2, 36), 36);
assert.equal(spToDp(14, 2, 34), 26, 'the 200% table is the same on Android 14');
assert.equal(spToDp(14, 1.1, 36), 15.6, 'Android 15+ has a 110% table');
assert.equal(spToDp(24, 1.1, 36), 24.8);
assert.equal(spToDp(14, 1.1, 34), 14 * 1.1, 'Android 14 draws 110% straight');
assert.equal(spToDp(14, 3.2, 36), 28, 'past the last table sizes scale straight, and maxFontSizeMultiplier caps a font at 2x');
// Where the curve applies: Android 14 from 1.15 (straight from its 1.13 threshold up to its first table), Android 15+ from
// 1.04 (in float, 1.05 × 100 is 104.99999, so its first table is filed under 1.04 and its threshold is 1.03), never past
// the 2.0 table, never on Android 13 or other platforms.
const curved = { 34: [1.15, 1.2, 1.3, 1.5, 1.8, 2], 35: [1.04, 1.05, 1.1, 2], 36: [1.04, 1.045, 1.05, 1.06, 1.08, 1.1, 1.15, 1.2, 1.25, 1.3, 1.5, 1.8, 2] };
const straight = { 0: [1.1, 2], 33: [1.1, 1.5, 2], 34: [0.85, 0.94, 1, 1.05, 1.1, 1.12, 1.13, 1.14, 2.01, 3.2], 36: [0.85, 0.94, 1, 1.02, 1.03, 1.035, 2.01, 3.2] };
// React Native passes Android's float scale on as a double. Expected values are AOSP's own results for those floats.
const fr = Math.fround;
assert.equal(spToDp(14, fr(1.04), 36), 14.8, 'Android 15+ draws 1.04 from its 1.05 table (key 104)');
assert.equal(spToDp(14, fr(1.045), 36), 14.8);
assert.ok(Math.abs(spToDp(14, fr(1.06), 36) - (14.8 + 0.8 / 3)) < 1e-4, 'between tables Android interpolates from the key scale 1.04');
assert.ok(Math.abs(spToDp(14, fr(1.08), 36) - (14.8 + 0.8 * 2 / 3)) < 1e-4);
assert.equal(spToDp(14, fr(1.035), 36), 14 * fr(1.035), 'from the 1.03 threshold up to 1.04, sizes scale straight');
for (const [api, scales] of Object.entries(curved)) for (const s of scales) assert.equal(curvedScale(s, Number(api)), true, `API ${api} at ${s}: curved`);
for (const [api, scales] of Object.entries(straight)) for (const s of scales) {
  assert.equal(curvedScale(s, Number(api)), false, `API ${api} at ${s}: straight`);
  assert.equal(lineHeightFor(14, 24, s, Number(api)), 24, `API ${api} at ${s}: straight scaling keeps the line height`);
}
for (const [size, line] of [[28, 48], [22, 38], [18, 31], [16, 28], [15, 26], [14, 24], [13, 26], [13, 23], [12, 22], [11, 19]]) {
  for (const [api, scales] of Object.entries(curved)) for (const scale of scales) {
    const ratio = spToDp(lineHeightFor(size, line, scale, Number(api)), scale, Number(api)) / spToDp(size, scale, Number(api));
    assert.ok(Math.abs(ratio - line / size) < 0.005, `${size}/${line} at ${scale} on API ${api}: ratio ${ratio.toFixed(3)} keeps ${(line / size).toFixed(3)}`);
  }
}
assert.equal(lineHeightFor(14, 24, 2, 36), 37.42, 'a 14/24 label at 200%: 37.42 sp becomes 44.6 dp over 26 dp');
assert.ok(lineHeightFor(14, 24, 1.1, 36) > 24, 'at 110% on Android 15+ the line grows too (15.6/24.8 dp was a 1.59 ratio)');
const themeContext = read('../src/theme-context.tsx');
assert.match(themeContext, /const textApi = Platform\.OS === 'android' \? Number\(Platform\.Version\) : 0;/, 'the Android release picks the curve');
assert.match(themeContext, /lineHeight: lineHeightFor\(style\.fontSize, style\.lineHeight, scale, textApi\)/, 'every themed text style keeps its line ratio');
assert.match(themeContext, /cache\[`\$\{theme\.name\} \$\{scale\}`\]/, 'one sheet per theme and text scale');

// 2. Txt caps at maxScale, passes its line limit through, and a clamp wins over the scaled limit.
const ui = read('../src/ui.tsx');
const txt = /export function Txt\([\s\S]*?\n}\n/.exec(ui)?.[0] ?? '';
assert.ok(txt, 'Txt found in ui.tsx');
assert.match(txt, /maxFontSizeMultiplier=\{maxScale\}/, 'Txt caps at maxScale');
assert.match(txt, /numberOfLines=\{lines\}/, 'Txt wires its line limit');
assert.match(txt, /const lines = clamp \?\? scaled;/, 'a clamp is kept at every scale');
assert.ok(txt.includes(">{typeof children === 'string' && !selectable ? tailRoom(children, inkFit) : children}</Text>"),
  'Txt keeps room for a final ر, except in selectable text, which is copied exactly');
assert.ok(ui.includes("const inkFit = Platform.OS === 'android';"), 'room for the tail on Android only');
for (const label of ['tailRoom(title, inkFit)', 'tailRoom(label, inkFit)']) assert.ok(ui.includes(`>{${label}}</Text>`), `${label} in ui.tsx (Button, Badge)`);
assert.equal(ui.split('>{ownText(tailRoom(item.label, inkFit))}</Text>').length - 1, 2, 'Choices and FilterChips labels: isolated on screen, plain when spoken');
assert.ok(ui.includes('small && styles.buttonTextSmall') && ui.includes('buttonTextSmall: { fontSize: 15, lineHeight: 26 }'),
  'a small button sets size and line together, so large text keeps its ratio');
assert.match(ui, /export function useLines\(n\?: number\) \{ return linesFor\(n, useTextScale\(\)\); \}/);
assert.match(ui, /maxFontSizeMultiplier=\{maxScale\} \/\* A11Y-03: 200%; two lines in the shared bar/, 'tab labels follow the 200% floor (A11Y-03, design review H-08)');

// A web browser can enlarge text without changing RN Web's window font scale.
const adminColumns = /export function useAdminColumns\(\) \{([\s\S]*?)\n}/.exec(read('../src/admin-layout.tsx'))?.[1] ?? '';
assert.match(adminColumns, /const fontScale = useTextScale\(\);/);
assert.match(adminColumns, /return wide && fontScale <= 1\.25;/);
// A lowered delivery price must stay visible beside the original or wrap to the next line.
const shopUi = read('../src/shop-ui.tsx');
const windKit = read('../src/wind-kit.tsx');
assert.match(shopUi, /<MoneyLine\s+label=\{c\.shopDeliveryFeeLine\}[\s\S]*?strikeValue=\{s\.originalDeliveryFeeAgorot != null && s\.originalDeliveryFeeAgorot > s\.deliveryFeeAgorot/);
const moneyLine = windKit.slice(windKit.indexOf('export function MoneyLine('), windKit.indexOf('export function Skeleton('));
assert.ok(moneyLine.length > 0 && moneyLine.length < 2500, 'the slice holds MoneyLine alone');
assert.match(moneyLine, /style=\{\[styles\.moneyLine,/);
assert.match(windKit, /\n  moneyLine: \{[^}\n]*flexWrap: 'wrap'/, 'the amounts drop under a long label');
assert.match(moneyLine, /<View style=\{\{ flexDirection: row, flexWrap: 'wrap',[^}]*maxWidth: '100%' \}\}>/, 'the old and new amounts wrap inside the card');
assert.match(moneyLine, /strikeValue \? fill\(c\.moneyWas, \{ to: value, from: strikeValue \}\) : value/, 'a screen reader hears the old price');
const rootLayout = read('../src/app/_layout.tsx');
const updateScreen = read('../src/update-help-panel.tsx');
assert.match(rootLayout, /if \(mustUpdate\) return renderUpdateGate\(/, 'the update gate routes to the dedicated update screen');
assert.match(rootLayout, /<UpdateRequiredScreen\b/, 'the update gate mounts UpdateRequiredScreen');
assert.match(updateScreen.split('export function UpdateRequiredScreen(')[1], /return <ScrollView [^\n]*flexGrow: 1/, 'the update screen scrolls at 200% text');

// Wrap whole admin tabs and shop facts, even when browser text zoom leaves the reported scale unchanged.
const bar = ui.slice(ui.indexOf('export function TabBar('), ui.indexOf('export function SideRail('));
assert.match(read('../src/app/admin/_layout.tsx'), /<TabBar \{\.\.\.props\} wrapLabels \/>/);
assert.match(bar, /flexDirection: row .*wrapLabels && \{ flexWrap: 'wrap' \}/);
assert.match(bar, /wrapLabels \? styles\.barFit : \{ flex: 1 \}/);
assert.match(ui, /barFit: \{[^}]*flexShrink: 0, flexBasis: 'auto'/);
assert.match(bar, /numberOfLines=\{wrapLabels \? undefined : 2\}/);
assert.match(bar, /!wrapLabels && \[styles\.barOverlay/, 'a growing admin badge participates in layout');
const facts = read('../src/shop-pictures.tsx').split('export function ShopFacts(')[1].split('export function OpenSign(')[0];
assert.match(facts, /const stacked = useTextScale\(\) > wrapAbove/);
assert.match(facts, /stacked \? undefined : \{ flexDirection: row, flexWrap: 'wrap'/);
assert.match(facts, /flexShrink: 0, flexBasis: 'auto'/, 'compact facts take their natural widths');
assert.match(facts, /stacked \? \{ flexDirection: row, flexWrap: 'wrap'/, 'a long amount can wrap below its label');
assert.doesNotMatch(facts, /flexShrink: 1|numberOfLines=|clamp=/, 'a price must never compress or truncate the label');
assert.match(facts, /accessibilityLabel=\{aloud\(fact\.spoken\)\}/);

// 3. Every JSX <Text> and <TextInput> under src, found whatever order its attributes come in and however many lines
// the tag spans. The tag ends at the first '>' outside braces, so arrow functions inside attributes do not end it early.
const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
function tsxFiles(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? tsxFiles(path) : name.endsWith('.tsx') ? [path] : [];
  });
}
function openingTags(source) {
  const tags = [];
  for (const m of source.matchAll(/(?<![\w.])<(Text|TextInput|Txt)(?=[\s/>])/g)) {
    let depth = 0, i = m.index + m[0].length;
    for (; i < source.length; i++) {
      const ch = source[i];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    tags.push({ name: m[1], tag: source.slice(m.index, i + 1) });
  }
  return tags;
}
for (const path of tsxFiles(srcDir)) {
  const where = relative(srcDir, path);
  for (const { name, tag } of openingTags(readFileSync(path, 'utf8'))) {
    if (name === 'Txt') continue; // Txt caps itself (section 2)
    const short = `${where}: ${tag.replace(/\s+/g, ' ').slice(0, 100)}`;
    const cap = /maxFontSizeMultiplier=\{([^}]*)\}/.exec(tag);
    if (!cap && !/allowFontScaling=\{false\}/.test(tag)) problems.push(`uncapped <${name}>: ${short}`);
    // A lower cap must say why, inside the tag, and never exceed maxScale.
    else if (cap && /^[\d.]+$/.test(cap[1].trim()) && (Number(cap[1]) > maxScale || !/\/\*|\/\//.test(tag))) problems.push(`literal cap needs a reason and at most maxScale: ${short}`);
    // Text that sits in a container must not pin its height: a bigger font clips. Only a measured height is allowed, and it says so.
    if (/(?<![A-Za-z])(height|lineHeight)\s*:/.test(tag) && !/measured:/.test(tag)) problems.push(`text pins height: ${short}`);
  }
}

// 4. Fixed `height:` / `lineHeight:` in the style sheets of the shared kit and the order screen is for icons, dots and bars only.
// Expressions count as much as literals. A lineHeight set together with its fontSize is fine (it
// scales with the font), so they are exempt.
const iconOnly = new Set(['iconButton', 'iconButtonCompactFace', 'stepperKey','listIcon', 'emptyIcon', 'barPill', 'barMark', 'grip', 'send', 'segment']);
for (const file of ['../src/ui.tsx', '../src/app/order/[id].tsx']) {
  for (const [, name, style] of read(file).matchAll(/\n  (\w+): \{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
    const pins = /(?<![A-Za-z])(height|lineHeight)\s*:/g;
    const kinds = [...style.matchAll(pins)].map(m => m[1]);
    const scalesWithText = !kinds.includes('height') && /\bfontSize:/.test(style);
    if (kinds.length && !iconOnly.has(name) && !scalesWithText) problems.push(`${file}: ${name} pins ${kinds.join(', ')}: ${style.trim().slice(0, 90)}`);
  }
}

assert.deepEqual(problems, [], problems.join('\n'));
// 5. Design review 27 Nov: a long header status left the order number no room, so the right slot is capped and the order's
// status sits on its own line. react-native-web also paints its own teal on a Switch that is on without activeThumbColor.
assert.ok(ui.includes('{!!right && <View style={styles.headerRight}>{right}</View>}'), 'the header caps its right slot');
assert.ok(ui.includes("headerRight: { flexShrink: 1, maxWidth: '55%' }"), 'the right slot shrinks and never takes more than 55%');
assert.match(read('../src/app/order/[id].tsx'), /<Header title=\{orderCode\(order\.id\)\}.* back right=\{helpButton\} \/>/, 'the order status badge sits under the header, not beside the order number');
assert.ok(read('../src/app/merchant/catalogue.tsx').includes("Platform.OS === 'web' && { activeThumbColor: palette.card }"), 'the web switch keeps the brand thumb');
assert.match(read('../src/wind-kit.tsx'), /const hasAction = !!\(action && onAction\);\s+const stack = hasAction && scale > 1\.2;[\s\S]*?flexDirection: stack \? 'column' : row[\s\S]*?flex: 1, minWidth: 0, color: look\.fg[\s\S]*?containerStyle=\{stack && \{ alignSelf:/, 'a banner stacks only a usable action and positions its hit target at large text without overflowing 320dp');

console.log('large-text ok');
