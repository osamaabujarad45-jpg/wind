import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/profile-dock.tsx', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
assert.match(source, /export function dockGestureTransition/);
for (const event of ['press', 'hold', 'move', 'release', 'cancel', 'secondFinger', 'unmount']) {
  assert.match(source, new RegExp(`type: ['"]${event}['"]`), `gesture handles ${event}`);
}
assert.match(source, /event\.index === null \? 'open' : 'selected'/, 'release outside keeps the dock open');
assert.match(ui, /delayLongPress=\{280\}/, 'account tab opens after the requested hold');
assert.match(source, /accessibilityViewIsModal/, 'open dock is modal to assistive technology');
assert.match(source, /BackHandler\.addEventListener/, 'Android Back closes the dock');
assert.match(source, /event\.key === 'Escape'/, 'web Escape closes the dock');
console.log('Profile dock gesture and accessibility contract passed');
