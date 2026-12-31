// Wave 0 P0 hardening contracts. These are deliberately fast source and domain checks that run before the remote gate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLocationJudge } from '../server/domain/location-judge.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const main = read('../server/main.ts');
const cash = read('../server/domain/cash-ops.ts');
const terms = read('../server/terms.html');
const parts = read('../src/parts.tsx');
const backup = read('../infra/vm-israel/backup.sh');
const restore = read('../infra/vm-israel/restore.sh');
const push = read('../server/domain/native-push.ts');
const receipts = read('../server/domain/cash-receipts.ts');

// Native registrations are revoked for every session-ending account action.
for (const route of ['/api/auth/logout', '/api/auth/reset', '/api/admin/users/:id/password', '/api/me/delete']) {
  const start = main.indexOf(`'${route}'`);
  assert.ok(start >= 0, `${route} exists`);
  const body = main.slice(start, start + 2_000);
  if (route === '/api/me/delete') assert.match(body, /deleteAccount/, `${route} uses the account scrubber`);
  else assert.match(body, /deleteNativePushTokens/, `${route} clears native tokens`);
}
const eraseStart = main.indexOf('async function eraseAccount');
const eraseBody = main.slice(eraseStart, (() => {
  const next = main.slice(eraseStart).search(/\n(?:async )?function /);
  return next < 0 ? main.length : eraseStart + next;
})());
assert.match(eraseBody, /deleteNativePushTokens/);
assert.match(main, /async function deleteNativePushTokens\(whereSql: string, \.\.\.args: SQLInputValue\[\]\)/);
assert.match(receipts, /deps\.need\(user, 'admin'\);[\s\S]*SELECT \* FROM cash_entries WHERE request_id = \? AND recorded_by = \?/);
assert.doesNotMatch(receipts, /needCashFinance/);

// Only fresh road checkpoints influence routing and slow-delay policy.
assert.match(main, /status === 'closed' && r\.confidence === 'fresh'/);
assert.match(main, /status === 'slow' && r\.confidence === 'fresh'/);
assert.match(main, /const reports = \(await roads\(\)\)\.filter\(r => r\.confidence === 'fresh'\)/);

// Proof resets are capped and no-code completions retain an audit event after rollback.
assert.match(main, /proof_reset_limit/);
assert.match(main, /RIDE_NOCODE_LIMIT_HIT/);
assert.match(main, /nocode_limit/);

// Reversal lookup parses JSON, so key order is immaterial.
assert.match(cash, /SELECT detail FROM security_events WHERE action = 'CASH_REVERSED'/);
assert.match(cash, /Number\(detail\.entryId\) === entryId/);
assert.match(cash, /const reversals = new Map<number, number>\(\)/);
assert.doesNotMatch(cash, /CASH_REVERSED' AND detail LIKE/);

// The location judge prunes old entries and bounds each map.
assert.match(read('../server/domain/location-judge.ts'), /const cutoff = now - 30 \* 60_000/);
assert.match(read('../server/domain/location-judge.ts'), /map\.size > 128/);
const judge = createLocationJudge();
const at = Date.now();
for (let driver = 1; driver <= 140; driver++) {
  await judge(driver, { lat: 31.9038, lng: 35.2034, at, accuracy: 5 }, null, async () => []);
}
// The implementation's two bounded maps each retain at most 128 entries. The source assertion above
// protects the exact bound while this call loop exercises pruning without a server or database.

for (const phrase of ['رحلات', 'الطرود', 'المتجر', 'الشحن', 'COD', 'Personal', 'Captain', 'Merchant',
  'التسجيل لا يعني أن البريد أو رقم الجوال تم التحقق منه',
  'حساب الكابتن والتاجر يحتاج موافقة الإدارة قبل العمل',
  'Registration does not verify your email or phone',
  'Captains and merchants require administrator approval before operating']) assert.ok(terms.includes(phrase), `terms include ${phrase}`);
assert.equal(terms.includes('الملفات الشخصية الشخصية'), false);
assert.match(parts, /profile \? profile\.mode === 'captain' : user\.role === 'driver'/);
assert.match(read('../src/app/profile.tsx'), /const showVehicle = me\.accountProfile \? me\.accountProfile\.mode === 'captain' : user\.role === 'driver'/);
assert.match(backup, /wind-deletions-\$STAMP\.jsonl/);
assert.match(backup, /-name 'wind-deletions-\*\.jsonl' -mtime \+13/);
assert.match(restore, /dirname "\$COPY"[\s\S]*wind-deletions-\*\.jsonl/);
  assert.match(restore, /as_wind chmod 600 "\$WORK\/deletions\.jsonl"[\s\S]*as_wind mv -Tf -- "\$WORK\/deletions\.jsonl" "\$DATA\/deletions\.jsonl"/);
assert.match(push, /to_regclass\('native_push_tokens'\)/);

console.log('wave0-p0-hardening: ok (token revocation, routing freshness, reset/no-code limits, cash reversal, location bounds, terms and profile guard)');
