import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { copy } from '../src/copy.ts';

const screen = readFileSync(new URL('../src/app/admin/index.tsx', import.meta.url), 'utf8');

test('the Dashboard offers admin push only once the stats allow it', () => {
  assert.match(screen, /adminPushAvailable\?: false;/);
  const slot = screen.match(/\{data && <View style=\{\{ marginTop: space\[4\] \}\}>([\s\S]*?)<\/View>\}/);
  assert.ok(slot, 'the push slot waits for the stats, so no stale "On" shows while loading');
  assert.match(slot[1], /^\s*\{data\.adminPushAvailable === false \? <Row/, 'suppression replaces the toggle, it is not shown beside it');
  assert.match(slot[1], /\{c\.adminPushDashboard\}/);
  assert.match(slot[1], /<\/Row> : pushSupported\(\) \? <PushRow \/> : Platform\.OS !== 'web' && <NativePushRow \/>/, 'true or absent keeps the toggles');
  assert.equal(screen.match(/<PushRow \/>/g).length, 1, 'no other enabling path on the Dashboard');
});

test('the suppressed push line is short in both languages', () => {
  assert.match(copy.en.adminPushDashboard, /Dashboard/);
  assert.match(copy.ar.adminPushDashboard, /اللوحة/);
  for (const text of [copy.en.adminPushDashboard, copy.ar.adminPushDashboard]) assert.ok(text.split(/\s+/).length < 8 && !/[.…]$/.test(text));
});
