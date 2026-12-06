// The app does not force RTL (app.json supportsRTL is false), so logical edges (start/end) follow the device, not the in-app language,
// while rows follow the language. Edges therefore pick left or right explicitly (useCopy().rtl). Animated entrances honour reduced motion.
// Run: node tests/design-rtl-motion.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { radius, space } from '../src/theme.ts';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const files = [];
const walk = dir => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full); else if (/\.tsx$/.test(entry.name)) files.push(full);
  }
};
walk(srcDir);
assert.ok(files.length > 50, 'the source tree was found');

// Comments may talk about start and end; only code counts. Newlines are kept so line numbers stay right.
const code = source => source.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/.*$/gm, '$1');
const where = file => path.relative(srcDir, file).split(path.sep).join('/');

const logical = /\b(?:padding|margin)(?:Start|End)\b|\bborder(?:Start|End)(?:Width|Color|Style)\b|\bborder(?:Top|Bottom)?(?:Start|End)(?:Start|End)?Radius\b|\b(?:padding|margin|inset)Inline(?:Start|End)\b|\bborderInline(?:Start|End)(?:Width|Color|Style)?\b/;
// The pattern itself: web's border and inset spellings are covered, symmetric shorthands are not edges.
for (const edge of ['borderInlineStartWidth', 'borderInlineEndColor', 'borderInlineStart', 'insetInlineStart', 'paddingInlineEnd', 'borderStartStyle', 'marginEnd'])
  assert.ok(logical.test(edge), `${edge} is a logical edge`);
for (const both of ['paddingInline', 'marginInline', 'paddingHorizontal', 'borderStartWidthless']) assert.ok(!logical.test(both), `${both} is not`);
for (const file of files) {
  code(fs.readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
    assert.ok(!logical.test(line), `${where(file)}:${i + 1} uses a logical edge (start/end): pick left or right from useCopy().rtl`);
  });
}

// A `start`/`end` offset is a logical edge too (the profile dot used `end: -2`; React Native views are already positioned,
// so the key alone moves them). Brackets are matched in full, past nested objects, arrays, strings and template literals.
// Caught: the key anywhere in a `style`/`*Style` prop or a StyleSheet.create, and in any object that sets `position`.
// Plain data objects ({ start: 16 }, setPinFor({ id, start })) and a ternary `rtl ? start : 0` pass.
const offset = /[{,]\s*(?:start|end)\s*:/;
const pairs = { '{': '}', '[': ']', '(': ')' };
// Index of the bracket that closes the one at `open`, skipping quoted strings and template literals (with their ${…}).
const close = (source, open) => {
  const stack = [pairs[source[open]]];
  for (let i = open + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' || ch === "'") { for (i++; i < source.length && source[i] !== ch; i++) if (source[i] === '\\') i++; continue; }
    if (ch === '`') {
      for (i++; i < source.length && source[i] !== '`'; i++) {
        if (source[i] === '\\') i++;
        else if (source[i] === '$' && source[i + 1] === '{') i = close(source, i + 1);
      }
      continue;
    }
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === stack[stack.length - 1] && stack.pop() && !stack.length) return i;
  }
  return source.length - 1;
};
// The `{` that opens the object around `index`: the nearest one to the left whose match closes past it.
const around = (source, index) => {
  for (let i = index; i >= 0; i--) if (source[i] === '{' && close(source, i) > index) return i;
  return -1;
};
const logicalOffsets = source => {
  const found = [];
  for (const m of source.matchAll(/\b\w*[sS]tyle=\{|StyleSheet\.create\(/g)) {
    const open = m.index + m[0].length - 1, text = source.slice(open, close(source, open) + 1);
    if (offset.test(text)) found.push(m.index);
  }
  for (const m of source.matchAll(/\bposition\s*:/g)) {
    const open = around(source, m.index);
    if (open >= 0 && offset.test(source.slice(open, close(source, open) + 1))) found.push(open);
  }
  return found;
};
const lineOf = (source, index) => source.slice(0, index).split('\n').length;
for (const file of files) {
  const source = code(fs.readFileSync(file, 'utf8'));
  for (const index of logicalOffsets(source)) {
    assert.fail(`${where(file)}:${lineOf(source, index)} offsets a view with start/end: pick left or right from useCopy().rtl`);
  }
}
// The guard itself, run through the same helper on the forms the review listed.
for (const caught of [
  "const s = { position: 'absolute', shadowOffset: { width: 0, height: 1 },\n  end: inset };",
  "const s = { position: 'absolute', transform: [{ scale: 1 }], top: `${a}px`, start: 4 };",
  '<View style={[styles.dot, { end: -2 }]} />',
  '<View style={{ end: -2 }} />',
  '<View style={rtl ? { left: -2 } : { end: -2 }} />',
  '<ScrollView contentContainerStyle={[{ transform: [{ scale: 1 }]}, { start: 8 }]} />',
  "const styles = StyleSheet.create({ dot: { top: 0, end: 2 } });",
]) assert.ok(logicalOffsets(caught).length, `the guard catches: ${caught}`);
for (const passes of [
  "const ZOOM = { start: 16, min: 8 };",
  "setPinFor({ id: 'draft', start: point });",
  '<View style={{ left: rtl ? start : 0, width: `${n}%` }} />',
  "const s = { position: 'absolute', left: 0, started: 2, endAt: 3 };",
]) assert.equal(logicalOffsets(passes).length, 0, `the guard lets pass: ${passes}`);

// A screen reader says direction marks aloud, so isolate()/ltr() (and raw U+2066–U+2069, U+200E/F) stay on visible text.
// Each component is read for what it speaks: a Button its `label`, else its title and trailing text; a Check or ListRow its
// `spoken`/`spokenValue`, else the visible label and value; any other element its accessibilityLabel or aria-label.
const marked = /\b(?:isolate|ltr)\(|\\u206[6-9]|\\u200[ef]/;
const attributes = (source, start) => {
  const out = {};
  for (let i = start; i < source.length;) {
    if (source[i] === '>' || (source[i] === '/' && source[i + 1] === '>')) break;
    const m = /^([\w-]+)=(\{|")/.exec(source.slice(i, i + 80));
    if (m) {
      const open = i + m[1].length + 1, end = m[2] === '{' ? close(source, open) : source.indexOf('"', open + 1);
      out[m[1]] = source.slice(open, end + 1); i = end + 1; continue;
    }
    i = source[i] === '{' ? close(source, i) + 1 : i + 1;
  }
  return out;
};
const speaks = {
  Button: a => a.label ?? `${a.title ?? ''} ${a.trailing ?? ''}`,
  Check: a => a.spoken ?? a.label ?? '',
  ListRow: a => `${a.spoken ?? a.label ?? ''} ${a.spokenValue ?? a.value ?? ''}`,
};
const spokenMarks = source => {
  const found = [];
  for (const m of source.matchAll(/<(\w+)\b/g)) {
    const a = attributes(source, m.index + m[0].length);
    const said = speaks[m[1]] ? speaks[m[1]](a) : `${a.accessibilityLabel ?? ''} ${a['aria-label'] ?? ''}`;
    if (marked.test(said)) found.push(m.index);
  }
  for (const m of source.matchAll(/\bannounce\w*\(/g)) {
    const open = m.index + m[0].length - 1;
    if (marked.test(source.slice(open, close(source, open) + 1))) found.push(m.index);
  }
  return found;
};
for (const file of files) {
  const source = code(fs.readFileSync(file, 'utf8'));
  for (const index of spokenMarks(source)) {
    assert.fail(`${where(file)}:${lineOf(source, index)} speaks direction marks: pass plain text to the spoken label (label, spoken, accessibilityLabel)`);
  }
}
for (const caught of [
  '<Button title={isolate(name)} onPress={go} />',
  '<Button title={c.call} trailing={ltr(phone)} />',
  '<Check label={isolate(name)} checked />',
  '<ListRow label={c.order} value={`${ltr(code)}`} />',
  '<Press accessibilityLabel={`${c.call} ${isolate(name)}`} />',
  'AccessibilityInfo.announceForAccessibility(fill(c.done, { n: ltr(code) }));',
]) assert.ok(spokenMarks(caught).length, `the guard catches: ${caught}`);
for (const passes of [
  '<Button title={isolate(name)} label={name} />',
  '<Check label={isolate(name)} spoken={name} checked />',
  '<ListRow label={isolate(shop)} spoken={shop} value={ltr(code)} spokenValue={code} />',
  '<Txt accessibilityLabel={name}>{isolate(name)}</Txt>',
]) assert.equal(spokenMarks(passes).length, 0, `the guard lets pass: ${passes}`);

// An entrance animation is undefined while reduced motion is on: every `entering={…}` expression names `reduced` or `still`
// (the useReducedMotion result) and the file calls the hook. motion.tsx owns the primitives and checks it itself.
for (const file of files) {
  if (path.basename(file) === 'motion.tsx') continue;
  const source = code(fs.readFileSync(file, 'utf8'));
  const entrances = [...source.matchAll(/\bentering=\{([^{}]*)\}/g)].map(m => m[1]);
  if (!entrances.length) continue;
  assert.ok(/\buseReducedMotion\b/.test(source), `${where(file)} animates an entrance without calling useReducedMotion`);
  for (const expression of entrances) {
    assert.ok(/\b(?:reduced|still)\b/.test(expression), `${where(file)}: entering must be undefined when motion is reduced: ${expression.trim().slice(0, 90)}`);
  }
}

// The spacing and radius scales are steps of the 4 px grid and strictly grow.
const strictlyGrows = list => list.every((v, i) => i === 0 || v > list[i - 1]);
const steps = Object.values(space);
assert.ok(steps.length > 0 && steps.every(v => v > 0 && v % 4 === 0), 'space steps are positive multiples of 4');
assert.ok(strictlyGrows(steps), 'space grows with its key');
const radii = Object.values(radius);
assert.ok(radii.length > 0 && strictlyGrows(radii), 'radius grows with its key');
assert.ok(radii.slice(0, -1).every(v => v > 0 && v % 4 === 0), 'radius steps (but the pill) are positive multiples of 4');

// A map's Retry sits on a card fill. A raw <Text> takes the platform's default colour, which is dark on the Night card, so each
// one names its ink (directly or through a style of its file that does), and the Pressable it sits in names itself with c.retry.
let retries = 0;
for (const file of files) {
  const source = code(fs.readFileSync(file, 'utf8'));
  for (const match of source.matchAll(/<Text\b([^>]*)>\s*\{c\.retry\}\s*<\/Text>/g)) {
    retries++;
    const style = /style=\{styles\.(\w+)\}/.exec(match[1]);
    const inked = /color: palette\.ink\b/.test(match[1])
      || !!style && new RegExp(`\\b${style[1]}: \\{[^}]*color: palette\\.ink\\b`).test(source);
    assert.ok(inked, `${where(file)}: a Retry label names its colour`);
    const before = source.slice(0, match.index);
    const opened = before.lastIndexOf('<Pressable');
    assert.ok(opened >= 0 && before.indexOf('</Pressable>', opened) < 0, `${where(file)}: a Retry label sits in its Pressable`);
    assert.match(before.slice(opened), /accessibilityLabel=\{(?:[^{}]|\{[^{}]*\})*\bc\.retry\b/, `${where(file)}: a Retry button has its name`);
  }
}
assert.ok(retries >= 9, `every map Retry label was found (${retries})`);
console.log('design rtl and motion ok');
