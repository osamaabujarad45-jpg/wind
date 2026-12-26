import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const boundary = readFileSync(new URL('../src/map-provider-boundary.tsx', import.meta.url), 'utf8');
const scene = readFileSync(new URL('../src/scene-map.tsx', import.meta.url), 'utf8');

assert.match(boundary, /c\.mapLoadFailed/);
assert.match(boundary, /accessible accessibilityRole="alert" accessibilityLiveRegion="polite"/,
  'the exhausted pin-provider failure is announced as a live alert');
assert.match(boundary, /<Pressable[^>]*accessibilityLabel=\{aloud\(c\.retry\)\}/,
  'the provider Retry control keeps its localized action name');
assert.match(boundary, /<Text accessible[\s\S]*>\s*\{c\.mapLoadFailed\}\s*<\/Text>/,
  'the provider fallback keeps the localized failure visible beside Retry');

assert.match(scene, /accessibilityRole="progressbar" accessibilityLiveRegion="polite" accessibilityLabel=\{aloud\(c\.loadingState\)\}/,
  'the map loading cover announces the localized loading state');
assert.match(scene, /<ActivityIndicator[^>]*accessibilityElementsHidden[^>]*importantForAccessibility="no-hide-descendants"[^>]*aria-hidden/,
  'the loading spinner remains decorative');

console.log('Map accessibility source contracts passed');
