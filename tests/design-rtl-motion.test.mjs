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

const logical = /\b(?:padding|margin)(?:Start|End)\b|\bborder(?:Start|End)(?:Width|Color)\b|\bborder(?:Top|Bottom)?(?:Start|End)(?:Start|End)?Radius\b|\b(?:padding|margin|border|inset)Inline(?:Start|End)\b/;
for (const file of files) {
  code(fs.readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
    assert.ok(!logical.test(line), `${where(file)}:${i + 1} uses a logical edge (start/end): pick left or right from useCopy().rtl`);
  });
}

// A `start`/`end` offset is a logical edge too (the profile dot used `end: -2`). It is caught in a positioned style object
// on any number of lines, and anywhere inside a style array, whatever its value; plain data objects ({ start: 16 }) pass.
const offset = /[{,\s](?:start|end)\s*:/;
const lineOf = (source, index) => source.slice(0, index).split('\n').length;
for (const file of files) {
  const source = code(fs.readFileSync(file, 'utf8'));
  for (const m of source.matchAll(/\{[^{}]*\}/g)) {
    const positioned = /\bposition\s*:\s*['"](?:absolute|relative)['"]/.test(m[0]);
    assert.ok(!(positioned && offset.test(m[0])), `${where(file)}:${lineOf(source, m.index)} positions with start/end: pick left or right from useCopy().rtl`);
  }
  for (const m of source.matchAll(/style=\{\[([\s\S]*?)\]\}/g)) {
    assert.ok(!offset.test(m[1]), `${where(file)}:${lineOf(source, m.index)} offsets a style with start/end: pick left or right from useCopy().rtl`);
  }
}
// The guard itself: a multi-line positioned object and a split style array are both caught.
assert.ok(offset.test("{ position: 'absolute',\n  end: inset }") && /\bposition\s*:\s*['"]absolute['"]/.test("{ position: 'absolute',\n  end: inset }"));
assert.ok(offset.test('[styles.dot, { end: -2 }]'));
assert.ok(!offset.test("{ id: 1, started: 2, endAt: 3 }"));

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
