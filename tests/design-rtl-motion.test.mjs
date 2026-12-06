// The app does not force RTL (app.json supportsRTL is false), so logical edges (start/end) follow the device, not the in-app language,
// while rows follow the language. Edges therefore pick left or right explicitly (useCopy().rtl). Animated entrances honour reduced motion.
// Run: node tests/design-rtl-motion.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { radius, space } from '../src/theme.ts';

const files = [];
const walk = dir => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full); else if (/\.tsx$/.test(entry.name)) files.push(full);
  }
};
walk(fileURLToPath(new URL('../src/', import.meta.url)));
assert.ok(files.length > 50, 'the source tree was found');

const logical = /\b(?:padding|margin)(?:Start|End)\b|\bborder(?:Start|End)(?:Width|Color)\b|\bborder(?:Top|Bottom)(?:Start|End)Radius\b/;
for (const file of files) {
  fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    assert.ok(!logical.test(code), `${path.basename(file)}:${i + 1} uses a logical edge (start/end): pick left or right from useCopy().rtl`);
  });
}

for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  if (!/\bentering=\{/.test(source) || /motion\.tsx$/.test(file)) continue;
  assert.ok(/useReducedMotion|reduced/.test(source), `${path.basename(file)} animates an entrance without checking reduced motion`);
  for (const line of source.split('\n').filter(l => /\bentering=\{/.test(l))) {
    assert.ok(/reduced|still/.test(line) || /\bentering=\{entering\}/.test(line), `${path.basename(file)}: entering must be undefined when motion is reduced: ${line.trim().slice(0, 90)}`);
  }
}

// The spacing and radius scales are steps of the 4 px grid and only grow.
const steps = Object.values(space);
assert.ok(steps.every(v => v % 4 === 0), 'space steps are multiples of 4');
assert.deepEqual(steps, [...steps].sort((a, b) => a - b), 'space grows with its key');
const radii = Object.values(radius);
assert.deepEqual(radii, [...radii].sort((a, b) => a - b), 'radius grows with its key');
assert.ok(radii.slice(0, -1).every(v => v % 4 === 0), 'radius steps (but the pill) are multiples of 4');
console.log('design rtl and motion ok');
