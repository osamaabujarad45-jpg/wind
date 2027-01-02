// Shop delivery (SRS §7 DLV, §7.1 MER; owner decisions D-1, D-2): a customer orders goods from one local shop, the shop
// accepts and prepares them, a captain collects them with the shop's pickup code and delivers them for cash at the door.
// Behaviour studied from HAAT (actor-named states, a labelled service fee, weighed lines as estimates) and Souq (per-line
// substitution consent, a minimum that a decline can fall through, a customer-held delivery code, append-only money).
// No competitor code, strings or art are used.
//
// It lives on the one `orders` row (service = 'shop') with a `shop_orders` child, so history, chat, receipts, ratings,
// disputes and admin tools keep working. Every statement uses `?` placeholders and runs on SQLite and PostgreSQL.
// The line is hidden unless WIND_ENABLED_SERVICES lists `shop` (ONE-13), and D-2 keeps it off in production until
// PostgreSQL, off-host backup and a restore drill are in place.
import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Persistence, Row } from '../db/persistence.ts';
import type { PaymentRailId } from '../../src/payment-rails.ts';
import { isShopGoodsTerms, SHOP_BASKET_TERMS_VERSION } from '../../src/shop-order-contract.ts';
import {
  evaluateBatchedChanges,
  MAX_BATCH_CHANGES,
  priceItemWithVariants,
  resolveBatchedConsentOutcome,
  validateVariantGroups,
  type ItemVariantGroup,
  type VariantSelection,
} from '../../src/shop-variants.ts';
import { needStaff, staffActor } from './ops.ts';
import { attentionRows, cancellationRecipients, cancellationView, withAttention } from './shop-attention.ts';
import { shopCollection } from './money.ts';
import { checkNewRefund, moneyDecision, prepareRefund, readShopMoneyReceipt, recordPayout } from './shop-money.ts';
import { moneyDetail } from '../../src/shop-money-rules.ts';
import { officeState, returnCustody } from './office.ts';
import { saveShopDay, shopDay, shopDays, type ShopDay } from './merchant-day.ts';
import { hebronClock, openNow, prepNow, shiftsOverlap, weekKey, type WeeklyShift } from '../../src/merchant-schedule.ts';
import { MediaError } from './shop-image.ts';
import { normalizeSearch } from '../../src/merchant-catalogue.ts';
import { shopKindByKey, shopKindForCategory, type ShopKindKey } from '../../src/shop-kinds.ts';
import { collectOrphanMedia, removeShopPhoto, parseMedia, readMediaBody, recordMedia, retainReplacedPhoto } from './shop-media.ts';
import {
  adminShopCancels, merchantRequestAllowed, cashCeilingMinor, goodsCapFor, handoverExceptions, isServiceCity, lineAgorot, merchantRejects, serviceCities, shopCategories, shopExceptionReasons, shopPolicies,
  varianceAllowed, doorCashMaxCents, latinDigits, crowKm, IN_CITY_DELIVERY_FARE, servedCity,
  type CityId, type HandoverException, type Merchant, type MerchantItem, type MerchantState, type Order, type Point, type Role,
  type Settings, type ShopCancelReason, type ShopChange, type ShopFault, type ShopLine, type ShopPolicy, type ShopView, type User, type VarianceReason,
} from '../../src/model.ts';

type Register = (method: string, path: string, handler: (ctx: { user: User; params: string[]; body: Row; query: URLSearchParams; req: IncomingMessage }) => Promise<unknown>) => unknown;
export type ShopPushKind = 'merchant_order' | 'shop_consent' | 'shop_update' | 'cancelled' | 'in_transit' | 'attention' | 'cash' | 'approved';

export type ShopBatch = {
  shopOrders: Map<number, Row>;
  merchants: Map<number, Row>;
  lines: Map<number, ShopLine[]>;
  changes: Map<number, Row>;
  faults: Map<number, Row>;
};

/** Valid default qtyMilli when substituting an item without an explicit qtyMilli (always clamped to target bounds). */
export function defaultSubstituteQtyMilli(from: { byWeight: boolean; qtyMilli: number }, toByWeight: boolean): number {
  if (toByWeight) return Math.min(50_000, Math.max(50, from.qtyMilli));
  return Math.min(99_000, Math.max(1000, Math.round(from.qtyMilli / 1000) * 1000));
}

export type ShopDeps = {
  profileModes: boolean;
  db: Persistence;
  need: (user: User, ...roles: Role[]) => void;
  needActive: (user: User) => void;
  lockMoneySession: (req: IncomingMessage, actorId: number) => Promise<void>;
  fail: (status: number, message: string) => never;
  text: (value: unknown, max: number, required?: boolean) => string;
  bookedPoint: (value: unknown, city: CityId) => Point | null;
  normalizePhone: (value: string) => string | null;
  settings: () => Promise<Settings>;
  enabled: () => boolean;
  queuePush: (userIds: (number | null)[], kind: ShopPushKind, order: number, path?: string, changeId?: number) => Promise<unknown>;
  wakeOrderLive?: (orderId: number) => void;
  getOrder: (id: number, viewer: User) => Promise<Order>;
  getOrders?: (ids: number[], viewer: User) => Promise<Order[]>;
  adminIds: () => Promise<number[]>;
  /** Releases a shop order to captains: the same broadcast a parcel uses. */
  dispatch: (orderId: number, customerId: number) => Promise<unknown>;
  dispatchPickupEta?: (from: Point, to: Point) => Promise<{ seconds: number }>;
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  /** The same allowance for a read: it never takes the request's write lock. */
  readLimit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  identityKey: (kind: string, value: string | number) => string;
  /** What a captain owes Wind in cash now (main.ts cash balances), in agorot. */
  owedCents: (driverId: number) => Promise<number>;
  owedCentsBatch?: (driverIds: number[]) => Promise<Map<number, number>>;
  /** Serialize cash and shop-settlement updates for this captain. */
  lockCashDriver: (driverId: number) => Promise<void>;
  /** One atomic cash snapshot used by FIFO shop-goods settlement. */
  cashSnapshot: (driverId: number) => Promise<{ owedCents: number; settledCents: number; cashSeq: number }>;
  flushPush: () => Promise<unknown>;
  /** PostgreSQL ledger: door cash owed to the shop and to Wind (goods, service fee), and failed-trip pay. No-op on SQLite. */
  journal: (orderId: number, driverId: number, kind: 'collection' | 'trip', amounts: { goods?: number; service?: number; over?: number; trip?: number }) => Promise<unknown>;
  /** main.ts's replayable driver command envelope: a lost acknowledgement replays the stored outcome. */
  driverCommand: (user: User, id: number, body: Row, apply: (user: User, id: number, input: Row) => Promise<Order>) => Promise<unknown>;
  safetyFree: (orderId: number, proof: Row) => Promise<void>;
};

const MINUTE = 60_000, DAY = 86_400_000;
const lockedTries = 5; // SHIP-05: the same five misses as the delivery code
const code4 = () => String(randomInt(1000, 10000));
/** Inside the shop's weekly hours (src/merchant-schedule.ts), and not on a day off. */
export const openAt = (hours: { weekday: number; open_min: number; close_min: number }[], at: number, daysOff: readonly string[] = []) =>
  openNow(hours.map(h => ({ weekday: Number(h.weekday), openMin: Number(h.open_min), closeMin: Number(h.close_min) })), daysOff, at);

/** DLV-06, in the SRS order. `askFirst` is an "ask me first" substitution; `T` the goods after the change; fees in agorot. */
export function evaluateChange(o: { goodsAfter: number; fees: number; ceiling: number; askFirst: boolean; minimum: number; cap: number }):
  'refuse_ceiling' | 'pause' | 'below_minimum' | 'apply' {
  if (o.goodsAfter + o.fees > o.ceiling) return 'refuse_ceiling';
  if (o.askFirst) return 'pause';
  if (o.goodsAfter < o.minimum || o.goodsAfter === 0) return 'below_minimum'; // a shop without a minimum never sends an empty bag
  if (o.goodsAfter > o.cap) return 'pause';
  return 'apply';
}

const shopTablesPresent = new WeakMap<Persistence, boolean>();
const shopTownsPresent = new WeakMap<Persistence, boolean | Promise<boolean>>();
/** The tables exist on this database (SQLite creates them at start; PostgreSQL after migration 33). */
export async function shopTables(db: Persistence) {
  if (shopTablesPresent.get(db)) return true;
  const present = await db.memo('shopTables', async () => db.backend === 'postgres'
    ? !!(await db.one("SELECT to_regclass('shop_orders') AS t"))?.t
    : !!(await db.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'shop_orders'")));
  if (present) shopTablesPresent.set(db, true);
  return present;
}
async function shopTownsTable(db: Persistence) {
  const known = shopTownsPresent.get(db);
  if (known !== undefined) return typeof known === 'boolean' ? known : await known;
  const pending = (async () => db.backend === 'postgres'
    ? !!(await db.one("SELECT to_regclass('shop_towns') AS t"))?.t
    : !!(await db.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'shop_towns'")))();
  shopTownsPresent.set(db, pending);
  try {
    const present = await pending;
    shopTownsPresent.set(db, present);
    return present;
  } catch (err) {
    shopTownsPresent.delete(db);
    throw err;
  }
}

export async function pendingShopRequests(db: Persistence, ownerId: number, orderId?: number) {
  const now = Date.now();
  const pending = (await db.one(`SELECT COUNT(*) AS count, MAX(s.order_id) AS newest FROM shop_orders s
    JOIN orders o ON o.id = s.order_id JOIN merchants m ON m.id = s.merchant_id
    WHERE m.owner_user_id = ? AND m.status = 'active' AND m.paused_new = 0
      AND m.licence_expires_at > ? AND o.status = 'requested' AND s.merchant_state IS NULL AND s.accept_deadline > ?
      ${orderId === undefined ? '' : 'AND s.order_id = ?'}`, ownerId, now, now, ...(orderId === undefined ? [] : [orderId])))!;
  return { count: Number(pending.count), newest: pending.newest == null ? null : Number(pending.newest) };
}

  const lineView = (l: Row): ShopLine => ({ id: Number(l.id), itemId: l.item_id == null ? null : Number(l.item_id), nameAr: l.name_ar, nameEn: l.name_en,
  policy: l.policy, byWeight: !!l.by_weight, qtyMilli: Number(l.qty_milli), unitAgorot: Number(l.unit_agorot), estimateAgorot: Number(l.estimate_agorot),
    finalAgorot: l.final_agorot == null ? null : Number(l.final_agorot), removed: !!l.removed, substituteFor: l.substitute_for == null ? null : Number(l.substitute_for),
    ...(l.photo && { photo: `/media/${l.photo}` }) });
/** Goods now: the merchant's final price where recorded, the estimate otherwise, removed lines excluded. */
export const goodsOf = (lines: Pick<ShopLine, 'removed' | 'finalAgorot' | 'estimateAgorot'>[]) =>
  lines.filter(l => !l.removed).reduce((sum, l) => sum + (l.finalAgorot ?? l.estimateAgorot), 0);

export function registerShop(route: Register, deps: ShopDeps) {
  const { db, need, needActive, fail, text, bookedPoint, normalizePhone, settings, queuePush: push, wakeOrderLive, getOrder, adminIds } = deps;
  const tablesReady = async () => { if (!(await shopTables(db))) fail(409, 'service_unavailable'); };
  const available = async () => { if (!deps.enabled()) fail(409, 'service_unavailable'); await tablesReady(); };
  const inTx = async <T>(work: () => Promise<T>): Promise<T> => {
    if (db.inTransaction) return db.backend === 'sqlite' ? db.savepoint(work) : work();
    await db.exec('BEGIN IMMEDIATE');
    try { const value = await work(); await db.exec('COMMIT'); return value; }
    catch (error) { try { if (db.inTransaction) await db.exec('ROLLBACK'); } catch { /* the owner rolls back */ } throw error; }
  };
  const forUpdate = db.backend === 'postgres' ? ' FOR UPDATE' : '';
  const forShare = db.backend === 'postgres' ? ' FOR SHARE' : '';
  const audit = (actor: number, order: number | null, action: string, detail: unknown = {}) =>
    db.run('INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)', actor, order, action, JSON.stringify(detail), Date.now());
  const ceilingAgorot = async () => cashCeilingMinor((await settings()).orderCashCeiling);
  /** DLV-13: when the open handover exception was raised (its newest exception check). */
  const exceptionSince = `(SELECT MAX(c.created_at) FROM shop_handover_checks c WHERE c.order_id = o.id AND c.result = 'exception')`;
  /** DLV-13: an open handover exception older than the owner-set minutes is the operator's to decide. */
  /** The open exception's identity: when its newest exception check was recorded (null when none is open). */
  async function openExceptionAt(orderId: number) {
    const row = await db.one(`SELECT ${exceptionSince} AS since FROM orders o JOIN shop_orders s ON s.order_id = o.id
      WHERE o.id = ? AND o.status = 'at_pickup' AND s.handover_exception IS NOT NULL`, orderId);
    return row?.since == null ? null : Number(row.since);
  }
  async function handoverOverdue(orderId: number, now = Date.now()) {
    const since = await openExceptionAt(orderId);
    return since != null && since <= now - (await settings()).shopHandoverMinutes * MINUTE;
  }

  // ---------- merchants ----------
  const merchantOf = async (userId: number) => db.one('SELECT * FROM merchants WHERE owner_user_id = ?', userId);
  const needMerchant = async (user: User, setup = false) => {
    if (user.accountMode !== 'shop') need(user, 'customer');
    if (user.accountMode && user.accountMode !== 'shop') fail(403, 'forbidden');
    needActive(user);
    await (setup ? available() : tablesReady());
    const m = await merchantOf(user.id);
    if (!m || (m.status === 'pending' && !(setup && user.accountMode === 'shop'))) fail(403, 'not_merchant');
    return m!;
  };
  // A shop whose owner is blocked or deleted cannot answer, so customers neither see it nor order from it.
  const shopOwnerActive = "EXISTS (SELECT 1 FROM users owner WHERE owner.id = merchants.owner_user_id AND owner.status <> 'blocked')";
  const hoursOf = (merchantId: number) => db.all('SELECT weekday, open_min, close_min FROM merchant_hours WHERE merchant_id = ? ORDER BY weekday, open_min', merchantId);
  const townPolicy = async () => {
    const configured = process.env.WIND_SHOP_TOWN?.trim() || undefined;
    if (!await shopTownsTable(db)) return new Set(serviceCities.filter(item => !configured || configured === item.id).map(item => item.id));
    const rows = await db.all('SELECT city, enabled FROM shop_towns');
    return rows.length
      ? new Set(rows.filter(row => Number(row.enabled) === 1).map(row => String(row.city)))
      : new Set(serviceCities.filter(item => !configured || configured === item.id).map(item => item.id));
  };
  const shopTownOpen = async (city: string) => {
    const policy = await townPolicy();
    return policy.has(city);
  };
  // All licence forms accept four-digit years. Extended dates cannot round-trip.
  const validExpiry = (value: number, now: number) => Number.isSafeInteger(value) && value > now && value < Date.UTC(10000, 0);
  const licenceValid = (m: Row, now = Date.now()) => validExpiry(Number(m.licence_expires_at), now);
  const licenceExpiry = (value: number, now: number) => validExpiry(value, now) ? value : fail(400, 'invalid_input');
  const checkShopVersion = (m: Row, body: Row) => {
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== Number(m.updated_at)) fail(409, 'settings_changed');
  };
  const merchantPoint = (m: Row): Point => ({ latitude: Number(m.lat), longitude: Number(m.lng) });
  async function merchantView(m: Row, operator = false, owner = false, preloaded?: { hours: Row[]; stocked: boolean; day?: ShopDay; rating?: number | null; ratingCount?: number | null; ownerPhone?: string | null }): Promise<Merchant> {
    const now = Date.now();
    const day = preloaded ? preloaded.day : await shopDay(db, Number(m.id));
    const busyExtra = day && day.busyUntil > now ? day.busyExtraMinutes : 0;
    const hours = preloaded ? preloaded.hours : await hoursOf(m.id);
    const stocked = preloaded ? preloaded.stocked : !deps.profileModes || !!await db.one('SELECT 1 FROM merchant_items WHERE merchant_id = ? AND available = 1 AND deleted_at IS NULL LIMIT 1', m.id);
    const point = merchantPoint(m);
    return { id: Number(m.id), name: m.name, category: m.category, city: m.city, point, phone: m.phone ?? null,
      kind: (shopKindByKey(m.kind)?.key ?? shopKindForCategory(m.category).key) as ShopKindKey, ...(m.cover && { cover: `/media/${m.cover}` }),
      status: m.status, pausedNew: !!m.paused_new,
      open: stocked && m.status === 'active' && !m.paused_new && servedCity(point) === m.city && licenceValid(m) && openAt(hours as never, now, day?.daysOff),
      minOrderAgorot: Number(m.min_order_agorot), deliveryFeeAgorot: Number(m.delivery_fee_agorot), serviceFeeAgorot: Number(m.service_fee_agorot),
      // Customers see what an order takes now; the shop and support see the usual time and the rush beside it.
      prepMinutes: operator || owner ? Number(m.prep_minutes) : prepNow(Number(m.prep_minutes), busyExtra, day?.busyUntil ?? 0, now),
      ...(day?.daysOff.includes(hebronClock(now).date) && { dayOff: true }),
      ...((operator || owner) && { busyExtraMinutes: busyExtra, busyUntil: busyExtra ? day!.busyUntil : null, daysOff: day?.daysOff ?? [] }),
      hours: hours.map(h => ({ weekday: Number(h.weekday), openMinute: Number(h.open_min), closeMinute: Number(h.close_min) })),
      ...(preloaded?.rating !== undefined && { rating: preloaded.rating, ratingCount: preloaded.ratingCount ?? null }),
      ...((operator || owner) && { updatedAt: Number(m.updated_at), commissionBps: Number(m.commission_bps), licenceNo: m.licence_no, licenceExpiresAt: Number(m.licence_expires_at),
        rejectedAt: m.rejected_at == null ? null : Number(m.rejected_at), rejectReason: m.reject_reason ?? null, autoPublish: m.auto_publish !== 0, publishedAt: m.published_at == null ? null : Number(m.published_at) }),
      ...(operator && { ownerPhone: preloaded && 'ownerPhone' in preloaded ? preloaded.ownerPhone : (await db.one('SELECT phone FROM users WHERE id = ?', m.owner_user_id))?.phone }) };
  }
  const parseVariantGroupsStrict = (raw: unknown): { ok: true; groups: ItemVariantGroup[] } | { ok: false } => {
    if (raw == null || (typeof raw === 'string' && !raw.trim())) return { ok: true, groups: [] };
    if (typeof raw !== 'string') return { ok: false };
    try {
      const parsed = JSON.parse(raw);
      const checked = validateVariantGroups(parsed);
      return checked.ok ? { ok: true, groups: checked.groups } : { ok: false };
    } catch {
      return { ok: false };
    }
  };
  const parseVariantGroups = (raw: unknown): ItemVariantGroup[] => {
    const parsed = parseVariantGroupsStrict(raw);
    return parsed.ok ? parsed.groups : [];
  };
  const priceSubstitutionItem = (item: Row, rawVariants: unknown): { unitAgorot: number; nameAr: string; nameEn: string } => {
    const parsed = parseVariantGroupsStrict(item.variant_groups);
    if (!parsed.ok) return fail(409, 'unavailable_item');
    const groups = parsed.groups;
    let unitAgorot = Number(item.price_agorot);
    let nameAr = String(item.name_ar);
    let nameEn = String(item.name_en);
    if (groups.length > 0) {
      if (rawVariants !== undefined && !Array.isArray(rawVariants)) return fail(400, 'invalid_input');
      const priced = priceItemWithVariants(unitAgorot, groups, (rawVariants ?? []) as VariantSelection[]);
      if (!priced.ok) {
        if (priced.code === 'option_unavailable') return fail(409, 'unavailable_item');
        return fail(400, 'invalid_input');
      }
      unitAgorot = priced.unitAgorot;
      if (priced.summaryAr) nameAr = `${nameAr} · ${priced.summaryAr}`;
      if (priced.summaryEn) nameEn = `${nameEn} · ${priced.summaryEn}`;
    } else if (rawVariants !== undefined && (!Array.isArray(rawVariants) || rawVariants.length > 0)) {
      return fail(400, 'invalid_input');
    }
    return { unitAgorot, nameAr, nameEn };
  };
  const variantGroupsInput = (raw: unknown): string | null | undefined => {
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    const checked = validateVariantGroups(raw);
    if (!checked.ok) return fail(400, 'invalid_input');
    return checked.groups.length ? JSON.stringify(checked.groups) : null;
  };
  const itemView = (i: Row): MerchantItem => {
    const groups = parseVariantGroups(i.variant_groups);
    return {
      id: Number(i.id), section: i.section, nameAr: i.name_ar, nameEn: i.name_en,
      descriptionAr: i.description_ar == null ? null : String(i.description_ar),
      descriptionEn: i.description_en == null ? null : String(i.description_en),
      priceAgorot: Number(i.price_agorot), byWeight: !!i.by_weight, available: !!i.available, unavailableUntil: i.unavailable_until == null ? null : Number(i.unavailable_until),
      ...(i.photo && { photo: `/media/${i.photo}` }),
      ...(groups.length ? { variantGroups: groups } : {}),
    };
  };
  const agorot = (v: unknown, max = 10_000_000) => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max ? v as number : fail(400, 'invalid_input');
  const hoursInput = (v: unknown) => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length > 14) fail(400, 'invalid_input');
    const counts = new Map<number, number>();
    const hours = (v as Row[]).map(h => {
      if (!h || !Number.isInteger(h.weekday) || h.weekday < 0 || h.weekday > 6) fail(400, 'invalid_input');
      const weekday = h.weekday as number;
      const openMinute = agorot(h.openMinute, 1439);
      const closeMinute = agorot(h.closeMinute, 1440);
      const count = (counts.get(weekday) ?? 0) + 1;
      if (count > 2 || openMinute === closeMinute) fail(400, 'invalid_input');
      counts.set(weekday, count);
      return { weekday, openMinute, closeMinute };
    });
    if (shiftsOverlap(hours)) fail(400, 'invalid_input');
    return hours;
  };

  // Older clients omit the schedule. An explicit empty week must never clear it.
  const applicationHours = (input: unknown) => {
    const hours = hoursInput(input);
    if (hours?.length === 0) fail(400, 'invalid_input');
    return hours;
  };

  // Compare under the merchant lock, before changing the shop or its hours.
  const checkOriginalHours = async (merchantId: number, original: unknown) => {
    const expected = hoursInput(original);
    if (!expected) return;
    const current = (await hoursOf(merchantId)).map(h => ({
      weekday: Number(h.weekday), openMinute: Number(h.open_min), closeMinute: Number(h.close_min),
    }));
    if (weekKey(current) !== weekKey(expected)) fail(409, 'shop_hours_changed');
  };

  const saveHours = async (merchantId: number, hours: WeeklyShift[]) => {
    await db.run('DELETE FROM merchant_hours WHERE merchant_id = ?', merchantId);
    for (const h of hours) {
      await db.run('INSERT INTO merchant_hours (merchant_id, weekday, open_min, close_min) VALUES (?, ?, ?, ?)', merchantId, h.weekday, h.openMinute, h.closeMinute);
    }
  };

  const nextHebronMidnight = (at: number) => {
    const today = hebronClock(at).date;
    let lo = at, hi = at + 26 * 60 * MINUTE;
    while (hebronClock(hi).date === today) hi += 60 * MINUTE;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (hebronClock(mid).date !== today) hi = mid; else lo = mid;
    }
    return hi;
  };
  const prepDueAt = (acceptedAt: number, prepMinutes: number, pausedMs: number, now = Date.now(), pausedAt?: number | null) =>
    acceptedAt + prepMinutes * MINUTE + pausedMs + (pausedAt == null ? 0 : Math.max(0, now - pausedAt));
  const publishIfReady = async (tx: Persistence, merchantId: number) => {
    const m = await tx.one('SELECT * FROM merchants WHERE id = ?', merchantId);
    if (!m || !('published_at' in m) || m.auto_publish === 0 || m.published_at != null || m.status !== 'active' || !licenceValid(m)) return false;
    if (!(await tx.one('SELECT 1 FROM merchant_hours WHERE merchant_id = ? LIMIT 1', merchantId))) return false;
    if (!(await tx.one('SELECT 1 FROM merchant_items WHERE merchant_id = ? AND available = 1 AND deleted_at IS NULL LIMIT 1', merchantId))) return false;
    if (!(await shopTownOpen(String(m.city)))) return false;
    return !!(await tx.run('UPDATE merchants SET published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ? AND auto_publish = 1 AND published_at IS NULL', Date.now(), Date.now(), merchantId)).changes;
  };

  // A new application belongs to Personal. Only its owner may correct a rejected
  // shop in Shop mode. Legacy clients have neither a mode nor a rejection stamp.
  const applicationTarget = async (user: User, body: Row, lock = false) => {
    const current = await db.one(`SELECT * FROM merchants WHERE owner_user_id = ?${lock ? forUpdate : ''}`, user.id);
    const expected = body.expectedRejectedAt;
    if (!current) {
      if (user.accountMode === 'shop' || expected !== undefined) fail(409, 'merchant_exists');
      return;
    }
    if (current.status !== 'pending' || current.rejected_at == null) fail(409, 'merchant_exists');
    if (user.accountMode === 'personal') fail(403, 'forbidden');
    if ((user.accountMode === 'shop' || expected !== undefined) && expected !== Number(current.rejected_at)) fail(409, 'merchant_exists');
    checkShopVersion(current, body);
    return current;
  };
  // ACC-06 / MER-08: a customer applies; an admin approves. Merchant mode is this same account (MER-05), never a role switch.
  route('POST', '/api/merchant/apply', async ({ user, body }) => {
    if (user.accountMode !== 'shop') need(user, 'customer');
    needActive(user);
    await available();
    await deps.limit(deps.identityKey('merchant-apply', user.id), 5, DAY);
    await applicationTarget(user, body);
    const requestedKind = body.kind === undefined ? undefined : shopKindByKey(body.kind) ?? fail(409, 'category_closed');
    const category = requestedKind?.category ?? (shopCategories.includes(body.category) ? body.category : fail(409, 'category_closed'));
    if (!isServiceCity(body.city)) fail(400, 'invalid_city');
    if (!await shopTownOpen(String(body.city))) fail(409, 'shop_town_closed');
    const point = bookedPoint(body.point, body.city) ?? fail(400, 'invalid_input');
    if (servedCity(point) !== body.city) fail(409, 'shop_town_closed');
    const phone = normalizePhone(String(body.phone ?? '')) ?? fail(400, 'invalid_phone');
    const licenceNo = text(body.licenceNo, 60);
    const now = Date.now();
    const expires = licenceExpiry(body.licenceExpiresAt, now);
    const hours = applicationHours(body.hours);
    return inTx(async () => {
      if (db.backend === 'postgres') await db.one('SELECT id FROM users WHERE id = ? FOR UPDATE', user.id);
      const prior = await applicationTarget(user, body, true);
      if (prior) {
        await checkOriginalHours(Number(prior.id), body.expectedHours);
        await db.run(`UPDATE merchants SET name = ?, category = ?, kind = ?, city = ?, lat = ?, lng = ?, phone = ?, licence_no = ?, licence_expires_at = ?,
          rejected_at = NULL, reject_reason = NULL, updated_at = ? WHERE id = ?`, text(body.name, 80), category, requestedKind?.key ?? null, body.city, point.latitude, point.longitude,
          phone, licenceNo, expires, Math.max(now, Number(prior.updated_at) + 1), prior.id);
        if (hours) await saveHours(Number(prior.id), hours);
        await push(await adminIds(), 'attention', 0, '/admin/merchants');
        return { merchant: await merchantView((await db.one('SELECT * FROM merchants WHERE id = ?', prior.id))!, false, true) };
      }
      const id = Number((await db.run(`INSERT INTO merchants (owner_user_id, name, category, kind, city, lat, lng, phone, status, paused_new, min_order_agorot,
        delivery_fee_agorot, service_fee_agorot, commission_bps, prep_minutes, licence_no, licence_expires_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, user.id, text(body.name, 80), category, requestedKind?.key ?? null, body.city, point.latitude, point.longitude,
        phone, deps.profileModes ? 1 : 0, 3000, IN_CITY_DELIVERY_FARE * 100, 0, 1000, 20, licenceNo, expires, now, now)).lastInsertRowid);
      if (hours) await saveHours(id, hours);
      await push(await adminIds(), 'attention', 0, '/admin/merchants');
      return { merchant: await merchantView((await db.one('SELECT * FROM merchants WHERE id = ?', id))!, false, true) };
    });
  });
  route('GET', '/api/merchant', async ({ user }) => {
    if (user.accountMode !== 'shop') need(user, 'customer');
    if (!(await shopTables(db))) return { merchant: null };
    const m = await merchantOf(user.id);
    if (m && user.accountMode === 'personal') fail(403, 'forbidden');
    return { merchant: m ? await merchantView(m, false, true) : null };
  });
  // MER-02: the shop edits its catalogue, hours and the pause; prices are integer agorot (PAY-01).
  route('GET', '/api/merchant/catalogue', async ({ user }) => {
    const m = await needMerchant(user, true);
    return { items: (await db.all('SELECT * FROM merchant_items WHERE merchant_id = ? AND deleted_at IS NULL ORDER BY section, sort, id', m.id)).map(itemView) };
  });
  // Serialize counts and assignments with batch creation, moderation and account erasure.
  const catalogueOwner = async (user: User) => {
    const shop = await needMerchant(user, true);
    return await db.one(`SELECT * FROM merchants WHERE id = ? AND ${shopOwnerActive}${forUpdate}`, shop.id) ?? fail(403, 'not_merchant');
  };
  const photoInput = (value: unknown): string | null | undefined => {
    if (value == null) return value;
    const match = typeof value === 'string' && /^(?:\/media\/)?([0-9a-f]{64}\.(?:jpg|webp))$/.exec(value);
    return match ? match[1] : fail(400, 'invalid_photo');
  };
  const photoOwned = async (merchantId: number, value?: string | null) => {
    if (!value) return;
    const [hash, ext] = value.split('.');
    if (!await db.one('SELECT 1 FROM merchant_media WHERE merchant_id = ? AND sha256 = ? AND extension = ?', merchantId, hash, ext))
      fail(403, 'photo_not_owned');
  };
  const itemInput = (body: Row) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || (body.byWeight !== undefined && typeof body.byWeight !== 'boolean')
      || (body.available !== undefined && typeof body.available !== 'boolean')) fail(400, 'invalid_input');
    const nameAr = text(body.nameAr, 80);
    const price = agorot(body.priceAgorot, 1_000_000);
    if (price < 1) fail(400, 'invalid_input');
    const description = (value: unknown) => value === undefined ? undefined : (text(value, 160, false) || null);
    return { section: text(body.section, 40), nameAr, nameEn: text(body.nameEn, 80, false) || nameAr, price,
      byWeight: !!body.byWeight, available: body.available !== false, variantGroupsJson: variantGroupsInput(body.variantGroups), photo: photoInput(body.photo),
      descriptionAr: description(body.descriptionAr), descriptionEn: description(body.descriptionEn) };
  };
  const insertItem = async (merchantId: number, i: ReturnType<typeof itemInput>, requestId: string | null = null) => {
    const id = Number((await db.run(`INSERT INTO merchant_items (merchant_id, section, name_ar, name_en, price_agorot, by_weight, available, sort, updated_at, variant_groups, photo, description_ar, description_en${requestId ? ', client_request_id' : ''})
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?${requestId ? ', ?' : ''})`, merchantId, i.section, i.nameAr, i.nameEn, i.price, i.byWeight ? 1 : 0, i.available ? 1 : 0,
      Date.now(), i.variantGroupsJson ?? null, i.photo ?? null, i.descriptionAr ?? null, i.descriptionEn ?? null, ...(requestId ? [requestId] : []))).lastInsertRowid);
    return itemView((await db.one('SELECT * FROM merchant_items WHERE id = ?', id))!);
  };
  // Do not hold a write transaction for a slow upload. main reauthenticates after the last byte.
  async function readPhoto(user: User, req: IncomingMessage) {
    await needMerchant(user, true);
    await deps.limit(deps.identityKey('merchant-photo', user.id), 30, 10 * MINUTE);
    try { return { media: parseMedia(await readMediaBody(req), req.headers['content-type'] ?? '') }; }
    catch (error) { if (error instanceof MediaError) fail(error.status, error.message); throw error; }
  }
  route('POST', '/api/merchant/photos', async ({ user, body }) => inTx(async () => {
    const m = await catalogueOwner(user);
    try { return await recordMedia(db, m.id, body.media); }
    catch (error) { if (error instanceof MediaError) fail(error.status, error.message); throw error; }
  }));
  route('POST', '/api/merchant/items', async ({ user, body }) => inTx(async () => {
    const m = await catalogueOwner(user);
    const i = itemInput(body);
    const requestId = deps.profileModes ? text(body.requestId, 64) : null;
    if (requestId) {
      const item = await db.one('SELECT * FROM merchant_items WHERE merchant_id = ? AND client_request_id = ?', m.id, requestId);
      if (item) {
        // The same item again after a lost reply. The shop may have corrected the form meanwhile, so what it saves now is what stands.
        await photoOwned(m.id, i.photo);
        if (item.deleted_at != null) fail(409, 'item_deleted');
        await retainReplacedPhoto(db, m.id, item.photo, i.photo);
        await db.run('UPDATE merchant_items SET section = ?, name_ar = ?, name_en = ?, price_agorot = ?, by_weight = ?, variant_groups = ?, photo = ?, description_ar = ?, description_en = ?, updated_at = ? WHERE id = ?',
          i.section, i.nameAr, i.nameEn, i.price, i.byWeight ? 1 : 0, i.variantGroupsJson ?? null, i.photo ?? null,
          i.descriptionAr === undefined ? item.description_ar : i.descriptionAr, i.descriptionEn === undefined ? item.description_en : i.descriptionEn, Date.now(), item.id);
        return itemView((await db.one('SELECT * FROM merchant_items WHERE id = ?', item.id))!);
      }
    }
    await photoOwned(m.id, i.photo);
    if (Number((await db.one('SELECT COUNT(*) AS n FROM merchant_items WHERE merchant_id = ? AND deleted_at IS NULL', m.id))!.n) >= 500) fail(409, 'too_many_items');
    const created = await insertItem(m.id, i, requestId);
    await publishIfReady(db, Number(m.id));
    return created;
  }));
  // Keep the longer delete path ahead of the generic item update route. The
  // lightweight router resolves parameter prefixes in registration order.
  route('POST', '/api/merchant/items/:id/delete', async ({ user, params }) => inTx(async () => {
    const m = await catalogueOwner(user), id = Number(params[0]);
    const item = await db.one('SELECT id, deleted_at FROM merchant_items WHERE id = ? AND merchant_id = ?', id, m.id) ?? fail(404, 'not_found');
    if (item.deleted_at != null) return { ok: true };
    if (await db.one(`SELECT 1 FROM shop_lines l JOIN shop_orders s ON s.order_id = l.order_id JOIN orders o ON o.id = s.order_id
      WHERE l.item_id = ? AND o.status NOT IN ('completed','cancelled','returned') AND COALESCE(s.merchant_state, '') <> 'handed_over' LIMIT 1`, id)) fail(409, 'item_in_open_order');
    await db.run('UPDATE merchant_items SET deleted_at = ?, available = 0, unavailable_until = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NULL', Date.now(), Date.now(), id);
    return { ok: true };
  }));
  route('POST', '/api/merchant/items/:id', async ({ user, params, body }) => inTx(async () => {
    const m = await catalogueOwner(user);
    const item = await db.one('SELECT * FROM merchant_items WHERE id = ? AND merchant_id = ?', Number(params[0]), m.id) ?? fail(404, 'not_found');
    if (item.deleted_at != null) fail(404, 'not_found');
    // Availability alone is the common edit (the HAAT/Souq "out of stock" toggle); a full edit sends every field.
    if (typeof body.available === 'boolean' && Object.keys(body).every(key => key === 'available' || key === 'until')) {
      const until = body.available ? null : body.until === '2h' ? Date.now() + 2 * 60 * MINUTE : body.until === 'today' ? nextHebronMidnight(Date.now()) : null;
      if (!body.available && body.until !== undefined && body.until !== null && body.until !== '2h' && body.until !== 'today') fail(400, 'invalid_input');
      await db.run('UPDATE merchant_items SET available = ?, unavailable_until = ?, updated_at = ? WHERE id = ?', body.available ? 1 : 0, until, Date.now(), item.id);
    } else {
      const i = itemInput(body);
      const photo = i.photo === undefined ? item.photo : i.photo;
      await photoOwned(Number(m.id), photo);
      await retainReplacedPhoto(db, m.id, item.photo, photo);
      // Older clients echo their stock snapshot in full edits. Only the dedicated toggle writes stock; omitted variantGroups preserves existing variants.
      const nextVariantGroups = i.variantGroupsJson === undefined ? (item.variant_groups ?? null) : i.variantGroupsJson;
      await db.run(`UPDATE merchant_items SET section = ?, name_ar = ?, name_en = ?, price_agorot = ?, by_weight = ?, variant_groups = ?, photo = ?, description_ar = ?, description_en = ?, updated_at = ? WHERE id = ?`,
        i.section, i.nameAr, i.nameEn, i.price, i.byWeight ? 1 : 0, nextVariantGroups, photo,
        i.descriptionAr === undefined ? item.description_ar : i.descriptionAr, i.descriptionEn === undefined ? item.description_en : i.descriptionEn, Date.now(), item.id);
    }
    await publishIfReady(db, Number(m.id));
    return itemView((await db.one('SELECT * FROM merchant_items WHERE id = ?', item.id))!);
  }));
  route('POST', '/api/merchant/items/batch', async ({ user, body }) => inTx(async () => {
    const m = await catalogueOwner(user);
    if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 40) fail(400, 'invalid_input');
    const requestId = text(body.requestId, 64);
    const items: ReturnType<typeof itemInput>[] = body.items.map(itemInput);
    const digest = createHash('sha256').update(JSON.stringify(items)).digest('hex');
    const prior = await db.one('SELECT result FROM merchant_item_batches WHERE merchant_id = ? AND request_id = ?', m.id, requestId);
    if (prior) {
      const saved = JSON.parse(prior.result);
      if (saved.digest !== digest) fail(409, 'idempotency_conflict');
      return saved.response;
    }
    const count = Number((await db.one('SELECT COUNT(*) AS n FROM merchant_items WHERE merchant_id = ? AND deleted_at IS NULL', m.id))!.n);
    if (count + items.length > 500) fail(409, 'too_many_items');
    for (const item of items) await photoOwned(m.id, item.photo);
    const created: MerchantItem[] = [];
    for (const item of items) created.push(await insertItem(m.id, item));
    const response = { items: created };
    await db.run('INSERT INTO merchant_item_batches (merchant_id, request_id, result, created_at) VALUES (?, ?, ?, ?)',
      m.id, requestId, JSON.stringify({ digest, response }), Date.now());
    await publishIfReady(db, Number(m.id));
    return response;
  }));
  route('POST', '/api/merchant/settings', async ({ user, body }) => {
    // One tap, one change: a refused part leaves none of the others saved, on PostgreSQL too.
    return inTx(() => db.savepoint(async () => {
      const m = await catalogueOwner(user);
      if (body.prepMinutes !== undefined) {
        if (!Number.isInteger(body.prepMinutes) || body.prepMinutes < 1 || body.prepMinutes > 180) fail(400, 'invalid_input');
        await db.run('UPDATE merchants SET prep_minutes = ?, updated_at = ? WHERE id = ?', body.prepMinutes, Date.now(), m.id);
      }
      const hours = hoursInput(body.hours);
      await saveShopDay(db, Number(m.id), body, fail);
      if (hours?.length === 0) fail(deps.profileModes ? 409 : 400, deps.profileModes ? 'shop_hours_required' : 'invalid_input');
      if (hours) {
        await checkOriginalHours(Number(m.id), body.expectedHours);
        await saveHours(Number(m.id), hours);
      }
      if (body.paused !== undefined) {
        if (deps.profileModes && typeof body.paused !== 'boolean') fail(400, 'invalid_input');
        if (!body.paused && !await shopTownOpen(String(m.city))) fail(409, 'shop_town_closed');
        if (deps.profileModes && !body.paused) {
          if (m.status !== 'active') fail(409, 'shop_approval_required');
          if (!licenceValid(m)) fail(409, 'licence_expired');
          if (!(await hoursOf(m.id)).length) fail(409, 'shop_hours_required');
          if (!await db.one('SELECT 1 FROM merchant_items WHERE merchant_id = ? AND available = 1 AND deleted_at IS NULL LIMIT 1', m.id)) fail(409, 'shop_stock_required');
          await db.run('UPDATE merchants SET auto_publish = 1, paused_new = 0, updated_at = ? WHERE id = ?', Date.now(), m.id);
        } else if (body.paused) {
          await db.run('UPDATE merchants SET auto_publish = 0, paused_new = 1, updated_at = ? WHERE id = ?', Date.now(), m.id);
        }
        await db.run('UPDATE merchants SET paused_new = ?, updated_at = ? WHERE id = ?', body.paused ? 1 : 0, Date.now(), m.id);
      }
      if (hours || body.paused === false) await publishIfReady(db, Number(m.id));
      if (body.cover !== undefined) {
        const cover = photoInput(body.cover) ?? null;
        await photoOwned(Number(m.id), cover);
        await retainReplacedPhoto(db, m.id, m.cover, cover);
        await db.run('UPDATE merchants SET cover = ?, updated_at = ? WHERE id = ?', cover, Date.now(), m.id);
      }
      return { merchant: await merchantView((await db.one('SELECT * FROM merchants WHERE id = ?', m.id))!, false, true) };
    }));
  });

  // ---------- browse (customer) ----------
  async function browse(user: User, query: URLSearchParams) {
    need(user, 'customer', 'admin'); await available();
    const city = query.get('city');
    if (city !== null && !isServiceCity(city)) fail(400, 'invalid_city');
    const openTowns = await townPolicy();
    const towns = serviceCities.filter(item => (!city || item.id === city) && openTowns.has(item.id));
    const rows = towns.length ? await db.all(`SELECT * FROM merchants WHERE status IN ('active','paused') AND ${shopOwnerActive} ${deps.profileModes ? 'AND published_at IS NOT NULL' : ''}
      AND city IN (${towns.map(() => '?').join(',')}) ORDER BY name LIMIT 200`, ...towns.map(item => item.id)) : [];
    const merchantIds = rows.map(m => Number(m.id));
    const hoursByMerchant = new Map<number, Row[]>();
    const stockedMerchants = new Set<number>();
    if (merchantIds.length) {
      const ph = merchantIds.map(() => '?').join(',');
      for (const h of await db.all(`SELECT merchant_id, weekday, open_min, close_min FROM merchant_hours WHERE merchant_id IN (${ph}) ORDER BY merchant_id, weekday, open_min`, ...merchantIds)) {
        const mid = Number(h.merchant_id);
        const list = hoursByMerchant.get(mid) ?? [];
        list.push(h);
        hoursByMerchant.set(mid, list);
      }
      if (deps.profileModes) {
        for (const s of await db.all(`SELECT DISTINCT merchant_id FROM merchant_items WHERE available = 1 AND deleted_at IS NULL AND merchant_id IN (${ph})`, ...merchantIds))
          stockedMerchants.add(Number(s.merchant_id));
      }
    }
    const ratings = new Map<number, { rating: number | null; ratingCount: number | null }>();
    if (merchantIds.length) {
      const ph = merchantIds.map(() => '?').join(',');
      for (const row of await db.all(`SELECT merchant_id, COUNT(merchant_rating) AS rating_count, AVG(merchant_rating) AS rating
        FROM shop_orders WHERE merchant_id IN (${ph}) GROUP BY merchant_id`, ...merchantIds)) {
        const count = Number(row.rating_count);
        ratings.set(Number(row.merchant_id), { rating: count >= 3 ? Math.round(Number(row.rating) * 10) / 10 : null, ratingCount: count >= 3 ? count : null });
      }
    }
    const days = await shopDays(db, merchantIds);
    const merchants = await Promise.all(rows.map(m => merchantView(m, false, false, {
      day: days.get(Number(m.id)),
      hours: hoursByMerchant.get(Number(m.id)) ?? [],
      stocked: !deps.profileModes || stockedMerchants.has(Number(m.id)),
      ...(ratings.get(Number(m.id)) ?? { rating: null, ratingCount: null }),
    })));
    return { town: !city && towns.length === 1 ? towns[0]!.id : null, merchants: deps.profileModes ? merchants.sort((a, b) => Number(b.open) - Number(a.open)) : merchants };
  }
  route('GET', '/api/shop/merchants', async ({ user, query }) => browse(user, query));
  route('GET', '/api/shop/merchants/:id', async ({ user, params }) => {
    need(user, 'customer', 'admin'); await available();
    const m = await db.one(`SELECT * FROM merchants WHERE id = ? AND status IN ('active','paused') AND ${shopOwnerActive} ${deps.profileModes ? 'AND published_at IS NOT NULL' : ''}`, Number(params[0])) ?? fail(404, 'not_found');
    if (!isServiceCity(m.city) || !await shopTownOpen(String(m.city))) fail(404, 'not_found');
    const items = await db.all('SELECT * FROM merchant_items WHERE merchant_id = ? AND deleted_at IS NULL ORDER BY section, sort, id', m.id);
    const popular = await db.all(`SELECT l.item_id, COUNT(DISTINCT l.order_id) AS orders
      FROM shop_lines l JOIN shop_orders s ON s.order_id = l.order_id JOIN orders o ON o.id = l.order_id
      JOIN merchant_items i ON i.id = l.item_id
      WHERE s.merchant_id = ? AND o.status = 'completed' AND o.completed_at > ? AND i.available = 1 AND i.deleted_at IS NULL AND l.removed = 0
      GROUP BY l.item_id HAVING COUNT(DISTINCT l.order_id) >= 3 ORDER BY orders DESC, l.item_id LIMIT 4`, m.id, Date.now() - 30 * DAY);
    const popularItemIds = popular.length >= 2 ? popular.map(row => Number(row.item_id)) : [];
    const ratingRow = await db.one('SELECT COUNT(merchant_rating) AS rating_count, AVG(merchant_rating) AS rating FROM shop_orders WHERE merchant_id = ?', m.id);
    const ratingCount = Number(ratingRow?.rating_count ?? 0);
    const merchant = await merchantView(m);
    return { merchant: { ...merchant, rating: ratingCount >= 3 ? Math.round(Number(ratingRow?.rating) * 10) / 10 : null, ratingCount: ratingCount >= 3 ? ratingCount : null }, items: items.map(itemView), popularItemIds };
  });
  route('GET', '/api/shop/search', async ({ user, query }) => {
    need(user, 'customer', 'admin'); await available();
    await deps.readLimit(deps.identityKey('shop-search', user.id), 240, 10 * MINUTE); // each search reads every open shop's names
    const { merchants: visible } = await browse(user, query);
    const q = normalizeSearch(text(query.get('q'), 80, false));
    if (!q) return { merchants: [], items: [] };
    const open = visible.filter(m => m.open);
    const merchants = open.filter(m => normalizeSearch(m.name).includes(q)).slice(0, 50);
    if (!open.length) return { merchants, items: [] };
    const shops = new Map(open.map(m => [m.id, m.name]));
    // Search names only (at most 200 visible shops × 500 items). Never load
    const names = await db.all(`SELECT id, name_ar, name_en FROM merchant_items WHERE available = 1 AND deleted_at IS NULL
      AND merchant_id IN (${open.map(() => '?').join(',')}) ORDER BY merchant_id, section, sort, id LIMIT 100000`, ...shops.keys());
    const ids: number[] = [];
    for (const row of names) {
      if (normalizeSearch(row.name_ar).includes(q) || normalizeSearch(row.name_en).includes(q)) ids.push(row.id);
      if (ids.length === 50) break;
    }
    const rows = ids.length ? await db.all(`SELECT * FROM merchant_items WHERE available = 1 AND deleted_at IS NULL AND id IN (${ids.map(() => '?').join(',')})
      ORDER BY merchant_id, section, sort, id`, ...ids) : [];
    return { merchants, items: rows.map(row => ({ ...itemView(row), merchantId: row.merchant_id, merchantName: shops.get(row.merchant_id) })) };
  });

  // ---------- order reads ----------
  /** The minimum an order is held to: the one it was placed under, and none once its customer approved less. Older orders keep the shop's. */
  const minimumOf = (s: Row, m: Row) => Number(s.min_order_agorot ?? m.min_order_agorot);
  const liftMinimum = async (orderId: number, goods: number, minimum: number) => { if (goods < minimum) await db.run('UPDATE shop_orders SET min_order_agorot = 0 WHERE order_id = ?', orderId); };
  const shopRow = (orderId: number) => db.one(`SELECT s.*, (SELECT MAX(id) FROM shop_snapshots WHERE order_id = s.order_id) AS basket_revision, (SELECT id FROM shop_snapshots WHERE order_id = s.order_id AND reason = 'ready'
    ORDER BY id DESC LIMIT 1) AS ready_snapshot_id FROM shop_orders s WHERE s.order_id = ?`, orderId);
  const linesOf = async (orderId: number) => (await db.all('SELECT l.*, i.photo FROM shop_lines l LEFT JOIN merchant_items i ON i.id = l.item_id WHERE l.order_id = ? ORDER BY l.id', orderId)).map(lineView);
  const snapshot = async (orderId: number, reason: string, s?: Row) => {
    const lines = await linesOf(orderId);
    await db.run('INSERT INTO shop_snapshots (order_id, reason, goods_agorot, body, created_at) VALUES (?, ?, ?, ?, ?)',
      orderId, reason, goodsOf(lines), JSON.stringify({ lines, packages: s?.packing ? JSON.parse(s.packing) : null }), Date.now());
  };
  /** Batch-loads shop order sub-records so list endpoints avoid per-row N+1 queries. */
  async function preload(orderIds: number[]): Promise<ShopBatch | undefined> {
    const ids = [...new Set(orderIds.filter(id => Number.isSafeInteger(id) && id > 0))];
    if (!ids.length || !(await shopTables(db))) return undefined;
    const ph = ids.map(() => '?').join(',');
    const shopRows = await db.all(`SELECT s.*, (SELECT MAX(id) FROM shop_snapshots WHERE order_id = s.order_id) AS basket_revision, (SELECT id FROM shop_snapshots WHERE order_id = s.order_id AND reason = 'ready'
      ORDER BY id DESC LIMIT 1) AS ready_snapshot_id, (SELECT COALESCE(SUM(amount_agorot), 0) FROM shop_ledger WHERE order_id = s.order_id AND kind = 'refund') AS refund_total FROM shop_orders s WHERE s.order_id IN (${ph})`, ...ids);
    const shopOrders = new Map(shopRows.map(s => [Number(s.order_id), s]));
    const merchantIds = [...new Set(shopRows.map(s => Number(s.merchant_id)))];
    const merchants = new Map<number, Row>();
    if (merchantIds.length) {
      const mph = merchantIds.map(() => '?').join(',');
      for (const m of await db.all(`SELECT id, owner_user_id, name, lat, lng, status, paused_new, licence_expires_at, min_order_agorot FROM merchants WHERE id IN (${mph})`, ...merchantIds))
        merchants.set(Number(m.id), m);
    }
    const lines = new Map<number, ShopLine[]>();
    for (const l of await db.all(`SELECT l.*, i.photo FROM shop_lines l LEFT JOIN merchant_items i ON i.id = l.item_id WHERE l.order_id IN (${ph}) ORDER BY l.order_id, l.id`, ...ids)) {
      const oid = Number(l.order_id);
      const list = lines.get(oid) ?? [];
      list.push(lineView(l));
      lines.set(oid, list);
    }
    const awaitingIds = shopRows.filter(s => s.merchant_state === 'awaiting_approval').map(s => Number(s.order_id));
    const changes = new Map<number, Row>();
    if (awaitingIds.length) {
      const cph = awaitingIds.map(() => '?').join(',');
      for (const c of await db.all(`SELECT * FROM shop_changes WHERE order_id IN (${cph}) AND status = 'pending' ORDER BY id DESC`, ...awaitingIds))
        if (!changes.has(Number(c.order_id))) changes.set(Number(c.order_id), c);
    }
    const faults = new Map<number, Row>();
    for (const f of await db.all(`SELECT order_id, result FROM shop_faults WHERE order_id IN (${ph})`, ...ids))
      faults.set(Number(f.order_id), f);
    return { shopOrders, merchants, lines, changes, faults };
  }
  /** Who this viewer is on the order; null when they may not see it. */
  async function roleOn(r: Row, viewer: User, s?: Row | null, m?: Row | null): Promise<ShopView['role'] | null> {
    if (viewer.role === 'admin') return 'admin';
    if (viewer.id === r.customer_id && (!viewer.accountMode || viewer.accountMode === 'personal')) return 'customer';
    if (viewer.id === r.driver_id && (!viewer.accountMode || viewer.accountMode === 'captain')) return 'driver';
    if (viewer.role === 'driver' && r.status === 'searching') return 'driver'; // a job card: getOrder already decided they may see it
    const shopOrder = s !== undefined ? s : await shopRow(r.id);
    if ((!viewer.accountMode || viewer.accountMode === 'shop') && shopOrder) {
      if (m !== undefined) return m && Number(m.owner_user_id) === viewer.id ? 'merchant' : null;
      if (await db.one('SELECT 1 FROM merchants WHERE id = ? AND owner_user_id = ?', shopOrder.merchant_id, viewer.id)) return 'merchant';
    }
    return null;
  }
  /** The shop part of an order for this viewer: codes only for who may hold them (§2.1a), never for the captain. */
  async function view(r: Row, viewer: User, driverTrackingEnded: boolean, batch?: ShopBatch): Promise<ShopView | null> {
    if (r.service !== 'shop' || !(await shopTables(db))) return null;
    const s = batch ? batch.shopOrders.get(Number(r.id)) : await shopRow(r.id);
    if (!s) return null;
    const m = (batch ? batch.merchants.get(Number(s.merchant_id)) : await db.one('SELECT id, owner_user_id, name, lat, lng, status, paused_new, licence_expires_at, min_order_agorot FROM merchants WHERE id = ?', s.merchant_id))!;
    if (!m) return null;
    const role = await roleOn(r, viewer, s, m);
    if (!role) return null;
    const lines = batch ? (batch.lines.get(Number(r.id)) ?? []) : await linesOf(r.id);
    const c = s.merchant_state === 'awaiting_approval'
      ? (batch ? batch.changes.get(Number(r.id)) ?? null : await db.one("SELECT * FROM shop_changes WHERE order_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1", r.id))
      : null;
    const acceptanceOpen = role === 'merchant' && r.status === 'requested' && !s.merchant_state && !s.accept_extended;
    let change: ShopChange | null = null;
    if (c) {
      const p = JSON.parse(c.payload);
      const batchItems = p.batch && Array.isArray(p.items)
        ? (p.items as Row[]).map(item => ({
            lineId: Number(item.lineId),
            kind: item.kind as 'removal' | 'weight' | 'substitution',
            nameAr: String(item.nameAr),
            nameEn: String(item.nameEn),
            ...(item.fromNameAr != null && { fromNameAr: String(item.fromNameAr) }),
            ...(item.fromNameEn != null && { fromNameEn: String(item.fromNameEn) }),
            fromAgorot: Number(item.fromAgorot),
            toAgorot: Number(item.toAgorot),
          }))
        : undefined;
      change = { id: Number(c.id), lineId: Number(c.line_id), kind: c.kind, nameAr: p.nameAr, nameEn: p.nameEn, fromAgorot: p.fromAgorot, toAgorot: p.toAgorot,
        minimumAgorot: minimumOf(s, m),
        ...(p.fromNameAr != null && { fromNameAr: String(p.fromNameAr), fromNameEn: String(p.fromNameEn) }),
        goodsAfterAgorot: p.goodsAfter, expiresAt: Number(c.expires_at), extended: !!c.extended,
        ...(batchItems && { batchItems }),
        ...(role === 'customer' && !c.extended && { extensionMinutes: (await settings()).shopConsentMinutes }) };
    }
    const goods = goodsOf(lines);
    const fault = batch ? batch.faults.get(Number(r.id)) : await db.one('SELECT result FROM shop_faults WHERE order_id = ?', r.id);
    const refundTotal = role === 'customer' || role === 'admin'
      ? (batch ? Number(s.refund_total ?? 0) : Number((await db.one("SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger WHERE order_id = ? AND kind = 'refund'", r.id))?.n ?? 0))
      : 0;
    const refundAgorot = Math.max(0, -refundTotal);
    const review = role === 'customer' || role === 'admin'
      ? (r.dispute_status === 'open' ? 'open' : r.dispute_status ? 'done' : null) as 'open' | 'done' | null
      : null;
    const canSeeReturnCode = role === 'admin' || (role === 'merchant' && !driverTrackingEnded);
    const handoverStarted = s.merchant_state === 'handed_over' || ['cancelled', 'in_transit', 'completed', 'returning', 'returned'].includes(String(r.status));
    const accepted = s.accepted_at != null && s.merchant_state != null;
    const prepDue = accepted && s.prep_minutes != null
      ? prepDueAt(Number(s.accepted_at), Number(s.prep_minutes), Number(s.paused_ms ?? 0), Date.now(), s.paused_at == null ? null : Number(s.paused_at)) : null;
    let captainEtaMinutes: number | undefined;
    if (role === 'merchant' && r.driver_id != null && ['assigned', 'at_pickup'].includes(String(r.status)) && r.loc_lat != null && r.loc_lng != null
      && r.loc_at != null && Date.now() - Number(r.loc_at) <= 120_000) {
      const from = { latitude: Number(r.loc_lat), longitude: Number(r.loc_lng) };
      if (batch) captainEtaMinutes = Math.max(1, Math.ceil(crowKm(from, merchantPoint(m)) / 30 * 60));
      else if (deps.dispatchPickupEta) {
        try { captainEtaMinutes = Math.ceil((await deps.dispatchPickupEta(from, merchantPoint(m))).seconds / 60); } catch { /* an ETA is optional */ }
      }
    }
    return {
      merchantId: Number(s.merchant_id), merchantName: m.name,
      merchantPoint: (role === 'customer' && s.merchant_state) || (role === 'driver' && viewer.id === r.driver_id) || role === 'merchant' || role === 'admin'
        ? { latitude: m.lat, longitude: m.lng } : null,
      state: s.merchant_state ?? null, acceptDeadline: Number(s.accept_deadline), acceptExtended: !!s.accept_extended,
      ...(deps.profileModes && role === 'merchant' && r.status === 'requested' && !s.merchant_state &&
        { shopAcceptUntil: m.status === 'active' && !m.paused_new ? Number(m.licence_expires_at) : 0 }),
      ...(acceptanceOpen && { acceptExtensionMinutes: (await settings()).shopAcceptMinutes }),
      prepMinutes: s.prep_minutes == null ? null : Number(s.prep_minutes), acceptedAt: s.accepted_at ?? null, readyAt: s.ready_at ?? null, handedOverAt: s.handed_over_at ?? null,
      goodsEstimateAgorot: Number(s.goods_estimate_agorot), goodsCapAgorot: Number(s.goods_cap_agorot), goodsAgorot: goods,
      deliveryFeeAgorot: Number(s.delivery_fee_agorot), serviceFeeAgorot: Number(s.service_fee_agorot),
      ...(r.recommended_price != null && Math.round(Number(r.recommended_price) * 100) > Number(s.delivery_fee_agorot)
        ? { originalDeliveryFeeAgorot: Math.round(Number(r.recommended_price) * 100) } : {}),
      cashAgorot: goods + Number(s.delivery_fee_agorot) + Number(s.service_fee_agorot),
      ...(role === 'merchant' && { minimumAgorot: minimumOf(s, m) }),
      // The captain sees what to collect and how many packages, not the basket's names until they hold it.
      lines: role === 'driver' && viewer.id !== r.driver_id ? [] : lines,
      change: role === 'driver' ? null : change, cancelReason: s.cancel_reason ?? null, handoverException: s.handover_exception ?? null,
      handoverOverdue: role === 'admin' && !!s.handover_exception && await handoverOverdue(r.id), // DLV-13: support decides now
      ...(role === 'admin' && s.handover_exception ? { handoverExceptionAt: await openExceptionAt(r.id) } : {}), // the episode a decision binds to
      ...(role === 'merchant' && r.status === 'returned' ? { office: await officeState(db, r.id) } : {}),
      packages: s.packing ? JSON.parse(s.packing) : null,
      ...(role === 'driver' && s.merchant_state === 'ready' && { readySnapshotId: Number(s.ready_snapshot_id ?? 0) }),
      pickupCode: role === 'merchant' || role === 'admin' ? s.pickup_code : null,
      returnCode: canSeeReturnCode && r.status === 'returning' ? r.return_code ?? null : null,
      merchantRating: s.merchant_rating ?? null,
      customerRatingByMerchant: role === 'merchant' || role === 'admin' ? s.customer_rating_by_merchant ?? null : null, fault: (fault?.result as ShopFault) ?? null,
      review, refundAgorot,
      ...(role === 'merchant' && !['completed', 'cancelled', 'returned'].includes(String(r.status)) && { shopNote: String(r.detail ?? '') }),
      ...(role === 'merchant' && accepted && !handoverStarted && { landmark: r.dropoff_note ?? null, customerPhone: r.contact ?? r.recipient_phone ?? null }),
      ...(role === 'merchant' && accepted && { prepDueAt: prepDue, prepPaused: s.paused_at != null, ...(captainEtaMinutes === undefined ? {} : { captainEtaMinutes }) }),
      ...await cancellationView(db, { viewer, role, order: r, shop: s }),
      canCancel: role === 'customer' && r.status === 'requested' && !s.merchant_state,
      canEditLines: role === 'customer' && r.status === 'requested' && !s.merchant_state,
      ...(role === 'customer' && r.status === 'requested' && !s.merchant_state && { basketRevision: Number(s.basket_revision) }), // an edit names the basket it was made from
      role,
    };
  }
  /** getOrder's visibility rule: the shop that owns the order sees it too. */
  async function merchantSees(r: Row, viewer: User) {
    if (r.service !== 'shop' || viewer.role !== 'customer' || !(await shopTables(db))) return false;
    return (await roleOn(r, viewer)) === 'merchant';
  }

  async function driverExcluded(orderId: number, driverId: number) {
    if (!(await shopTables(db))) return false;
    return !!await db.one(`SELECT 1 FROM shop_orders s JOIN merchants m ON m.id = s.merchant_id WHERE s.order_id = ?
      AND (m.owner_user_id = ? OR s.paused_at IS NOT NULL OR s.merchant_state = 'awaiting_approval')`, orderId, driverId);
  }
  async function jobPaused(orderId: number) {
    if (!(await shopTables(db))) return false;
    return !!await db.one(`SELECT 1 FROM shop_orders WHERE order_id = ? AND (paused_at IS NOT NULL OR merchant_state = 'awaiting_approval')`, orderId);
  }

  // ---------- place (called by createOrder inside the booking transaction) ----------
  type LineInput = { itemId: number; qtyMilli: number; policy: ShopPolicy; expectedByWeight?: boolean; expectedUnitAgorot?: number; variants?: VariantSelection[] };
  const lineInputs = (v: unknown, requireTerms = false): LineInput[] => {
    if (!Array.isArray(v) || v.length < 1 || v.length > 50) fail(400, 'invalid_input');
    return (v as Row[]).map(l => {
      if (!Number.isSafeInteger(l.itemId) || !Number.isSafeInteger(l.qtyMilli) || !shopPolicies.includes(l.policy)) fail(400, 'invalid_input');
      const quoted = l.expectedByWeight !== undefined || l.expectedUnitAgorot !== undefined;
      if (requireTerms && !quoted) fail(400, 'invalid_input');
      if (quoted && (typeof l.expectedByWeight !== 'boolean' || !Number.isSafeInteger(l.expectedUnitAgorot) || l.expectedUnitAgorot < 0)) fail(400, 'invalid_input');
      if (l.variants !== undefined && !Array.isArray(l.variants)) fail(400, 'invalid_input');
      return { itemId: l.itemId as number, qtyMilli: l.qtyMilli as number, policy: l.policy as ShopPolicy,
        ...(quoted && { expectedByWeight: l.expectedByWeight as boolean, expectedUnitAgorot: l.expectedUnitAgorot as number }),
        ...(l.variants !== undefined && { variants: l.variants as VariantSelection[] }) };
    });
  };
  // One bounded catalogue read for all lines: do not mix revisions across individually awaited item queries.
  const catalogueFor = async (merchantId: number, itemIds: number[]) => {
    const ids = [...new Set(itemIds)];
    const rows = ids.length ? await db.all(`SELECT * FROM merchant_items WHERE merchant_id = ? AND deleted_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`, merchantId, ...ids) : [];
    return new Map(rows.map(i => [Number(i.id), i]));
  };
  /** Prices the basket from the shop's current items (including modifier variants). Weighed: 50 g to 50 kg; counted: whole units up to 99. */
  const pricedLines = async (merchantId: number, inputs: LineInput[]) => {
    const out = [], catalogue = await catalogueFor(merchantId, inputs.map(l => l.itemId));
    for (const l of inputs) {
      const item = catalogue.get(l.itemId) ?? fail(409, 'unavailable_item');
      if (!item.available) fail(409, 'unavailable_item');
      const byWeight = !!item.by_weight;
      const parsedGroups = parseVariantGroupsStrict(item.variant_groups);
      if (!parsedGroups.ok) return fail(409, 'unavailable_item');
      const groups = parsedGroups.groups;
      let unit = Number(item.price_agorot);
      let nameAr = String(item.name_ar);
      let nameEn = String(item.name_en);
      if (groups.length > 0) {
        const priced = priceItemWithVariants(unit, groups, l.variants ?? []);
        if (!priced.ok) {
          if (priced.code === 'option_unavailable') return fail(409, 'unavailable_item');
          return fail(400, 'invalid_input');
        }
        unit = priced.unitAgorot;
        if (priced.summaryAr) nameAr = `${nameAr} · ${priced.summaryAr}`;
        if (priced.summaryEn) nameEn = `${nameEn} · ${priced.summaryEn}`;
      } else if (l.variants && l.variants.length > 0) {
        return fail(400, 'invalid_input');
      }
      if (l.expectedByWeight !== undefined && (l.expectedByWeight !== byWeight || l.expectedUnitAgorot !== unit)) fail(409, 'price_changed');
      if (!wholeQty(byWeight, l.qtyMilli)) fail(400, 'invalid_input');
      out.push({ ...l, item, byWeight, unit, nameAr, nameEn, estimate: lineAgorot(unit, l.qtyMilli) });
    }
    return out;
  };
  const wholeQty = (byWeight: boolean, qty: number) => byWeight ? qty >= 50 && qty <= 50_000 : qty >= 1000 && qty <= 99_000 && qty % 1000 === 0;
  /** A line kept through an edit keeps the terms it was ordered at, its chosen options included: changing a quantity never drops or
   *  reprices them. Current apps name each line and the basket revision it was read from (checked by the caller). 1.1.18 and 1.1.19 send
   *  the lines they keep in saved order, without options or IDs. That says which is which only while the item still has exactly the
   *  lines it was ordered with, on their screen and here: after any removal or replacement the edit is refused. They also repeat the
   *  quantity of every line they leave alone, so one this line had before may be an old screen, not a choice: it is refused too. */
  const editedLines = async (merchantId: number, orderId: number, raw: unknown, saved: Row[]) => {
    const inputs = lineInputs(raw), ids = (raw as Row[]).map(l => l.lineId as number | undefined), named = ids.filter(id => id !== undefined);
    if (named.some(id => !Number.isSafeInteger(id)) || new Set(named).size !== named.length) fail(400, 'invalid_input');
    const plain = inputs.filter((l, i) => ids[i] === undefined && l.variants === undefined);
    const linesOfItem = (lines: { id: unknown; itemId: unknown }[], itemId: number) => lines.filter(l => Number(l.itemId) === itemId).map(l => Number(l.id)).join();
    const history = plain.length ? (await db.all('SELECT body FROM shop_snapshots WHERE order_id = ?', orderId)).map(s => JSON.parse(s.body).lines as ShopLine[]) : [];
    const now = saved.map(s => ({ id: s.id, itemId: s.item_id }));
    const kept = inputs.map((l, i) => {
      if (ids[i] !== undefined) return saved.find(s => Number(s.id) === ids[i] && Number(s.item_id) === l.itemId) ?? fail(409, 'order_changed');
      if (l.variants !== undefined) return undefined; // options chosen anew are priced from the shelf
      const same = saved.filter(s => Number(s.item_id) === l.itemId && !named.includes(Number(s.id))), sent = plain.filter(o => o.itemId === l.itemId);
      if (history.some(lines => linesOfItem(lines, l.itemId) !== linesOfItem(now, l.itemId))) fail(409, 'edit_closed');
      if (!same.length) return undefined;
      if (sent.length !== same.length) fail(409, 'edit_closed');
      const line = same[sent.indexOf(l)], asSent = (qtyMilli: unknown, policy: unknown) => Number(qtyMilli) === l.qtyMilli && policy === l.policy;
      if (!asSent(line.qty_milli, line.policy) && history.some(lines => lines.some(old => old.id === Number(line.id) && asSent(old.qtyMilli, old.policy)))) fail(409, 'edit_closed');
      return line;
    });
    const catalogue = await catalogueFor(merchantId, inputs.map(l => l.itemId)), fresh = await pricedLines(merchantId, inputs.filter((_, i) => !kept[i]));
    return inputs.map((l, i) => {
      const line = kept[i];
      if (!line) return { ...fresh.shift()!, id: undefined };
      if (!catalogue.get(l.itemId)?.available) fail(409, 'unavailable_item');
      const byWeight = !!line.by_weight, unit = Number(line.unit_agorot);
      if (l.expectedByWeight !== undefined && (l.expectedByWeight !== byWeight || l.expectedUnitAgorot !== unit)) fail(409, 'price_changed');
      if (!wholeQty(byWeight, l.qtyMilli)) fail(400, 'invalid_input');
      return { ...l, id: Number(line.id), byWeight, unit, nameAr: String(line.name_ar), nameEn: String(line.name_en), estimate: lineAgorot(unit, l.qtyMilli) };
    });
  };
  /** PAY-09: two refused-or-absent shop orders in 30 days with fault `none` pause cash shop orders until support reviews them. */
  // Compare the JSON number itself. Malformed details, quoted IDs and other customers never lift a pause.
  const reviewedCustomer = db.backend === 'postgres'
    ? "CASE WHEN e.detail IS JSON OBJECT THEN (e.detail::json -> 'customerId')::text END"
    : "CASE WHEN json_valid(e.detail) THEN e.detail -> '$.customerId' END";
  // A dispute changes updated_at, but never the date of the original return.
  const cashPaused = async (customerId: number, now: number) => Number((await db.one(`SELECT COUNT(*) AS n FROM orders o JOIN shop_faults f ON f.order_id = o.id
    WHERE o.customer_id = ? AND o.service = 'shop' AND o.exception_reason IN ('refused','absent') AND f.result = 'none'
    AND COALESCE(o.completed_at, o.updated_at) > ? AND NOT EXISTS (SELECT 1 FROM security_events e
      WHERE e.order_id IS NULL AND e.action = 'SHOP_CASH_REVIEWED' AND ${reviewedCustomer} = ?
        AND e.created_at > COALESCE(o.completed_at, o.updated_at))`, customerId, now - 30 * DAY, String(customerId)))!.n) >= 2;

  /** `paymentMethod` is the rail createOrder already validated against the market (Horizon 2 Pillar 4); omitted is cash. */
  async function place(user: User, body: Row, paymentMethod: PaymentRailId = 'cash'): Promise<number> {
    await available();
    if (body.promoCode != null) fail(409, 'promo_wrong_service'); // CON-06: promo codes carry no service list yet
    const m = await db.one(`SELECT * FROM merchants WHERE id = ?${forUpdate}`, Number(body.merchantId)) ?? fail(404, 'not_found');
    const now = Date.now();
    if (m.status !== 'active' && m.status !== 'paused') fail(404, 'not_found');
    if (!isServiceCity(m.city) || !await shopTownOpen(String(m.city))) fail(409, 'shop_town_closed');
    if (m.status === 'paused' || m.paused_new || !licenceValid(m, now)
      || !await db.one(`SELECT 1 FROM merchants WHERE id = ? AND ${shopOwnerActive}`, m.id)) fail(409, 'shop_paused');
    if (deps.profileModes && m.published_at == null) fail(409, 'shop_paused');
    if (!openAt(await hoursOf(m.id) as never, now, (await shopDay(db, Number(m.id))).daysOff)) fail(409, 'shop_closed');
    // One town per order: the captain drives inside it, which also keeps bicycles in their town (§2.3).
    if (body.dropoffCity !== m.city) fail(409, 'shop_town_closed');
    const dropoff = bookedPoint(body.dropoffPoint, m.city) ?? fail(400, 'invalid_input');
    if (servedCity(dropoff) !== m.city || servedCity(merchantPoint(m)) !== m.city) fail(409, 'shop_town_closed');
    if (Math.abs(dropoff.latitude - m.lat) < 0.0004 && Math.abs(dropoff.longitude - m.lng) < 0.0004) fail(400, 'same_place');
    const contact = normalizePhone(String(body.contact ?? '')) ?? fail(400, 'invalid_phone');
    if (await cashPaused(user.id, now)) fail(409, 'shop_cash_paused');
    const expected = body.expectedGoodsAgorot;
    const guarded = isShopGoodsTerms(expected);
    if (expected !== null && typeof expected === 'object' && !guarded) fail(400, 'invalid_input');
    const lines = await pricedLines(m.id, lineInputs(body.lines, guarded));
    const estimate = lines.reduce((sum, l) => sum + l.estimate, 0);
    if (expected != null && (guarded ? expected.totalAgorot : expected) !== estimate) fail(409, 'price_changed');
    if ((body.expectedDeliveryFeeAgorot !== undefined && body.expectedDeliveryFeeAgorot !== Number(m.delivery_fee_agorot))
      || (body.expectedServiceFeeAgorot !== undefined && body.expectedServiceFeeAgorot !== Number(m.service_fee_agorot))) fail(409, 'price_changed');
    if (estimate < Number(m.min_order_agorot)) fail(409, 'below_minimum');
    const s = await settings();
    const agree = body.agreeLimit == null ? s.shopAgreeLimit : Number(body.agreeLimit);
    if (!Number.isFinite(agree) || agree < 0 || agree > 0.5) fail(400, 'invalid_input');
    const fees = Number(m.delivery_fee_agorot) + Number(m.service_fee_agorot);
    // ADM-12: the highest cash this order can reach is the goods cap plus both fees.
    const cap = Math.min(goodsCapFor(estimate, agree), await ceilingAgorot() - fees);
    if (estimate + fees > await ceilingAgorot()) fail(409, 'over_cash_ceiling');
    const id = Number((await db.run(`INSERT INTO orders (customer_id, service, shared, pickup_city, dropoff_city, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
      pickup_note, dropoff_note, contact, pickup_contact, detail, option, loading_help, price, status, handover_code, created_at, updated_at, recipient_name, recipient_phone, priority, payment_method)
      VALUES (?, 'shop', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'shop', 0, ?, 'requested', ?, ?, ?, '', NULL, 'standard', ?)`,
      user.id, m.city, m.city, m.lat, m.lng, dropoff.latitude, dropoff.longitude, m.name, text(body.dropoffNote, 200), contact, m.phone ?? null,
      text(body.detail ?? '', 300, false), Number(m.delivery_fee_agorot) / 100, code4(), now, now, paymentMethod)).lastInsertRowid);
    const acceptMs = s.shopAcceptMinutes * MINUTE;
    await db.run(`INSERT INTO shop_orders (order_id, merchant_id, accept_deadline, accept_extended, goods_estimate_agorot, goods_cap_agorot,
      delivery_fee_agorot, service_fee_agorot, commission_bps, min_order_agorot, agree_limit, pickup_code, pickup_failures, paused_ms)
      VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`, id, m.id, now + acceptMs, estimate, cap,
    Number(m.delivery_fee_agorot), Number(m.service_fee_agorot), Number(m.commission_bps), Number(m.min_order_agorot), agree, code4());
    for (const l of lines) await db.run(`INSERT INTO shop_lines (order_id, item_id, name_ar, name_en, policy, by_weight, qty_milli, unit_agorot, estimate_agorot, removed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`, id, l.itemId, l.nameAr, l.nameEn, l.policy, l.byWeight ? 1 : 0, l.qtyMilli, l.unit, l.estimate);
    await snapshot(id, 'placement');
    await push([Number(m.owner_user_id)], 'merchant_order', id, `/merchant/order/${id}`); // MER-01: its own loud alert
    return id;
  }

  // ---------- customer: edit, cancel, consent, again, rate ----------
  const customerOrder = async (user: User, id: number, requireEnabled = true) => {
    need(user, 'customer');
    await (requireEnabled ? available() : tablesReady());
    const r = await db.one(`SELECT * FROM orders WHERE id = ? AND customer_id = ? AND service = 'shop'${forUpdate}`, id, user.id) ?? fail(404, 'not_found');
    return { r, s: (await shopRow(r.id))! };
  };
  // Unlike SQLite, the PostgreSQL request envelope commits handled HTTP refusals. Keep this
  // entire edit (including its snapshot and post-commit effects) inside a rollback boundary.
  const editTx = <T>(work: () => Promise<T>) => db.backend === 'postgres' && db.inTransaction ? db.savepoint(work) : inTx(work);
  // DLV-11 / §4.3a: lines and destination change freely until the shop accepts; the drop-off note until the captain collects.
  route('POST', '/api/orders/:id/shop/edit', async ({ user, params, body }) => editTx(async () => {
    const { r, s } = await customerOrder(user, Number(params[0]));
    const now = Date.now();
    const hasDropoff = body.dropoff !== undefined;
    if (hasDropoff && body.lines !== undefined) fail(400, 'invalid_input');
    if (hasDropoff && typeof body.dropoffNote === 'string' && !body.dropoffNote.trim()) fail(400, 'invalid_input');
    const pointFromDropoff = (raw: unknown, fallbackCity: unknown): { city: string; point: Point } | null => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
      const value = raw as Row;
      const city = value.city ?? fallbackCity;
      if (typeof city !== 'string' || !isServiceCity(city as CityId)) return null;
      const candidate = value.point ?? value;
      const point = bookedPoint(candidate, city as CityId);
      return point ? { city, point } : null;
    };
    const samePoint = (a: Point, lat: unknown, lng: unknown) => Number(lat) === a.latitude && Number(lng) === a.longitude;
    // Destination retries are acknowledged before any stale or state fence. A lost response therefore cannot turn an
    // already-applied address change into a conflict, and it produces no second audit event.
    if (hasDropoff && typeof body.dropoffNote === 'string') {
      const repeated = pointFromDropoff(body.dropoff, r.dropoff_city);
      if (repeated && repeated.city === r.dropoff_city && samePoint(repeated.point, r.dropoff_lat, r.dropoff_lng) && body.dropoffNote.trim() === String(r.dropoff_note ?? ''))
        return getOrder(r.id, user);
    }
    if (hasDropoff) {
      if (typeof body.dropoffNote !== 'string') fail(400, 'invalid_input');
      if (!body.dropoffNote.trim()) fail(400, 'invalid_input');
      const requested = pointFromDropoff(body.dropoff, r.dropoff_city) ?? fail(400, 'invalid_input');
      if (s.merchant_state || r.status !== 'requested' || Number(s.accept_deadline) <= now) fail(409, 'edit_closed');
      const expected = body.expectedDropoff === undefined ? null : pointFromDropoff(body.expectedDropoff, r.dropoff_city);
      if (body.expectedDropoff !== undefined && (!expected || expected.city !== r.dropoff_city || !samePoint(expected.point, r.dropoff_lat, r.dropoff_lng))) fail(409, 'order_changed');
      const m = await db.one(`SELECT * FROM merchants WHERE id = ? AND ${shopOwnerActive}`, s.merchant_id) ?? fail(409, 'shop_paused');
      if (requested.city !== m.city || servedCity(requested.point) !== m.city || servedCity(merchantPoint(m)) !== m.city) fail(409, 'shop_town_closed');
      if (Math.abs(requested.point.latitude - m.lat) < 0.0004 && Math.abs(requested.point.longitude - m.lng) < 0.0004) fail(400, 'same_place');
      const note = text(body.dropoffNote, 200);
      await db.run('UPDATE orders SET dropoff_city = ?, dropoff_lat = ?, dropoff_lng = ?, dropoff_note = ?, updated_at = ? WHERE id = ?',
        requested.city, requested.point.latitude, requested.point.longitude, note, now, r.id);
      await audit(user.id, r.id, 'SHOP_DESTINATION_CHANGED', { city: requested.city, note });
      wakeOrderLive?.(r.id);
      return getOrder(r.id, user);
    }
    let saved: Row[] = [], basket: { lines: Awaited<ReturnType<typeof editedLines>>; estimate: number; cap: number } | undefined;
    if (body.lines !== undefined) {
      if (r.status !== 'requested' || s.merchant_state) fail(409, 'edit_closed');
      const m = await db.one(`SELECT * FROM merchants WHERE id = ? AND ${shopOwnerActive}`, s.merchant_id) ?? fail(409, 'shop_paused');
      saved = await db.all('SELECT * FROM shop_lines WHERE order_id = ? AND removed = 0 ORDER BY id', r.id);
      const sent = Array.isArray(body.lines) ? body.lines as Row[] : [], revision = body.basketRevision;
      if (revision !== undefined ? !Number.isSafeInteger(revision) : sent.some(l => l?.lineId !== undefined)) fail(400, 'invalid_input');
      if (revision !== undefined && revision !== Number(s.basket_revision)) {
        // The same edit again after a lost reply: it is the last thing that happened to this basket, so it answers without writing.
        const inputs = lineInputs(body.lines);
        const [last, before] = await db.all('SELECT id, reason FROM shop_snapshots WHERE order_id = ? ORDER BY id DESC LIMIT 2', r.id);
        const repeated = last?.reason === 'edit' && Number(before?.id) === revision && sent.length === saved.length && (body.expectedGoodsAgorot == null || body.expectedGoodsAgorot === Number(s.goods_estimate_agorot)) && (body.dropoffNote === undefined || String(body.dropoffNote).trim() === r.dropoff_note)
          && saved.every((l, i) => Number(l.id) === sent[i]?.lineId && Number(l.item_id) === sent[i].itemId && Number(l.qty_milli) === sent[i].qtyMilli && l.policy === sent[i].policy
            && (inputs[i].expectedUnitAgorot === undefined || (inputs[i].expectedUnitAgorot === Number(l.unit_agorot) && inputs[i].expectedByWeight === !!l.by_weight)));
        if (repeated) return getOrder(r.id, user);
        fail(409, 'order_changed');
      }
      const lines = await editedLines(m.id, r.id, body.lines, saved);
      const estimate = lines.reduce((sum, l) => sum + l.estimate, 0);
      if (body.expectedGoodsAgorot != null && body.expectedGoodsAgorot !== estimate) fail(409, 'price_changed');
      // 1.1.18 and 1.1.19 repeat a whole edit after a lost reply: a basket already as sent is not written or announced again.
      // They send lines only with a changed quantity, so such a basket with another note is a repeat from before the note changed.
      if (revision === undefined && lines.length === saved.length && lines.every((l, i) => l.id === Number(saved[i].id) && l.qtyMilli === Number(saved[i].qty_milli) && l.policy === saved[i].policy)) {
        if (body.dropoffNote !== undefined && String(body.dropoffNote).trim() !== r.dropoff_note) fail(409, 'order_changed');
        return getOrder(r.id, user);
      }
      if (estimate < minimumOf(s, m)) fail(409, 'below_minimum');
      const fees = Number(s.delivery_fee_agorot) + Number(s.service_fee_agorot);
      const ceiling = await ceilingAgorot();
      if (estimate + fees > ceiling) fail(409, 'over_cash_ceiling');
      basket = { lines, estimate, cap: Math.min(goodsCapFor(estimate, Number(s.agree_limit)), ceiling - fees) };
    }
    let note: string | undefined;
    if (body.dropoffNote !== undefined) {
      if (!['requested', 'searching', 'assigned', 'at_pickup'].includes(r.status) || s.merchant_state === 'handed_over') fail(409, 'edit_closed');
      note = text(body.dropoffNote, 200);
      // A current app names the note it was changing. Another device's newer note is never replaced unseen.
      if (body.expectedDropoffNote !== undefined && typeof body.expectedDropoffNote !== 'string') fail(400, 'invalid_input');
      if (body.expectedDropoffNote !== undefined && body.expectedDropoffNote.trim() !== r.dropoff_note && note !== r.dropoff_note) fail(409, 'order_changed');
    }
    if (!basket && note === undefined) fail(400, 'invalid_input');
    if (basket) {
      // Kept lines keep their row. Removed ones go last, so on SQLite a new line never takes the ID of a line it replaces.
      const keptIds = basket.lines.flatMap(l => l.id ?? []);
      for (const l of basket.lines) if (l.id !== undefined) await db.run('UPDATE shop_lines SET policy = ?, qty_milli = ?, estimate_agorot = ? WHERE id = ?', l.policy, l.qtyMilli, l.estimate, l.id);
      else await db.run(`INSERT INTO shop_lines (order_id, item_id, name_ar, name_en, policy, by_weight, qty_milli, unit_agorot, estimate_agorot, removed)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`, r.id, l.itemId, l.nameAr, l.nameEn, l.policy, l.byWeight ? 1 : 0, l.qtyMilli, l.unit, l.estimate);
      for (const l of saved) if (!keptIds.includes(Number(l.id))) await db.run('DELETE FROM shop_lines WHERE id = ?', l.id);
      await db.run('UPDATE shop_orders SET goods_estimate_agorot = ?, goods_cap_agorot = ? WHERE order_id = ?', basket.estimate, basket.cap, r.id);
      await snapshot(r.id, 'edit');
    }
    if (note !== undefined) await db.run('UPDATE orders SET dropoff_note = ? WHERE id = ?', note, r.id);
    await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
    wakeOrderLive?.(r.id);
    if (basket) await push([(await db.one('SELECT owner_user_id FROM merchants WHERE id = ?', s.merchant_id))!.owner_user_id], 'shop_update', r.id, `/merchant/order/${r.id}`);
    return getOrder(r.id, user);
  }));

  /** Cancels with one typed reason (§2.1) and tells everyone on the order. Ledger effects follow DLV-23 in `postCancel`. */
  async function cancelWith(r: Row, s: Row, reason: ShopCancelReason, actor: number, note = '', exceptionAt?: number) {
    const now = Date.now();
    if (!(await db.run("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = ?", now, r.id, r.status)).changes) fail(409, 'order_changed');
    await db.run('UPDATE shop_orders SET cancel_reason = ? WHERE order_id = ?', reason, r.id);
    await db.run("UPDATE shop_changes SET status = 'expired', decided_at = ? WHERE order_id = ? AND status = 'pending'", now, r.id);
    await audit(actor, r.id, 'SHOP_CANCELLED', { reason, note, exceptionAt });
    await postCancel(r, s, reason, actor);
    const owner = (await db.one('SELECT owner_user_id FROM merchants WHERE id = ?', s.merchant_id))!.owner_user_id;
    await push([r.customer_id, r.driver_id ?? null], 'cancelled', r.id);
    await push([owner], 'shop_update', r.id, `/merchant/order/${r.id}`);
  }
  // Customer cancel (DLV-11, D-2): free until the shop accepts, then support only while `accepted`, never from `preparing` on.
  async function customerCancel(user: User, orderId: number) {
    return inTx(async () => {
      const { r, s } = await customerOrder(user, orderId, false);
      if (r.status === 'cancelled') return getOrder(r.id, user);
      if (r.status !== 'requested' || s.merchant_state) fail(409, 'cancel_refused');
      await cancelWith(r, s, 'customer_before_accept', user.id);
      return getOrder(r.id, user);
    });
  }

  /** Applies a consented or in-cap change to its line; returns nothing, the caller snapshots. */
  async function applyChange(orderId: number, lineId: number, p: Row) {
    if (p.kind === 'weight') {
      if (Number.isSafeInteger(p.qtyMilli) && p.qtyMilli > 0)
        await db.run('UPDATE shop_lines SET final_agorot = ?, qty_milli = ? WHERE id = ? AND order_id = ?', p.toAgorot, p.qtyMilli, lineId, orderId);
      else
        await db.run('UPDATE shop_lines SET final_agorot = ? WHERE id = ? AND order_id = ?', p.toAgorot, lineId, orderId);
    } else if (p.kind === 'substitution') {
      await db.run('UPDATE shop_lines SET removed = 1 WHERE id = ? AND order_id = ?', lineId, orderId);
      await db.run(`INSERT INTO shop_lines (order_id, item_id, name_ar, name_en, policy, by_weight, qty_milli, unit_agorot, estimate_agorot, final_agorot, removed, substitute_for)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`, orderId, p.itemId, p.nameAr, p.nameEn, p.policy, p.byWeight ? 1 : 0, p.qtyMilli, p.unitAgorot, p.toAgorot, p.byWeight ? p.toAgorot : null, lineId);
    } else await db.run('UPDATE shop_lines SET removed = 1 WHERE id = ? AND order_id = ?', lineId, orderId);
  }
  /** Decline or timeout: the line(s) come off, then steps 1, 3 and 4 run again (DLV-06). Removal only lowers the total. */
  async function declineChange(r: Row, s: Row, c: Row, status: 'declined' | 'expired', actor: number) {
    const now = Date.now();
    if (!(await db.run("UPDATE shop_changes SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'", status, now, c.id)).changes) fail(409, 'consent_closed');
    const p = JSON.parse(c.payload);
    if (p.batch && Array.isArray(p.items)) {
      for (const item of p.items as Row[]) {
        await db.run('UPDATE shop_lines SET removed = 1 WHERE id = ? AND order_id = ?', Number(item.lineId), r.id);
      }
    } else {
      await db.run('UPDATE shop_lines SET removed = 1 WHERE id = ? AND order_id = ?', c.line_id, r.id);
    }
    const goods = goodsOf(await linesOf(r.id));
    const m = (await db.one('SELECT min_order_agorot FROM merchants WHERE id = ?', s.merchant_id))!;
    const paused = Math.max(0, now - Number(s.paused_at ?? now));
    if (goods < minimumOf(s, m) || goods === 0) {
      await snapshot(r.id, 'consent');
      await cancelWith(r, s, 'below_minimum', actor);
      return;
    }
    // Waiting time is not preparation time: dispatch moves on by the pause.
    await db.run(`UPDATE shop_orders SET merchant_state = 'preparing', paused_at = NULL, paused_ms = paused_ms + ?,
      dispatch_at = CASE WHEN dispatch_at IS NULL THEN NULL ELSE dispatch_at + ? END WHERE order_id = ?`, paused, paused, r.id);
    await snapshot(r.id, 'consent');
    await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
    await audit(actor, r.id, 'SHOP_CHANGE_DECLINED', { changeId: c.id, status });
    await push([(await db.one('SELECT owner_user_id FROM merchants WHERE id = ?', s.merchant_id))!.owner_user_id], 'shop_update', r.id, `/merchant/order/${r.id}`);
  }
  /** The same answer sent again after a lost reply (declining every line is the same answer as declining the change). A different answer, or one that came after the time ran out, stays closed. */
  async function sameConsent(orderId: number, c: Row, body: Row) {
    if (body.extend === true || (c.status !== 'approved' && c.status !== 'declined')) return false;
    if (body.decision === 'decline') return c.status === 'declined';
    const partial = body.decision === 'partial';
    if (!partial && body.decision !== 'approve') return false;
    const wanted = Object.entries((partial && body.lineDecisions) || {}).filter(([, d]) => d === 'approve').map(([id]) => Number(id)).sort((a, b) => a - b);
    if (partial && !wanted.length) return c.status === 'declined';
    const saved = await db.all('SELECT detail FROM security_events WHERE order_id = ? AND action = ?', orderId, partial ? 'SHOP_CHANGE_PARTIAL' : 'SHOP_CHANGE_APPROVED');
    return saved.some(row => {
      const detail = typeof row.detail === 'string' ? JSON.parse(row.detail) : row.detail;
      return Number(detail.changeId) === Number(c.id)
        && (!partial || JSON.stringify([...detail.approvedIds].map(Number).sort((a, b) => a - b)) === JSON.stringify(wanted));
    });
  }
  route('POST', '/api/orders/:id/shop/consent', async ({ user, params, body }) => inTx(async () => {
    const { r, s } = await customerOrder(user, Number(params[0]), false);
    const c = await db.one("SELECT * FROM shop_changes WHERE id = ? AND order_id = ?", Number(body.changeId), r.id) ?? fail(404, 'not_found');
    if (await sameConsent(r.id, c, body)) return getOrder(r.id, user);
    if (c.status !== 'pending' || s.merchant_state !== 'awaiting_approval' || Number(c.expires_at) <= Date.now()) fail(409, 'consent_closed');
    if (body.extend === true) { // A11Y-08: one extension, announced on screen
      if (c.extended) return getOrder(r.id, user); // sent again after a lost reply: the one extension is already there
      await db.run('UPDATE shop_changes SET extended = 1, expires_at = expires_at + ? WHERE id = ?', (await settings()).shopConsentMinutes * MINUTE, c.id);
      return getOrder(r.id, user);
    }
    if (body.decision === 'decline') { await declineChange(r, s, c, 'declined', user.id); return getOrder(r.id, user); }
    const p = JSON.parse(c.payload);
    const fees = Number(s.delivery_fee_agorot) + Number(s.service_fee_agorot);
    const ceiling = await ceilingAgorot();
    const liveLines = await linesOf(r.id);
    const activeById = new Map(liveLines.filter(l => !l.removed).map(l => [l.id, l]));
    const liveGoods = goodsOf(liveLines);

    // Apply the shop's quoted substitution snapshot (bound at proposal time, like shop_lines at checkout);
    // a shop holding its last unit for this order may mark it unavailable on the storefront while awaiting consent.
    const verifyProposedLines = (entries: { lineId: number; fromAgorot: number; toAgorot: number }[]) => {
      let fromSum = 0;
      let toSum = 0;
      for (const entry of entries) {
        const currentLine = activeById.get(entry.lineId);
        if (!currentLine) return fail(409, 'consent_closed');
        const currentAgorot = currentLine.finalAgorot ?? currentLine.estimateAgorot;
        if (currentAgorot !== entry.fromAgorot) return fail(409, 'consent_closed');
        fromSum += entry.fromAgorot;
        toSum += entry.toAgorot;
      }
      return liveGoods - fromSum + toSum;
    };

    if (body.decision === 'partial') {
      if (!p.batch || !Array.isArray(p.items)) fail(400, 'invalid_input');
      const m = (await db.one('SELECT min_order_agorot, owner_user_id FROM merchants WHERE id = ?', s.merchant_id))!;
      const proposedItems = (p.items as Row[]).map(item => ({
        lineId: Number(item.lineId),
        fromAgorot: Number(item.fromAgorot),
        toAgorot: Number(item.toAgorot),
      }));
      verifyProposedLines(proposedItems);
      const resolved = resolveBatchedConsentOutcome({
        currentGoodsAgorot: liveGoods,
        feesAgorot: fees,
        ceilingAgorot: ceiling,
        minimumAgorot: minimumOf(s, m),
        items: proposedItems,
        decisions: body.lineDecisions as Record<string, unknown>,
      });
      if (!resolved.ok) return fail(400, 'invalid_input');
      if (resolved.overCeiling) fail(409, 'over_cash_ceiling');
      const now = Date.now();
      const nextStatus = resolved.approvedIds.length > 0 ? 'approved' : 'declined';
      if (!(await db.run("UPDATE shop_changes SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'", nextStatus, now, c.id)).changes) fail(409, 'consent_closed');
      const approvedSet = new Set(resolved.approvedIds);
      for (const item of p.items as Row[]) {
        const lid = Number(item.lineId);
        if (approvedSet.has(lid)) await applyChange(r.id, lid, item);
        else await db.run('UPDATE shop_lines SET removed = 1 WHERE id = ? AND order_id = ?', lid, r.id);
      }
      const goods = goodsOf(await linesOf(r.id));
      if (goods + fees > ceiling) fail(409, 'over_cash_ceiling');
      const paused = Math.max(0, now - Number(s.paused_at ?? now));
      await audit(user.id, r.id, 'SHOP_CHANGE_PARTIAL', { changeId: c.id, approvedIds: resolved.approvedIds, declinedIds: resolved.declinedIds, goods });
      const agreed = resolved.declinedIds.length === 0; // every item approved is an approval, as below
      if ((!agreed && goods < minimumOf(s, m)) || goods === 0) {
        await snapshot(r.id, 'consent');
        await cancelWith(r, s, 'below_minimum', user.id);
        return getOrder(r.id, user);
      }
      // Approval raises the cap to the approved total, never lowers it, and never raises it past the ceiling less the fees.
      const cap = Math.max(Number(s.goods_cap_agorot), Math.min(goods, ceiling - fees));
      await db.run(`UPDATE shop_orders SET merchant_state = 'preparing', goods_cap_agorot = ?, paused_at = NULL, paused_ms = paused_ms + ?,
        dispatch_at = CASE WHEN dispatch_at IS NULL THEN NULL ELSE dispatch_at + ? END WHERE order_id = ?`, cap, paused, paused, r.id);
      if (agreed) await liftMinimum(r.id, goods, minimumOf(s, m));
      await snapshot(r.id, 'consent');
      await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
      await push([m.owner_user_id], 'shop_update', r.id, `/merchant/order/${r.id}`);
      return getOrder(r.id, user);
    }
    if (body.decision !== 'approve') fail(400, 'invalid_input');
    const expectedGoods = p.batch && Array.isArray(p.items)
      ? verifyProposedLines((p.items as Row[]).map(item => ({
          lineId: Number(item.lineId),
          fromAgorot: Number(item.fromAgorot),
          toAgorot: Number(item.toAgorot),
        })))
      : verifyProposedLines([{ lineId: Number(c.line_id), fromAgorot: Number(p.fromAgorot), toAgorot: Number(p.toAgorot) }]);
    if (expectedGoods !== Number(p.goodsAfter)) fail(409, 'consent_closed');
    if (expectedGoods + fees > ceiling) fail(409, 'over_cash_ceiling'); // the ceiling may have been lowered while it waited
    const now = Date.now();
    if (!(await db.run("UPDATE shop_changes SET status = 'approved', decided_at = ? WHERE id = ? AND status = 'pending'", now, c.id)).changes) fail(409, 'consent_closed');
    if (p.batch && Array.isArray(p.items)) {
      for (const item of p.items as Row[]) await applyChange(r.id, Number(item.lineId), item);
    } else {
      await applyChange(r.id, Number(c.line_id), p);
    }
    const goods = goodsOf(await linesOf(r.id));
    if (goods + fees > ceiling) fail(409, 'over_cash_ceiling');
    const m = (await db.one('SELECT min_order_agorot, owner_user_id FROM merchants WHERE id = ?', s.merchant_id))!;
    const paused = Math.max(0, now - Number(s.paused_at ?? now));
    await audit(user.id, r.id, 'SHOP_CHANGE_APPROVED', { changeId: c.id, goods });
    if (goods === 0) { // an approval returns the order to preparing, whatever it leaves of the minimum (DLV-06)
      await snapshot(r.id, 'consent');
      await cancelWith(r, s, 'below_minimum', user.id);
      return getOrder(r.id, user);
    }
    // Approval raises the cap to the approved total, never lowers it, and never raises it past the ceiling less the fees.
    const cap = Math.max(Number(s.goods_cap_agorot), Math.min(goods, ceiling - fees));
    await db.run(`UPDATE shop_orders SET merchant_state = 'preparing', goods_cap_agorot = ?, paused_at = NULL, paused_ms = paused_ms + ?,
      dispatch_at = CASE WHEN dispatch_at IS NULL THEN NULL ELSE dispatch_at + ? END WHERE order_id = ?`, cap, paused, paused, r.id);
    await liftMinimum(r.id, goods, minimumOf(s, m));
    await snapshot(r.id, 'consent');
    await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
    await push([m.owner_user_id], 'shop_update', r.id, `/merchant/order/${r.id}`);
    return getOrder(r.id, user);
  }));
  // DLV-18: order again rebuilds the cart from today's prices and stock and says what changed; it never places by itself.
  route('POST', '/api/orders/:id/shop/again', async ({ user, params }) => {
    const { r, s } = await customerOrder(user, Number(params[0]));
    const m = await db.one(`SELECT * FROM merchants WHERE id = ? AND ${shopOwnerActive}`, s.merchant_id);
    if (!m || (m.status !== 'active' && m.status !== 'paused') || (deps.profileModes && m.published_at == null)) fail(404, 'not_found');
    if (!isServiceCity(m!.city) || !await shopTownOpen(String(m!.city))) fail(409, 'shop_town_closed');
    // What the customer last asked for, their own edits before the shop accepted included, not what the shop later changed.
    const placed = JSON.parse((await db.one("SELECT body FROM shop_snapshots WHERE order_id = ? AND reason IN ('placement','edit') ORDER BY id DESC LIMIT 1", r.id))!.body).lines as ShopLine[];
    const catalogue = await catalogueFor(Number(m!.id), placed.flatMap(l => l.itemId == null ? [] : [l.itemId]));
    const items: MerchantItem[] = [], lines: (LineInput & { byWeight: boolean })[] = [], changes: { itemId: number; nameAr: string; nameEn: string; kind: 'price' | 'unavailable'; fromAgorot: number; toAgorot: number | null; chooseAr?: string; chooseEn?: string; chooseFresh?: true }[] = [];
    for (const l of placed) {
      if (l.itemId == null) continue;
      const item = catalogue.get(l.itemId);
      // The old quantity has no meaning under a different selling unit or variant configuration. Let the customer add the new form deliberately.
      const parsedGroups = item ? parseVariantGroupsStrict(item.variant_groups) : { ok: true as const, groups: [] };
      // Historical snapshots carry the display label, not modifier lineage. A literal separator also belongs
      // to ordinary item names: preserve an exact label, but never guess a plain unit after an ambiguous rename.
      const hadVariant = !!item && (
        (l.nameAr !== String(item.name_ar) && l.nameAr.includes(' · '))
        || (l.nameEn !== String(item.name_en) && l.nameEn.includes(' · '))
      );
      const variantChanged = !parsedGroups.ok || hadVariant || (parsedGroups.groups.length > 0 && (
        parsedGroups.groups.some(g => g.required)
        || Number(item!.price_agorot) !== l.unitAgorot
        || l.nameAr.includes(' · ')
        || l.nameEn.includes(' · ')
      ));
      if (!item || !item.available || !!item.by_weight !== l.byWeight || variantChanged) {
        // A live item with changed choices or selling unit needs deliberate selection of its current form.
        // Preserve the group label for existing clients; when no matching group exists, use the item label.
        const choice = item && item.available && parsedGroups.ok
          ? (!!item.by_weight === l.byWeight && parsedGroups.groups[0]
            ? { chooseAr: parsedGroups.groups[0].nameAr, chooseEn: parsedGroups.groups[0].nameEn }
            : { chooseFresh: true as const, chooseAr: item.name_ar, chooseEn: item.name_en })
          : {};
        changes.push({ itemId: l.itemId, nameAr: l.nameAr, nameEn: l.nameEn, kind: 'unavailable', fromAgorot: l.unitAgorot, toAgorot: null, ...choice });
        continue;
      }
      if (Number(item.price_agorot) !== l.unitAgorot) changes.push({ itemId: l.itemId, nameAr: item.name_ar, nameEn: item.name_en, kind: 'price', fromAgorot: l.unitAgorot, toAgorot: Number(item.price_agorot) });
      lines.push({ itemId: l.itemId, qtyMilli: l.qtyMilli, policy: l.policy, byWeight: l.byWeight });
      items.push(itemView(item));
    }
    return { merchant: await merchantView(m!), basketTermsVersion: SHOP_BASKET_TERMS_VERSION, lines, items, changes, dropoffCity: r.dropoff_city,
      dropoffPoint: r.dropoff_lat == null ? null : { latitude: r.dropoff_lat, longitude: r.dropoff_lng }, dropoffNote: r.dropoff_note };
  });
  // CON-08: the customer rates the shop and the shop rates the customer, separately from the captain, once each.
  route('POST', '/api/orders/:id/shop/rate', async ({ user, params, body }) => inTx(async () => {
    await tablesReady();
    const r = await db.one("SELECT * FROM orders WHERE id = ? AND service = 'shop'", Number(params[0])) ?? fail(404, 'not_found');
    const role = await roleOn(r, user);
    const stars = Number.isInteger(body.rating) && body.rating >= 1 && body.rating <= 5 ? body.rating as number : fail(400, 'invalid_input');
    if (role !== 'customer' && role !== 'merchant') fail(404, 'not_found');
    if (r.status !== 'completed' && !(role === 'merchant' && r.status === 'returned')) fail(409, 'cannot_rate');
    const column = role === 'customer' ? 'merchant_rating' : 'customer_rating_by_merchant';
    if (!(await db.run(`UPDATE shop_orders SET ${column} = ? WHERE order_id = ? AND (${column} IS NULL OR ${column} = ?)`, stars, r.id, stars)).changes) fail(409, 'cannot_rate');
    return getOrder(r.id, user);
  }));

  // ---------- merchant: inbox, accept, prepare, change, ready ----------
  const merchantOrder = async (user: User, id: number) => {
    const m = await needMerchant(user);
    const r = await db.one(`SELECT * FROM orders WHERE id = ? AND service = 'shop'${forUpdate}`, id) ?? fail(404, 'not_found');
    const s = await shopRow(r.id);
    if (!s || Number(s.merchant_id) !== Number(m.id)) fail(404, 'not_found');
    return { m, r, s: s! };
  };
  route('GET', '/api/merchant/orders', async ({ user }) => {
    const m = await needMerchant(user);
    const rows = await db.all(`SELECT o.id FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE s.merchant_id = ?
      AND (o.status IN ('requested','searching','assigned','at_pickup','in_transit','on_hold','returning') OR (o.status IN ('completed','cancelled','returned') AND COALESCE(o.completed_at, o.updated_at) > ?)) ORDER BY o.id DESC LIMIT 100`, m.id, Date.now() - 2 * DAY);
    const ids = rows.map(row => Number(row.id));
    const orders = deps.getOrders
      ? await deps.getOrders(ids, user)
      : await Promise.all(ids.map(id => getOrder(id, user)));
    return { merchant: await merchantView(m, false, true), orders };
  });
  route('GET', '/api/merchant/orders/history', async ({ user, query }) => {
    const m = await needMerchant(user);
    const limit = Math.min(50, Math.max(1, Number(query.get('limit') ?? 20) || 20));
    const before = query.get('before');
    const cursor = before == null || before === '' ? null : Number(before);
    if (cursor !== null && (!Number.isSafeInteger(cursor) || cursor < 1)) fail(400, 'invalid_input');
    const rows = await db.all(`SELECT o.id FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE s.merchant_id = ?
      AND o.status IN ('completed','cancelled','returned') ${cursor === null ? '' : 'AND o.id < ?'} ORDER BY o.id DESC LIMIT ?`, m.id, ...(cursor === null ? [] : [cursor]), limit + 1);
    const page = rows.slice(0, limit), orders = deps.getOrders ? await deps.getOrders(page.map(r => Number(r.id)), user) : await Promise.all(page.map(r => getOrder(Number(r.id), user)));
    return { orders, nextBefore: rows.length > limit ? Number(page.at(-1)!.id) : null };
  });
  route('POST', '/api/merchant/orders/:id/accept', async ({ user, params, body }) => inTx(async () => {
    const { m, r, s } = await merchantOrder(user, Number(params[0]));
    if (s.merchant_state === 'accepted' && r.status !== 'cancelled') return getOrder(r.id, user); // a lost reply; captains may already be looking
    const now = Date.now();
    if (r.status !== 'requested' || s.merchant_state) fail(409, 'shop_state');
    if (deps.profileModes && (m.status !== 'active' || m.paused_new || !licenceValid(m, now))) fail(409, 'shop_paused');
    if (Number(s.accept_deadline) <= now) fail(409, 'accept_expired');
    const rush = await shopDay(db, Number(m.id));
    const prep = body.prepMinutes == null ? prepNow(Number(m.prep_minutes), rush.busyExtraMinutes, rush.busyUntil, now) : body.prepMinutes;
    if (!Number.isInteger(prep) || prep < 1 || prep > 180) fail(400, 'invalid_input');
    const lead = (await settings()).shopDispatchLeadMinutes;
    // DLV-12: captains are sought so that arrival meets ready, not at placement.
    const due = prepDueAt(now, prep, 0);
    await db.run(`UPDATE shop_orders SET merchant_state = 'accepted', accepted_at = ?, prep_minutes = ?, dispatch_at = ? WHERE order_id = ? AND merchant_state IS NULL`,
      now, prep, Math.max(now, due - lead * MINUTE), r.id);
    await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
    await audit(user.id, r.id, 'SHOP_ACCEPTED', { prepMinutes: prep });
    await push([r.customer_id], 'shop_update', r.id);
    return getOrder(r.id, user);
  }));
  route('POST', '/api/merchant/orders/:id/extend', async ({ user, params }) => inTx(async () => {
    const { r, s } = await merchantOrder(user, Number(params[0]));
    if (r.status !== 'requested' || s.merchant_state || Number(s.accept_deadline) <= Date.now()) fail(409, 'accept_expired');
    if (s.accept_extended) return getOrder(r.id, user); // sent again after a lost reply: the one extension is already there
    await db.run('UPDATE shop_orders SET accept_extended = 1, accept_deadline = accept_deadline + ? WHERE order_id = ?', (await settings()).shopAcceptMinutes * MINUTE, r.id);
    return getOrder(r.id, user);
  }));
  route('POST', '/api/merchant/orders/:id/cancel-request', async ({ user, params, body }) => inTx(async () => {
    const { r, s } = await merchantOrder(user, Number(params[0]));
    const requestId = text(body.requestId, 80), reason = text(body.reason, 300);
    if (!requestId || !reason) fail(400, 'invalid_input');
    const prior = await db.all("SELECT detail FROM security_events WHERE order_id = ? AND action = 'SHOP_CANCEL_REQUEST' ORDER BY id DESC", r.id);
    if (prior.some(event => { try { return JSON.parse(String(event.detail)).requestId === requestId; } catch { return false; } })) return getOrder(r.id, user);
    if (s.cancel_requested_at != null) return getOrder(r.id, user);
    if (!['accepted', 'preparing', 'ready'].includes(String(s.merchant_state)) || ['in_transit', 'completed', 'cancelled', 'returned'].includes(String(r.status))) fail(409, 'shop_state');
    const now = Date.now();
    const updated = await db.run('UPDATE shop_orders SET cancel_requested_at = ?, cancel_request_reason = ? WHERE order_id = ? AND cancel_requested_at IS NULL', now, reason, r.id);
    if (!updated.changes) return getOrder(r.id, user);
    await audit(user.id, r.id, 'SHOP_CANCEL_REQUEST', { requestId, reason });
    await push(await cancellationRecipients(db), 'attention', r.id, `/order/${r.id}`);
    return getOrder(r.id, user);
  }));
  route('POST', '/api/merchant/orders/:id/reject', async ({ user, params, body }) => inTx(async () => {
    const { r, s } = await merchantOrder(user, Number(params[0]));
    if (!merchantRejects.includes(body.reason)) fail(400, 'invalid_input');
    if (r.status === 'cancelled' && s.cancel_reason === body.reason) return getOrder(r.id, user);
    if (r.status !== 'requested' || s.merchant_state) fail(409, 'cannot_reject');
    if (Number(s.accept_deadline) <= Date.now()) fail(409, 'accept_expired'); // past the window the sweep records the timeout (Sol R3-L4)
    await cancelWith(r, s, body.reason, user.id);
    return getOrder(r.id, user);
  }));
  route('POST', '/api/merchant/orders/:id/preparing', async ({ user, params }) => inTx(async () => {
    const { r, s } = await merchantOrder(user, Number(params[0]));
    if (s.merchant_state === 'preparing') return getOrder(r.id, user);
    if (s.merchant_state !== 'accepted' || r.status === 'cancelled') fail(409, 'shop_state');
    await db.run("UPDATE shop_orders SET merchant_state = 'preparing', preparing_at = ? WHERE order_id = ? AND merchant_state = 'accepted'", Date.now(), r.id);
    await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', Date.now(), r.id);
    await push([r.customer_id], 'shop_update', r.id);
    return getOrder(r.id, user);
  }));
  /** The same changes sent again after a lost reply: every one of them is already in the basket, or is the question now with the customer.
   *  A line leaves the basket once, so a second removal or swap of it can only be the first one repeated. */
  async function changesDone(orderId: number, entries: Row[]) {
    const lines = await linesOf(orderId);
    const same = (e: Row, i: Row) => Number(i.itemId) === e.substituteItemId && (e.qtyMilli === undefined || Number(i.qtyMilli) === e.qtyMilli)
      && (e.expectedAgorot === undefined || Number(i.toAgorot) === e.expectedAgorot);
    const pending = await db.one("SELECT line_id, payload FROM shop_changes WHERE order_id = ? AND status = 'pending'", orderId);
    if (pending) {
      const p = JSON.parse(pending.payload), asked: Row[] = p.batch ? p.items : [{ ...p, lineId: pending.line_id }];
      return asked.length === entries.length && entries.every(e => asked.some(i => Number(i.lineId) === e?.lineId
        && (e.remove === true ? i.kind === 'removal' : e.weightGrams !== undefined ? i.kind === 'weight' && Number(i.qtyMilli) === e.weightGrams
          : e.substituteItemId !== undefined && i.kind === 'substitution' && same(e, i))));
    }
    return entries.length > 0 && entries.every(e => {
      const line = lines.find(l => l.id === e?.lineId), swapped = lines.find(l => l.substituteFor === e?.lineId);
      if (!line) return false;
      if (e.remove === true) return line.removed && !swapped;
      if (e.weightGrams !== undefined) return !line.removed && line.qtyMilli === e.weightGrams && line.finalAgorot === lineAgorot(line.unitAgorot, e.weightGrams);
      return e.substituteItemId !== undefined && !!swapped && same(e, { ...swapped, toAgorot: swapped.estimateAgorot });
    });
  }
  // MER-03 + DLV-04/05/06: a weight, a substitution or a removal, evaluated in the SRS order.
  route('POST', '/api/merchant/orders/:id/lines/:line', async ({ user, params, body }) => inTx(async () => {
    const { m, r, s } = await merchantOrder(user, Number(params[0]));
    if (await changesDone(r.id, [{ ...body, lineId: Number(params[1]) }])) return getOrder(r.id, user);
    return changeLine(user, m, r, s, Number(params[1]), body);
  }));
  // Wave 5 Step 2: Batched multi-line substitutions, removals, and weight adjustments in one atomic consent/apply step.
  route('POST', '/api/merchant/orders/:id/changes/batch', async ({ user, params, body }) => inTx(async () => {
    const { m, r, s } = await merchantOrder(user, Number(params[0]));
    if (Array.isArray(body.changes) && await changesDone(r.id, body.changes)) return getOrder(r.id, user);
    if (s.merchant_state !== 'preparing' || !['requested', 'searching', 'assigned', 'at_pickup'].includes(r.status)) fail(409, 'shop_state');
    if (await db.one("SELECT 1 FROM shop_changes WHERE order_id = ? AND status = 'pending'", r.id)) fail(409, 'change_pending');
    const rawChanges = body.changes;
    if (!Array.isArray(rawChanges) || rawChanges.length < 1 || rawChanges.length > MAX_BATCH_CHANGES) fail(400, 'invalid_input');

    const lines = await linesOf(r.id);
    const activeLines = new Map(lines.filter(l => !l.removed).map(l => [l.id, l]));
    const seenLineIds = new Set<number>();
    const items: Row[] = [];
    const specs: { lineId: number; kind: 'removal' | 'weight' | 'substitution'; policy: ShopPolicy; fromAgorot: number; toAgorot: number }[] = [];

    for (const entry of rawChanges) {
      if (!entry || typeof entry !== 'object') fail(400, 'invalid_input');
      const changeBody = entry as Row;
      if (typeof changeBody.lineId !== 'number' || !Number.isSafeInteger(changeBody.lineId) || changeBody.lineId <= 0) fail(400, 'invalid_input');
      const lineId = changeBody.lineId;
      if (seenLineIds.has(lineId)) fail(400, 'invalid_input');
      seenLineIds.add(lineId);
      const line = activeLines.get(lineId) ?? fail(404, 'not_found');
      const fromAgorot = line.finalAgorot ?? line.estimateAgorot;

      if (changeBody.remove === true) {
        items.push({ lineId, kind: 'removal', nameAr: line.nameAr, nameEn: line.nameEn, fromAgorot, toAgorot: 0 });
        specs.push({ lineId, kind: 'removal', policy: line.policy, fromAgorot, toAgorot: 0 });
      } else if (changeBody.weightGrams !== undefined) {
        if (!line.byWeight || !Number.isSafeInteger(changeBody.weightGrams) || changeBody.weightGrams < 1 || changeBody.weightGrams > 50_000) fail(400, 'invalid_input');
        const toAgorot = lineAgorot(line.unitAgorot, changeBody.weightGrams);
        items.push({ lineId, kind: 'weight', nameAr: line.nameAr, nameEn: line.nameEn, qtyMilli: changeBody.weightGrams, fromAgorot, toAgorot });
        specs.push({ lineId, kind: 'weight', policy: line.policy, fromAgorot, toAgorot });
      } else if (changeBody.substituteItemId !== undefined) {
        if (line.policy === 'remove') fail(409, 'substitution_refused');
        const item = await db.one(`SELECT * FROM merchant_items WHERE id = ? AND merchant_id = ? AND available = 1 AND deleted_at IS NULL${forShare}`, Number(changeBody.substituteItemId), m.id) ?? fail(409, 'unavailable_item');
        const byWeight = !!item.by_weight;
        const qty = changeBody.qtyMilli === undefined ? defaultSubstituteQtyMilli(line, byWeight) : changeBody.qtyMilli;
        if (!Number.isSafeInteger(qty) || (byWeight ? qty < 50 || qty > 50_000 : qty < 1000 || qty > 99_000 || qty % 1000 !== 0)) fail(400, 'invalid_input');
        const sub = priceSubstitutionItem(item, changeBody.variants);
        const toAgorot = lineAgorot(sub.unitAgorot, qty);
        if (changeBody.expectedAgorot !== undefined && changeBody.expectedAgorot !== toAgorot) fail(409, 'substitute_price_changed'); // the shop reviewed another price
        items.push({
          lineId, kind: 'substitution', policy: line.policy, itemId: Number(item.id), nameAr: sub.nameAr, nameEn: sub.nameEn,
          byWeight, qtyMilli: qty, unitAgorot: sub.unitAgorot, fromAgorot, toAgorot, fromNameAr: line.nameAr, fromNameEn: line.nameEn,
        });
        specs.push({ lineId, kind: 'substitution', policy: line.policy, fromAgorot, toAgorot });
      } else {
        fail(400, 'invalid_input');
      }
    }

    const fees = Number(s.delivery_fee_agorot) + Number(s.service_fee_agorot);
    const evaluation = evaluateBatchedChanges({
      currentGoodsAgorot: goodsOf(lines),
      feesAgorot: fees,
      ceilingAgorot: await ceilingAgorot(),
      minimumAgorot: minimumOf(s, m),
      capAgorot: Number(s.goods_cap_agorot),
      items: specs,
    });
    if (!evaluation.ok) {
      if (evaluation.code === 'substitution_refused') return fail(409, 'substitution_refused');
      return fail(400, 'invalid_input');
    }

    const now = Date.now();
    if (evaluation.outcome === 'refuse_ceiling') fail(409, 'over_cash_ceiling');
    if (evaluation.outcome === 'pause') {
      const consentMs = (await settings()).shopConsentMinutes * MINUTE;
      const summaryAr = [...items.map(i => String(i.nameAr)).join(' · ')].slice(0, 160).join('');
      const summaryEn = [...items.map(i => String(i.nameEn)).join(' · ')].slice(0, 160).join('');
      const batchKind = items.some(i => i.kind !== 'weight') ? 'substitution' : 'weight';
      const payload = {
        batch: true,
        items,
        nameAr: summaryAr,
        nameEn: summaryEn,
        fromAgorot: evaluation.fromTotalAgorot,
        toAgorot: evaluation.toTotalAgorot,
        goodsAfter: evaluation.goodsAfterAgorot,
      };
      const change = await db.run(
        `INSERT INTO shop_changes (order_id, line_id, kind, payload, status, expires_at, extended, created_at) VALUES (?, ?, ?, ?, 'pending', ?, 0, ?)`,
        r.id, Number(items[0].lineId), batchKind, JSON.stringify(payload), now + consentMs, now,
      );
      await db.run("UPDATE shop_orders SET merchant_state = 'awaiting_approval', paused_at = ? WHERE order_id = ?", now, r.id);
      await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
      await push([r.customer_id], 'shop_consent', r.id, undefined, Number(change.lastInsertRowid));
      return getOrder(r.id, user);
    }

    for (const item of items) await applyChange(r.id, Number(item.lineId), item);
    if (evaluation.outcome === 'below_minimum') {
      await snapshot(r.id, 'merchant_change');
      await cancelWith(r, s, 'below_minimum', user.id);
      return getOrder(r.id, user);
    }
    await snapshot(r.id, 'merchant_change');
    await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
    await audit(user.id, r.id, 'SHOP_LINES_BATCH_CHANGED', { count: items.length, goods: evaluation.goodsAfterAgorot });
    wakeOrderLive?.(r.id);
    return getOrder(r.id, user);
  }));
  // DLV-13: a handover exception left unresolved past the owner-set minutes: the operator removes the line, and DLV-06
  // evaluates the removal like any merchant change (a drop below the minimum cancels with below_minimum).
  // The decision binds to the exception episode the operator saw (exceptionAt) and keeps their reason (Sol R2-M3); support or
  // dispatch duty decides it on duty-scoped PostgreSQL (Sol R2-H7, ADM-10).
  route('POST', '/api/admin/orders/:id/shop/lines/:line/remove', async ({ user, params, body }) => inTx(async () => {
    const { r, s } = await adminOrder(user, Number(params[0]), 'support', 'dispatcher');
    const lineId = Number(params[1]);
    const episode = Number.isSafeInteger(body.exceptionAt) ? body.exceptionAt as number : null;
    // A retry of a removal that already happened for this episode and line replays the current order.
    if (episode != null && await db.one("SELECT 1 FROM security_events WHERE order_id = ? AND action = 'SHOP_LINE_REMOVED_BY_SUPPORT' AND detail LIKE ?",
      r.id, `{"exceptionAt":${episode},"lineId":${lineId},%`)) return getOrder(r.id, user);
    if (!(await handoverOverdue(r.id))) fail(409, 'handover_not_overdue');
    if (episode == null || typeof body.note !== 'string' || body.note.trim().length < 5 || body.note.length > 500) fail(400, 'invalid_input');
    if (await openExceptionAt(r.id) !== episode) fail(409, 'exception_changed');
    const m = (await db.one('SELECT * FROM merchants WHERE id = ?', s.merchant_id))!;
    const order = await changeLine(user, m, r, s, lineId, { remove: true });
    await audit(user.id, r.id, 'SHOP_LINE_REMOVED_BY_SUPPORT', { exceptionAt: episode, lineId, note: (body.note as string).trim() });
    await push([m.owner_user_id], 'shop_update', r.id, `/merchant/order/${r.id}`);
    await push([r.customer_id], 'shop_update', r.id);
    return order;
  }));
  async function changeLine(user: User, m: Row, r: Row, s: Row, lineId: number, body: Row) {
    if (s.merchant_state !== 'preparing' || !['requested', 'searching', 'assigned', 'at_pickup'].includes(r.status)) fail(409, 'shop_state');
    if (await db.one("SELECT 1 FROM shop_changes WHERE order_id = ? AND status = 'pending'", r.id)) fail(409, 'change_pending');
    const lines = await linesOf(r.id);
    const line = lines.find(l => l.id === lineId && !l.removed) ?? fail(404, 'not_found');
    let p: Row;
    if (body.remove === true) p = { kind: 'removal', nameAr: line.nameAr, nameEn: line.nameEn, fromAgorot: line.finalAgorot ?? line.estimateAgorot, toAgorot: 0 };
    else if (body.weightGrams !== undefined) {
      if (!line.byWeight || !Number.isSafeInteger(body.weightGrams) || body.weightGrams < 1 || body.weightGrams > 50_000) fail(400, 'invalid_input');
      p = { kind: 'weight', nameAr: line.nameAr, nameEn: line.nameEn, qtyMilli: body.weightGrams, fromAgorot: line.finalAgorot ?? line.estimateAgorot, toAgorot: lineAgorot(line.unitAgorot, body.weightGrams) };
    } else if (body.substituteItemId !== undefined) {
      if (line.policy === 'remove') fail(409, 'substitution_refused'); // the customer chose "remove if out of stock"
      const item = await db.one(`SELECT * FROM merchant_items WHERE id = ? AND merchant_id = ? AND available = 1 AND deleted_at IS NULL${forShare}`, Number(body.substituteItemId), m.id) ?? fail(409, 'unavailable_item');
      const byWeight = !!item.by_weight;
      const qty = body.qtyMilli === undefined ? defaultSubstituteQtyMilli(line, byWeight) : body.qtyMilli;
      if (!Number.isSafeInteger(qty) || (byWeight ? qty < 50 || qty > 50_000 : qty < 1000 || qty > 99_000 || qty % 1000 !== 0)) fail(400, 'invalid_input');
      const sub = priceSubstitutionItem(item, body.variants);
      if (body.expectedAgorot !== undefined && body.expectedAgorot !== lineAgorot(sub.unitAgorot, qty)) fail(409, 'substitute_price_changed'); // the shop reviewed another price
      p = { kind: 'substitution', policy: line.policy, itemId: Number(item.id), nameAr: sub.nameAr, nameEn: sub.nameEn, byWeight, qtyMilli: qty, unitAgorot: sub.unitAgorot,
        fromAgorot: line.finalAgorot ?? line.estimateAgorot, toAgorot: lineAgorot(sub.unitAgorot, qty), fromNameAr: line.nameAr, fromNameEn: line.nameEn };
    } else fail(400, 'invalid_input');
    const goodsAfter = goodsOf(lines) - p!.fromAgorot + p!.toAgorot;
    p!.goodsAfter = goodsAfter;
    const fees = Number(s.delivery_fee_agorot) + Number(s.service_fee_agorot);
    const outcome = evaluateChange({ goodsAfter, fees, ceiling: await ceilingAgorot(), askFirst: p!.kind === 'substitution' && line.policy === 'ask_first',
      minimum: minimumOf(s, m), cap: Number(s.goods_cap_agorot) });
    const now = Date.now();
    if (outcome === 'refuse_ceiling') fail(409, 'over_cash_ceiling'); // the order does not pause: remove or substitute within the ceiling
    if (outcome === 'pause') {
      const consentMs = (await settings()).shopConsentMinutes * MINUTE;
      const change = await db.run(`INSERT INTO shop_changes (order_id, line_id, kind, payload, status, expires_at, extended, created_at) VALUES (?, ?, ?, ?, 'pending', ?, 0, ?)`,
        r.id, line.id, p!.kind === 'removal' ? 'substitution' : p!.kind, JSON.stringify(p!), now + consentMs, now);
      await db.run("UPDATE shop_orders SET merchant_state = 'awaiting_approval', paused_at = ? WHERE order_id = ?", now, r.id);
      await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
      await push([r.customer_id], 'shop_consent', r.id, undefined, Number(change.lastInsertRowid));
      return getOrder(r.id, user);
    }
    await applyChange(r.id, line.id, p!);
    if (outcome === 'below_minimum') { await snapshot(r.id, 'merchant_change'); await cancelWith(r, s, 'below_minimum', user.id); return getOrder(r.id, user); }
    await snapshot(r.id, 'merchant_change');
    await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
    await audit(user.id, r.id, 'SHOP_LINE_CHANGED', { lineId: line.id, kind: p!.kind, goods: goodsAfter });
    wakeOrderLive?.(r.id);
    return getOrder(r.id, user);
  }
  // MER-03: ready needs every weighed line's final price and the packing record (packages, sealed or open, items in open bags).
  route('POST', '/api/merchant/orders/:id/ready', async ({ user, params, body }) => inTx(async () => {
    const { r, s } = await merchantOrder(user, Number(params[0]));
    if (s.merchant_state === 'ready') return getOrder(r.id, user);
    if (await db.one("SELECT 1 FROM shop_changes WHERE order_id = ? AND status = 'pending'", r.id)) fail(409, 'change_pending');
    if (s.merchant_state !== 'preparing' || !['requested', 'searching', 'assigned', 'at_pickup'].includes(r.status)) fail(409, 'shop_state');
    const lines = (await linesOf(r.id)).filter(l => !l.removed);
    if (lines.some(l => l.byWeight && l.finalAgorot == null)) fail(409, 'weight_required');
    if (!Array.isArray(body.packages) || body.packages.length < 1 || body.packages.length > 30) fail(409, 'packing_required');
    const ids = new Set(lines.map(l => l.id));
    const packages = (body.packages as Row[]).map((p, i) => {
      const lineIds = p.sealed ? [] : Array.isArray(p.lineIds) ? p.lineIds.map(Number) : fail(400, 'invalid_input');
      if (lineIds.some((id: number) => !ids.has(id))) fail(400, 'invalid_input');
      return { no: i + 1, sealed: !!p.sealed, lineIds };
    });
    // An item not in an open bag must be in a sealed package; with no sealed package, every item must be in a bag (DLV-13).
    if (!packages.some(p => p.sealed) && lines.some(l => !packages.some(p => p.lineIds.includes(l.id)))) fail(409, 'packing_required');
    const now = Date.now();
    await db.run(`UPDATE shop_orders SET merchant_state = 'ready', ready_at = ?, packing = ?, handover_exception = NULL WHERE order_id = ?`, now, JSON.stringify(packages), r.id);
    await snapshot(r.id, 'ready', { packing: JSON.stringify(packages) });
    await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, r.id);
    await audit(user.id, r.id, 'SHOP_READY', { packages: packages.length });
    if (r.status === 'requested') await release(r.id, Number(r.customer_id), now); // ready early: look for a captain now
    else if (r.driver_id) await push([r.driver_id], 'shop_update', r.id); // a captain waiting at the shop hears it
    await push([r.customer_id], 'shop_update', r.id);
    return getOrder(r.id, user);
  }));
  const hebronMidnight = (at: number) => {
    const today = hebronClock(at).date;
    let lo = at - 26 * 60 * MINUTE, hi = at;
    if (hebronClock(lo).date === today) return lo;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (hebronClock(mid).date === today) hi = mid; else lo = mid;
    }
    return hi;
  };
  // MER-04: the statement is the shop's ledger rows and their sum, never a stored balance.
  route('GET', '/api/merchant/statement', async ({ user, query }) => {
    const m = await needMerchant(user);
    return statement(Number(m.id), query);
  });
  async function statement(merchantId: number, query?: URLSearchParams) {
    const paged = !!query && (query.has('before') || query.has('limit'));
    const rawLimit = query?.get('limit');
    const limit = paged ? (() => {
      if (rawLimit !== null && rawLimit !== undefined && rawLimit !== '' && !/^\d+$/.test(rawLimit)) fail(400, 'invalid_input');
      return Math.min(100, Math.max(1, Math.trunc(Number(rawLimit ?? 20))));
    })() : 200;
    const before = query?.get('before');
    if (before !== null && before !== undefined && before !== '' && (!/^\d+$/.test(before) || !Number.isSafeInteger(Number(before)) || Number(before) <= 0)) fail(400, 'invalid_input');
    const entries = await db.all(`SELECT * FROM shop_ledger WHERE book = 'merchant' AND merchant_id = ? ${before ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT ${limit + 1}`, merchantId, ...(before ? [Number(before)] : []));
    const hasNext = entries.length > limit;
    const page = hasNext ? entries.slice(0, limit) : entries;
    const balance = Number((await db.one("SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger WHERE book = 'merchant' AND merchant_id = ?", merchantId))!.n);
    const heldAgorot = await unsettledGoods(merchantId);
    return { balanceAgorot: balance, payableAgorot: Math.max(0, balance - heldAgorot), heldAgorot,
      entries: page.map(e => ({ id: Number(e.id), orderId: e.order_id == null ? null : Number(e.order_id), kind: e.kind, amountAgorot: Number(e.amount_agorot),
        note: e.note, reference: e.reference ?? null, createdAt: Number(e.created_at) })),
      ...(paged ? { nextBefore: hasNext ? Number(page[page.length - 1]!.id) : null } : {}) };
  }

  route('GET', '/api/merchant/summary', async ({ user, query }) => {
    const m = await needMerchant(user);
    const range = query.get('range') ?? 'today';
    if (range !== 'today' && range !== '7d') fail(400, 'invalid_input');
    const now = Date.now(), today = hebronMidnight(now);
    const start = range === 'today' ? today : (() => {
      let cursor = today;
      for (let i = 0; i < 6; i++) cursor = hebronMidnight(cursor - 12 * 60 * MINUTE);
      return cursor;
    })();
    const merchantId = Number(m.id);
    const completedOrders = Number((await db.one(`SELECT COUNT(*) AS n FROM orders o JOIN shop_orders s ON s.order_id = o.id
      WHERE s.merchant_id = ? AND o.status = 'completed' AND o.completed_at >= ? AND o.completed_at <= ?`, merchantId, start, now))!.n);
    const goods = Number((await db.one(`SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger
      WHERE merchant_id = ? AND book = 'merchant' AND kind IN ('goods','refund','unsellable') AND created_at >= ? AND created_at <= ?`, merchantId, start, now))!.n);
    const commission = -Number((await db.one(`SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger
      WHERE merchant_id = ? AND book = 'merchant' AND kind = 'commission' AND created_at >= ? AND created_at <= ?`, merchantId, start, now))!.n);
    const top = await db.all(`SELECT l.item_id AS item_id, l.name_ar AS name_ar, l.name_en AS name_en, MAX(l.by_weight) AS by_weight,
      SUM(l.qty_milli) AS qty_milli, SUM(COALESCE(l.final_agorot, l.estimate_agorot)) AS revenue
      FROM shop_lines l JOIN shop_orders s ON s.order_id = l.order_id JOIN orders o ON o.id = s.order_id
      WHERE s.merchant_id = ? AND o.status = 'completed' AND o.completed_at >= ? AND o.completed_at <= ? AND l.removed = 0
      GROUP BY l.item_id, l.name_ar, l.name_en ORDER BY revenue DESC, qty_milli DESC LIMIT 3`, merchantId, start, now);
    const prep = await db.one(`SELECT ROUND(AVG(CASE WHEN (s.ready_at - s.accepted_at - COALESCE(s.paused_ms, 0)) > 0
      THEN (s.ready_at - s.accepted_at - COALESCE(s.paused_ms, 0)) ELSE 0 END / 60000.0)) AS n
      FROM shop_orders s JOIN orders o ON o.id = s.order_id WHERE s.merchant_id = ? AND o.status = 'completed' AND o.completed_at >= ? AND o.completed_at <= ?
      AND s.ready_at IS NOT NULL AND s.accepted_at IS NOT NULL`, merchantId, start, now);
    return { range, completedOrders, grossGoodsAgorot: goods, commissionAgorot: commission, commissionBps: Number(m.commission_bps),
      topItems: top.map(row => ({ itemId: row.item_id == null ? null : Number(row.item_id), nameAr: String(row.name_ar), nameEn: String(row.name_en), qtyMilli: Number(row.qty_milli), byWeight: !!row.by_weight, revenueAgorot: Number(row.revenue) })),
      avgPrepMinutes: prep?.n == null ? null : Number(prep.n) };
  });
  /** Any confirmed entry can clear the captain's balance. Later work cannot re-hold those goods. */
  async function releaseSettledGoods(entry: Row) {
    if (entry.status !== 'confirmed' || !await shopTables(db)) return;
    const detail = entry.kind === 'remittance' ? { remittanceId: entry.id } : { cashEntryId: entry.id, source: entry.source ?? entry.kind };
    const actor = entry.resolved_by ?? (entry.kind === 'remittance' ? entry.driver_id : entry.recorded_by ?? entry.driver_id);
    await releaseSettledGoodsForDriver(entry.driver_id, actor, detail);
  }
  async function releaseSettledGoodsForDriver(driverId: number, actor: number, detail: Row) {
    await deps.lockCashDriver(driverId);
    const { owedCents: owed, settledCents: settled, cashSeq } = await deps.cashSnapshot(driverId);
    if (!Number.isSafeInteger(owed) || !Number.isSafeInteger(settled) || !Number.isSafeInteger(cashSeq)) return;
    const rows = await db.all(`SELECT o.id, (SELECT e.detail FROM security_events e WHERE e.order_id = o.id
        AND e.action = 'SHOP_GOODS_CASH_OWED' ORDER BY e.id LIMIT 1) AS owed
      FROM orders o JOIN shop_orders s ON s.order_id = o.id
      WHERE o.driver_id = ? AND o.status = 'completed'
        AND NOT EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'SHOP_GOODS_CASH_CLEARED')
      ORDER BY o.id`, driverId);
    if (!rows.length) return;

    const snapshotOf = (value: unknown): { owedCents: number; settledCents: number; cashSeq: number } | null => {
      try {
        const parsed = typeof value === 'string' ? JSON.parse(value) : value;
        if (!parsed || typeof parsed !== 'object') return null;
        const snapshot = parsed as Row;
        const result = { owedCents: snapshot.owedCents, settledCents: snapshot.settledCents, cashSeq: snapshot.cashSeq };
        return Object.values(result).every(value => typeof value === 'number' && Number.isSafeInteger(value)) ? result as { owedCents: number; settledCents: number; cashSeq: number } : null;
      } catch { return null; }
    };
    const validThens = rows.map(row => snapshotOf(row.owed)).filter((then): then is { owedCents: number; settledCents: number; cashSeq: number } => then !== null);
    let manualNegatives: Row[] = [];
    let reversedOrigin = new Map<number, number>();
    if (owed > 0 && validThens.length) {
      const minSeq = Math.min(...validThens.map(then => then.cashSeq));
      manualNegatives = await db.all(`SELECT id, -amount_cents AS credit FROM cash_entries
        WHERE driver_id = ? AND kind = 'adjustment' AND amount_cents < 0 AND source IS NULL AND id > ?`, driverId, minSeq);
      if (manualNegatives.length) {
        reversedOrigin = new Map<number, number>();
        for (const event of await db.all("SELECT detail FROM security_events WHERE order_id IS NULL AND action = 'CASH_REVERSED'")) {
          try {
            const parsed = JSON.parse(String(event.detail));
            const reversalId = Number(parsed?.reversalId), entryId = Number(parsed?.entryId);
            if (Number.isSafeInteger(reversalId) && Number.isSafeInteger(entryId)) reversedOrigin.set(reversalId, entryId);
          } catch { /* malformed audit detail cannot affect settlement */ }
        }
      }
    }
    for (const row of rows) {
      const then = snapshotOf(row.owed);
      let manualCredit = 0;
      if (owed > 0 && then) {
        for (const adjustment of manualNegatives) {
          const id = Number(adjustment.id), credit = Number(adjustment.credit);
          if (!Number.isSafeInteger(id) || !Number.isSafeInteger(credit) || id <= then.cashSeq) continue;
          const reversedEntryId = reversedOrigin.get(id);
          if (reversedEntryId !== undefined && reversedEntryId > then.cashSeq) continue;
          manualCredit += credit;
        }
      }
      if (owed <= 0 || (then !== null && (settled - then.settledCents) + manualCredit >= then.owedCents)) {
        await db.run(`INSERT INTO security_events(actor_id, order_id, action, detail, created_at)
          VALUES (?, ?, 'SHOP_GOODS_CASH_CLEARED', ?, ?)`, actor, Number(row.id), JSON.stringify(detail), Date.now());
      } else if (then === null) {
        await db.run(`INSERT INTO security_events(actor_id, order_id, action, detail, created_at)
          VALUES (?, ?, 'SHOP_GOODS_CASH_OWED', ?, ?)`, actor, Number(row.id), JSON.stringify({ owedCents: owed, settledCents: settled, cashSeq }), Date.now());
      }
    }
  }

  /** Historical orders without a recorded settlement use the current balance until the next clearing entry. */
  async function unsettledGoods(merchantId: number) {
    let held = 0;
    // Hold only what each delivery added to the merchant's book, including commission returned on refunds.
    for (const row of await db.all(`SELECT driver_id, SUM(net) AS goods FROM (
      SELECT o.driver_id, o.id, SUM(l.amount_agorot) AS net FROM shop_ledger l JOIN orders o ON o.id = l.order_id
      WHERE l.merchant_id = ? AND l.book = 'merchant' AND l.kind IN ('goods','commission','refund')
        AND o.status = 'completed' AND o.driver_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'SHOP_GOODS_CASH_CLEARED')
      GROUP BY o.driver_id, o.id HAVING SUM(l.amount_agorot) > 0
    ) pending GROUP BY driver_id`, merchantId))
      if (await deps.owedCents(Number(row.driver_id)) > 0) held += Number(row.goods);
    return held;
  }
  async function unsettledGoodsBatch(merchantIds: number[]) {
    const result = new Map<number, number>();
    if (!merchantIds.length) return result;
    const rows = await db.all(`SELECT l.merchant_id, o.driver_id, SUM(l.amount_agorot) AS goods FROM shop_ledger l JOIN orders o ON o.id = l.order_id
      WHERE l.merchant_id IN (${merchantIds.map(() => '?').join(',')}) AND l.book = 'merchant' AND l.kind IN ('goods','commission','refund')
        AND o.status = 'completed' AND o.driver_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'SHOP_GOODS_CASH_CLEARED')
      GROUP BY l.merchant_id, o.driver_id, o.id HAVING SUM(l.amount_agorot) > 0`, ...merchantIds);
    const drivers = [...new Set(rows.map(row => Number(row.driver_id)))];
    const owing = deps.owedCentsBatch ? await deps.owedCentsBatch(drivers) : new Map<number, number>(await Promise.all(drivers.map(async id => [id, await deps.owedCents(id)] as [number, number])));
    for (const row of rows) if ((owing.get(Number(row.driver_id)) ?? 0) > 0) {
      const id = Number(row.merchant_id);
      result.set(id, (result.get(id) ?? 0) + Number(row.goods));
    }
    return result;
  }

  async function legacyPayoutChanges() {
    if (!await shopTables(db)) return false;
    // A later job can make the legacy API hold completed goods again, even when the captain owes nothing now.
    return !!await db.one(`SELECT 1 FROM shop_ledger l WHERE l.book = 'merchant'
      AND l.merchant_id IN (SELECT s.merchant_id FROM shop_orders s JOIN orders o ON o.id = s.order_id
        JOIN security_events e ON e.order_id = s.order_id AND e.action = 'SHOP_GOODS_CASH_CLEARED'
        WHERE o.status = 'completed' AND o.driver_id IS NOT NULL AND s.goods_agorot > 0)
      GROUP BY l.merchant_id HAVING SUM(l.amount_agorot) > 0 LIMIT 1`);
  }

  // ---------- dispatch and sweeps ----------
  async function release(orderId: number, customerId: number, now: number) {
    // The shop state is re-checked in the same statement: a consent pause committed after the sweep's read keeps the order off the board.
    if (!(await db.run(`UPDATE orders SET status = 'searching', job_alerted_at = ?, updated_at = ? WHERE id = ? AND status = 'requested'
      AND EXISTS (SELECT 1 FROM shop_orders s WHERE s.order_id = orders.id AND s.merchant_state IN ('accepted','preparing','ready') AND s.paused_at IS NULL)`, now, now, orderId)).changes) return false;
    // dispatch_at is calculated once at acceptance and then shifted only by consent pauses.
    wakeOrderLive?.(orderId);
    await deps.dispatch(orderId, customerId);
    return true;
  }
  /** An accepted order the shop has not marked ready long after the minutes it promised (waiting for the customer's answer does not count).
   *  Nobody else can move it: the customer may not cancel and the captain waits, so support must see it. */
  const lateToReady = `o.status IN ('requested','searching','assigned','at_pickup') AND s.merchant_state IN ('accepted','preparing') AND s.handover_exception IS NULL
    AND s.accepted_at + s.prep_minutes * ${MINUTE} + s.paused_ms <= ?`;
  /** One pass of every shop timer (run each minute, and by tests with a chosen `now`). The timers only expire an unanswered
   * accept or consent and raise flags; no clock ever prepares, delivers or pays anything. */
  async function sweep(now = Date.now()) {
    if (!(await db.atomic({ purpose: 'shop_timers' }, () => shopTables(db)))) return 0;
    await db.run(`UPDATE merchant_items SET available = 1, unavailable_until = NULL, updated_at = ?
      WHERE available = 0 AND deleted_at IS NULL AND unavailable_until IS NOT NULL AND unavailable_until <= ?`, now, now);
    // Each timer runs in its own short transaction with a compare-and-set, so one bad row never blocks the rest.
    const timer = (work: () => Promise<number>) => db.atomic({ purpose: 'shop_timers' }, () => inTx(work));
    let changed = 0;
    for (const row of await db.all("SELECT o.id FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE o.status = 'requested' AND s.merchant_state IS NULL AND s.accept_deadline <= ? LIMIT 50", now))
      changed += await timer(async () => {
        const r = await db.one(`SELECT * FROM orders WHERE id = ?${forUpdate}`, row.id), s = await shopRow(Number(row.id));
        if (!r || r.status !== 'requested' || !s || s.merchant_state || Number(s.accept_deadline) > now) return 0;
        // Claim the expiry first: an accept that committed in between leaves merchant_state set, and this changes nothing.
        if (!(await db.run("UPDATE shop_orders SET cancel_reason = 'accept_expired' WHERE order_id = ? AND merchant_state IS NULL AND cancel_reason IS NULL", r.id)).changes) return 0;
        await cancelWith(r, s, 'accept_expired', Number(r.customer_id));
        return 1;
      });
    for (const row of await db.all("SELECT c.id, c.order_id FROM shop_changes c WHERE c.status = 'pending' AND c.expires_at <= ? LIMIT 50", now))
      changed += await timer(async () => {
        const r = await db.one(`SELECT * FROM orders WHERE id = ?${forUpdate}`, row.order_id), s = await shopRow(Number(row.order_id));
        const c = await db.one('SELECT * FROM shop_changes WHERE id = ?', row.id);
        if (!r || !s || !c || c.status !== 'pending' || Number(c.expires_at) > now) return 0;
        await declineChange(r, s, c, 'expired', Number(r.customer_id));
        return 1;
      });
    for (const row of await db.all(`SELECT o.id, o.customer_id FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE o.status = 'requested'
      AND s.merchant_state IN ('accepted','preparing','ready') AND s.paused_at IS NULL AND s.dispatch_at <= ? LIMIT 50`, now))
      changed += await timer(async () => (await release(Number(row.id), Number(row.customer_id), now)) ? 1 : 0);
    // DLV-12: no captain by ready + X: tell the customer, the shop and support once. Never an automatic cancel.
    const waitMs = (await settings()).shopNoCaptainMinutes * MINUTE;
    for (const row of await db.all(`SELECT o.id, o.customer_id, m.owner_user_id FROM orders o JOIN shop_orders s ON s.order_id = o.id JOIN merchants m ON m.id = s.merchant_id
      WHERE o.status = 'searching' AND s.ready_at IS NOT NULL AND s.ready_at <= ? AND s.no_captain_alerted_at IS NULL LIMIT 50`, now - waitMs))
      changed += await timer(async () => {
        if (!(await db.run('UPDATE shop_orders SET no_captain_alerted_at = ? WHERE order_id = ? AND no_captain_alerted_at IS NULL', now, row.id)).changes) return 0;
        await push([row.customer_id], 'shop_update', Number(row.id));
        await push([row.owner_user_id], 'shop_update', Number(row.id), `/merchant/order/${row.id}`);
        await push(await adminIds(), 'attention', Number(row.id), '/admin/orders');
        return 1;
      });
    // The shop has not marked the order ready long after its promised time: remind it and tell support, once per order.
    for (const row of await db.all(`SELECT o.id, m.owner_user_id FROM orders o JOIN shop_orders s ON s.order_id = o.id JOIN merchants m ON m.id = s.merchant_id
      WHERE ${lateToReady} AND NOT EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'SHOP_READY_LATE') LIMIT 50`, now - waitMs))
      changed += await timer(async () => {
        const r = await db.one(`SELECT id FROM orders WHERE id = ?${forUpdate}`, row.id);
        if (!r || !await db.one(`SELECT 1 FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE o.id = ? AND ${lateToReady}
          AND NOT EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'SHOP_READY_LATE')`, row.id, now - waitMs)) return 0;
        await audit(Number(row.owner_user_id), Number(row.id), 'SHOP_READY_LATE');
        await push([row.owner_user_id], 'shop_update', Number(row.id), `/merchant/order/${row.id}`);
        await push(await adminIds(), 'attention', Number(row.id), '/admin/orders');
        return 1;
      });
    // DLV-13: a handover exception unresolved past the owner-set minutes goes to support once per exception. Never an automatic cancel.
    const handoverMs = (await settings()).shopHandoverMinutes * MINUTE;
    const escalated = `EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'SHOP_HANDOVER_ESCALATED' AND e.created_at >= ${exceptionSince})`;
    for (const row of await db.all(`SELECT o.id FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE o.status = 'at_pickup'
      AND s.handover_exception IS NOT NULL AND ${exceptionSince} <= ? AND NOT ${escalated} LIMIT 50`, now - handoverMs))
      changed += await timer(async () => {
        const r = await db.one(`SELECT id, driver_id FROM orders WHERE id = ?${forUpdate}`, row.id);
        if (!r || r.driver_id == null || !(await handoverOverdue(Number(row.id), now)) || await db.one(`SELECT 1 FROM orders o WHERE o.id = ? AND ${escalated}`, row.id)) return 0;
        await audit(Number(r.driver_id), Number(row.id), 'SHOP_HANDOVER_ESCALATED'); // the captain raised the exception the sweep escalates
        await push(await adminIds(), 'attention', Number(row.id), '/admin/orders');
        return 1;
      });
    // MER-08: an expired trade licence pauses the shop. Accepted orders continue.
    for (const row of await db.all("SELECT id, owner_user_id FROM merchants WHERE status = 'active' AND licence_expires_at <= ? LIMIT 50", now))
      changed += await timer(async () => {
        if (!(await db.run("UPDATE merchants SET status = 'paused', updated_at = ? WHERE id = ? AND status = 'active'", now, row.id)).changes) return 0;
        await push([row.owner_user_id], 'attention', 0, '/merchant');
        return 1;
      });
    changed += await collectOrphanMedia(db, now);
    if (changed) await deps.flushPush();
    return changed;
  }

  // ---------- captain ----------
  /** What a shop job will add to what the captain owes Wind at most: the goods cap and the service fee (CON-05, ONE-10). The delivery
   * fee is the captain's own; its commission is already in the exposure. */
  async function holdCents(orderId: number) {
    if (!(await shopTables(db))) return 0;
    const s = await shopRow(orderId);
    return s ? Number(s.goods_cap_agorot) + Number(s.service_fee_agorot) : 0;
  }
  /** DLV-13: the merchant pickup code (5-miss lockout, separate from the delivery code) and the captain's check. */
  async function handover(user: User, id: number, body: Row) {
    const r = await db.one(`SELECT * FROM orders WHERE id = ?${forUpdate}`, id) ?? fail(404, 'not_found');
    const s = await shopRow(id);
    if (r.service !== 'shop' || !s || r.driver_id !== user.id) fail(409, 'cannot_advance');
    if (body.expectedStatus !== r.status || r.status !== 'at_pickup') fail(409, 'order_changed');
    await deps.safetyFree(id, body);
    if (s!.handover_exception && s!.merchant_state !== 'ready') fail(409, 'exception_open');
    if (s!.merchant_state !== 'ready') fail(409, 'not_ready');
    if ((deps.profileModes || body.expectedReadySnapshotId !== undefined) &&
        (body.expectedReadySnapshotId !== Number(s!.ready_snapshot_id ?? 0) || body.expectedAssignedAt !== (r.assigned_at ?? null)))
      fail(409, 'order_changed');
    const check = body.check ?? {};
    const now = Date.now();
    if (check.result === 'exception') {
      const kind = handoverExceptions.includes(check.exception) ? check.exception as HandoverException : fail(400, 'invalid_input');
      const note = text(check.note ?? '', 200, false); // before any write: a refused driver command still commits what it wrote
      // An exception reopens preparing: the shop fixes it, and every change runs through DLV-06 again.
      await db.run("UPDATE shop_orders SET merchant_state = 'preparing', handover_exception = ? WHERE order_id = ? AND merchant_state = 'ready'", kind, id);
      await db.run('INSERT INTO shop_handover_checks (order_id, actor_id, result, exception, note, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, user.id, 'exception', kind, note, now);
      await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', now, id);
      await push([(await db.one('SELECT owner_user_id FROM merchants WHERE id = ?', s!.merchant_id))!.owner_user_id], 'shop_update', id, `/merchant/order/${id}`);
      return;
    }
    if (check.result !== 'ok') fail(400, 'invalid_input');
    // Every captain gets their own five tries, as with the delivery code: another captain's misses never lock out the one now at the counter.
    if (Number(s!.pickup_failures) && !await db.one("SELECT 1 FROM security_events WHERE order_id = ? AND actor_id = ? AND action = 'SHOP_PICKUP_FAILED' AND created_at >= ?",
      id, user.id, Number(r.assigned_at ?? 0))) {
      await db.run('UPDATE shop_orders SET pickup_failures = 0 WHERE order_id = ?', id);
      s!.pickup_failures = 0;
    }
    if (Number(s!.pickup_failures) >= lockedTries) fail(409, 'proof_locked');
    const actual = Buffer.from(latinDigits(String(body.code ?? '').trim()), 'utf8');
    const wanted = Buffer.from(String(s!.pickup_code ?? ''), 'utf8');
    if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) {
      await db.run('UPDATE shop_orders SET pickup_failures = pickup_failures + 1 WHERE order_id = ?', id);
      await audit(user.id, id, 'SHOP_PICKUP_FAILED');
      if (Number(s!.pickup_failures) + 1 === lockedTries) await push(await adminIds(), 'attention', id, '/admin/orders');
      fail(400, 'wrong_code');
    }
    await db.run('INSERT INTO shop_handover_checks (order_id, actor_id, result, exception, note, created_at) VALUES (?, ?, ?, NULL, ?, ?)', id, user.id, 'ok', text(check.note ?? '', 200, false), now);
    await db.run("UPDATE shop_orders SET merchant_state = 'handed_over', handed_over_at = ?, handover_exception = NULL WHERE order_id = ? AND merchant_state = 'ready'", now, id);
    if (!(await db.run("UPDATE orders SET status = 'in_transit', picked_up_at = COALESCE(picked_up_at, ?), updated_at = ? WHERE id = ? AND status = 'at_pickup'", now, now, id)).changes) fail(409, 'order_changed');
    await push([r.customer_id], 'in_transit', id);
    await push([(await db.one('SELECT owner_user_id FROM merchants WHERE id = ?', s!.merchant_id))!.owner_user_id], 'shop_update', id, `/merchant/order/${id}`);
  }
  /** DLV-14: every sealed package is recorded intact or broken at each delivery attempt, append-only, before the code. */
  // A refused driver command still commits (driverCommand stores its outcome), so the seals are checked before any write and
  // written only once nothing after them can refuse.
  async function checkSeals(r: Row, body: Row) {
    const s = await shopRow(r.id);
    const sealed = (s?.packing ? JSON.parse(s.packing) as { no: number; sealed: boolean }[] : []).filter(p => p.sealed);
    if (!sealed.length) return [];
    const seals = Array.isArray(body.seals) ? body.seals as Row[] : fail(400, 'invalid_input');
    if (seals.length !== sealed.length || sealed.some(p => !seals.some(x => x.no === p.no && typeof x.intact === 'boolean'))) fail(400, 'invalid_input');
    return sealed.map(p => ({ no: p.no, intact: !!seals.find(x => x.no === p.no)!.intact }));
  }
  async function recordSeals(r: Row, body: Row, attempt: 'deliver' | 'fail', actor: number) {
    for (const p of await checkSeals(r, body)) await db.run('INSERT INTO shop_seals (order_id, package_no, intact, attempt, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      r.id, p.no, p.intact ? 1 : 0, attempt, actor, Date.now());
  }
  /** The completing advance's door cash for a shop order: goods + delivery fee + service fee (DLV-15), with the A11 variance rule. */
  async function doorCash(r: Row, body: Row) {
    const s = (await shopRow(r.id))!;
    const expectedCents = goodsOf(await linesOf(r.id)) + Number(s.delivery_fee_agorot) + Number(s.service_fee_agorot);
    const { collectedCents, varianceReason } = body;
    if (collectedCents === undefined && varianceReason === undefined) return null;
    if (typeof collectedCents !== 'number' || !Number.isSafeInteger(collectedCents) || collectedCents < 0 || collectedCents > doorCashMaxCents) fail(400, 'invalid_input');
    const reason = (varianceReason ?? null) as VarianceReason | null;
    if (!varianceAllowed(collectedCents as number, expectedCents, reason)) fail(400, 'invalid_input');
    return { expectedCents, collectedCents: collectedCents as number, varianceReason: reason };
  }
  /** Before the shared advance: shop orders leave the shop only through `handover`, and delivery records the seals first. */
  async function beforeAdvance(r: Row, next: string, body: Row, actor: number) {
    if (r.service !== 'shop') return;
    if (next === 'in_transit') fail(409, 'use_shop_handover');
    if (next === 'completed') {
      if (body.collectedCents === undefined) fail(400, 'invalid_input'); // a shop door always records what was taken (DLV-15)
      await checkSeals(r, body);
    }
    void actor;
  }
  // Pre-snapshot orders have no historical rate. Keep their original lookup, including on unsellable credits.
  const merchantRateBps = async (s: Row) => Number(s.commission_bps ??
    (await db.one('SELECT commission_bps FROM merchants WHERE id = ?', s.merchant_id))!.commission_bps);
  /** After a completed or returned shop order commits its status: the money rows (DLV-15, DLV-25, DRV-17). */
  async function afterFinish(r: Row, next: 'completed' | 'returned', actor: number, body: Row = {}, deliveredToOffice = false) {
    if (r.service !== 'shop') return;
    if (next === 'completed') await recordSeals(r, body, 'deliver', actor);
    const s = (await shopRow(r.id))!;
    const goods = goodsOf(await linesOf(r.id));
    const fee = Number(s.delivery_fee_agorot);
    const retry = (await shopReattempted(r.id, r.assigned_at)) ? 1 : 0;
    if (next === 'completed') {
      await db.run('UPDATE shop_orders SET goods_agorot = ? WHERE order_id = ?', goods, r.id);
      const rate = await merchantRateBps(s);
      const commission = Math.round(goods * rate / 10_000);
      await ledger('merchant', { merchant: Number(s.merchant_id), order: r.id }, 'goods', goods, 'Goods of a delivered order', actor, `shop-goods-${r.id}`);
      if (commission) {
        await ledger('merchant', { merchant: Number(s.merchant_id), order: r.id }, 'commission', -commission, `Commission ${rate / 100}%`, actor, `shop-commission-m-${r.id}`);
        await ledger('wind', { merchant: Number(s.merchant_id), order: r.id }, 'commission', commission, 'Merchant commission', actor, `shop-commission-w-${r.id}`);
      }
      if (Number(s.service_fee_agorot)) await ledger('wind', { order: r.id, driver: r.driver_id }, 'service_fee', Number(s.service_fee_agorot), 'Service fee', actor, `shop-service-${r.id}`);
      // A short door (a typed variance) is Wind's loss, not the shop's or the captain's (DLV-22: Wind pays for everything else).
      const collected = Number((await db.one('SELECT collected_cents FROM orders WHERE id = ?', r.id))?.collected_cents ?? 0);
      const due = goods + Number(s.service_fee_agorot), amounts = shopCollection(collected, fee, goods, Number(s.service_fee_agorot));
      const held = amounts.goods + amounts.service;
      if (held < due) await ledger('wind', { order: r.id, driver: r.driver_id }, 'door_short', held - due, 'Collected less than due at the door', actor, `shop-short-${r.id}`);
      // An over-collection is the customer's money: the captain owes all of it, and Wind holds the excess to give back.
      if (amounts.over) await ledger('wind', { order: r.id, driver: r.driver_id }, 'door_over', amounts.over, 'Collected more than due at the door, owed back to the customer', actor, `shop-over-${r.id}`);
      await deps.journal(r.id, Number(r.driver_id), 'collection', amounts);
      if (retry) await payTrip(r.id, r.driver_id, fee, actor, 'Approved shop delivery reattempt', 'retry');
      else await releaseSettledGoodsForDriver(r.driver_id, actor, { completedOrderId: r.id });
      return;
    }
    // A returned shop order earns no commission; the captain is paid the trip and the return leg from operating expenses.
    await db.run('UPDATE orders SET commission = 0 WHERE id = ?', r.id);
    // Pay follows how custody entered the return, whichever route closes it (Sol R2-H3), from the order's own audit:
    // DRV-17: the captain holding it was blocked: the trip so far is paid only by a cleared block review (none on a schema without one).
    const { supportHasGoods, custodyBlocked } = await returnCustody(db, r);
    if (custodyBlocked) return;
    // Support recovered the goods from the captain: the trip so far (one fee), no return leg.
    const pay = ((supportHasGoods ? 1 : deliveredToOffice ? 3 : 2) + retry) * fee;
    if (pay && r.driver_id) await payTrip(r.id, r.driver_id, pay, actor,
      supportHasGoods ? 'Trip so far, support recovered the goods' : deliveredToOffice ? 'Trip, return and office delivery' : 'Trip and return leg of a failed delivery', 'return');
  }

  async function payTrip(orderId: number, driverId: number, pay: number, actor: number, note: string, kind: 'return' | 'retry') {
    await ledger('captain', { driver: driverId, order: orderId }, 'trip_pay', pay, note, actor, kind === 'return' ? `shop-trip-${orderId}` : `shop-reattempt-${orderId}`);
    await ledger('wind', { driver: driverId, order: orderId }, 'opex_trip', -pay, note, actor, kind === 'return' ? `shop-trip-opex-${orderId}` : `shop-reattempt-opex-${orderId}`);
    await deps.journal(orderId, driverId, 'trip', { trip: pay });
    await releaseSettledGoodsForDriver(driverId, actor, { tripOrderId: orderId });
  }
  /** DRV-17: a cleared block review pays the trip so far from operating expenses, once. */
  async function blockTripPay(orderId: number, driverId: number, pay: number, actor: number) {
    await ledger('captain', { driver: driverId, order: orderId }, 'trip_pay', pay, 'Trip so far, courier block review cleared', actor, `shop-block-trip-${orderId}`);
    await ledger('wind', { driver: driverId, order: orderId }, 'opex_trip', -pay, 'Captain pay, courier block review cleared', actor, `shop-block-opex-${orderId}`);
    await deps.journal(orderId, driverId, 'trip', { trip: pay });
    await releaseSettledGoodsForDriver(driverId, actor, { tripOrderId: orderId });
  }
  /** DLV-23 money: an assigned captain is paid the trip so far from operating expenses when the order stops before collection. */
  async function postCancel(r: Row, s: Row, reason: ShopCancelReason, actor: number) {
    if (!r.driver_id) return;
    // ponytail: trip so far = half the fee on the way, the whole fee at the shop; measured distance comes with live tracking on PostgreSQL.
    const fee = Number(s.delivery_fee_agorot), pay = r.status === 'at_pickup' ? fee : r.status === 'assigned' ? Math.round(fee / 2) : 0;
    await db.run('UPDATE orders SET commission = 0 WHERE id = ?', r.id);
    if (pay) {
      await ledger('captain', { driver: Number(r.driver_id), order: r.id }, 'trip_pay', pay, `Trip to the shop (${reason})`, actor, `shop-cancel-trip-${r.id}`);
      await ledger('wind', { driver: Number(r.driver_id), order: r.id }, 'opex_trip', -pay, `Captain pay, cancelled at the shop (${reason})`, actor, `shop-cancel-opex-${r.id}`);
      await deps.journal(r.id, Number(r.driver_id), 'trip', { trip: pay });
      await releaseSettledGoodsForDriver(r.driver_id, actor, { tripOrderId: r.id });
    }
  }
  async function ledger(book: 'merchant' | 'captain' | 'wind', who: { merchant?: number; driver?: number | null; order?: number | null }, kind: string, amount: number,
    note: string, actor: number, ref: string, reference: string | null = null) {
    if (!amount) return;
    if (await db.one('SELECT 1 FROM shop_ledger WHERE business_ref = ?', ref)) return; // posted once per business event
    await db.run(`INSERT INTO shop_ledger (book, merchant_id, driver_id, order_id, kind, amount_agorot, note, reference, actor_id, business_ref, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, book, who.merchant ?? null, who.driver ?? null, who.order ?? null, kind, amount, note, reference, actor, ref, Date.now());
  }
  route('POST', '/api/orders/:id/shop/handover', async ({ user, params, body }) => {
    need(user, 'driver'); needActive(user);
    return deps.driverCommand(user, Number(params[0]), body, async (driver, id, input) => { await handover(driver, id, input); return getOrder(id, driver); });
  });
  /** Driver release and the captain's own exception path never move goods already handed over (§2.1, DRV-13, DRV-17). */
  async function guardCaptainExit(r: Row, kind: 'release' | 'exception') {
    if (r.service !== 'shop') return;
    const s = await shopRow(r.id);
    if (kind === 'release' && s?.merchant_state === 'handed_over') fail(409, 'cannot_release');
    if (kind === 'exception' && r.status === 'at_pickup') fail(409, 'shop_captain_cannot_cancel');
  }
  /** Admin resolve for a held shop order: return for every reason except `rescheduled`, which may get one more attempt (DLV-25). */
  async function guardResolve(id: number, action: string) {
    const r = await db.one('SELECT service, exception_reason FROM orders WHERE id = ?', id);
    if (r?.service !== 'shop' || action !== 'reattempt') return;
    if (r.exception_reason !== 'rescheduled') fail(409, 'cannot_resolve');
    if (await shopReattempted(id)) fail(409, 'cannot_resolve');
  }

  async function shopReattempted(orderId: number, assignedAt?: number | null) {
    const events = await db.all("SELECT detail FROM security_events WHERE order_id = ? AND action = 'EXCEPTION_RESOLVED' AND created_at >= ?", orderId, assignedAt ?? 0);
    return events.some(e => { try { return JSON.parse(e.detail).action === 'reattempt'; } catch { return false; } });
  }

  // ---------- admin ----------
  route('GET', '/api/admin/merchants', async ({ user, query }) => {
    need(user, 'admin'); await available();
    const status = query.get('status');
    if (status !== null && !['pending', 'active', 'paused', 'rejected'].includes(status)) fail(400, 'invalid_input');
    const where = status === 'pending' ? "WHERE status = 'pending' AND rejected_at IS NULL" : status === 'rejected' ? "WHERE status = 'pending' AND rejected_at IS NOT NULL" : status ? `WHERE status = '${status}'` : '';
    const rows = await db.all(`SELECT * FROM merchants ${where} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 500`);
    const ids = rows.map(row => Number(row.id));
    const hoursBy = new Map<number, Row[]>(), ownerPhones = new Map<number, string | null>(), stocked = new Set<number>();
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      for (const h of await db.all(`SELECT merchant_id, weekday, open_min, close_min FROM merchant_hours WHERE merchant_id IN (${ph}) ORDER BY merchant_id, weekday, open_min`, ...ids)) {
        const id = Number(h.merchant_id); const list = hoursBy.get(id) ?? []; list.push(h); hoursBy.set(id, list);
      }
      for (const row of await db.all(`SELECT id, phone FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ...rows.map(row => row.owner_user_id))) ownerPhones.set(Number(row.id), row.phone == null ? null : String(row.phone));
      if (deps.profileModes) for (const row of await db.all(`SELECT DISTINCT merchant_id FROM merchant_items WHERE merchant_id IN (${ph}) AND available = 1 AND deleted_at IS NULL`, ...ids)) stocked.add(Number(row.merchant_id));
    }
    const days = await shopDays(db, ids);
    const balances = new Map<number, number>();
    if (ids.length) for (const row of await db.all(`SELECT merchant_id, COALESCE(SUM(amount_agorot), 0) AS balance FROM shop_ledger WHERE book = 'merchant' AND merchant_id IN (${ids.map(() => '?').join(',')}) GROUP BY merchant_id`, ...ids)) balances.set(Number(row.merchant_id), Number(row.balance));
    const held = await unsettledGoodsBatch(ids);
    const out = [];
    for (const m of rows) {
      const id = Number(m.id), balance = balances.get(id) ?? 0, heldAgorot = held.get(id) ?? 0;
      out.push({ ...(await merchantView(m, true, false, { hours: hoursBy.get(id) ?? [], stocked: !deps.profileModes || stocked.has(id), day: days.get(id), ownerPhone: ownerPhones.get(Number(m.owner_user_id)) ?? null })),
        balanceAgorot: balance, payableAgorot: Math.max(0, balance - heldAgorot), heldAgorot });
    }
    return { merchants: out };
  });
  route('GET', '/api/admin/merchants/:id/statement', async ({ user, params, query }) => {
    need(user, 'admin'); await available();
    const id = Number(params[0]);
    if (!await db.one('SELECT id FROM merchants WHERE id = ?', id)) fail(404, 'not_found');
    return statement(id, query);
  });
  route('POST', '/api/admin/merchants', async ({ user, body }) => inTx(async () => {
    need(user, 'admin'); await available(); needStaff(await staffActor(db, user as never, true), fail);
    const phone = normalizePhone(String(body.ownerPhone ?? '')) ?? fail(400, 'invalid_phone');
    const owner = await db.one(`SELECT id FROM users WHERE phone = ? AND phone NOT LIKE 'deleted-%'${forUpdate}`, phone) ?? fail(404, 'not_found');
    if (await merchantOf(Number(owner.id))) fail(409, 'merchant_exists');
    const kind = shopKindByKey(body.kind) ?? fail(400, 'invalid_input');
    const city = typeof body.city === 'string' ? body.city : fail(400, 'invalid_city');
    if (!isServiceCity(city)) fail(400, 'invalid_city');
    if (!await shopTownOpen(city as CityId)) fail(409, 'shop_town_closed');
    const point = bookedPoint(body.point, city as CityId) ?? fail(400, 'invalid_input');
    if (servedCity(point) !== city) fail(409, 'shop_town_closed');
    const now = Date.now(), licenceExpiresAt = licenceExpiry(body.licenceExpiresAt, now);
    const licenceNo = text(body.licenceNo, 60);
    if (!licenceNo.trim()) fail(400, 'invalid_input');
    const contact = normalizePhone(String(body.phone ?? '')) ?? fail(400, 'invalid_phone');
    const hours = applicationHours(body.hours);
    const id = Number((await db.run(`INSERT INTO merchants (owner_user_id,name,category,kind,city,lat,lng,phone,status,paused_new,auto_publish,min_order_agorot,delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at)
      VALUES (?,?,?,?,? ,?,?,?,'pending',?,1,3000,1000,0,1000,20,?,?,?,?)`, Number(owner.id), text(body.name, 80), kind.category, kind.key, city, point.latitude, point.longitude, contact, deps.profileModes ? 1 : 0, licenceNo, licenceExpiresAt, now, now)).lastInsertRowid);
    if (hours) await saveHours(id, hours);
    await audit(user.id, null, 'MERCHANT_CREATED_BY_ADMIN', { merchantId: id });
    await push(await adminIds(), 'attention', 0, '/admin/merchants');
    return { merchant: await merchantView((await db.one('SELECT * FROM merchants WHERE id = ?', id))!, true) };
  }));
  route('POST', '/api/admin/merchants/:id/reject', async ({ user, params, body }) => inTx(async () => {
    need(user, 'admin'); await available(); needStaff(await staffActor(db, user as never, true), fail);
    const m = await db.one(`SELECT * FROM merchants WHERE id = ?${forUpdate}`, Number(params[0])) ?? fail(404, 'not_found');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 300) fail(400, 'invalid_input');
    if (m.status !== 'pending') fail(409, 'shop_state');
    checkShopVersion(m, body);
    const now = Math.max(Date.now(), Number(m.updated_at) + 1);
    await db.run('UPDATE merchants SET rejected_at = ?, reject_reason = ?, updated_at = ? WHERE id = ?', now, reason, now, m.id);
    await audit(user.id, null, 'MERCHANT_REJECTED', { merchantId: Number(m.id), reason });
    await push([m.owner_user_id], 'attention', 0, '/merchant');
    return { merchant: await merchantView((await db.one('SELECT * FROM merchants WHERE id = ?', m.id))!, true) };
  }));
  route('POST', '/api/admin/merchants/:id/identity', async ({ user, params, body }) => inTx(async () => {
    need(user, 'admin'); await available(); needStaff(await staffActor(db, user as never, true), fail);
    const m = await db.one(`SELECT * FROM merchants WHERE id = ?${forUpdate}`, Number(params[0])) ?? fail(404, 'not_found');
    const kind = shopKindByKey(body.kind) ?? fail(400, 'invalid_input');
    const city = typeof body.city === 'string' ? body.city : fail(400, 'invalid_city');
    if (!isServiceCity(city)) fail(400, 'invalid_city');
    if (city !== m.city && !await shopTownOpen(city as CityId)) fail(409, 'shop_town_closed');
    const point = bookedPoint(body.point, city as CityId) ?? fail(400, 'invalid_input');
    if (servedCity(point) !== city) fail(409, 'shop_town_closed');
    checkShopVersion(m, body);
    const phone = body.phone === undefined ? m.phone : normalizePhone(String(body.phone)) ?? fail(400, 'invalid_phone');
    const changedPlace = city !== m.city || Number(point.latitude) !== Number(m.lat) || Number(point.longitude) !== Number(m.lng);
    if (changedPlace && await db.one("SELECT 1 FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE s.merchant_id = ? AND o.status NOT IN ('completed','cancelled','returned') LIMIT 1", m.id)) fail(409, 'open_orders');
    const now = Math.max(Date.now(), Number(m.updated_at) + 1);
    await db.run('UPDATE merchants SET name = ?, category = ?, kind = ?, city = ?, lat = ?, lng = ?, phone = ?, updated_at = ? WHERE id = ?', text(body.name, 80), kind.category, kind.key, city, point.latitude, point.longitude, phone, now, m.id);
    await audit(user.id, null, 'MERCHANT_IDENTITY_UPDATED', { merchantId: Number(m.id), changedPlace, changedPhone: phone !== m.phone });
    return { merchant: await merchantView((await db.one('SELECT * FROM merchants WHERE id = ?', m.id))!, true) };
  }));
  route('GET', '/api/admin/shop/towns', async ({ user }) => {
    need(user, 'admin'); await available();
    const rows = await db.all('SELECT city, enabled, updated_by, updated_at FROM shop_towns');
    const byCity = new Map(rows.map(row => [String(row.city), row]));
    const configured = process.env.WIND_SHOP_TOWN?.trim();
    return { towns: serviceCities.map(item => {
      const row = byCity.get(item.id);
      return { city: item.id, enabled: row ? !!row.enabled : (!configured || configured === item.id),
        updatedBy: row?.updated_by == null ? null : Number(row.updated_by), updatedAt: row?.updated_at == null ? null : Number(row.updated_at) };
    }) };
  });
  route('POST', '/api/admin/shop/towns', async ({ user, body }) => inTx(async () => {
    need(user, 'admin'); await available(); needStaff(await staffActor(db, user as never, true), fail, 'platform');
    const city = typeof body.city === 'string' ? body.city : '';
    if (!isServiceCity(city) || typeof body.enabled !== 'boolean') fail(400, 'invalid_input');
    const now = Date.now();
    if (Number((await db.one('SELECT COUNT(*) AS n FROM shop_towns'))?.n ?? 0) === 0) {
      const configured = process.env.WIND_SHOP_TOWN?.trim();
      for (const item of serviceCities) await db.run('INSERT INTO shop_towns(city, enabled, updated_at) VALUES (?, ?, 0) ON CONFLICT(city) DO NOTHING', item.id, !configured || configured === item.id ? 1 : 0);
    }
    await db.run(`INSERT INTO shop_towns(city, enabled, updated_by, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(city) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at`, city, body.enabled ? 1 : 0, user.id, now);
        await audit(user.id, null, 'SHOP_TOWN_UPDATED', { city, enabled: body.enabled });
    if (body.enabled && deps.profileModes) for (const row of await db.all("SELECT id FROM merchants WHERE city = ? AND status = 'active' AND auto_publish = 1 AND published_at IS NULL", city)) await publishIfReady(db, Number(row.id));
    return { town: { city, enabled: body.enabled, updatedBy: user.id, updatedAt: now } };
  }));
  route('POST', '/api/admin/merchants/:id', async ({ user, params, body }) => inTx(async () => {
    need(user, 'admin'); await available();
    needStaff(await staffActor(db, user as never, true), fail);
    const m = await db.one(`SELECT * FROM merchants WHERE id = ?${forUpdate}`, Number(params[0])) ?? fail(404, 'not_found');
    if (await db.one("SELECT 1 FROM users WHERE id = ? AND phone LIKE 'deleted-%'", m.owner_user_id)) fail(404, 'not_found'); // nobody is left to run it
    checkShopVersion(m, body);
    const now = Math.max(Date.now(), Number(m.updated_at) + 1);
    const status = body.status === undefined ? m.status : ['active', 'paused'].includes(body.status) ? body.status : fail(400, 'invalid_input');
    if (status === 'active' && m.status !== 'active' && (!isServiceCity(m.city) || !await shopTownOpen(String(m.city)))) fail(409, 'shop_town_closed');
    if (status === 'active' && !licenceValid(m, now) && body.licenceExpiresAt === undefined) fail(409, 'licence_expired');
    const fee = (k: string, max: number) => body[k] === undefined ? undefined : agorot(body[k], max);
    const updates: [string, unknown][] = [['status', status]];
    for (const [key, column, max] of [['minOrderAgorot', 'min_order_agorot', 100_000], ['deliveryFeeAgorot', 'delivery_fee_agorot', 20_000],
      ['serviceFeeAgorot', 'service_fee_agorot', 10_000], ['commissionBps', 'commission_bps', 5000]] as const) {
      const v = fee(key, max);
      if (v !== undefined) updates.push([column, v]);
    }
    if (body.licenceExpiresAt !== undefined) updates.push(['licence_expires_at', licenceExpiry(body.licenceExpiresAt, now)]);
    if (body.licenceNo !== undefined) updates.push(['licence_no', text(body.licenceNo, 60)]);
    for (const [column, value] of updates) await db.run(`UPDATE merchants SET ${column} = ? WHERE id = ?`, value as string | number, m.id);
    if (m.status === 'pending' && status === 'active') await db.run('UPDATE merchants SET rejected_at = NULL, reject_reason = NULL WHERE id = ?', m.id);
    await db.run('UPDATE merchants SET updated_at = ? WHERE id = ?', now, m.id);
    if (status === 'active') await publishIfReady(db, Number(m.id));
    await audit(user.id, null, m.status === 'pending' && status === 'active' ? 'MERCHANT_APPROVED' : 'MERCHANT_UPDATED', { merchantId: Number(m.id), changes: Object.fromEntries(updates.map(([column, value]) => [column, column === 'licence_no' ? 'changed' : value])) }); // the log outlives the account
    if (m.status === 'pending' && status === 'active') await push([m.owner_user_id], 'approved', 0, '/merchant');
    return { ...(await merchantView((await db.one('SELECT * FROM merchants WHERE id = ?', m.id))!, true)), ...(await statement(Number(m.id))) };
  }));
  route('POST', '/api/admin/merchants/:id/photos/remove', async ({ user, params, body }) => inTx(async () => {
    need(user, 'admin'); await available(); needStaff(await staffActor(db, user as never, true), fail);
    const merchantId = Number(params[0]);
    const photo = photoInput(body.photo) ?? fail(400, 'invalid_photo');
    const [hash, extension] = photo.split('.');
    await db.one(`SELECT id FROM merchants WHERE id = ?${forUpdate}`, merchantId);
    await photoOwned(merchantId, photo);
    const now = Date.now();
    await db.run('UPDATE merchant_items SET photo = NULL, updated_at = ? WHERE merchant_id = ? AND photo = ?', now, merchantId, photo);
    await db.run('UPDATE merchants SET cover = NULL, updated_at = ? WHERE id = ? AND cover = ?', now, merchantId, photo);
    await removeShopPhoto(db, merchantId, hash, extension);
    await audit(user.id, null, 'MERCHANT_PHOTO_REMOVED', { merchantId, hash });
    return { ok: true };
  }));
  // GET has no write envelope. Pin authority and wait for any in-flight
  // payment on the same target before checking its append-only receipt.
  const receipt = (req: IncomingMessage, user: User, params: string[], kind: 'payout' | 'refund') => db.transaction(async () => {
    need(user, 'admin'); await available();
    needStaff(await staffActor(db, user as never, true), fail, 'finance');
    const key = { targetId: Number(params[0]), requestId: params[1] ?? '' };
    if (kind === 'payout') {
      await db.one(`SELECT id FROM merchants WHERE id = ?${forShare}`, key.targetId);
    } else {
      await db.one(`SELECT id FROM orders WHERE id = ?${forShare}`, key.targetId);
    }
    await deps.lockMoneySession(req, user.id);
    return readShopMoneyReceipt(deps, key, kind);
  }, { commandId: randomUUID() });
  route('GET', '/api/admin/merchants/:id/payout/([^/]+)', ({ req, user, params }) => receipt(req, user, params, 'payout'));
  const payoutMerchant = async (user: User, id: number) => {
    need(user, 'admin'); await available();
    needStaff(await staffActor(db, user as never, true), fail, 'finance');
    return await db.one(`SELECT * FROM merchants WHERE id = ?${forUpdate}`, id) ?? fail(404, 'not_found');
  };
  // MER-07: a payout is a debit with a reference, never more than the shop is owed for cash Wind already holds.
  route('POST', '/api/admin/merchants/:id/payout', ({ req, user, params, body }) => moneyDecision(deps, inTx,
    { kind: 'payout', actor: user, targetId: Number(params[0]), body,
      confirmSession: () => deps.lockMoneySession(req, user.id), lock: () => payoutMerchant(user, Number(params[0])) },
    async m => {
    const amount = agorot(body.amountAgorot, 10_000_000);
    const reference = moneyDetail(text(body.reference, 80));
    if (amount < 1) fail(400, 'invalid_amount');
    const merchantId = Number(m.id);
    const posted = await recordPayout(deps, body, { actorId: user.id, merchantId, amount, reference },
      async () => (await statement(merchantId)).payableAgorot);
    if (posted) {
      await audit(user.id, null, 'MERCHANT_PAYOUT', { merchantId, amount, reference });
      await push([m.owner_user_id], 'cash', 0, '/merchant');
    }
    if (body.moneyRequestId === undefined) return statement(merchantId);
    return readShopMoneyReceipt(deps, { targetId: merchantId, requestId: body.moneyRequestId }, 'payout');
  }));
  const adminOrder = async (user: User, id: number, ...scopes: string[]) => {
    need(user, 'admin'); await tablesReady();
    needStaff(await staffActor(db, user as never, true), fail, ...scopes); // authority before the order row, as every admin write
    const r = await db.one(`SELECT * FROM orders WHERE id = ? AND service = 'shop'${forUpdate}`, id) ?? fail(404, 'not_found');
    return { r, s: (await shopRow(r.id))! };
  };
  // DLV-23: an operator cancels only with one of the allowed reasons, at the allowed stage, with a note.
  route('POST', '/api/admin/orders/:id/shop/cancel', async ({ user, params, body }) => inTx(async () => {
    const { r, s } = await adminOrder(user, Number(params[0]), 'support', 'dispatcher'); // every reason can post a captain's trip pay
    // Old servers reject this command because a generic cancellation requires an explicit reason.
    const handover = body.action === 'cancel_handover_exception';
    if (body.action !== undefined && (!handover || body.reason !== undefined)) fail(400, 'invalid_input');
    const reason = handover ? 'handover_exception_unresolved' : body.reason as ShopCancelReason;
    if (reason === 'below_minimum' || reason === 'accept_expired') fail(409, 'reason_reserved');
    if (!adminShopCancels.includes(reason)) fail(400, 'invalid_input');
    if (reason === 'handover_exception_unresolved' && !handover) fail(400, 'invalid_input');
    const note = text(body.note, 500);
    if (note.length < 5) fail(400, 'invalid_input');
    if (r.status === 'cancelled') return getOrder(r.id, user);
    if (s.merchant_state === 'handed_over' || !['requested', 'searching', 'assigned', 'at_pickup'].includes(r.status)) fail(409, 'use_hold'); // after collection it is a hold, never a cancel
    const state = s.merchant_state as MerchantState | null;
    const allowed = reason === 'customer_via_support_accepted' ? state === 'accepted'
      : reason === 'no_captain' ? ['accepted', 'preparing', 'ready', 'awaiting_approval'].includes(state ?? '') && ['requested', 'searching'].includes(r.status)
      : handover ? await handoverOverdue(r.id)
      : reason === 'merchant_request' ? merchantRequestAllowed(state, s.cancel_requested_at)
      : true; // operational: safety, legal hold or platform outage, before collection
    if (!allowed) fail(409, 'cancel_refused');
    if (handover) {
      if (!Number.isSafeInteger(body.exceptionAt)) fail(400, 'invalid_input');
      if (await openExceptionAt(r.id) !== body.exceptionAt) fail(409, 'exception_changed');
    }
    await cancelWith(r, s, reason, user.id, note, handover ? body.exceptionAt : undefined);
    return getOrder(r.id, user);
  }));
  // DLV-22: support records who answers for a failed or disputed order once; credits and PAY-09 wait for it.
  route('POST', '/api/admin/orders/:id/shop/fault', async ({ user, params, body }) => inTx(async () => {
    const { r } = await adminOrder(user, Number(params[0]), 'support');
    // The result is final, so it waits until the order has ended or is held: the states support's own screen offers it in.
    if (!['returned', 'cancelled', 'completed', 'on_hold'].includes(r.status)) fail(409, 'shop_state');
    const result = ['merchant', 'wind', 'none'].includes(body.result) ? body.result as ShopFault : fail(400, 'invalid_input');
    const note = text(body.note, 500);
    if (note.length < 5) fail(400, 'invalid_input');
    if (r.exception_reason === 'operational' && result !== 'wind') fail(400, 'invalid_input'); // an operational stop is always Wind's
    const recorded = await db.one('SELECT result, actor_id FROM shop_faults WHERE order_id = ?', r.id);
    if (recorded?.result === result && Number(recorded!.actor_id) === user.id) return getOrder(r.id, user); // sent again after a lost reply
    if (recorded) fail(409, 'fault_exists');
    await db.run('INSERT INTO shop_faults (order_id, result, actor_id, note, created_at) VALUES (?, ?, ?, ?, ?)', r.id, result, user.id, note, Date.now());
    await audit(user.id, r.id, 'SHOP_FAULT', { result });
    return getOrder(r.id, user);
  }));
  // DLV-25: unsellable returned lines are credited to the shop from operating expenses when the fault is Wind's or nobody's.
  route('POST', '/api/admin/orders/:id/shop/unsellable', async ({ user, params, body }) => inTx(async () => {
    const { r, s } = await adminOrder(user, Number(params[0]), 'finance');
    const fault = await db.one('SELECT result FROM shop_faults WHERE order_id = ?', r.id) ?? fail(409, 'fault_required');
    if (!(r.status === 'returned' || (r.status === 'cancelled' && ['no_captain', 'operational'].includes(s.cancel_reason) && s.preparing_at != null))) fail(409, 'shop_state');
    const line = (await linesOf(r.id)).find(l => l.id === Number(body.lineId) && !l.removed) ?? fail(404, 'not_found');
    const note = text(body.note, 500);
    if (note.length < 5) fail(400, 'invalid_input');
    if (fault!.result === 'merchant') fail(409, 'fault_required'); // the shop's own fault earns no credit
    const value = line.finalAgorot ?? line.estimateAgorot;
    const commission = Math.round(value * await merchantRateBps(s) / 10_000);
    await ledger('wind', { merchant: Number(s.merchant_id), order: r.id }, 'opex_unsellable', -value, `Unsellable: ${line.nameEn}`, user.id, `shop-unsellable-w-${r.id}-${line.id}`);
    await ledger('merchant', { merchant: Number(s.merchant_id), order: r.id }, 'unsellable', value, `Unsellable: ${line.nameEn}`, user.id, `shop-unsellable-m-${r.id}-${line.id}`);
    if (commission) {
      await ledger('merchant', { merchant: Number(s.merchant_id), order: r.id }, 'commission', -commission, 'Commission on unsellable credit', user.id, `shop-unsellable-cm-${r.id}-${line.id}`);
      await ledger('wind', { merchant: Number(s.merchant_id), order: r.id }, 'commission', commission, 'Commission on unsellable credit', user.id, `shop-unsellable-cw-${r.id}-${line.id}`);
    }
    return getOrder(r.id, user);
  }));
  route('GET', '/api/admin/orders/:id/shop/refund/([^/]+)', ({ req, user, params }) => receipt(req, user, params, 'refund'));
  // DLV-22: a refund of goods found wrong, missing or damaged, paid by whoever the fault result names.
  route('POST', '/api/admin/orders/:id/shop/refund', ({ req, user, params, body }) => moneyDecision(deps, inTx,
    { kind: 'refund', actor: user, targetId: Number(params[0]), body,
      confirmSession: () => deps.lockMoneySession(req, user.id), lock: () => adminOrder(user, Number(params[0]), 'finance') },
    async ({ r, s }) => {
    const fault = await db.one('SELECT result FROM shop_faults WHERE order_id = ?', r.id) ?? fail(409, 'fault_required');
    if (r.status !== 'completed') fail(409, 'shop_state');
    // A refund is one business event per requestId, as a payout is: a retried request after a lost response pays once.
    const amount = agorot(body.amountAgorot, 10_000_000);
    const reason = text(body.reason, 500);
    const refund = { orderId: r.id, actorId: user.id, amount, reason };
    const next = await prepareRefund(deps, body, refund);
    const result = () => body.moneyRequestId === undefined ? getOrder(r.id, user)
      : readShopMoneyReceipt(deps, { targetId: r.id, requestId: body.moneyRequestId }, 'refund');
    if (!next) return result();
    const { key, refunded } = next;
    // Only goods paid in cash are refunded, split as `afterFinish` splits the door cash: delivery fee, then goods, then service fee.
    const goods = Number(s.goods_agorot);
    const goodsPaid = Math.min(goods, Math.max(0, Number(r.collected_cents ?? 0) - Number(s.delivery_fee_agorot)));
    if (amount + refunded > goodsPaid) fail(400, 'invalid_amount');
    await checkNewRefund(deps, body, refund, refunded);
    if (fault!.result === 'none') fail(409, 'fault_required');
    await ledger(fault!.result === 'merchant' ? 'merchant' : 'wind', { merchant: Number(s.merchant_id), order: r.id }, 'refund', -amount, reason, user.id, `shop-refund-${key}`);
    if (fault!.result === 'merchant') { // the commission this order paid on the refunded goods comes back to the shop, pro rata
      const charged = -Number((await db.one('SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger WHERE business_ref = ?', `shop-commission-m-${r.id}`))!.n);
      const returned = Number((await db.one("SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger WHERE book = 'merchant' AND order_id = ? AND business_ref LIKE 'shop-refund-cm-%'", r.id))!.n);
      // From the running total, so the same goods give back the same commission in one refund or many.
      const back = Math.max(0, Math.round((refunded + amount) * charged / goods) - returned);
      await ledger('merchant', { merchant: Number(s.merchant_id), order: r.id }, 'commission', back, 'Commission on refunded goods', user.id, `shop-refund-cm-${key}`);
      await ledger('wind', { merchant: Number(s.merchant_id), order: r.id }, 'commission', -back, 'Commission on refunded goods', user.id, `shop-refund-cw-${key}`);
    }
    // The office pays the customer; the captain still owes the cash he collected at the door.
    await audit(user.id, r.id, 'SHOP_REFUND', { amount, payer: fault!.result, reason });
    await push([r.customer_id], 'shop_update', r.id);
    return result();
  }));
  route('POST', '/api/admin/orders/:id/shop/reset-pickup', async ({ user, params, body }) => inTx(async () => {
    const { r, s } = await adminOrder(user, Number(params[0]), 'support');
    const reason = text(body.reason, 500);
    if (reason.length < 5) fail(400, 'invalid_input');
    if (r.status !== 'at_pickup' || s.merchant_state === 'handed_over') fail(409, 'shop_state'); // no code is being entered
    await db.run('UPDATE shop_orders SET pickup_failures = 0 WHERE order_id = ?', r.id);
    await audit(user.id, r.id, 'SHOP_PICKUP_RESET', { reason });
    if (r.driver_id) await push([r.driver_id], 'shop_update', r.id);
    return getOrder(r.id, user);
  }));
  // PAY-09 belongs to the personal buyer. An approved captain keeps the
  // driver role while shopping. Keep the existing read for customers who
  // have yet to shop without authorizing a review of an unrelated account.
  const reviewBuyer = async (id: number, action: 'read' | 'review') => {
    const buyer = deps.profileModes
      ? "u.role IN ('customer', 'driver') AND EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = u.id AND o.service = 'shop')"
      : "u.role = 'customer'";
    const eligible = action === 'read' ? `(u.role = 'customer' OR (${buyer}))` : buyer;
    if (!await db.one(`SELECT 1 FROM users u WHERE u.id = ? AND u.phone NOT LIKE 'deleted-%'
      AND u.phone NOT LIKE 'partner:%' AND ${eligible}`, id)) fail(404, 'not_found');
  };
  route('POST', '/api/admin/users/:id/shop-review', async ({ user, params, body }) => inTx(async () => {
    need(user, 'admin');
    needStaff(await staffActor(db, user as never, true), fail, 'support');
    await available();
    const note = text(body.note, 500);
    if (note.length < 5) fail(400, 'invalid_input');
    const id = Number(params[0]);
    await reviewBuyer(id, 'review');
    await audit(user.id, null, 'SHOP_CASH_REVIEWED', { customerId: id });
    return { ok: true };
  }));
  route('GET', '/api/admin/users/:id/shop-review', async ({ user, params }) => {
    need(user, 'admin'); needStaff(await staffActor(db, user as never, false), fail, 'support'); await available();
    const id = Number(params[0]);
    await reviewBuyer(id, 'read');
    const paused = await cashPaused(id, Date.now());
    return { paused, reason: paused ? 'cash_review_required' : null };
  });
  const attention = async (user: User) => attentionRows(db, user, await settings(), { lateToReady, exceptionSince, lockedTries });
  const attentionCount = async (user: User) => (await attention(user)).length;
  route('GET', '/api/admin/shop/attention', async ({ user }) => {
    need(user, 'admin'); await available();
    const rows = await attention(user);
    const ids = rows.map(row => Number(row.id));
    const orders = deps.getOrders ? await deps.getOrders(ids, user) : await Promise.all(ids.map(id => getOrder(id, user)));
    return { orders: withAttention(orders, rows) };
  });

  return { readPhoto, place, view, preload, merchantSees, driverExcluded, jobPaused, customerCancel, sweep, holdCents, handover, beforeAdvance, doorCash, afterFinish, guardCaptainExit, guardResolve, blockTripPay,
    attentionCount,
    releaseSettledGoods, legacyPayoutChanges, shopReattempted,
    recordSeals, exceptionReasons: shopExceptionReasons as readonly string[] };
}
