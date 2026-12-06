// The native shell paints the map's land colour before tiles draw; it must equal the land public/map.html draws, or every map flashes a
// slightly different ground on load. theme.ts `mapColors` is the token source; map.html keeps literals (its inline script is
// CSP-hashed) and this test holds them equal. Run: node tests/map-ground-parity.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mapColors } from '../src/theme.ts';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../public/map.html');
const land = theme => html.match(new RegExp(`\\b${theme}: \\{ land: '(#[0-9A-Fa-f]{6})'`))?.[1];
assert.ok(land('day') && land('night'), 'map.html names a land colour for Day and Night');
assert.equal(land('day').toLowerCase(), mapColors.land.day.toLowerCase(), "map.html's Day land differs from theme.ts mapColors.land.day");
assert.equal(land('night').toLowerCase(), mapColors.land.night.toLowerCase(), "map.html's Night land differs from theme.ts mapColors.land.night");
// The page's own background paints before its script runs: it is the Day land too.
const pageBackground = html.match(/html, body, #map \{[^}]*background: (#[0-9A-Fa-f]{6})/)?.[1];
assert.equal(pageBackground?.toLowerCase(), mapColors.land.day.toLowerCase(), "map.html's static background differs from its Day land");

for (const file of ['../src/map-page.tsx', '../src/map-page.native.tsx']) {
  const source = read(file);
  const ground = source.match(/export const MAP_GROUND = '(#[0-9A-Fa-f]{6})'/)?.[1];
  const night = source.match(/export const MAP_GROUND_NIGHT = '(#[0-9A-Fa-f]{6})'/)?.[1];
  assert.equal(ground?.toLowerCase(), mapColors.land.day.toLowerCase(), `${file}: MAP_GROUND differs from mapColors.land.day`);
  assert.equal(night?.toLowerCase(), mapColors.land.night.toLowerCase(), `${file}: MAP_GROUND_NIGHT differs from mapColors.land.night`);
}

// The "you are here" dot and its accuracy circle are the one user blue (S6), including the rgba() halo.
const user = mapColors.user.toLowerCase();
const near = (marker, length) => { const at = html.indexOf(marker); assert.ok(at >= 0, `map.html has ${marker}`); return html.slice(at, at + length); };
const accuracy = near("id: 'user-accuracy'", 300);
assert.equal(accuracy.match(/'circle-color': '(#[0-9A-Fa-f]{6})'/)?.[1].toLowerCase(), user, 'accuracy circle fill is mapColors.user');
assert.equal(accuracy.match(/'circle-stroke-color': '(#[0-9A-Fa-f]{6})'/)?.[1].toLowerCase(), user, 'accuracy circle edge is mapColors.user');
const dot = near("el.className = 'user-dot'", 400);
assert.equal(dot.match(/background:(#[0-9A-Fa-f]{6})/)?.[1].toLowerCase(), user, 'user dot is mapColors.user');
const [r, g, b] = [1, 3, 5].map(i => parseInt(user.slice(i, i + 2), 16));
assert.match(dot, new RegExp(`rgba\\(${r},${g},${b},`), 'user dot halo is mapColors.user');
console.log('map ground parity ok');
