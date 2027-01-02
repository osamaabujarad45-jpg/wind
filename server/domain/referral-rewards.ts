import type { Persistence, Row } from '../db/persistence.ts';
import { eligibleServices } from './benefits.ts';

const pendingReward = `SELECT r.referee_id, r.referrer_id FROM referrals r
  JOIN orders o ON o.id = r.order_id AND o.customer_id = r.referee_id
  JOIN users u ON u.id = r.referrer_id
  WHERE r.order_id = ? AND r.reward_promo_id IS NULL AND u.status = 'active'
    AND o.status = 'completed' AND o.completed_at IS NOT NULL AND o.discount > 0
    AND o.service IN (${eligibleServices.map(line => `'${line}'`).join(', ')})
    AND NOT EXISTS (SELECT 1 FROM security_events e WHERE e.order_id = o.id AND e.action = 'RIDE_ENDED_WITHOUT_CODE')`;

const thirtyDays = 30 * 24 * 60 * 60_000;

type IssueReward = (ownerId: number, now: number) => Promise<number>;

export async function applyReferralReward(db: Persistence, order: { id: number; now: number }, issue: IssueReward) {
  const { id: orderId, now } = order;
  const ref = await db.one(pendingReward, orderId);
  if (!ref) return;
  if (await fullyRefunded(db, { orderId, referrerId: Number(ref.referrer_id) })) return;
  const pending = await db.one(pendingReward, orderId);
  if (!pending) return;
  const earned = await db.one(`SELECT COUNT(*) n FROM referrals r JOIN promo_codes p ON p.id = r.reward_promo_id
    WHERE r.referrer_id = ? AND p.created_at > ?`, pending.referrer_id, now - thirtyDays);
  if (Number(earned?.n) >= 5) return;
  const promoId = await issue(Number(pending.referrer_id), now);
  await db.run('UPDATE referrals SET reward_promo_id = ? WHERE referee_id = ?', promoId, pending.referee_id);
}

async function fullyRefunded(db: Persistence, { orderId, referrerId }: { orderId: number; referrerId: number }) {
  if (db.backend !== 'postgres') return false;
  await db.one('SELECT id FROM orders WHERE id = ? FOR NO KEY UPDATE', orderId);
  await db.one('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', `wind_referral:${referrerId}`);
  const tables = await db.one("SELECT to_regclass('payment_intents') AS intents");
  if (!tables?.intents) return false;
  return Boolean(await db.one("SELECT 1 FROM payment_intents WHERE order_id = ? AND status = 'refunded'", orderId));
}

export async function revokeReferralReward(db: Persistence, { order_id }: Row) {
  // Retain the award and redemption records for audit and replay protection. Only future use is revoked.
  await db.run(`UPDATE promo_codes SET active = 0 WHERE id IN (SELECT reward_promo_id FROM referrals WHERE order_id = ?)`, order_id);
}
