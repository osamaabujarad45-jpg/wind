// The native shell paints the map's land colour before tiles draw; it must equal the land public/map.html draws, or every map flashes a
// slightly different ground on load. Run: node tests/map-ground-parity.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../public/map.html');
const land = theme => html.match(new RegExp(`\\b${theme}: \\{ land: '(#[0-9A-Fa-f]{6})'`))?.[1];
assert.ok(land('day') && land('night'), 'map.html names a land colour for Day and Night');
// The page's own background paints before its script runs: it is the Day land too.
const pageBackground = html.match(/html, body, #map \{[^}]*background: (#[0-9A-Fa-f]{6})/)?.[1];
assert.equal(pageBackground?.toLowerCase(), land('day').toLowerCase(), "map.html's static background differs from its Day land");

for (const file of ['../src/map-page.tsx', '../src/map-page.native.tsx']) {
  const source = read(file);
  const ground = source.match(/export const MAP_GROUND = '(#[0-9A-Fa-f]{6})'/)?.[1];
  const night = source.match(/export const MAP_GROUND_NIGHT = '(#[0-9A-Fa-f]{6})'/)?.[1];
  assert.equal(ground?.toLowerCase(), land('day').toLowerCase(), `${file}: MAP_GROUND differs from map.html's Day land`);
  assert.equal(night?.toLowerCase(), land('night').toLowerCase(), `${file}: MAP_GROUND_NIGHT differs from map.html's Night land`);
}
console.log('map ground parity ok');
