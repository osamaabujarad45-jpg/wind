import type { Persistence, Row } from '../db/persistence.ts';
import type { RefundSettlementMethod } from '../../src/shop-money-rules.ts';
import { shopCollection } from './money.ts';
import { checkNewRefund, prepareRefund, refundSettlementReady } from './shop-money.ts';
import { captainReliefSql, cashSnapshotOf, refundBooksSql, verifiedRefund } from './shop-refund-books.ts';
import type { ShopDeps } from './shop.ts';

type Context = Pick<ShopDeps, 'db' | 'fail' | 'refundJournal'>;
type Refund = { orderId: number; actorId: number; amount: number; reason: string; settlementMethod: RefundSettlementMethod };
export type FundedRefund = Refund & {
  businessRef: string;
  driverId: number;
  payer: 'merchant' | 'wind';
  source: 'captain' | 'office';
};
type Post = (book: 'merchant' | 'captain' | 'wind', who: { merchant?: number; driver?: number; order: number; settlementMethod?: RefundSettlementMethod | null },
  kind: string, amount: number, note: string, actor: number, ref: string, reference?: string | null) => Promise<void>;
type Sale = { order: Row; shop: Row; post: Post };

// Called under the order and captain locks. A later job's debt says nothing
// about this sale. Older orders without a custody record need reconciliation.
async function cashSource({ db, fail }: Context, orderId: number): Promise<FundedRefund['source']> {
  const event = await db.one(`SELECT action, detail FROM security_events WHERE order_id = ?
    AND action IN ('SHOP_GOODS_CASH_OWED','SHOP_GOODS_CASH_CLEARED')
    ORDER BY CASE WHEN action = 'SHOP_GOODS_CASH_CLEARED' THEN 0 ELSE 1 END, id LIMIT 1`, orderId);
  if (event?.action === 'SHOP_GOODS_CASH_CLEARED') return 'office';
  if (!cashSnapshotOf(event?.detail)) fail(409, 'shop_state');
  return 'captain';
}

function verifiedCredits(rows: Row[], balance: number) {
  const credits: Row[] = [];
  const invalid = new Map<number, number>();
  for (const row of rows) {
    if (verifiedRefund(row)?.source === 'captain') credits.push(row);
    else invalid.set(row.relief_id, row.relief);
  }
  // shopDue already subtracted every captain row. Undo each invalid row once,
  // even when duplicate audits joined it twice, before checking for zero.
  const owed = [...invalid.values()].reduce((sum, amount) => sum + amount, balance);
  return { owed, credits };
}

// Relief reduces only FIFO balances that included this order at the time
// of the refund. A newer refund cannot clear older goods.
export async function refundCredits(db: Persistence, driverId: number, balance: number) {
  // Use the captain index before looking up audit references across orders.
  const relief = await db.one(`SELECT 1 FROM shop_ledger WHERE ${captainReliefSql} AND driver_id = ? LIMIT 1`, driverId);
  const rows = relief ? await db.all(refundBooksSql(db.backend, 'captain', await refundSettlementReady(db)), driverId) : [];
  const { owed, credits } = verifiedCredits(rows, balance);
  const creditAt = (snapshot: number) => credits.reduce((total, row) =>
    row.held_at <= snapshot && snapshot < row.refund_id ? total + row.relief : total, 0);
  return { owed, creditAt };
}

async function restoreCommission(db: Persistence, { post, shop }: Sale, refund: Refund, totals: { key: string; cumulative: number }) {
  const { key, cumulative } = totals;
  const { orderId: order, actorId } = refund;
  const charge = await db.one('SELECT amount_agorot FROM shop_ledger WHERE business_ref = ?', `shop-commission-m-${order}`);
  const charged = -Number(charge?.amount_agorot ?? 0);
  if (!charged) return;
  const returned = await db.one(`SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM shop_ledger
    WHERE book = 'merchant' AND order_id = ? AND business_ref LIKE 'shop-refund-cm-%'`, order);
  // Round once on the cumulative goods, using the original charge (MER-09).
  const back = Math.max(0, Math.round(cumulative * charged / Number(shop.goods_agorot)) - Number(returned!.n));
  const who = { merchant: Number(shop.merchant_id), order };
  await post('merchant', who, 'commission', back, 'Commission on refunded goods', actorId, `shop-refund-cm-${key}`);
  await post('wind', who, 'commission', -back, 'Commission on refunded goods', actorId, `shop-refund-cw-${key}`);
}

function paidGoods(order: Row, shop: Row) {
  return shopCollection(Number(order.collected_cents), Number(shop.delivery_fee_agorot),
    Number(shop.goods_agorot), Number(shop.service_fee_agorot)).goods;
}

async function liability({ db, fail }: Context, { order, shop }: Sale, cumulative: number) {
  const fault = await db.one('SELECT result FROM shop_faults WHERE order_id = ?', order.id);
  if (!['merchant', 'wind'].includes(fault?.result)) fail(409, 'fault_required');
  if (order.status !== 'completed' || !Number.isSafeInteger(order.driver_id)) fail(409, 'shop_state');
  const goods = paidGoods(order, shop);
  if (!Number.isSafeInteger(goods) || cumulative > goods) fail(400, 'invalid_amount');
  return fault!.result as FundedRefund['payer'];
}

async function postTransfer(ctx: Context, post: Post, merchant: number, refund: FundedRefund) {
  const { orderId: order, driverId: driver, payer, source, amount, reason, actorId, businessRef } = refund;
  const relief = `${businessRef}-relief`;
  if (await ctx.db.one('SELECT 1 FROM shop_ledger WHERE business_ref = ?', relief)) ctx.fail(409, 'shop_state');
  // The single payer debit funds either the captain's replenishment or
  // office clearing. The original gross goods and door rows never change.
  await post(payer, { merchant, order, driver, settlementMethod: refund.settlementMethod }, 'refund', -amount, reason, actorId, businessRef);
  if (source === 'captain') {
    await post('captain', { order, driver }, 'refund_relief', amount, 'Goods cash replenished', actorId, relief, businessRef);
  }
  await ctx.refundJournal(refund);
}

export async function recordShopRefund(ctx: Context, sale: Sale, body: Row, refund: Refund) {
  const next = await prepareRefund(ctx, body, refund);
  if (!next) return null;
  if (!Number.isSafeInteger(sale.shop?.merchant_id)) ctx.fail(409, 'shop_state');
  const { key, refunded } = next;
  const cumulative = refunded + refund.amount;
  const payer = await liability(ctx, sale, cumulative);
  await checkNewRefund(ctx, body, refund, refunded);
  const source = await cashSource(ctx, refund.orderId);
  const funded: FundedRefund = { ...refund, businessRef: `shop-refund-${key}`, driverId: Number(sale.order.driver_id), payer, source };
  await postTransfer(ctx, sale.post, Number(sale.shop.merchant_id), funded);
  if (payer === 'merchant') await restoreCommission(ctx.db, sale, refund, { key, cumulative });
  return funded;
}
