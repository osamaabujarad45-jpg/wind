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
// ("مشوار" read "مشوا" on the A53). The label gets a no-break space after it; other text is unchanged.
assert.equal(tailRoom('مشوار'), 'مشوار ');
assert.equal(tailRoom('أرسل الرمز'), 'أرسل الرمز ');
assert.equal(tailRoom('إضافة حاجز'), 'إضافة حاجز ');
assert.equal(tailRoom('إرسال'), 'إرسال');
assert.equal(tailRoom('Ride'), 'Ride');
assert.equal(tailRoom(''), '');

// Android 14+ text curve. Measured on the A53 at 200%: a 14 sp label drew at 26 dp on a 36 dp line (24 sp), so the dots
// under a final ي were cut. Line heights now keep the designed ratio of the size Android draws, at every system step.
assert.equal(spToDp(14, 2), 26);
assert.equal(spToDp(24, 2), 36);
assert.equal(spToDp(14, 0.94), 14 * 0.94, 'below the curve sizes scale straight');
assert.equal(spToDp(14, 3.2), 28, 'past 200% the cap is a straight 2x');
assert.equal(curvedScale(1), false);
assert.equal(curvedScale(2), true);
assert.equal(curvedScale(3.2), false);
for (const scale of [0.85, 0.94, 1, 1.1, 3.2]) assert.equal(lineHeightFor(14, 24, scale), 24, `${scale}: unchanged`);
for (const [size, line] of [[28, 48], [22, 38], [18, 31], [16, 28], [15, 26], [14, 24], [13, 23], [12, 22], [11, 19]]) {
  for (const scale of [1.15, 1.3, 1.35, 1.5, 1.75, 1.8, 2]) {
    const ratio = spToDp(lineHeightFor(size, line, scale), scale) / spToDp(size, scale);
    assert.ok(Math.abs(ratio - line / size) < 0.005, `${size}/${line} at ${scale}: ratio ${ratio.toFixed(3)} keeps ${(line / size).toFixed(3)}`);
  }
}
assert.equal(lineHeightFor(14, 24, 2), 37.42, 'a 14/24 label at 200%: 37.42 sp becomes 44.6 dp over 26 dp');
const themeContext = read('../src/theme-context.tsx');
assert.match(themeContext, /const curvedText = Platform\.OS === 'android' && Number\(Platform\.Version\) >= 34;/, 'only Android 14+ draws sizes on the curve');
assert.match(themeContext, /lineHeight: lineHeightFor\(style\.fontSize, style\.lineHeight, scale\)/, 'every themed text style keeps its line ratio');
assert.match(themeContext, /cache\[`\$\{theme\.name\} \$\{scale\}`\]/, 'one sheet per theme and text scale');

// 2. Txt caps at maxScale, passes its line limit through, and a clamp wins over the scaled limit.
const ui = read('../src/ui.tsx');
const txt = /export function Txt\([\s\S]*?\n}\n/.exec(ui)?.[0] ?? '';
assert.ok(txt, 'Txt found in ui.tsx');
assert.match(txt, /maxFontSizeMultiplier=\{maxScale\}/, 'Txt caps at maxScale');
assert.match(txt, /numberOfLines=\{lines\}/, 'Txt wires its line limit');
assert.match(txt, /const lines = clamp \?\? scaled;/, 'a clamp is kept at every scale');
assert.ok(txt.includes(">{typeof children === 'string' ? tailRoom(children) : children}</Text>"), 'Txt keeps room for a final ر');
for (const label of ['tailRoom(title)', 'tailRoom(label)']) assert.ok(ui.includes(`>{${label}}</Text>`), `${label} in ui.tsx (Button, Badge)`);
assert.equal(ui.split('>{tailRoom(item.label)}</Text>').length - 1, 2, 'Choices and FilterChips labels');
assert.match(ui, /export function useLines\(n\?: number\) \{ return linesFor\(n, useWindowDimensions\(\)\.fontScale\); \}/);
assert.match(ui, /maxFontSizeMultiplier=\{maxScale\} \/\* A11Y-03: 200%; two lines in the shared bar/, 'tab labels follow the 200% floor (A11Y-03, design review H-08)');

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
const iconOnly = new Set(['iconButton', 'iconButtonCompactFace', 'stepperKey','listIcon', 'emptyIcon', 'barPill', 'grip', 'send', 'segment']);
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

console.log('large-text ok');
