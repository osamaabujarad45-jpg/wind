// Design takeover 6 regression tests (A9, A20, A21 from docs/design/AUDIT-2026-12-06.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { copy } from '../src/copy.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('A9/A20/A21 copy parity and short non-explanatory wording in Arabic and English', () => {
  for (const key of ['mapLoadFailed', 'chartPrevDay', 'chartNextDay', 'pendingPlaces']) {
    assert.equal(typeof copy.ar[key], 'string', `missing ar.${key}`);
    assert.equal(typeof copy.en[key], 'string', `missing en.${key}`);
    for (const lang of ['ar', 'en']) {
      const text = copy[lang][key].trim();
      assert.ok(text.split(/\s+/).length < 8 && !/[.…]$/.test(text), `${lang}.${key} stays concise`);
    }
  }
});

test('A20: Admin Dashboard includes a pending place suggestions shortcut matching /admin/stats', () => {
  const admin = read('src/app/admin/index.tsx');
  const server = read('server/main.ts');
  assert.match(server, /pendingPlaceSuggestions:\s*\(await one\(/);
  assert.match(admin, /pendingPlaceSuggestions\?:\s*number;/);
  assert.match(admin, /data\.pendingPlaceSuggestions && <Shortcut label=\{c\.pendingPlaces\} count=\{data\.pendingPlaceSuggestions\} onPress=\{\(\) => router\.navigate\('\/admin\/places'\)\} \/>/);
});

test('A9: ProfitChart provides 44dp scrollable bars and 48dp RTL-aware prev/next day controls with live readout', () => {
  const admin = read('src/app/admin/index.tsx');
  assert.match(admin, /<IconButton icon=\{rtl \? 'chevron-forward' : 'chevron-back'\} label=\{c\.chartPrevDay\}[\s\S]*?disabled=\{safeSelected <= 0\} onPress=\{\(\) => stepDay\(-1\)\}/);
  assert.match(admin, /<IconButton icon=\{rtl \? 'chevron-back' : 'chevron-forward'\} label=\{c\.chartNextDay\}[\s\S]*?disabled=\{safeSelected >= daily\.length - 1\} onPress=\{\(\) => stepDay\(1\)\}/);
  assert.match(admin, /accessibilityLiveRegion="polite"/);
  assert.match(admin, /<ScrollView horizontal/);
  assert.match(admin, /hit:\s*\{[^}]*minWidth:\s*44/);
});

test('A21: failed SceneMapView announces a one-line themed message alongside 48dp Retry with readable Night contrast', () => {
  const scene = read('src/scene-map.tsx');
  assert.match(scene, /accessibilityLiveRegion="polite"/);
  assert.match(scene, /c\.mapLoadFailed/);
  assert.match(scene, /failText:\s*\{[^}]*fontFamily:\s*face\.regular[^}]*fontSize:\s*13[^}]*lineHeight:\s*23[^}]*color:\s*palette\.secondary/);
  assert.match(scene, /retryText:\s*\{[^}]*fontFamily:\s*face\.medium[^}]*fontSize:\s*15[^}]*lineHeight:\s*26[^}]*color:\s*palette\.ink/);
  assert.ok(!/[←→]/.test(scene), 'scene-map.tsx keeps zero arrow glyphs in text');
});
