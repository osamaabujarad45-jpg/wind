import type { Merchant, User } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';
import { shopDays, type ShopDay } from './merchant-day.ts';
import { emptyPrivatePayout, payoutTermsReady, privatePayout } from './merchant-payout-terms.ts';
import { staffActor, staffRoleOf } from './ops.ts';
import type { ShopDeps } from './shop.ts';

type Preloaded = { hours: Row[]; stocked: boolean; day?: ShopDay; ownerPhone: string | null };
type Listing = {
  user: User;
  status: string | null;
  merchantView: (merchant: Row, operator: boolean, owner: boolean, preloaded: Preloaded) => Promise<Merchant>;
  unsettledGoodsBatch: (ids: number[]) => Promise<Map<number, number>>;
};

function statusFilter(status: string | null, fail: ShopDeps['fail'], includeOnboarding = true) {
  if (status === null) return includeOnboarding ? '' : "WHERE status IN ('active', 'paused')";
  if (status === 'pending') return "WHERE status = 'pending' AND rejected_at IS NULL";
  if (status === 'rejected') return "WHERE status = 'pending' AND rejected_at IS NOT NULL";
  if (status === 'active' || status === 'paused') return `WHERE status = '${status}'`;
  return fail(400, 'invalid_input');
}

async function loadHours(db: Persistence, ids: number[], ph: string) {
  const hours = new Map<number, Row[]>();
  for (const row of await db.all(`SELECT merchant_id, weekday, open_min, close_min FROM merchant_hours
    WHERE merchant_id IN (${ph}) ORDER BY merchant_id, weekday, open_min`, ...ids)) {
    const id = Number(row.merchant_id);
    const shifts = hours.get(id) ?? [];
    shifts.push(row);
    hours.set(id, shifts);
  }
  return hours;
}

async function loadBalances(db: Persistence, ids: number[], ph: string) {
  const rows = await db.all(`SELECT merchant_id, COALESCE(SUM(amount_agorot), 0) AS balance,
    MAX(CASE WHEN kind = 'payout' THEN created_at END) AS paid FROM shop_ledger
    WHERE book = 'merchant' AND merchant_id IN (${ph}) GROUP BY merchant_id`, ...ids);
  return new Map(rows.map(row => [Number(row.merchant_id), row]));
}

async function preload({ db, profileModes }: ShopDeps, rows: Row[], ids: number[]) {
  const ph = ids.map(() => '?').join(',');
  const hours = await loadHours(db, ids, ph);
  const owners = await db.all(`SELECT id, phone FROM users WHERE id IN (${ph})`, ...rows.map(row => row.owner_user_id));
  const phones = new Map(owners.map(row => [Number(row.id), row.phone == null ? null : String(row.phone)]));
  const items = profileModes ? await db.all(`SELECT DISTINCT merchant_id FROM merchant_items
    WHERE merchant_id IN (${ph}) AND available = 1 AND deleted_at IS NULL`, ...ids) : [];
  const stocked = new Set(items.map(row => Number(row.merchant_id)));
  const days = await shopDays(db, ids);
  return (row: Row): Preloaded => {
    const id = Number(row.id);
    return { hours: hours.get(id) ?? [], stocked: !profileModes || stocked.has(id), day: days.get(id),
      ownerPhone: phones.get(Number(row.owner_user_id)) ?? null };
  };
}

async function loadPayoutProjection(db: Persistence, role: string | null) {
  if (!['finance', 'platform_admin'].includes(role ?? '')) return null;
  return await payoutTermsReady(db) ? privatePayout : () => emptyPrivatePayout;
}

export async function listAdminMerchants(deps: ShopDeps, listing: Listing) {
  const { db, fail } = deps;
  const staff = await staffActor(db, listing.user as never);
  const role = staff.role === 'admin' ? staffRoleOf(staff) : null;
  const where = statusFilter(listing.status, fail, role === 'platform_admin');
  const rows = await db.all(`SELECT * FROM merchants ${where} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 500`);
  if (!rows.length) return { merchants: [] };
  const ids = rows.map(row => Number(row.id));
  const details = await preload(deps, rows, ids);
  const balances = await loadBalances(db, ids, ids.map(() => '?').join(','));
  const held = await listing.unsettledGoodsBatch(ids);
  const payout = await loadPayoutProjection(db, role);
  const merchants = [];
  for (const m of rows) {
    const id = Number(m.id), summary = balances.get(id);
    const balance = Number(summary?.balance ?? 0), heldAgorot = held.get(id) ?? 0;
    merchants.push({ ...(await listing.merchantView(m, true, false, details(m))),
      ...(payout && { ...payout(m), lastPayoutAt: summary?.paid == null ? null : Number(summary.paid) }),
      balanceAgorot: balance, payableAgorot: Math.max(0, balance - heldAgorot), heldAgorot });
  }
  return { merchants };
}
