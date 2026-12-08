import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { backup, DatabaseSync } from 'node:sqlite';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';

export const EXPECTED_SQLITE_SCHEMA_VERSION = 3;
export const REQUIRED_SQLITE_TABLES = [
  'users', 'sessions', 'orders', 'order_commands', 'order_actions', 'order_disputes',
  'cash_entries', 'security_events', 'settings', 'subscriptions', 'safety_incidents',
  'support_threads', 'quotes',
] as const;

export type DrRehearsalResult = {
  scope: 'isolated_copy_rehearsal';
  snapshotMethod: 'sqlite_online_backup';
  elapsedMs: number;
  maxRecoveryMs: number;
  schemaVersion: number | null;
  integrityOk: boolean;
  foreignKeyViolations: number;
  missingCoreTables: string[];
  users: number;
  orders: number;
  activeOrders: number;
  completedOrders: number;
  cashEntries: number;
  totalOrderPriceIls: number;
  totalCashEntriesCents: number;
  negativePriceOrders: number;
  orphanCustomerOrders: number;
  orphanDriverOrders: number;
  orphanCashEntries: number;
  orphanOrderActions: number;
  orphanOrderDisputes: number;
  orphanActiveCustody: number;
  recoveryPointAt: number | null;
  stopGo: 'GO' | 'NO_GO';
  reasons: string[];
};

const DEFAULT_MAX_RECOVERY_MS = 60_000;

const numberValue = (value: unknown) => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

/**
 * Timed, isolated SQLite disaster-recovery rehearsal using SQLite's online backup API (`node:sqlite` `backup()`).
 * Coordinates cleanly with live WAL or rollback-journal sources without mutating the source DB or copying raw sidecars.
 */
export async function runSqliteDrRehearsal(
  sourceDbPath: string,
  { maxRecoveryMs = DEFAULT_MAX_RECOVERY_MS, allowEmpty = false }: { maxRecoveryMs?: number; allowEmpty?: boolean } = {},
): Promise<DrRehearsalResult> {
  const started = performance.now();
  const reasons: string[] = [];
  let sourceDb: DatabaseSync | undefined;
  let db: DatabaseSync | undefined;
  let tempDir: string | undefined;
  let schemaVersion: number | null = null;
  let integrityOk = false;
  let foreignKeyViolations = 0;
  let missingCoreTables: string[] = [...REQUIRED_SQLITE_TABLES];
  let users = 0, orders = 0, activeOrders = 0, completedOrders = 0, cashEntries = 0;
  let totalOrderPriceIls = 0, totalCashEntriesCents = 0;
  let negativePriceOrders = 0, orphanCustomerOrders = 0, orphanDriverOrders = 0, orphanCashEntries = 0;
  let orphanOrderActions = 0, orphanOrderDisputes = 0, orphanActiveCustody = 0;
  let recoveryPointAt: number | null = null;

  const validTimeout = typeof maxRecoveryMs === 'number' && Number.isFinite(maxRecoveryMs) && maxRecoveryMs > 0;
  if (!validTimeout) reasons.push('invalid_max_recovery_ms');

  try {
    if (!existsSync(sourceDbPath)) {
      reasons.push('source_database_missing');
    } else if (validTimeout) {
      tempDir = mkdtempSync(join(tmpdir(), 'wind-dr-rehearsal-'));
      const target = join(tempDir, basename(sourceDbPath));
      try {
        // Online SQLite backup produces a single consistent point-in-time image (safe under live WAL/rollback writers).
        sourceDb = new DatabaseSync(sourceDbPath, { readOnly: true, timeout: 5000 });
        await backup(sourceDb, target);
        sourceDb.close();
        sourceDb = undefined;

        db = new DatabaseSync(target);
        db.exec('PRAGMA foreign_keys = ON');

        const versionRow = db.prepare('PRAGMA user_version').get() as Record<string, unknown> | undefined;
        const parsedVersion = Number(versionRow?.user_version);
        schemaVersion = Number.isInteger(parsedVersion) ? parsedVersion : null;
        if (schemaVersion !== EXPECTED_SQLITE_SCHEMA_VERSION) {
          reasons.push(`unexpected_schema_version:${schemaVersion ?? 'unknown'}`);
        }

        const integrityRows = db.prepare('PRAGMA integrity_check').all() as Record<string, unknown>[];
        integrityOk = integrityRows.length === 1
          && String(integrityRows[0]?.integrity_check ?? Object.values(integrityRows[0] ?? {})[0] ?? '') === 'ok';
        if (!integrityOk) reasons.push('integrity_check_failed');

        foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all().length;
        if (foreignKeyViolations) reasons.push('foreign_key_violation');

        const tables = new Set((db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as Record<string, unknown>[]).map(row => String(row.name)));
        missingCoreTables = REQUIRED_SQLITE_TABLES.filter(table => !tables.has(table));
        if (missingCoreTables.length) reasons.push(`missing_core_tables:${missingCoreTables.join(',')}`);

        if (!missingCoreTables.length) {
          users = numberValue((db.prepare('SELECT COUNT(*) AS count FROM users').get() as Record<string, unknown>).count);
          orders = numberValue((db.prepare('SELECT COUNT(*) AS count FROM orders').get() as Record<string, unknown>).count);
          activeOrders = numberValue((db.prepare("SELECT COUNT(*) AS count FROM orders WHERE status NOT IN ('completed','cancelled','returned')").get() as Record<string, unknown>).count);
          completedOrders = numberValue((db.prepare("SELECT COUNT(*) AS count FROM orders WHERE status = 'completed'").get() as Record<string, unknown>).count);
          cashEntries = numberValue((db.prepare('SELECT COUNT(*) AS count FROM cash_entries').get() as Record<string, unknown>).count);
          totalOrderPriceIls = numberValue((db.prepare('SELECT COALESCE(SUM(price), 0) AS total FROM orders').get() as Record<string, unknown>).total);
          totalCashEntriesCents = numberValue((db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS total FROM cash_entries').get() as Record<string, unknown>).total);
          negativePriceOrders = numberValue((db.prepare('SELECT COUNT(*) AS count FROM orders WHERE price < 0').get() as Record<string, unknown>).count);
          orphanCustomerOrders = numberValue((db.prepare('SELECT COUNT(*) AS count FROM orders o LEFT JOIN users u ON u.id = o.customer_id WHERE u.id IS NULL').get() as Record<string, unknown>).count);
          orphanDriverOrders = numberValue((db.prepare('SELECT COUNT(*) AS count FROM orders o LEFT JOIN users u ON u.id = o.driver_id WHERE o.driver_id IS NOT NULL AND u.id IS NULL').get() as Record<string, unknown>).count);
          orphanCashEntries = numberValue((db.prepare('SELECT COUNT(*) AS count FROM cash_entries c LEFT JOIN users u ON u.id = c.driver_id WHERE u.id IS NULL').get() as Record<string, unknown>).count);
          orphanOrderActions = numberValue((db.prepare('SELECT COUNT(*) AS count FROM order_actions a LEFT JOIN orders o ON o.id = a.order_id WHERE o.id IS NULL').get() as Record<string, unknown>).count);
          orphanOrderDisputes = numberValue((db.prepare('SELECT COUNT(*) AS count FROM order_disputes d LEFT JOIN orders o ON o.id = d.order_id WHERE o.id IS NULL').get() as Record<string, unknown>).count);
          orphanActiveCustody = numberValue((db.prepare("SELECT COUNT(*) AS count FROM orders WHERE status IN ('assigned','at_pickup','in_transit','on_hold','returning') AND driver_id IS NULL").get() as Record<string, unknown>).count);
          if (negativePriceOrders) reasons.push('negative_order_price');
          if (orphanCustomerOrders) reasons.push('orphan_order_customer');
          if (orphanDriverOrders) reasons.push('orphan_order_driver');
          if (orphanCashEntries) reasons.push('orphan_cash_driver');
          if (orphanOrderActions) reasons.push('orphan_order_action');
          if (orphanOrderDisputes) reasons.push('orphan_order_dispute');
          if (orphanActiveCustody) reasons.push('orphan_active_custody');

          const points = [
            (db.prepare('SELECT MAX(COALESCE(updated_at, created_at)) AS point FROM orders').get() as Record<string, unknown>).point,
            (db.prepare('SELECT MAX(created_at) AS point FROM cash_entries').get() as Record<string, unknown>).point,
            (db.prepare('SELECT MAX(created_at) AS point FROM security_events').get() as Record<string, unknown>).point,
          ].filter(value => value !== null && value !== undefined).map(value => Number(value)).filter(value => Number.isFinite(value) && value > 0);
          recoveryPointAt = points.length ? Math.max(...points) : null;
          if (recoveryPointAt === null && !allowEmpty) reasons.push('missing_recovery_point');
        }
      } catch (error) {
        reasons.push(`open_or_verify_failed:${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } catch (error) {
    reasons.push(`copy_failed:${error instanceof Error ? error.message : String(error)}`);
  } finally {
    try { sourceDb?.close(); } catch { /* source stays untouched */ }
    try { db?.close(); } catch { /* disposable copy cleanup */ }
    try { if (tempDir) rmSync(tempDir, { recursive: true, force: true }); } catch { /* cleanup is best effort */ }
  }
  const elapsedMs = Math.max(0, Math.round(performance.now() - started));
  if (validTimeout && elapsedMs > maxRecoveryMs) reasons.push('recovery_time_exceeded');
  return {
    scope: 'isolated_copy_rehearsal',
    snapshotMethod: 'sqlite_online_backup',
    elapsedMs,
    maxRecoveryMs: validTimeout ? maxRecoveryMs : DEFAULT_MAX_RECOVERY_MS,
    schemaVersion,
    integrityOk,
    foreignKeyViolations,
    missingCoreTables,
    users,
    orders,
    activeOrders,
    completedOrders,
    cashEntries,
    totalOrderPriceIls,
    totalCashEntriesCents,
    negativePriceOrders,
    orphanCustomerOrders,
    orphanDriverOrders,
    orphanCashEntries,
    orphanOrderActions,
    orphanOrderDisputes,
    orphanActiveCustody,
    recoveryPointAt,
    stopGo: reasons.length ? 'NO_GO' : 'GO',
    reasons,
  };
}
