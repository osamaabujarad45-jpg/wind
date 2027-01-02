import { roundHalfUp } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';

type Fail = (status: number, code: string) => never;
type PromoQuote = { price: number; service?: unknown; reserve?: boolean };
type PromoRequest = PromoQuote & { customerId: number; input: unknown };
type PromoContext = { db: Persistence; fail: Fail };
type Benefit = { code: string; discount: number } & (
  { id: number; referrerId: null } | { id: null; referrerId: number }
);

export const eligibleServices = ['parcel', 'ride', 'freight'];
export const REFERRAL_REWARD = 10;
const firstOrder = "SELECT 1 FROM orders WHERE customer_id = ? AND status <> 'cancelled' LIMIT 1";
export const promoUses = `SELECT COUNT(*) n FROM promo_redemptions pr JOIN orders o ON o.id = pr.order_id WHERE o.status <> 'cancelled' AND pr.promo_id = ?`;

export function promoServiceLines(input: unknown, fail: Fail): string | null {
  if (input === undefined) return null; // Older admin clients issue codes for all supported booking lines.
  if (!Array.isArray(input)) fail(400, 'invalid_input');
  if (input.length === 0) fail(400, 'invalid_input');
  if (input.some(service => !eligibleServices.includes(service))) fail(400, 'invalid_input');
  return [...new Set(input)].sort().join(',');
}

export function cappedDiscount(amount: number, price: number): number {
  return Math.max(0, Math.min(roundHalfUp(amount * 100), roundHalfUp(price * 100) - 100)) / 100;
}

function validateService(context: PromoContext, { service }: PromoQuote, scope: string | null) {
  // Legacy preview payloads omit the service. Only unscoped benefits can be previewed that way.
  if (scope === null && service === undefined) return;
  if (!eligibleServices.some(line => line === service)) context.fail(409, 'promo_wrong_service');
  if (scope === null) return;
  if (!scope.split(',').some(line => line === service)) context.fail(409, 'promo_wrong_service');
}

function discountFor(amount: number, price: number, fail: Fail) {
  return cappedDiscount(amount, price) || fail(409, 'promo_not_applicable');
}

async function inviteFor({ db, fail }: PromoContext, request: PromoRequest, code: string): Promise<Benefit> {
  const { customerId, price } = request;
  const ref = await db.one("SELECT r.user_id FROM referral_codes r JOIN users u ON u.id = r.user_id WHERE r.code = ? AND r.active = 1 AND u.status = 'active'", code);
  if (!ref) return fail(400, 'invalid_promo');
  if (Number(ref.user_id) === customerId) fail(400, 'invalid_promo');
  if (await db.one(firstOrder, customerId)) fail(409, 'invite_first_order_only');
  const discount = discountFor(REFERRAL_REWARD, price, fail);
  return { id: null, referrerId: Number(ref.user_id), code, discount };
}

async function usesAvailable(db: Persistence, id: number, maxUses: number, customerId: number) {
  return Number((await db.one(promoUses, id))?.n) < maxUses
    && Number((await db.one(`${promoUses} AND pr.customer_id = ?`, id, customerId))?.n) === 0;
}

export async function promoFor(ctx: PromoContext, request: PromoRequest): Promise<Benefit> {
  const { db, fail } = ctx;
  const code = String(request.input ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,16}$/.test(code)) fail(400, 'invalid_promo');
  validateService(ctx, request, null);
  // Hold the promo row through the booking write. Read expiry after any wait for that row.
  const lock = request.reserve && db.backend === 'postgres' ? ' FOR UPDATE' : '';
  const promo = await db.one(`SELECT * FROM promo_codes WHERE code = ?${lock}`, code);
  if (!promo) return inviteFor(ctx, request, code);
  const discount = await validatePromo(ctx, promo, request);
  return { id: Number(promo.id), referrerId: null, code, discount };
}

function isLive(promo: Row) {
  return Boolean(promo.active) && Number(promo.expires_at) > Date.now();
}

async function validatePromo(ctx: PromoContext, promo: Row, request: PromoRequest) {
  const { db, fail } = ctx;
  const { customerId, price } = request;
  const id = Number(promo.id);
  if (!isLive(promo)) fail(400, 'invalid_promo');
  const owner = await db.one('SELECT user_id FROM promo_owners WHERE promo_id = ?', id);
  if (owner && Number(owner.user_id) !== customerId) fail(400, 'invalid_promo');
  validateService(ctx, request, promo.service_lines ?? null);
  if (!(await usesAvailable(db, id, Number(promo.max_uses), customerId))) fail(409, 'promo_used');
  if (promo.first_order_only && await db.one(firstOrder, customerId)) fail(409, 'promo_used');
  return discountFor(Number(promo.amount), price, fail);
}

export async function recordBenefit({ db, fail }: PromoContext, benefit: Benefit | null, order: { id: number; customerId: number; now: number }) {
  if (!benefit) return;
  const { id, customerId, now } = order;
  if (benefit.id !== null) {
    await db.run('INSERT INTO promo_redemptions (promo_id, customer_id, order_id, created_at) VALUES (?, ?, ?, ?)', benefit.id, customerId, id, now);
    return;
  }
  const saved = await db.run(`INSERT INTO referrals (referee_id, referrer_id, order_id, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(referee_id) DO UPDATE SET referrer_id = excluded.referrer_id, order_id = excluded.order_id, created_at = excluded.created_at
    WHERE referrals.reward_promo_id IS NULL AND EXISTS (SELECT 1 FROM orders o WHERE o.id = referrals.order_id AND o.status = 'cancelled')`,
  customerId, benefit.referrerId, id, now);
  if (!saved.changes) fail(409, 'invite_first_order_only');
}
