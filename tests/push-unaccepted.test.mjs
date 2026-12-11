// RIDE-12 (01a): the scheduled-ride "no captain yet" push kind is allowed, worded and essential, at normal urgency.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isUrgentPushKind, nativeSuppression, NONESSENTIAL_KINDS, PUSH_KINDS, URGENT_KINDS } from '../server/domain/native-push.ts';
import { webPushKind } from '../server/push.ts';

// The worker refuses any kind missing from PUSH_KINDS (server/worker.ts validate), so this is its kind check.
assert.ok(PUSH_KINDS.includes('unaccepted'), 'the worker kind check accepts unaccepted');
assert.equal(NONESSENTIAL_KINDS.includes('unaccepted'), false, 'essential: non-essential mute and quiet hours do not hide it');
assert.equal(URGENT_KINDS.includes('unaccepted'), false, 'normal urgency, not high');
assert.equal(isUrgentPushKind('unaccepted'), false);
assert.equal(webPushKind('unaccepted'), 'unaccepted', 'the web worker gets the kind unchanged');

// Suppression: an explicit per-kind mute still wins; nothing else hides this time-bound notice.
const allDayQuiet = { startMinute: 0, endMinute: 1439, utcOffsetMinutes: 0 };
const noon = Date.UTC(2026, 11, 11, 12, 0);
assert.equal(nativeSuppression({ nonessentialMuted: true, mutedKinds: [], quietHours: allDayQuiet }, 'unaccepted', null, noon), null,
  'mute-non-essential and quiet hours keep the notice');
assert.equal(nativeSuppression({ nonessentialMuted: false, mutedKinds: ['unaccepted'], quietHours: null }, 'unaccepted', null, noon), 'muted_kind',
  'an explicit per-kind mute suppresses it');
assert.equal(nativeSuppression({ nonessentialMuted: false, mutedKinds: [], quietHours: null }, 'unaccepted', noon, noon), 'disabled',
  'a disabled device receives nothing');

// Tap routing matches the other order kinds: only `job` opens the driver screen, so this kind opens its order.
const worker = readFileSync(new URL('../server/worker.ts', import.meta.url), 'utf8');
assert.match(worker, /p\.kind==='job'\?'\/driver':`\/order\/\$\{p\.order\}`/, 'non-job kinds open their order');

// Wording: native (server/push.ts) and web (public/sw.js), Arabic and English, no code or personal data (NTF-03).
const noCode = words => {
  assert.doesNotMatch(words, /\d/, 'no order code, price or phone in the notice');
  assert.doesNotMatch(words, /W-|@|\+/, 'no code or contact detail');
};
const native = readFileSync(new URL('../server/push.ts', import.meta.url), 'utf8');
const nativeEntry = /^  unaccepted: \{ ar: '([^']+)', en: '([^']+)' \},?$/m.exec(native);
assert.ok(nativeEntry, 'native wording for unaccepted');
assert.match(nativeEntry[1], /[\u0600-\u06FF]/, 'Arabic native words');
assert.match(nativeEntry[2], /[A-Za-z]/, 'English native words');
noCode(nativeEntry[1]); noCode(nativeEntry[2]);

const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const webWords = [...sw.matchAll(/unaccepted: '([^']+)'/g)].map(m => m[1]);
assert.equal(webWords.length, 2, 'web wording in Arabic and English');
assert.ok(webWords.some(w => /[\u0600-\u06FF]/.test(w)), 'Arabic web words');
assert.ok(webWords.some(w => /[A-Za-z]/.test(w)), 'English web words');
for (const w of webWords) noCode(w);
console.log('push unaccepted: ok');
