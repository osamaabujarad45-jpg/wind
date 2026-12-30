// Design takeover 6 regression tests (A9, A20, A21 from docs/design/AUDIT-2026-12-06.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { copy } from '../src/copy.ts';
import { colors } from '../src/theme.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const rgb = hex => hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255);
const luminance = hex => rgb(hex).map(value => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (first, second) => {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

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

test('A9: ProfitChart provides 44dp scrollable bars, >=3:1 selected highlight, scroll-reveal, aligned axis dates and 48dp RTL controls', () => {
  const admin = read('src/app/admin/index.tsx');
  assert.match(admin, /<IconButton icon=\{rtl \? 'chevron-forward' : 'chevron-back'\} label=\{c\.chartPrevDay\}[\s\S]*?disabled=\{safeSelected <= 0\} onPress=\{\(\) => stepDay\(-1\)\}/);
  assert.match(admin, /<IconButton icon=\{rtl \? 'chevron-back' : 'chevron-forward'\} label=\{c\.chartNextDay\}[\s\S]*?disabled=\{safeSelected >= daily\.length - 1\} onPress=\{\(\) => stepDay\(1\)\}/);
  assert.match(admin, /accessibilityLiveRegion="polite"/);
  assert.match(admin, /<ScrollView ref=\{scrollRef\} horizontal/);
  assert.match(admin, /scrollRef\.current\?\.scrollTo\(\{ x: chartScrollOffset\(rect, view, content\), animated \}\)/);
  assert.match(admin, /hit:\s*\{[^}]*minWidth:\s*sizes\.touchMin/);
  assert.match(admin, /hitSelected:\s*\{[^}]*backgroundColor:\s*palette\.card[^}]*borderColor:\s*palette\.forest/);
  assert.doesNotMatch(admin, /i === safeSelected && \{ backgroundColor: palette\.muted \}/, 'selected bar never uses palette.muted (<3:1 WCAG 1.4.11 contrast)');
  assert.match(admin, /commission: palette\.ink/);
  assert.doesNotMatch(admin, /styles\.column[^\n]*opacity/);
  const subscription = admin.match(/const SUBSCRIPTION_SERIES = '([^']+)'/)?.[1];
  assert.ok(subscription, 'subscription series is explicit');
  for (const theme of ['day', 'night']) {
    assert.ok(contrast(colors[theme].surface, colors[theme].ink) >= 3, `${theme} commission contrast against card`);
    assert.ok(contrast(colors[theme].surface, subscription) >= 3, `${theme} subscription contrast against card`);
    assert.ok(contrast(colors[theme].ink, subscription) >= 3, `${theme} series contrast`);
  }
  assert.match(admin, /<ScrollView[\s\S]*?contentContainerStyle=\{styles\.track\}[\s\S]*?testID="chart-day"[\s\S]*?<\/ScrollView>/, 'X-axis days scroll with their bars');
  assert.match(admin, /track: \{[^}]*flexDirection: 'column'/, 'the day line sits under the bars, not beside them (measured in scripts/screens.mjs)');

  // Verify chartScrollOffset math directly in both EN (today at x=624) and AR (today at x=0, oldest at x=624).
  const fnMatch = admin.match(/export function chartScrollOffset\([^\n]*\): number \{([\s\S]*?)\n\}/);
  assert.ok(fnMatch, 'chartScrollOffset exported');
  const calc = new Function('rect', 'viewWidth', 'contentWidth', fnMatch[1]);
  // Desktop (fits without scrolling): always 0
  assert.equal(calc({ x: 624, width: 44 }, 700, 668), 0);
  // Right edge (today in EN, oldest in AR) scrolls to maxOffset=310.
  assert.equal(calc({ x: 624, width: 44 }, 358, 668), 310);
  // In AR, today stays at the left edge and a middle bar is centered.
  assert.equal(calc({ x: 0, width: 44 }, 358, 668), 0);
  assert.equal(calc({ x: 336, width: 44 }, 358, 668), 179);
  assert.equal(calc({ x: 624, width: 44 }, 358, 668), 310);
});

test('A21: failed SceneMapView announces a one-line themed message alongside 48dp Retry with readable Night contrast', () => {
  const scene = read('src/scene-map.tsx');
  assert.match(scene, /accessibilityLiveRegion="polite"/);
  assert.match(scene, /c\.mapLoadFailed/);
  assert.match(scene, /retry:\s*\{[^}]*backgroundColor:\s*palette\.card[^}]*borderWidth:\s*1[^}]*borderColor:\s*palette\.field/);
  assert.match(scene, /failText:\s*\{[^}]*fontFamily:\s*face\.regular[^}]*fontSize:\s*13[^}]*lineHeight:\s*23[^}]*color:\s*palette\.secondary/);
  assert.match(scene, /retryText:\s*\{[^}]*fontFamily:\s*face\.medium[^}]*fontSize:\s*15[^}]*lineHeight:\s*26[^}]*color:\s*palette\.ink/);
  assert.ok(!/[←→]/.test(scene), 'scene-map.tsx keeps zero arrow glyphs in text');
});
