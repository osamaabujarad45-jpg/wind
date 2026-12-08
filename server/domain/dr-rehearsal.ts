import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';

export type DrRehearsalResult = {
  scope: 'isolated_copy_rehearsal';
  elapsedMs: number;
  maxRecoveryMs: number;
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
  recoveryPointAt: number | null;
  stopGo: 'GO' | 'NO_GO';
  reasons: string[];
};

const coreTables = ['users', 'orders', 'cash_entries', 'security_events'] as const;
const DEFAULT_MAX_RECOVERY_MS = 60_000;

const numberValue = (value: unknown) => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

export function runSqliteDrRehearsal(sourceDbPath: string, { maxRecoveryMs = DEFAULT_MAX_RECOVERY_MS }: { maxRecoveryMs?: number } = {}): DrRehearsalResult {
  const started = performance.now();
  const reasons: string[] = [];
  let db: DatabaseSync | undefined;
  let tempDir: string | undefined;
  let integrityOk = false;
  let foreignKeyViolations = 0;
  let missingCoreTables: string[] = [...coreTables];
  let users = 0, orders = 0, activeOrders = 0, completedOrders = 0, cashEntries = 0;
  let totalOrderPriceIls = 0, totalCashEntriesCents = 0;
  let negativePriceOrders = 0, orphanCustomerOrders = 0, orphanDriverOrders = 0, orphanCashEntries = 0;
  let recoveryPointAt: number | null = null;
  try {
    if (!existsSync(sourceDbPath)) {
      reasons.push('source_database_missing');
    } else {
      tempDir = mkdtempSync(join(tmpdir(), 'wind-dr-rehearsal-'));
      const target = join(tempDir, basename(sourceDbPath));
      copyFileSync(sourceDbPath, target);
      for (const suffix of ['-wal', '-shm']) if (existsSync(`${sourceDbPath}${suffix}`)) copyFileSync(`${sourceDbPath}${suffix}`, `${target}${suffix}`);
      try {
        // Open the isolated disposable copy read-write so SQLite replays any copied WAL journal during restore verification.
        db = new DatabaseSync(target);
        db.exec('PRAGMA foreign_keys = ON');
        const integrity = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined;
        integrityOk = String(integrity?.integrity_check ?? Object.values(integrity ?? {})[0] ?? '') === 'ok';
        if (!integrityOk) reasons.push('integrity_check_failed');
        foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all().length;
        if (foreignKeyViolations) reasons.push('foreign_key_violation');
        const tables = new Set((db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as Record<string, unknown>[]).map(row => String(row.name)));
        missingCoreTables = coreTables.filter(table => !tables.has(table));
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
          if (negativePriceOrders) reasons.push('negative_order_price');
          if (orphanCustomerOrders) reasons.push('orphan_order_customer');
          if (orphanDriverOrders) reasons.push('orphan_order_driver');
          if (orphanCashEntries) reasons.push('orphan_cash_driver');
          const points = [
            (db.prepare('SELECT MAX(COALESCE(updated_at, created_at)) AS point FROM orders').get() as Record<string, unknown>).point,
            (db.prepare('SELECT MAX(created_at) AS point FROM cash_entries').get() as Record<string, unknown>).point,
            (db.prepare('SELECT MAX(created_at) AS point FROM security_events').get() as Record<string, unknown>).point,
          ].filter(value => value !== null && value !== undefined).map(value => Number(value)).filter(value => Number.isFinite(value) && value > 0);
          recoveryPointAt = points.length ? Math.max(...points) : null;
        }
      } catch (error) {
        reasons.push(`open_or_verify_failed:${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } catch (error) {
    reasons.push(`copy_failed:${error instanceof Error ? error.message : String(error)}`);
  } finally {
    try { db?.close(); } catch { /* the source remains untouched even if a disposable copy is damaged */ }
    try { if (tempDir) rmSync(tempDir, { recursive: true, force: true }); } catch { /* cleanup is best effort */ }
  }
  const elapsedMs = Math.max(0, Math.round(performance.now() - started));
  if (elapsedMs > maxRecoveryMs) reasons.push('recovery_time_exceeded');
  return {
    scope: 'isolated_copy_rehearsal', elapsedMs, maxRecoveryMs, integrityOk, foreignKeyViolations, missingCoreTables,
    users, orders, activeOrders, completedOrders, cashEntries, totalOrderPriceIls, totalCashEntriesCents,
    negativePriceOrders, orphanCustomerOrders, orphanDriverOrders, orphanCashEntries, recoveryPointAt,
    stopGo: reasons.length ? 'NO_GO' : 'GO', reasons,
  };
}
