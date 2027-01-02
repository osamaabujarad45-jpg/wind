import { readFileSync } from 'node:fs';
import type { Persistence } from './persistence.ts';
import { migratePostgresAccountProfiles } from './account-profiles.ts';

export const MIGRATION_LOCK = 5703001;
export const POSTGRES_SCHEMA_VERSION = 78;
const firstMigration = 3, skippedMigration = 24;

/** Runtime probes inspect the migration ledger without creating or changing it. */
export async function postgresSchemaVersion(database: Persistence): Promise<number | null> {
  const row = await database.one(`SELECT MAX(version) AS version,
    COUNT(*) FILTER (WHERE version BETWEEN ? AND ? AND version <> ?) AS applied FROM schema_migrations`,
  firstMigration, POSTGRES_SCHEMA_VERSION, skippedMigration);
  const required = POSTGRES_SCHEMA_VERSION - firstMigration; // inclusive range, with the one skipped migration removed
  return row && row.version >= POSTGRES_SCHEMA_VERSION && row.applied === required ? row.version : null;
}
export const isolatedSchema = (schema: string) => {
  if (!/^(?:wp0[0-9]_[a-z0-9_]{1,48}|wp16_staging)$/.test(schema)) throw new Error('WP03/04 requires a named isolated test schema');
  return schema;
};

/** Explicit runner only; API startup never creates/upgrades a PostgreSQL schema. */
export async function initializePostgres(database: Persistence, schema: string) {
  isolatedSchema(schema);
  if (database.backend !== 'postgres') throw new Error('PostgreSQL migration requires PostgreSQL');
  await database.migrate(MIGRATION_LOCK, async () => {
    await database.run(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await database.run('CREATE EXTENSION IF NOT EXISTS postgis SCHEMA public');
    await database.run(`SET LOCAL search_path TO ${schema}, public`);
    await database.run('CREATE TABLE IF NOT EXISTS schema_migrations (version BIGINT PRIMARY KEY, applied_at BIGINT NOT NULL)');
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 3'))) {
      await database.run(readFileSync(new URL('./postgres-schema.sql', import.meta.url), 'utf8'));
      await database.run(readFileSync(new URL('./postgres-guards.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(3,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 4'))) {
      await database.run(readFileSync(new URL('./postgres-events.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(4,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 5'))) {
      await database.run(readFileSync(new URL('./postgres-eligibility.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(5,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 6'))) {
      await database.run(readFileSync(new URL('./postgres-phone.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(6,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 7'))) {
      await database.run(readFileSync(new URL('./postgres-eligibility-repairs.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(7,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 8'))) {
      await database.run(readFileSync(new URL('./postgres-review-security.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(8,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 9'))) {
      await database.run(readFileSync(new URL('./postgres-presence.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(9,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 10'))) {
      await database.run(readFileSync(new URL('./postgres-active-gps.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(10,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 11'))) {
      await database.run(readFileSync(new URL('./postgres-quotes.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(11,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 12'))) {
      await database.run(readFileSync(new URL('./postgres-native-push.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(12,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 13'))) {
      await database.run(readFileSync(new URL('./postgres-dispatch.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(13,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 14'))) {
      await database.run(readFileSync(new URL('./postgres-ride-lifecycle.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(14,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 15'))) {
      await database.run(readFileSync(new URL('./postgres-resource-scope.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(15,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 16'))) {
      await database.run(readFileSync(new URL('./postgres-ledger.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(16,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 17'))) {
      await database.run(readFileSync(new URL('./postgres-payments.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(17,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 18'))) {
      await database.run(readFileSync(new URL('./postgres-ops.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(18,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 19'))) {
      await database.run(readFileSync(new URL('./postgres-entra.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(19,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 20'))) {
      await database.run(readFileSync(new URL('./postgres-sessions.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(20,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 21'))) {
      await database.run(readFileSync(new URL('./postgres-audit.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(21,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 22'))) {
      await database.run(readFileSync(new URL('./postgres-subscriptions.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(22,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 23'))) {
      await database.run(readFileSync(new URL('./postgres-ops-repairs.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(23,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 25'))) {
      await database.run(readFileSync(new URL('./postgres-payments-repairs.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(25,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 26'))) {
      await database.run(readFileSync(new URL('./postgres-destinations.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(26,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 27'))) {
      await database.run(readFileSync(new URL('./postgres-sessions-repairs.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(27,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 28'))) {
      await database.run(readFileSync(new URL('./postgres-freight-crew.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(28,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 29'))) {
      await database.run(readFileSync(new URL('./postgres-boarding-metadata.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(29,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 30'))) {
      await database.run(readFileSync(new URL('./postgres-firebase-reset.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(30,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 31'))) {
      await database.run(readFileSync(new URL('./postgres-door-cash.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(31,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 32'))) {
      await database.run(readFileSync(new URL('./postgres-parcel-priority.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(32,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 33'))) {
      await database.run(readFileSync(new URL('./postgres-shop.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(33,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 34'))) {
      await database.run(readFileSync(new URL('./postgres-pickup-refusal.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(34,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 35'))) {
      await database.run(readFileSync(new URL('./postgres-saved-place-points.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(35,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 36'))) {
      await database.run(readFileSync(new URL('./postgres-quote-privacy.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(36,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 37'))) {
      await database.run('ALTER TABLE users ADD COLUMN ride_offer_seconds INTEGER NOT NULL DEFAULT 20 CHECK(ride_offer_seconds IN (20,30,40))');
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(37,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 38'))) {
      // RIDE-06/A11Y-08: the rider may add 2 minutes once to the waiting grace; a new assignment clears it.
      await database.run('ALTER TABLE ride_lifecycle ADD COLUMN IF NOT EXISTS grace_extended_at BIGINT');
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(38,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 39'))) {
      await database.run(readFileSync(new URL('./postgres-block-reviews.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(39,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 40'))) {
      await database.run(readFileSync(new URL('./postgres-captain-pay.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(40,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 41'))) {
      await database.run(readFileSync(new URL('./postgres-cash-resolution.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(41,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 42'))) {
      await database.run(readFileSync(new URL('./postgres-support.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(42,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 43'))) {
      await database.run(readFileSync(new URL('./postgres-shop-restaurants.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(43,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 44'))) {
      await database.run(readFileSync(new URL('./email-recovery.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(44,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 45'))) {
      await migratePostgresAccountProfiles(database);
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(45,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 46'))) {
      await database.run(`ALTER TABLE order_command_rejections
        DROP CONSTRAINT order_command_rejections_error_check,
        ADD CONSTRAINT order_command_rejections_error_check CHECK (error IN ('priority_cutoff','invalid_city','outside_area'))`);
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(46,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 47'))) {
      await database.run(readFileSync(new URL('./postgres-place-suggestions.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(47,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 48'))) {
      // WP12: a paused declared scope revision re-issues its active capacity certificate in the same transaction.
      await database.run(readFileSync(new URL('./postgres-scope-resync.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(48,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 49'))) {
      await database.run(readFileSync(new URL('./postgres-schema-parity.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(49,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 50'))) {
      await database.run("ALTER TABLE orders ADD COLUMN IF NOT EXISTS cash_payer TEXT CHECK (cash_payer IS NULL OR (cash_payer IN ('sender','recipient') AND service = 'parcel'))");
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(50,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 51'))) {
      await database.run("ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_code TEXT CHECK (pickup_code IS NULL OR service = 'parcel')");
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(51,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 52'))) {
      await database.run(readFileSync(new URL('./postgres-place-withdrawals.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(52,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 53'))) {
      await database.run(readFileSync(new URL('./postgres-pooling-guard.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(53,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 54'))) {
      await database.run(readFileSync(new URL('./postgres-offer-revision.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(54,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 55'))) {
      await database.run(readFileSync(new URL('./postgres-accepted-offer-revision.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(55,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 56'))) {
      await database.run('ALTER TABLE orders ADD COLUMN IF NOT EXISTS return_requested_at BIGINT');
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(56,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 57'))) {
      await database.run('ALTER TABLE orders ADD COLUMN IF NOT EXISTS resend_requested_at BIGINT');
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(57,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 58'))) {
      await database.run(readFileSync(new URL('./postgres-unaccepted-notice.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(58,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 59'))) {
      await database.run(readFileSync(new URL('./postgres-native-push-channels.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(59,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 60'))) {
      await database.run(readFileSync(new URL('./postgres-piece-count.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(60,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 61'))) {
      await database.run(readFileSync(new URL('./postgres-recent-recipients.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(61,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 62'))) {
      await database.run(readFileSync(new URL('./postgres-pickup-change.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(62,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 63'))) {
      await database.run(readFileSync(new URL('./postgres-payment-method.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(63,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 64'))) {
      await database.run(readFileSync(new URL('./postgres-wave4-tables.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(64,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 65'))) {
      await database.run(readFileSync(new URL('./postgres-shop-variants.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(65,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 66'))) {
      await database.run(readFileSync(new URL('./postgres-shop-media.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(66,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 67'))) {
      await database.run(readFileSync(new URL('./postgres-money-indexes.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(67,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 68'))) {
      await database.run(readFileSync(new URL('./postgres-profile-sessions.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(68,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 69'))) {
      await database.run(readFileSync(new URL('./postgres-shop-commission.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(69,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 70'))) {
      await database.run(readFileSync(new URL('./postgres-shop-minimum.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(70,?)', Date.now());
    }
    if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 71'))) {
      await database.run(readFileSync(new URL('./postgres-traffic-intel.sql', import.meta.url), 'utf8'));
      await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(71,?)', Date.now());
    }
    await migrateRecentFeatures(database);
    // Any row an import or an older build left without a revision gets one (cheap: only live offers are stored).
    await database.run('UPDATE order_offers SET revision = gen_random_uuid()::text WHERE revision IS NULL');
  });
}

async function migratePromoScope(database: Persistence) {
  if (await database.one('SELECT version FROM schema_migrations WHERE version = 76')) return;
  await database.run('ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS service_lines TEXT');
  await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(76,?)', Date.now());
}

async function migrateRecentFeatures(database: Persistence) {
  if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 72'))) {
    await database.run(readFileSync(new URL('./postgres-shop-item-description.sql', import.meta.url), 'utf8'));
    await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(72,?)', Date.now());
  }
  if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 73'))) {
    await database.run(readFileSync(new URL('./postgres-merchant-ops.sql', import.meta.url), 'utf8'));
    await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(73,?)', Date.now());
  }
  if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 74'))) {
    await database.run(readFileSync(new URL('./postgres-shop-money-refusals.sql', import.meta.url), 'utf8'));
    await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(74,?)', Date.now());
  }
  if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 75'))) {
    await database.run(readFileSync(new URL('./postgres-subscriptions-idempotency.sql', import.meta.url), 'utf8'));
    await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(75,?)', Date.now());
  }
  await migratePromoScope(database);
  if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 77'))) {
    await database.run(readFileSync(new URL('./postgres-merchant-payout.sql', import.meta.url), 'utf8'));
    await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(77,?)', Date.now());
  }
  if (!(await database.one('SELECT version FROM schema_migrations WHERE version = 78'))) {
    await database.run(readFileSync(new URL('./postgres-shop-refund-settlement.sql', import.meta.url), 'utf8'));
    await database.run('INSERT INTO schema_migrations(version,applied_at) VALUES(78,?)', Date.now());
  }
}

