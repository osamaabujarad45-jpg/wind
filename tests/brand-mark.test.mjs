// The Wind mark is drawn twice: with views in <Logo /> (src/ui.tsx) and as SVG for the icons and posters
// (scripts/brand-mark.mjs). Both must use the same geometry, or the app logo and the launcher icon drift apart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MARK, markSvg } from '../scripts/brand-mark.mjs';

const ui = readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
const block = ui.match(/export const logoMark = \{([\s\S]*?)\n\};/);
assert.ok(block, 'logoMark not found in src/ui.tsx');
const num = (name) => Number(block[1].match(new RegExp(`${name}: ([\\d.]+)`))[1]);
const triple = (name) => block[1].match(new RegExp(`${name}: \\[([\\d., ]+)\\]`))[1].split(',').map(Number);

assert.equal(num('stroke'), MARK.stroke, 'stroke');
assert.deepEqual(triple('head'), [MARK.head.cx, MARK.head.cy, MARK.head.r], 'head');
assert.equal(num('hole'), MARK.hole, 'hole');
assert.deepEqual(triple('turn'), [MARK.turn.cx, MARK.turn.cy, MARK.turn.r], 'turn');
assert.equal(num('streakX'), MARK.streakX, 'streakX');
assert.equal(num('radius'), MARK.radius, 'radius');

// The line is continuous. The turn ends (3 o'clock) inside the head, level with its centre, with the gust's whole width
// covered, so the gust leaves the yellow ring unbroken.
const h = MARK.stroke / 2;
assert.equal(MARK.turn.cy, MARK.head.cy, 'turn and head centres level');
const tip = MARK.turn.cx + MARK.turn.r - MARK.head.cx;
assert.ok(Math.abs(tip) + h <= MARK.head.r, 'the gust starts inside the head');
// The hole is a visible ring's worth smaller than the head.
assert.ok(MARK.hole <= MARK.head.r - 9, 'the hole leaves a yellow ring at least 9 units thick');
// Stays inside the tile and is optically centred within a unit.
const box = { left: MARK.streakX - h, right: MARK.head.cx + MARK.head.r, top: MARK.head.cy - MARK.head.r, bottom: MARK.turn.cy + MARK.turn.r + h };
assert.ok(box.left > 10 && box.right < 90 && box.top > 10 && box.bottom < 90, `mark inside the tile: ${JSON.stringify(box)}`);
assert.ok(Math.abs((box.left + box.right) / 2 - 50) <= 1 && Math.abs((box.top + box.bottom) / 2 - 50) <= 1, `mark centred: ${JSON.stringify(box)}`);

assert.match(markSvg(64), /^<svg[^>]+width="64"/);
assert.doesNotMatch(markSvg(64, { monochrome: true, tile: false }), /#FFC72C|#FDFEFF|#111318|#143FC4|#0D1730/, 'monochrome uses white only');
assert.match(markSvg(64, { monochrome: true }), /fill-rule="evenodd"/, 'monochrome punches a real hole');

// The web app paints the same 120 px tile before its JavaScript arrives (public/index.html); the old pin mark lingered there and
// in public/icons after the 23 Nov logo change, so the shapes are checked here and make_icon.mjs writes the web icons too.
const shell = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
assert.ok(shell.includes(markSvg(120).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')), 'index.html paints the current mark');
const iconScript = readFileSync(new URL('../scripts/make_icon.mjs', import.meta.url), 'utf8');
for (const icon of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png']) assert.ok(iconScript.includes(`public/icons/${icon}`), `make_icon.mjs writes ${icon}`);
// Icons are served immutable for a week: every reference carries a version so a regenerated icon reaches browsers (Haiku, PR #118).
for (const file of ['index.html', 'install.html', 'manifest.webmanifest', 'sw.js']) {
  const text = readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
  const refs = text.match(/\/icons\/[a-z0-9-]+\.png[^"' )]*/g) ?? [];
  assert.ok(refs.length, `${file} names an icon`);
  for (const ref of refs) assert.match(ref, /\.png\?v=[a-z0-9]+$/, `${file}: ${ref} carries a version`);
}

assert.match(ui, /const LOGO_GUST = '([^']+)'/);
assert.equal(ui.match(/const LOGO_GUST = '([^']+)'/)[1], (await import('../scripts/brand-mark.mjs')).BRAND.stone, 'the app logo and the icons draw the gust in one colour');
console.log('Brand mark: <Logo /> and the icon/poster SVG share one geometry, continuous, centred, inside the tile');
