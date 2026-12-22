import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const script = readFileSync(new URL('../scripts/check-web-speed.mjs', import.meta.url), 'utf8');
const performance = readFileSync(new URL('../docs/quality/performance.md', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
assert.match(script, /FIRST_LOAD_RATIO\s*=\s*0\.55/, 'web speed gate keeps the 55% first-load ceiling');
assert.match(performance, /First-load web JavaScript/, 'performance document records the web budget');
assert.match(sw, /wind-shell-v2/, 'shell cache is versioned');
assert.match(sw, /2_500/, 'HTML shell has a bounded network timeout');
assert.match(sw, /searchParams\.has\('off'\)/, 'service worker has a kill switch');
console.log('web speed budget: first-load ceiling, shell cache version, timeout and kill switch verified');
