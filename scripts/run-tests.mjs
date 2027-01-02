// Keep the original suite order; every child failure stops the integration gate.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';

const suites = [
  "shop-options-w7.test.mjs",
  "shop-editor-ordering.test.mjs",
  "shop-admin-pending-reachability.test.mjs",
  "shop-money-command.test.mjs",
  "shop-consent-batch-w7.test.mjs",
  "restriction-geometry.test.mjs",
  "journey-contracts.test.mjs",
  "use-once.test.mjs",
  "runtime-config.test.mjs",
  "native-runtime.test.mjs",
  "large-text.test.mjs",
  "design-budget.test.mjs",
  "web-speed-budget.test.mjs",
  "web-preload.test.mjs",
  "confirmation-layout.test.mjs",
  "remake-geometry.test.mjs",
  "run-report.test.mjs",
  "parcel-acceptance.test.mjs",
  "type-face.test.mjs",
  "design-theme.test.mjs",
  "design-rtl-motion.test.mjs",
  "map-ground-parity.test.mjs",
  "map-assets.test.mjs",
  "map-protocol.test.mjs",
  "map-release.test.mjs",
  "wave3a-map-platform.test.mjs",
  "deferred-map-components.test.mjs",
  "scenario-wire-budget.test.mjs",
  "design-tokens.test.mjs",
  "brand-mark.test.mjs",
  "theme-context.test.mjs",
  "support-inbox.test.mjs",
  "support-lost-item.test.mjs",
  "driver-command.test.mjs",
  "protected-recovery.test.mjs",
  "form-draft.test.mjs",
  "error-text.test.mjs",
  "deadline-recovery.test.mjs",
  "driver-location-diagnostics.test.mjs",
  "captain-earnings-layout.test.mjs",
  "captain-declined-ui.test.mjs",
  "captain-night-slice3.test.mjs",
  "driver-multi-recipient.test.mjs",
  "recovery-storage.test.mjs",
  "offline-snapshot.test.mjs",
  "offline-profile-cold-restore.test.mjs",
  "offline-view.test.mjs",
  "wire-contracts.test.mjs",
  "map-policy.test.mjs",
  "map-accessibility.test.mjs",
  "client-diagnostics.test.mjs",
  "driver-recovery-api.test.mjs",
  "model.test.mjs",
  "shared-location.test.mjs",
  "short-code-localities.test.mjs",
  "place-link.test.mjs",
  "presentation.test.mjs",
  "driver-presence-card.test.mjs",
  "second-tick.test.mjs",
  "personal-home.test.mjs",
  "personal-orders-polish.check.mjs",
  "account-profiles.test.mjs",
  "persistence-cleanup.test.mjs",
  "profile-switching.test.mjs",
  "profiles-focus-refresh.test.mjs",
  "profile-dock.test.mjs",
  "driver-presence.test.mjs",
  "driver-presence-runtime.test.mjs",
  "api-client.test.mjs",
  "api-focus.test.mjs",
  "live-order-sync.test.mjs",
  "location-judge.test.mjs",
  "location-silence.test.mjs",
  "road-approach.test.mjs",
  "google-maps-loader.test.mjs",
  "api.test.mjs",
  "server-hardening-w2.test.mjs",
  "pilot-scale-w4.test.mjs",
  "sw-push-parity.test.mjs",
  "ui-hardening-w2.test.mjs",
  "ui-scale-ux-w4.test.mjs",
  "privacy-location.test.mjs",
  "policy-version.test.mjs",
  "service-availability.test.mjs",
  "admin-settings.test.mjs",
  "admin-review.test.mjs",
  "admin-audit.test.mjs",
  "admin-stats-daily.test.mjs",
  "admin-recovery-ui.test.mjs",
  "client-address.test.mjs",
  "unblock-custody.test.mjs",
  "deployment.test.mjs",
  "deployment-probe.test.mjs",
  "registration.test.mjs",
  "entra.test.mjs",
  "entra-result.test.mjs",
  "account-delete-ui.test.mjs",
  "account-erasure-sqlite.test.mjs",
  "session-idle.test.mjs",
  "session-recovery.test.mjs",
  "phone-acs.test.mjs",
  "entra-exchange.test.mjs",
  "vehicle-migration.test.mjs",
  "job-alert-migration.test.mjs",
  "exceptions.test.mjs",
  "pickup.test.mjs",
  "custody.test.mjs",
  "partner-reconciliation.test.mjs",
  "parcel-pickup-far.test.mjs",
  "parcel-lifecycle-gate.test.mjs",
  "courier-block.test.mjs",
  "cash.test.mjs",
  "receipt-payment.test.mjs",
  "cash-lines.test.mjs",
  "cash-statement.test.mjs",
  "admin-cash-command.test.mjs",
  "serial-lock.test.mjs",
  "admin-assign.test.mjs",
  "share.test.mjs",
  "map.test.mjs",
  "shutdown-keepalive.test.mjs",
  "sign-in-limits.test.mjs",
  "map-cache.test.mjs",
  "map-security.test.mjs",
  "route.test.mjs",
  "routing-policy.test.mjs",
  "route-quality.test.mjs",
  "pilot-metrics.test.mjs",
  "route-corpus-calibration.test.mjs",
  "safety.test.mjs",
  "owner-alerts.test.mjs",
  "weak-network.test.mjs",
  "open-search.test.mjs",
  "owner-corrections.test.mjs",
  "order-announcements.test.mjs",
  "places.test.mjs",
  "saved-places-edit.test.mjs",
  "schedule.test.mjs",
  "cancel-race.test.mjs",
  "roads.test.mjs",
  "roads-utils.test.mjs",
  "road-consensus.test.mjs",
  "home-places-cache.test.mjs",
  "messages-only.test.mjs",
  "chat.test.mjs",
  "chat-outbox.test.mjs",
  "legacy-restore.test.mjs",
  "promo.test.mjs",
  "referral.test.mjs",
  "credit.test.mjs",
  "push.test.mjs",
  "push-server.test.mjs",
  "push-unaccepted.test.mjs",
  "scheduled-unaccepted.test.mjs",
  "offers.test.mjs",
  "requeue-price-ceiling.test.mjs",
  "pooling.test.mjs",
  "restaurant-migration.test.mjs",
  "review-fixes.test.mjs",
  "parcels.test.mjs",
  "order-history-serialization.test.mjs",
  "booking-auth.test.mjs",
  "booking-gps-gesture.test.mjs",
  "booking-submit-guards.test.mjs",
  "booking-submit.test.mjs",
  "booking-confirm-reentry.test.mjs",
  "booking-session-actions.test.mjs",
  "booking-retry-receipt.test.mjs",
  "parcel-priority.test.mjs",
  "parcel-piece-count.test.mjs",
  "parcel-piece-count-ui.test.mjs",
  "recent-recipients.test.mjs",
  "ride-for-someone.test.mjs",
  "booking-recovery-actions.test.mjs",
  "booking-schedule-restore.test.mjs",
  "booking-freight-fields.test.mjs",
  "booking-controls.test.mjs",
  "booking-map-sheet.test.mjs",
  "map-sheet-closed-web.test.mjs",
  "remake-route-compact.test.mjs",
  "home-tracking-slice2.test.mjs",
  "wave2-visual-craft.test.mjs",
  "booking-map-feedback.test.mjs",
  "driver-scope.test.mjs",
  "sqlite-review.test.mjs",
  "customer-rating.test.mjs",
  "driver-destination.test.mjs",
  "jobs-pagination.test.mjs",
  "subscription-migration.test.mjs",
  "schema-parity.test.mjs",
  "staff-authority-race.test.mjs",
  "change-destination.test.mjs",
  "pickup-change.test.mjs",
  "order-payment-method.test.mjs",
  "cash-ceiling.test.mjs",
  "shop-accept-deadline.test.mjs",
  "shop-endings.test.mjs",
  "shop-flow.test.mjs",
  "shop-w1a.test.mjs",
  "merchant-w1b.test.mjs",
  "merchant-w1b2.test.mjs",
  "merchant-application.test.mjs",
  "shop-media.test.mjs",
  "shop-recovery.test.mjs",
  "shop-rules.test.mjs",
  "shop-gate.test.mjs",
  "pilot50-3in1-flows.test.mjs",
  "receipt-actions.test.mjs",
  "recipient.test.mjs",
  "driver-signup-alert.test.mjs",
  "account-status.test.mjs",
  "email.test.mjs",
  "firebase-reset.test.mjs",
  "dependencies.test.mjs",
  "clean-typecheck.test.mjs",
  "background-location.test.mjs",
  "active-gps-client.test.mjs",
  "active-gps-native.test.mjs",
  "location-web-clock.test.mjs",
  "location-permission-timeout.test.mjs",
  "background-permission.test.mjs",
  "customer-location.test.mjs",
  "place-search.test.mjs",
  "place-index.test.mjs",
  "locality-preview-http.check.mjs",
  "place-recall.test.mjs",
  "place-contributions.test.mjs",
  "place-withdrawals.test.mjs",
  "place-detail.test.mjs",
  "admin-places-error.test.mjs",
  "nav-steps.test.mjs",
  "google-routing.test.mjs",
  "google-map-lifecycle.test.mjs",
  "google-map-web-framing.test.mjs",
  "url-decoder.test.mjs",
  "background-registration.test.mjs",
  "driver-foreground-gps.test.mjs",
  "phone-test.test.mjs",
  "phone-test-build.test.mjs",
  "phone-server-restart.test.mjs",
  "stable-view-mounting.test.mjs",
  "phone-evidence.test.mjs",
  "check-test-apk.test.mjs",
  "phone-test-state.test.mjs",
  "phone-ui.test.mjs",
  "f0-baseline.test.mjs",
  "contracts-money.test.mjs",
  "contracts.test.mjs",
  "admin-push-suppressed.test.mjs",
  "post-review-ui-regressions.test.mjs",
  "merchant-design-polish.test.mjs",
  "admin-dashboard-map-polish.test.mjs",
  "order-support-takeover.test.mjs",
  "authz-matrix.test.mjs",
  "route-inventory.test.mjs",
  "cross-process-claims.test.mjs",
  "dependency-security.test.mjs",
  "audit-gate.test.mjs",
  "plist-override.test.mjs",
  "runtime-dependencies.test.mjs",
  "phone-provider.mjs",
  "native-push-sqlite.mjs",
  "native-push-channel-set.test.mjs",
  "native-push-channels.test.mjs",
  "native-push-channel-list.test.mjs",
  "native-push-session.test.mjs",
  "native-push-navigation.test.mjs",
  "install-locale.test.mjs",
  "release-watch.test.mjs",
  "perf-and-ios-pwa.test.mjs",
  "onboarding-guides.test.mjs",
  "android-map-touch.test.mjs",
  "map-host-3d.test.mjs",
  "locale-format.test.mjs",
  "shop-checkout-retry.test.mjs",
  "shop-catalogue-reconciliation.test.mjs",
  "backup.test.mjs",
  "deploy-script.test.mjs",
  "installed-clients.test.mjs",
  "israel-scripts.test.mjs",
  "dispatch-ranking.test.mjs",
  "dispatch-sqlite.mjs",
  "ride-lifecycle-sqlite.mjs",
  "backend-parity-be11-be12.test.mjs",
  "resource-scope-sqlite.mjs",
  "sqlite-quotes.test.mjs",
  "ledger-sqlite.mjs",
  "payments-sqlite.mjs",
  "activation-gates.mjs",
  "database-logging.test.mjs",
  "azure-infra.test.mjs",
  "ops-sqlite.mjs",
  "pilot50-logic-fixes.test.mjs",
  "merchant-universal-ux.test.mjs",
  "merchant-offline-freshness.test.mjs",
  "ride-pricing.test.mjs",
  "checkpoint-route-quote.test.mjs",
  "shop-pricing.test.mjs",
  "pricing-areas.test.mjs",
  "flow-views.test.mjs",
  "captain-review.test.mjs",
  "captain-signup.test.mjs",
  "order-recovery-banner.test.mjs",
  "customer-cancel-recovery.test.mjs",
  "pricing-areas-v2-input.test.mjs",
  "trip-search-race.test.mjs",
  "telemetry-dr-rehearsal.test.mjs",
  "rea-harness.test.mjs",
  "order-recipient-return.test.mjs",
  "solid-ground-regressions.test.mjs",
  "market-pack.test.mjs",
  "payment-rails.test.mjs",
  "digital-settlement-ui.test.mjs",
  "wallet-contract.test.mjs",
  "wallet-screen.test.mjs",
  "map-cancel-ui-qa.test.mjs",
  "parcel-scope-gate.test.mjs",
  "sqlite-driver-docs.test.mjs",
  "papers-expire-midshift.test.mjs",
  "captain-papers.test.mjs",
  "sqlite-push-outbox.test.mjs",
  "security-privacy-p0f.test.mjs",
  "wave0-p0-hardening.test.mjs",
  "ops-intake-reconcile-p0e.test.mjs",
  "shift-reconcile-day.test.mjs",
  "ux-hardening-p1dh.test.mjs",
  "map-place-hygiene-p1.test.mjs",
  "zero-pii-telemetry.test.mjs",
  "money-captain-p1.test.mjs",
  "ops-a11y-bicep-p1.test.mjs",
  "place-normalize-soak-w3.test.mjs",
  "receipt-w3.test.mjs",
  "treasury-cm1-w3.test.mjs",
  "merchant-day.test.mjs",
  "pair-blocks.test.mjs",
  "order-privacy.test.mjs",
  "corridor-reliability-w4.test.mjs",
  "shop-variants-batch-w5.test.mjs",
  "geo-sheet-w5.test.mjs",
  "corridor-outbox-ui-w7.test.mjs",
  "postcode.test.mjs",
  "place-search-merge.test.mjs",
  "postcode-line.test.mjs",
  "aerial.test.mjs",
  "driver-presence-stop-race.test.mjs",
  "run-tests-observability.test.mjs",
  "shop-reorder-choice.test.mjs",
  "profile-receipt-interaction.test.mjs",
  "drill-owner.test.mjs",
  "destination-change-draft.test.mjs",
  "captain-active-poll.test.mjs"
];
// Exempt with the reason it cannot run here. A new .test.mjs or .check.mjs must be listed above or
// exempted here; the guard below fails the gate if one is silently orphaned.
const exempt = new Map([
  ['db-persistence.test.mjs', 'needs live PostgreSQL (WIND_TEST_DATABASE_URL); npm run test:persistence'],
  ['db-api.test.mjs', 'needs live PostgreSQL (WIND_TEST_DATABASE_URL); npm run test:persistence'],
  ['pg-review-hardening.mjs', 'needs live PostgreSQL (WIND_TEST_DATABASE_URL); npm run test:persistence'],
  ['pg-wave4-v64.test.mjs', 'needs live PostgreSQL (WIND_TEST_DATABASE_URL); npm run test:persistence'],
]);
// Include standalone checks so they cannot silently fall out of the default run.
// This is what silently skipped four real suites (REVIEW-2026-10-29, P1 #4).
const onDisk = readdirSync(new URL('../tests/', import.meta.url)).filter(f => f.endsWith('.test.mjs') || f.endsWith('.check.mjs'));
const orphaned = onDisk.filter(f => !suites.includes(f) && !exempt.has(f));
if (orphaned.length) throw new Error('Test files are not selected and not exempt: ' + orphaned.join(', '));
// A repeat would run one suite twice and inflate the gate count.
const repeated = suites.filter((name, index) => suites.indexOf(name) !== index);
if (repeated.length) throw new Error('Suites registered twice: ' + [...new Set(repeated)].join(', '));

const option = name => {
  const inline = process.argv.find(value => value.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const filter = option('filter');
// --shard=1/2 runs every second suite, so two workspaces share the gate; --keep-going lists every failure in one run. Both still fail.
const [shard, shards] = (option('shard') ?? '1/1').split('/').map(Number);
if (!(shard >= 1 && shard <= shards)) throw new Error('--shard is <part>/<parts>');
const keepGoing = process.argv.includes('--keep-going');
const rawTimeout = option('timeout-ms') ?? process.env.WIND_SUITE_TIMEOUT_MS;
let timeoutMs = 120_000;
if (rawTimeout !== undefined) {
  const trimmed = rawTimeout.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error('--timeout-ms (or WIND_SUITE_TIMEOUT_MS) must be a finite integer >= 0 (0 disables timeout)');
  }
  timeoutMs = Number(trimmed);
  if (!Number.isSafeInteger(timeoutMs)) {
    throw new Error('--timeout-ms (or WIND_SUITE_TIMEOUT_MS) must be a finite integer >= 0 (0 disables timeout)');
  }
}
const selected = suites.filter(name => !filter || name.includes(filter)).filter((_, index) => index % shards === shard - 1);
if (!selected.length) throw new Error('No tests match the requested filter');
if (process.argv.includes('--list')) {
  process.stdout.write(selected.join('\n') + '\n');
  process.exit(0);
}

const timingsPath = option('timings') ?? process.env.WIND_TEST_TIMINGS_FILE;
const startedAt = Date.now();
const timings = [];
let timingsWriteFailed = false;
const writeTimings = () => {
  if (!timingsPath) return;
  try {
    mkdirSync(dirname(timingsPath), { recursive: true });
    writeFileSync(timingsPath, JSON.stringify({
      suites: timings,
      selected: selected.length,
      failed: timings.filter(entry => entry.status === 'failed').length,
      durationMs: Date.now() - startedAt,
    }, null, 2) + '\n');
  } catch (error) {
    timingsWriteFailed = true;
    console.error(`TIMINGS WRITE FAILED: ${error instanceof Error ? error.message : String(error)}`);
  }
};
const failed = [];
for (const name of selected) {
  const suiteStartedAt = Date.now();
  const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning',
    fileURLToPath(new URL('../tests/' + name, import.meta.url))], { stdio: 'inherit', windowsHide: true,
      ...(timeoutMs > 0 && { timeout: timeoutMs }),
      env: { ...process.env, WIND_FIREBASE_API_KEY: '', WIND_FIREBASE_SERVICE_ACCOUNT: '' } });
  const durationMs = Date.now() - suiteStartedAt;
  if (result.error?.code === 'ETIMEDOUT') {
    timings.push({ name, status: 'failed', durationMs, error: 'ETIMEDOUT' });
    failed.push(name);
    console.error(`SUITE TIMED OUT: ${name} (${durationMs} ms, limit ${timeoutMs} ms, ETIMEDOUT)`);
    if (!keepGoing) {
      writeTimings();
      process.exit(1);
    }
    continue;
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    timings.push({ name, status: 'failed', durationMs });
    failed.push(name);
    console.error(`SUITE FAILED: ${name} (${durationMs} ms)`);
    if (!keepGoing) {
      writeTimings();
      process.exit(result.status ?? 1);
    }
  } else {
    timings.push({ name, status: 'passed', durationMs });
    console.log(`SUITE PASSED: ${name} (${durationMs} ms)`);
  }
}
writeTimings();
if (failed.length || timingsWriteFailed) {
  console.error(`Integration gate: ${failed.length} of ${selected.length} suites failed: ${failed.join(', ')}`);
  if (timingsWriteFailed) console.error('Integration gate: timing artifact could not be written');
  process.exit(1);
}
console.log('Integration gate: ' + selected.length + ' suites passed');
