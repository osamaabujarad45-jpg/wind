// Phases 31-32: Owner Console CM1 Unit-Economics P&L & Daily Treasury Closeout + Formula-Safe CSV Export.
// Uses integer-agorot BigInt sums (money.ts), single read snapshot, zero PII, and finance/platform_admin RBAC.
import { randomUUID } from 'node:crypto';
import type { Persistence } from '../db/persistence.ts';
import { sumMinor } from './money.ts';
import { needStaff, staffActor } from './ops.ts';

type Fail = (status: number, message: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; query: URLSearchParams };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;

const DAY_MS = 86_400_000;
const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 366;
const HEBRON_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron', year: 'numeric', month: '2-digit', day: '2-digit' });

function toAgorot(value: unknown): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) throw new RangeError('Invalid monetary amount');
  const minor = Math.round(num * 100);
  if (!Number.isSafeInteger(minor)) throw new RangeError('Monetary amount exceeds safe integer range');
  return minor;
}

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
    const [completedOrders, statusCounts, cashRows] = await Promise.all([
      db.all(
        `SELECT id, service, price, commission, discount, COALESCE(completed_at, updated_at) AS settled_at
         FROM orders
         WHERE status = 'completed'
           AND COALESCE(completed_at, updated_at) >= ?
           AND COALESCE(completed_at, updated_at) < ?
         ORDER BY settled_at ASC, id ASC`,
        window.fromMs, window.toMs,
      ),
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

    // A shop order's price is only its delivery fee: the goods, the service fee and the shop's commission are ledger rows.
    const shopRows = completedOrders.some(row => row.service === 'shop') ? await db.all(
      `SELECT l.order_id,
         SUM(CASE WHEN (l.book = 'merchant' AND l.kind = 'goods') OR (l.book = 'wind' AND l.kind = 'service_fee') THEN l.amount_agorot ELSE 0 END) AS gmv,
         SUM(CASE WHEN l.book = 'wind' AND l.kind IN ('commission', 'service_fee') THEN l.amount_agorot ELSE 0 END) AS income
       FROM shop_ledger l JOIN orders o ON o.id = l.order_id
       WHERE o.status = 'completed' AND COALESCE(o.completed_at, o.updated_at) >= ? AND COALESCE(o.completed_at, o.updated_at) < ?
       GROUP BY l.order_id`, window.fromMs, window.toMs) : [];
    const shopMoney = new Map(shopRows.map(row => [Number(row.order_id), { gmv: Number(row.gmv), income: Number(row.income) }]));

    let gmvMinor = 0;
    let commissionMinor = 0;
    let promoBurnMinor = 0;
    const serviceBuckets = new Map<string, { count: number; gmv: number; comm: number; promo: number }>();
    const dailyBuckets = new Map<string, { dateHebron: string; service: string; count: number; gmv: number; comm: number; promo: number }>();

    for (const row of completedOrders) {
      const svc = String(row.service ?? 'parcel');
      const shop = shopMoney.get(Number(row.id));
      const gmv = sumMinor(toAgorot(row.price), shop?.gmv ?? 0);
      const comm = sumMinor(toAgorot(row.commission), shop?.income ?? 0);
      const promo = toAgorot(row.discount);
      gmvMinor = sumMinor(gmvMinor, gmv);
      commissionMinor = sumMinor(commissionMinor, comm);
      promoBurnMinor = sumMinor(promoBurnMinor, promo);

      let sb = serviceBuckets.get(svc);
      if (!sb) { sb = { count: 0, gmv: 0, comm: 0, promo: 0 }; serviceBuckets.set(svc, sb); }
      sb.count++;
      sb.gmv = sumMinor(sb.gmv, gmv);
      sb.comm = sumMinor(sb.comm, comm);
      sb.promo = sumMinor(sb.promo, promo);

      const dateHebron = HEBRON_DATE.format(new Date(Number(row.settled_at ?? window.fromMs)));
      const dKey = `${dateHebron}|${svc}`;
      let dbucket = dailyBuckets.get(dKey);
      if (!dbucket) { dbucket = { dateHebron, service: svc, count: 0, gmv: 0, comm: 0, promo: 0 }; dailyBuckets.set(dKey, dbucket); }
      dbucket.count++;
      dbucket.gmv = sumMinor(dbucket.gmv, gmv);
      dbucket.comm = sumMinor(dbucket.comm, comm);
      dbucket.promo = sumMinor(dbucket.promo, promo);
    }

    const cm1NetMinor = sumMinor(commissionMinor, -promoBurnMinor);
    const cm1MarginBps = gmvMinor > 0 ? Math.round((cm1NetMinor * 10_000) / gmvMinor) : null;

    const byService: Record<string, ServiceUnitEconomics> = {};
    for (const [svc, b] of [...serviceBuckets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      byService[svc] = {
        completedCount: b.count,
        gmvMinor: b.gmv,
        commissionMinor: b.comm,
        promoBurnMinor: b.promo,
        cm1NetMinor: sumMinor(b.comm, -b.promo),
      };
    }

    const daily: TreasuryDailyRow[] = [...dailyBuckets.values()]
      .sort((a, b) => a.dateHebron.localeCompare(b.dateHebron) || a.service.localeCompare(b.service))
      .map(b => ({
        dateHebron: b.dateHebron,
        service: b.service,
        completedOrders: b.count,
        gmvMinor: b.gmv,
        commissionMinor: b.comm,
        promoBurnMinor: b.promo,
        cm1NetMinor: sumMinor(b.comm, -b.promo),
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
        currency: 'ILS',
        window,
        generatedAt: now,
        completedCount: completedOrders.length,
        cancelledCount,
        returnedCount,
        gmvMinor,
        commissionMinor,
        promoBurnMinor,
        cm1NetMinor,
        cm1MarginBps,
        confirmedRemittancesMinor,
        pendingRemittancesMinor,
        adjustmentsMinor,
        byService,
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
}
