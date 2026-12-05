// design/tokens.json is generated from src/theme.ts; the token groups that mirror code (type roles, motion, map sheet) equal the code.
// Run: node tests/design-tokens.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tokensFile, tokensText } from '../scripts/export-design-tokens.mjs';
import { motion, sheet, type } from '../src/theme.ts';

assert.ok(fs.existsSync(tokensFile), 'design/tokens.json is missing: run node scripts/export-design-tokens.mjs');
assert.equal(fs.readFileSync(tokensFile, 'utf8'), tokensText, 'design/tokens.json is out of date: run node scripts/export-design-tokens.mjs');

const ui = fs.readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
for (const [role, t] of Object.entries(type)) {
  const m = ui.match(new RegExp(`\\n\\s+${role}: \\{ fontSize: (\\d+), lineHeight: (\\d+), fontFamily: (?:face|headingFont)\\.(\\w+)`));
  assert.ok(m, `type role ${role} is not in src/ui.tsx`);
  assert.deepEqual([+m[1], +m[2], m[3]], [t.size, t.line, t.face], `type role ${role} differs between theme.ts and ui.tsx`);
  assert.ok(t.line >= Math.ceil(t.size * 1.7), `type role ${role}: line height is under 1.7x the size`);
}
assert.match(ui, new RegExp(`transitionDuration: '${motion.press.ms}ms'`), 'press duration differs from ui.tsx');
assert.match(ui, new RegExp(`pressed: \\{ transform: \\[\\{ scale: ${motion.press.scale} \\}\\] \\}`), 'press scale differs from ui.tsx');
assert.match(ui, new RegExp(`transitionDuration: '${motion.tilt.ms}ms'`), 'tilt duration differs from ui.tsx');
assert.match(ui, new RegExp(`transitionDuration: '${motion.choice}ms'`), 'choice duration differs from ui.tsx');
assert.match(ui, /cubicBezier\(0\.23, 1, 0\.32, 1\)/);

const ms = fs.readFileSync(new URL('../src/map-sheet.tsx', import.meta.url), 'utf8');
assert.match(ms, new RegExp(`expandedRatio = ${sheet.full}\\b`), 'sheet.full differs from map-sheet.tsx');
assert.match(ms, new RegExp(`borderTopLeftRadius: ${sheet.radius}\\b`), 'sheet.radius differs from map-sheet.tsx');
assert.match(ms, new RegExp(`SIDE_SHEET = ${sheet.side}\\b`), 'sheet.side differs from map-sheet.tsx');
assert.match(ms, new RegExp(`GRIP = ${sheet.grip.area}\\b`), 'sheet.grip.area differs from map-sheet.tsx');
assert.match(ms, new RegExp(`grip: \\{ width: ${sheet.grip.width}, height: ${sheet.grip.height}\\b`), 'sheet grip differs from map-sheet.tsx');
assert.match(ms, new RegExp(`damping: ${motion.sheetSpring.damping}, stiffness: ${motion.sheetSpring.stiffness}, mass: ${motion.sheetSpring.mass}`), 'sheet spring differs from map-sheet.tsx');

console.log('design tokens ok');

// every computed pair in tokens.json meets its WCAG minimum (4.5:1 text, 3:1 non-text) in Day and Night
const { build } = await import('../scripts/export-design-tokens.mjs');
for (const [theme, pairs] of Object.entries(build().contrast)) {
  for (const [name, p] of Object.entries(pairs)) assert.ok(p.ratio >= p.needs, `${theme}: ${name} is ${p.ratio}:1, needs ${p.needs}:1 (${p.fg} on ${p.bg})`);
}
console.log('contrast pairs ok');
