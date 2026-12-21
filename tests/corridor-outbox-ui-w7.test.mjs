// Wave 7: Intercity corridor reliability board (P-Roads) + operator push-outbox review & runtime intake controls (A-Dashboard).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copy } from '../src/copy.ts';
import { buildCorridorBoard } from '../src/corridor-reliability.ts';
import { selectVisibleCorridors } from '../src/roads-utils.ts';

// 1. Corridor selection ranks closed > delayed > slow > open and honors city filters + expansion.
const board = buildCorridorBoard([
  { id: 1, name: 'Qalandiya', cities: ['ramallah', 'jerusalem'], status: 'closed', reportedAt: 1000, agreeing: 3 },
  { id: 2, name: 'Huwwara', cities: ['nablus'], status: 'slow', reportedAt: 1000, agreeing: 2 },
  { id: 3, name: 'Zaatra', cities: ['nablus'], status: 'slow', reportedAt: 1000, agreeing: 2 },
]);

const allCompact = selectVisibleCorridors(board, 'all', false);
assert.ok(allCompact.visible.length >= 4, 'shows disrupted corridors in compact view');
assert.equal(allCompact.visible[0].state, 'closed', 'closed corridors sort first');
assert.ok(allCompact.visible.every((item, idx) => idx === 0 || item.state !== 'closed' || allCompact.visible[idx - 1].state === 'closed'));

const nablusOnly = selectVisibleCorridors(board, 'nablus', false);
assert.equal(nablusOnly.hasMore, false, 'city-filtered view shows every matching corridor');
assert.ok(nablusOnly.visible.length > 0 && nablusOnly.visible.every(c => c.from === 'nablus' || c.to === 'nablus'));

const allOpen = selectVisibleCorridors(buildCorridorBoard([]), 'all', false);
assert.equal(allOpen.visible.length, 4, 'compact clear board shows top 4 corridors');
assert.equal(allOpen.hasMore, true, 'clear board offers Show more');
const allOpenExpanded = selectVisibleCorridors(buildCorridorBoard([]), 'all', true);
assert.equal(allOpenExpanded.visible.length, board.length);
assert.equal(allOpenExpanded.hasMore, false);

// 2. Copy parity in both Arabic and English (unpunctuated short labels).
const keys = [
  'road_delayed', 'roadCorridors', 'corridorDelay',
  'outboxReviewCount', 'outboxDismiss',
  'intakePausedBanner', 'intakeOpenLabel', 'intakePauseAction', 'intakeResumeAction', 'intakeReason', 'intakeCustodyCount',
  'err_intake_paused', 'err_intake_changed', 'err_reason_required',
];
for (const lang of ['ar', 'en']) {
  for (const key of keys) {
    assert.ok(typeof copy[lang][key] === 'string' && copy[lang][key].trim().length > 0, `${lang}.${key} present`);
  }
}

// 3. Screen wiring & accessibility contracts.
const roadsSrc = readFileSync(new URL('../src/app/roads.tsx', import.meta.url), 'utf8');
assert.match(roadsSrc, /useApi<[^>]+>\('\/corridors\/reliability'/, 'roads.tsx queries /corridors/reliability');
assert.match(roadsSrc, /selectVisibleCorridors/, 'roads.tsx uses selectVisibleCorridors');
assert.match(roadsSrc, /accessibilityLabel=\{aloud\(/, 'roads.tsx wraps corridor labels in aloud()');

const adminSrc = readFileSync(new URL('../src/app/admin/index.tsx', import.meta.url), 'utf8');
assert.match(adminSrc, /useApi<IntakeState>\('\/admin\/intake'/, 'admin/index.tsx loads /admin/intake');
assert.match(adminSrc, /api<IntakeState>\('\/admin\/intake'/, 'admin/index.tsx posts /admin/intake');
assert.match(adminSrc, /useApi<\{ items: OutboxReviewItem\[\] \}>\('\/admin\/outbox\/review'/, 'admin/index.tsx loads /admin/outbox/review');
assert.match(adminSrc, /\/admin\/outbox\/\$\{itemId\}\/dismiss/, 'admin/index.tsx dismisses reviewed outbox rows');

console.log('corridor-outbox-ui-w7: ok');
