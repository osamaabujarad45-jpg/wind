// A shop's exceptions to its weekly hours: a rush that adds minutes to every new order for a while, and whole days closed.
// Read wherever the shop is shown or takes an order; written with the shop's other settings.
import type { Persistence, Row } from '../db/persistence.ts';
import { BUSY_EXTRA_MINUTES_VALUES, normalizeHolidayDates } from '../../src/merchant-schedule.ts';

export type ShopDay = { busyExtraMinutes: number; busyUntil: number; daysOff: string[] };
const none: ShopDay = { busyExtraMinutes: 0, busyUntil: 0, daysOff: [] };

// PostgreSQL has the table from migration 64; on an older schema every shop keeps its plain hours.
const ready = new WeakMap<Persistence, true>();
async function tableReady(db: Persistence): Promise<boolean> {
  if (ready.has(db)) return true;
  const row = db.backend === 'postgres'
    ? await db.one("SELECT to_regclass('merchant_kds_state') AS name")
    : await db.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'merchant_kds_state'");
  if (!row?.name) return false;
  if (!db.inTransaction) ready.set(db, true);
  return true;
}

function dayOf(row: Row | undefined): ShopDay {
  if (!row) return none;
  let daysOff: string[] = [];
  try { daysOff = normalizeHolidayDates(JSON.parse(String(row.holiday_dates))) ?? []; } catch { /* unreadable: no day off */ }
  return { busyExtraMinutes: Number(row.busy_extra_minutes), busyUntil: Number(row.busy_until), daysOff };
}

export async function shopDays(db: Persistence, ids: number[]): Promise<Map<number, ShopDay>> {
  if (!ids.length || !await tableReady(db)) return new Map();
  const rows = await db.all(`SELECT * FROM merchant_kds_state WHERE merchant_id IN (${ids.map(() => '?').join(',')})`, ...ids);
  return new Map(rows.map(row => [Number(row.merchant_id), dayOf(row)]));
}
export const shopDay = async (db: Persistence, id: number): Promise<ShopDay> => (await shopDays(db, [id])).get(id) ?? none;

/** Save what the shop sent and leave the rest. `busy` is minutes added for the next `busyForMinutes`; 0 ends the rush now. */
export async function saveShopDay(db: Persistence, id: number, body: Row, fail: (status: number, code: string) => never, now = Date.now()): Promise<void> {
  if (body.busyExtraMinutes === undefined && body.daysOff === undefined && body.busyForMinutes === undefined) return;
  if (!await tableReady(db)) fail(503, 'service_unavailable');
  const day = { ...none }, sent: string[] = []; // only the sent columns are written: two devices saving at once keep both changes
  if (body.busyExtraMinutes !== undefined || body.busyForMinutes !== undefined) {
    const lasts = body.busyForMinutes ?? 60;
    if (!(BUSY_EXTRA_MINUTES_VALUES as readonly unknown[]).includes(body.busyExtraMinutes) || !Number.isInteger(lasts) || lasts < 15 || lasts > 180) fail(400, 'invalid_input');
    day.busyExtraMinutes = body.busyExtraMinutes;
    day.busyUntil = body.busyExtraMinutes ? now + lasts * 60_000 : 0;
    sent.push('busy_extra_minutes', 'busy_until');
  }
  if (body.daysOff !== undefined) {
    day.daysOff = normalizeHolidayDates(body.daysOff) ?? fail(400, 'invalid_input');
    sent.push('holiday_dates');
  }
  await db.run(`INSERT INTO merchant_kds_state (merchant_id, busy_extra_minutes, busy_until, holiday_dates, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(merchant_id) DO UPDATE SET ${[...sent, 'updated_at'].map(column => `${column} = excluded.${column}`).join(', ')}`, id, day.busyExtraMinutes, day.busyUntil, JSON.stringify(day.daysOff), now);
}
