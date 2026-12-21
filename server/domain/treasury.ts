// Phases 31-32: Owner Console CM1 Unit-Economics P&L & Daily Treasury Closeout + Formula-Safe CSV Export.
// Uses integer-agorot BigInt sums (money.ts), single read snapshot, zero PII, and finance/platform_admin RBAC.
import { randomUUID } from 'node:crypto';
import type { Persistence } from '../db/persistence.ts';
import { sumMinor } from './money.ts';
import { needStaff, staffActor } from './ops.ts';
import { aggregateOwnerLines, aggregateOwnerMoney, readOwnerMoneyRows } from './owner-money.ts';

type Fail = (status: number, message: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; query: URLSearchParams };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;

const DAY_MS = 86_400_000;
const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 366;
const HEBRON_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) and apply RFC-4180 CSV quoting. */
export function csvSafeCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) || /^\s+[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Format integer minor units (agorot) to fixed 2-decimal ILS string without float drift. */
export function formatMinorIls(minor: number): string {
  const neg = minor < 0;
  const abs = Math.abs(Math.trunc(minor));
  return `${neg ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export type ServiceUnitEconomics = {
  completedCount: number;
  gmvMinor: number;
  commissionMinor: number;
  promoBurnMinor: number;
  cm1NetMinor: number;
};

export type TreasurySummary = {
  currency: 'ILS';
  window: { fromMs: number; toMs: number };
  generatedAt: number;
  completedCount: number;
  cancelledCount: number;
  returnedCount: number;
  gmvMinor: number;
  commissionMinor: number;
  promoBurnMinor: number;
  cm1NetMinor: number;
  cm1MarginBps: number | null;
  confirmedRemittancesMinor: number;
  pendingRemittancesMinor: number;
  adjustmentsMinor: number;
  byService: Record<string, ServiceUnitEconomics>;
  finishedCount?: number;
};

export type TreasuryDailyRow = {
  dateHebron: string;
  service: string;
  completedOrders: number;
  gmvMinor: number;
  commissionMinor: number;
  promoBurnMinor: number;
  cm1NetMinor: number;
};

function parseWindow(query: URLSearchParams, fail: Fail, now = Date.now()): { fromMs: number; toMs: number } {
  const rawTo = query.get('to');
  const rawFrom = query.get('from');
  const toMs = rawTo !== null && rawTo !== '' ? Number(rawTo) : now;
  const fromMs = rawFrom !== null && rawFrom !== '' ? Number(rawFrom) : toMs - DEFAULT_WINDOW_DAYS * DAY_MS;
  if (!Number.isSafeInteger(fromMs) || !Number.isSafeInteger(toMs) || fromMs < 0 || fromMs >= toMs) {
    return fail(400, 'invalid_window');
  }
  if (toMs - fromMs > MAX_WINDOW_DAYS * DAY_MS) {
    return fail(400, 'invalid_window');
  }
  return { fromMs, toMs };
}

async function readSnapshot<T>(db: Persistence, work: () => Promise<T>): Promise<T> {
  if (db.inTransaction) return work();
  return db.transaction(async () => {
    if (db.backend === 'postgres') await db.run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return work();
  }, { commandId: randomUUID() });
}

export async function readTreasuryReport(
  db: Persistence,
  window: { fromMs: number; toMs: number },
  now = Date.now(),
): Promise<{ summary: TreasurySummary; daily: TreasuryDailyRow[] }> {
  return readSnapshot(db, async () => {
    const [ownerRows, statusCounts, cashRows] = await Promise.all([
      readOwnerMoneyRows(db, window),
      db.all(
        `SELECT status, COUNT(*) AS n
         FROM orders
         WHERE status IN ('cancelled', 'returned')
           AND updated_at >= ? AND updated_at < ?
         GROUP BY status`,
        window.fromMs, window.toMs,
      ),
      db.all(
        `SELECT kind, status, amount_cents
         FROM cash_entries
         WHERE created_at >= ? AND created_at < ?`,
        window.fromMs, window.toMs,
      ),
    ]);

    const aggregate = aggregateOwnerMoney(ownerRows);
    const gmvMinor = aggregate.valueMovedMinor;
    const commissionMinor = aggregate.incomeMinor;
    const promoBurnMinor = aggregate.promoBurnMinor;
    const cm1NetMinor = sumMinor(commissionMinor, -promoBurnMinor);
    const cm1MarginBps = gmvMinor > 0 ? Math.round((cm1NetMinor * 10_000) / gmvMinor) : null;
    const byService: Record<string, ServiceUnitEconomics> = {};
    for (const [svc, bucket] of [...aggregate.byService.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      byService[svc] = {
        completedCount: bucket.completedOrders,
        gmvMinor: bucket.valueMovedMinor,
        commissionMinor: bucket.incomeMinor,
        promoBurnMinor: bucket.promoBurnMinor,
        cm1NetMinor: sumMinor(bucket.incomeMinor, -bucket.promoBurnMinor),
      };
    }

    const dailyBuckets = new Map<string, { dateHebron: string; service: string; count: number; gmv: number; comm: number; promo: number }>();
    for (const row of ownerRows) {
      if (!row.completed && row.valueMovedMinor === 0 && row.incomeMinor === 0 && row.promoBurnMinor === 0) continue;
      const dateHebron = HEBRON_DATE.format(new Date(Number(row.settledAt || window.fromMs)));
      const key = `${dateHebron}|${row.service}`;
      const bucket = dailyBuckets.get(key) ?? { dateHebron, service: row.service, count: 0, gmv: 0, comm: 0, promo: 0 };
      if (row.completed) bucket.count++;
      bucket.gmv = sumMinor(bucket.gmv, row.valueMovedMinor);
      bucket.comm = sumMinor(bucket.comm, row.incomeMinor);
      bucket.promo = sumMinor(bucket.promo, row.promoBurnMinor);
      dailyBuckets.set(key, bucket);
    }
    const daily: TreasuryDailyRow[] = [...dailyBuckets.values()]
      .sort((a, b) => a.dateHebron.localeCompare(b.dateHebron) || a.service.localeCompare(b.service))
      .map(bucket => ({
        dateHebron: bucket.dateHebron,
        service: bucket.service,
        completedOrders: bucket.count,
        gmvMinor: bucket.gmv,
        commissionMinor: bucket.comm,
        promoBurnMinor: bucket.promo,
        cm1NetMinor: sumMinor(bucket.comm, -bucket.promo),
      }));

    let cancelledCount = 0;
    let returnedCount = 0;
    for (const row of statusCounts) {
      if (row.status === 'cancelled') cancelledCount = Number(row.n ?? 0);
      if (row.status === 'returned') returnedCount = Number(row.n ?? 0);
    }

    let confirmedRemittancesMinor = 0;
    let pendingRemittancesMinor = 0;
    let adjustmentsMinor = 0;
    for (const row of cashRows) {
      const amt = Number(row.amount_cents ?? 0);
      if (row.kind === 'remittance' && row.status === 'confirmed') confirmedRemittancesMinor = sumMinor(confirmedRemittancesMinor, amt);
      else if (row.kind === 'remittance' && row.status === 'pending') pendingRemittancesMinor = sumMinor(pendingRemittancesMinor, amt);
      else if (row.kind === 'adjustment' && row.status === 'confirmed') adjustmentsMinor = sumMinor(adjustmentsMinor, amt);
    }

    return {
      summary: {
        currency: 'ILS', window, generatedAt: now,
        completedCount: aggregate.completedOrders, finishedCount: aggregate.finishedOrders,
        cancelledCount, returnedCount, gmvMinor, commissionMinor, promoBurnMinor, cm1NetMinor, cm1MarginBps,
        confirmedRemittancesMinor, pendingRemittancesMinor, adjustmentsMinor, byService,
      },
      daily,
    };
  });
}

export function formatTreasuryCsv(daily: readonly TreasuryDailyRow[]): string {
  const header = ['date_hebron', 'service', 'completed_orders', 'gmv_ils', 'commission_ils', 'promo_burn_ils', 'cm1_net_ils'].join(',');
  const lines = daily.map(row => [
    csvSafeCell(row.dateHebron),
    csvSafeCell(row.service),
    csvSafeCell(row.completedOrders),
    csvSafeCell(formatMinorIls(row.gmvMinor)),
    csvSafeCell(formatMinorIls(row.commissionMinor)),
    csvSafeCell(formatMinorIls(row.promoBurnMinor)),
    csvSafeCell(formatMinorIls(row.cm1NetMinor)),
  ].join(','));
  return [header, ...lines].join('\n') + '\n';
}

export function formatOwnerMoneyCsv(lines: readonly ReturnType<typeof aggregateOwnerLines>[number][]): string {
  const header = ['line', 'finished_orders', 'value_moved_ils', 'wind_income_ils', 'promo_burn_ils'].join(',');
  const rows = lines.map(line => [
    csvSafeCell(line.line), csvSafeCell(line.finishedOrders), csvSafeCell(formatMinorIls(line.valueMovedMinor)),
    csvSafeCell(formatMinorIls(line.incomeMinor)), csvSafeCell(formatMinorIls(line.promoBurnMinor)),
  ].join(','));
  return [header, ...rows].join('\n') + '\n';
}

export type TreasuryRouteDeps = {
  db: Persistence;
  fail: Fail;
  need: (user: Actor, ...roles: string[]) => void;
};

export function registerTreasuryRoutes(route: Register, deps: TreasuryRouteDeps) {
  const { db, fail, need } = deps;

  const authorizeFinance = async (user: Actor) => {
    need(user, 'admin');
    const staff = await staffActor(db, user, false);
    needStaff(staff, fail, 'finance');
  };

  route('GET', '/api/admin/treasury/summary', async ({ user, query }) => {
    await authorizeFinance(user);
    const window = parseWindow(query, fail);
    const { summary } = await readTreasuryReport(db, window);
    return summary;
  });

  route('GET', '/api/admin/treasury/export', async ({ user, query }) => {
    await authorizeFinance(user);
    const window = parseWindow(query, fail);
    const { daily, summary } = await readTreasuryReport(db, window);
    const fromLabel = HEBRON_DATE.format(new Date(window.fromMs));
    const toLabel = HEBRON_DATE.format(new Date(window.toMs));
    return {
      filename: `wind-treasury-${fromLabel}-to-${toLabel}.csv`,
      contentType: 'text/csv; charset=utf-8',
      currency: summary.currency,
      rowCount: daily.length,
      summary,
      csv: formatTreasuryCsv(daily),
    };
  });

  route('GET', '/api/admin/owner-money', async ({ user, query }) => {
    await authorizeFinance(user);
    const rawDays = query.get('days') ?? '30';
    const days = Number(rawDays);
    if (![7, 30, 90].includes(days)) return fail(400, 'invalid_window');
    const toMs = Date.now();
    const window = { fromMs: toMs - days * DAY_MS, toMs };
    const rows = await readSnapshot(db, () => readOwnerMoneyRows(db, window));
    const aggregate = aggregateOwnerMoney(rows);
    return {
      currency: 'ILS', days, window,
      lines: aggregateOwnerLines(rows),
      total: { finishedOrders: aggregate.finishedOrders, valueMovedMinor: aggregate.valueMovedMinor, incomeMinor: aggregate.incomeMinor, promoBurnMinor: aggregate.promoBurnMinor },
    };
  });

  route('GET', '/api/admin/owner-money/export', async ({ user, query }) => {
    await authorizeFinance(user);
    const rawDays = query.get('days') ?? '30';
    const days = Number(rawDays);
    if (![7, 30, 90].includes(days)) return fail(400, 'invalid_window');
    const toMs = Date.now();
    const window = { fromMs: toMs - days * DAY_MS, toMs };
    const rows = await readSnapshot(db, () => readOwnerMoneyRows(db, window));
    const fromLabel = HEBRON_DATE.format(new Date(window.fromMs));
    const toLabel = HEBRON_DATE.format(new Date(window.toMs));
    return { filename: `wind-owner-money-${fromLabel}-to-${toLabel}.csv`, contentType: 'text/csv; charset=utf-8', csv: formatOwnerMoneyCsv(aggregateOwnerLines(rows)) };
  });
}
