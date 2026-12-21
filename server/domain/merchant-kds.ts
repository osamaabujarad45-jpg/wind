// Phases 35-36: Merchant KDS Busy Throttle (+10/+15/+20/+30/+45 min) & Holiday Closure API.
// Additive routes: GET /api/merchant/kds and POST /api/merchant/busy (merchant owner only).
import type { Persistence, Row } from '../db/persistence.ts';
import {
  BUSY_EXTRA_MINUTES_VALUES,
  evaluateMerchantSchedule,
  normalizeHolidayDates,
  type ShiftWindow,
} from '../../src/merchant-schedule.ts';

type Fail = (status: number, code: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; body: Row };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;

const ALLOWED_BUSY = new Set<number>(BUSY_EXTRA_MINUTES_VALUES);
const MIN_BUSY_DURATION_MIN = 15;
const MAX_BUSY_DURATION_MIN = 180;

/** Stage-gate check: SQLite creates merchant_kds_state additively (user_version = 3 preserved); PostgreSQL stays frozen at v63 until the post-cutover v64 ledger installs it (answering 503 merchant_kds_unavailable stage gate). */
export async function merchantKdsTableReady(db: Persistence): Promise<boolean> {
  if (db.backend === 'postgres') {
    const row = await db.one("SELECT to_regclass('merchant_kds_state') AS tbl");
    return !!row?.tbl;
  }
  const row = await db.one("SELECT name FROM sqlite_master WHERE type='table' AND name='merchant_kds_state'");
  return !!row?.name;
}

export type MerchantKdsDeps = {
  db: Persistence;
  one: (sql: string, ...args: any[]) => Promise<Row | undefined>;
  all: (sql: string, ...args: any[]) => Promise<Row[]>;
  run: (sql: string, ...args: any[]) => Promise<any>;
  fail: Fail;
  limit: (key: string, max: number, windowMs: number) => Promise<unknown>;
};

export function registerMerchantKdsRoutes(route: Register, deps: MerchantKdsDeps) {
  const { db, one, all, run, fail, limit } = deps;

  const loadMerchantState = async (ownerUserId: number, now = Date.now()) => {
    const merchant = await one('SELECT id, name, status, paused_new, prep_minutes FROM merchants WHERE owner_user_id = ? ORDER BY id LIMIT 1', ownerUserId);
    if (!merchant) return fail(403, 'forbidden');
    if (!(await merchantKdsTableReady(db))) return fail(503, 'merchant_kds_unavailable');

    const [hourRows, kdsRow] = await Promise.all([
      all('SELECT weekday, open_min, close_min FROM merchant_hours WHERE merchant_id = ? ORDER BY weekday, open_min', merchant.id),
      one('SELECT busy_extra_minutes, busy_until, holiday_dates, updated_at FROM merchant_kds_state WHERE merchant_id = ?', merchant.id),
    ]);
    const shifts: ShiftWindow[] = hourRows.map(h => ({
      weekday: Number(h.weekday),
      openMin: Number(h.open_min),
      closeMin: Number(h.close_min),
    }));
    let holidayDates: string[] = [];
    if (kdsRow?.holiday_dates) {
      try {
        const parsed = JSON.parse(String(kdsRow.holiday_dates));
        const normalized = normalizeHolidayDates(parsed);
        if (normalized) holidayDates = normalized;
      } catch { /* fallback empty */ }
    }
    const busyExtraMinutes = Number(kdsRow?.busy_extra_minutes ?? 0);
    const busyUntilMs = Number(kdsRow?.busy_until ?? 0);
    const status = evaluateMerchantSchedule({
      paused: Boolean(merchant.paused_new) || merchant.status !== 'active',
      shifts,
      holidayDates,
      busyExtraMinutes,
      busyUntilMs,
      basePrepMinutes: Number(merchant.prep_minutes ?? 15),
    }, now);
    return {
      merchantId: Number(merchant.id),
      busyExtraMinutes: status.activeBusyExtraMinutes,
      busyUntil: status.activeBusyExtraMinutes > 0 ? busyUntilMs : null,
      holidayDates,
      shifts,
      schedule: status,
      updatedAt: kdsRow?.updated_at == null ? null : Number(kdsRow.updated_at),
    };
  };

  route('GET', '/api/merchant/kds', async ({ user }) => {
    await limit(`merchant-kds-read:${user.id}`, 60, 60_000);
    return loadMerchantState(user.id);
  });

  route('POST', '/api/merchant/busy', async ({ user, body }) => {
    await limit(`merchant-kds-write:${user.id}`, 30, 10 * 60_000);
    const merchant = await one('SELECT id, status, paused_new FROM merchants WHERE owner_user_id = ? ORDER BY id LIMIT 1', user.id);
    if (!merchant) return fail(403, 'forbidden');
    if (!(await merchantKdsTableReady(db))) return fail(503, 'merchant_kds_unavailable');

    const now = Date.now();
    const existing = await one('SELECT busy_extra_minutes, busy_until, holiday_dates FROM merchant_kds_state WHERE merchant_id = ?', merchant.id);

    let nextBusy = Number(existing?.busy_extra_minutes ?? 0);
    let nextUntil = Number(existing?.busy_until ?? 0);
    if (body?.busyExtraMinutes !== undefined) {
      const extra = Number(body.busyExtraMinutes);
      if (!Number.isInteger(extra) || !ALLOWED_BUSY.has(extra)) return fail(400, 'invalid_busy_minutes');
      if (extra === 0) {
        nextBusy = 0;
        nextUntil = 0;
      } else {
        const dur = body?.durationMinutes === undefined ? 30 : Number(body.durationMinutes);
        if (!Number.isInteger(dur) || dur < MIN_BUSY_DURATION_MIN || dur > MAX_BUSY_DURATION_MIN) {
          return fail(400, 'invalid_busy_duration');
        }
        nextBusy = extra;
        nextUntil = now + dur * 60_000;
      }
    }

    let nextHolidaysJson = typeof existing?.holiday_dates === 'string' ? existing.holiday_dates : '[]';
    if (body?.holidayDates !== undefined) {
      const normalized = normalizeHolidayDates(body.holidayDates);
      if (!normalized) return fail(400, 'invalid_holiday_dates');
      nextHolidaysJson = JSON.stringify(normalized);
    }

    await run(
      `INSERT INTO merchant_kds_state (merchant_id, busy_extra_minutes, busy_until, holiday_dates, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(merchant_id) DO UPDATE SET
         busy_extra_minutes = excluded.busy_extra_minutes,
         busy_until = excluded.busy_until,
         holiday_dates = excluded.holiday_dates,
         updated_at = excluded.updated_at`,
      merchant.id, nextBusy, nextUntil, nextHolidaysJson, now,
    );

    return loadMerchantState(user.id, now);
  });
}
