// Uses the isolated database configured by WIND_TEST_DATABASE_URL (local launcher by default).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const tests = ['journey.mjs', 'db-persistence.test.mjs', 'persistence-cleanup.test.mjs', 'db-api.test.mjs', 'pg-review-hardening.mjs', 'pg-dialect.mjs', 'pg-memo.mjs',
  'pg-contracts.mjs', 'pickup-change.test.mjs', 'order-payment-method.test.mjs', 'pg-wave4-v64.test.mjs', 'pg-merchant-w1b.mjs', 'pg-import.mjs', 'pg-place-withdrawals.mjs', 'account-profiles.test.mjs', 'saved-places-edit.test.mjs', 'parcel-priority.mjs', 'parcel-piece-count.test.mjs', 'recent-recipients.test.mjs', 'ride-for-someone.test.mjs', 'wallet-contract.test.mjs', 'pg-migration-lock.mjs', 'pg-claims.mjs', 'pg-cash.mjs', 'pg-shop.mjs', 'pg-shop-variants.mjs', 'shop-media.test.mjs', 'pg-order-recipient.mjs', 'pg-scheduled-unaccepted.mjs', 'driver-multi-recipient.mjs', 'pg-offers.mjs', 'pg-jobs-pagination.mjs',
  'pg-customer-rating.mjs', 'pg-email.mjs', 'firebase-reset.test.mjs', 'pg-staff-roles.mjs', 'pg-support-inbox.mjs', 'pg-support-lost-item.mjs', 'pg-booking-races.mjs', 'database-logging.test.mjs',
  'cross-process-claims.test.mjs', 'runtime-dependencies.test.mjs',
  'commands.mjs', 'commands-sqlite.mjs', 'events.mjs', 'outbox.mjs',
  'coverage.mjs', 'capacity.mjs', 'eligibility.mjs', 'eligibility-legacy.mjs', 'eligibility-review.mjs', 'pg-live-commit.mjs',
  'phone-identity.mjs', 'phone-identity-limits.mjs', 'phone-identity-recovery.mjs', 'phone-identity-authority.mjs', 'phone-identity-deletion.mjs',
  'review-security-admission.mjs', 'review-security-lease.mjs', 'review-security-migration.mjs', 'presence-migration.mjs', 'presence.mjs', 'driver-presence-api.mjs', 'active-gps.mjs',
  'quotes.mjs', 'quotes-routing.mjs', 'native-push.mjs', 'pg-native-push-channel-set.mjs', 'realtime-auth.mjs',
  'dispatch-migration.mjs', 'dispatch.mjs', 'dispatch-races.mjs', 'pg-pooling.mjs', 'pg-cancel-race.mjs', 'ride-lifecycle.mjs', 'ride-lifecycle-races.mjs', 'resource-scope.mjs', 'private-objects.mjs', 'ledger.mjs', 'payments.mjs', 'ops.mjs'];
const filter = process.argv.find(value => value.startsWith('--filter='))?.slice('--filter='.length);
const selected = tests.filter(name => !filter || name.includes(filter));
if (!selected.length) throw new Error('No persistence tests match the filter');
const requestedTmp = process.env.WIND_TEST_TMPDIR?.trim();
const testTmp = requestedTmp || mkdtempSync(join(process.cwd(), '.wind-persistence-tmp-'));
mkdirSync(testTmp, { recursive: true });
const testEnv = { ...process.env, TMPDIR: testTmp, TMP: testTmp, TEMP: testTmp };
let failureStatus;
try {
  for (const test of selected) {
    const args = ['shop-media.test.mjs', 'firebase-reset.test.mjs', 'account-profiles.test.mjs', 'persistence-cleanup.test.mjs', 'saved-places-edit.test.mjs', 'recent-recipients.test.mjs', 'ride-for-someone.test.mjs', 'pickup-change.test.mjs', 'wallet-contract.test.mjs', 'order-payment-method.test.mjs'].includes(test) ? ['--postgres'] : [];
    const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning',
      fileURLToPath(new URL(`../tests/${test}`, import.meta.url)), ...args], { stdio: 'inherit', windowsHide: true, env: testEnv });
    if (result.error) throw result.error;
    if (result.status !== 0) { failureStatus = result.status ?? 1; break; }
  }
  if (!failureStatus && !filter) {
    const legacy = spawnSync(process.execPath, [fileURLToPath(new URL('./check-postgres-legacy.mjs', import.meta.url))],
      { stdio: 'inherit', windowsHide: true, env: testEnv });
    if (legacy.error) throw legacy.error;
    if (legacy.status !== 0) failureStatus = legacy.status ?? 1;
  }
} finally {
  if (!requestedTmp) rmSync(testTmp, { recursive: true, force: true });
}
if (failureStatus) process.exit(failureStatus);
