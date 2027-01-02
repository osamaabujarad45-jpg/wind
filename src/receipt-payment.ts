import { isolate, type Order, type OrderPaymentSettlement, type Role, type Service, type VarianceReason } from './model.ts';
import { paymentRailById } from './payment-rails.ts';

type Words = { paymentUnconfirmed: string; paymentNotRecorded: string; cashRecordedByDriver: string } & Record<`variance_${VarianceReason}`, string>;
type Collected = { cents: number; reason: VarianceReason | null } | undefined;

/**
 * The fare receipt's payment line (money truth): an expected or selected payment is never proof of payment.
 * - The driver and admins see what the driver recorded at the door (evidence only, not confirmed by Wind), or that
 *   nothing is recorded yet.
 * - Everyone else sees that the cash goes to the driver at delivery and is not confirmed by Wind.
 * Cash orders only: a digital rail's line is `receiptPaymentSummary`'s (Horizon 2 Pillar 5).
 */
export function paymentLine(c: Words, role: Role | undefined, collected: Collected, money: (shekels: number) => string, fill: (text: string, values: Record<string, string>) => string): string {
  if (collected) {
    const amount = fill(c.cashRecordedByDriver, { a: money(collected.cents / 100) });
    return collected.reason ? `${amount} · ${c[`variance_${collected.reason}`]}` : amount;
  }
  return role === 'driver' || role === 'admin' ? c.paymentNotRecorded : c.paymentUnconfirmed;
}

type Paying = { paymentMethod?: string | null; paymentSettlement?: OrderPaymentSettlement | null };
type RailWords = { railPaid: string; railRefunded: string; railPartRefunded: string; railUnconfirmed: string };
type Fill = (text: string, values: Record<string, string>) => string;

/** Cash is the default rail: an order with no rail (older servers) or `cash` keeps every cash text and door step as before. */
export const isCashOrder = (order: Paying) => !order.paymentMethod || order.paymentMethod === 'cash';

export type DigitalSettlement = 'paid' | 'refunded' | 'partially_refunded' | 'unconfirmed';
/**
 * Money truth for a digital rail (Horizon 2 Pillar 5): only the provider's captured intent is paid. A selected rail with no
 * intent, or one pending, failed or voided, is unconfirmed: never paid, and never cash to the captain.
 */
export function digitalSettlement(order: Paying): DigitalSettlement {
  const state = order.paymentSettlement?.state;
  return state === 'captured' ? 'paid' : state === 'refunded' ? 'refunded' : state === 'partially_refunded' ? 'partially_refunded' : 'unconfirmed';
}

const railKey = { paid: 'railPaid', refunded: 'railRefunded', partially_refunded: 'railPartRefunded', unconfirmed: 'railUnconfirmed' } as const;
/** "{rail} · Paid / Refunded / Partly refunded / Not confirmed", with the rail's own localized name. */
export function railStatusLine(c: RailWords, order: Paying, language: 'ar' | 'en', fill: Fill): string {
  const rail = order.paymentMethod ? paymentRailById(order.paymentMethod)?.label[language] ?? order.paymentMethod : '';
  return fill(c[railKey[digitalSettlement(order)]], { m: rail });
}

type SummaryWords = Words & RailWords & { receiptPaidCashTo: string; receiptCashPaid: string; total: string };
type SummaryOrder = Paying & { service: Service; driverName?: string; collected?: Collected };
/**
 * The receipt's payment facts in one place: the header subtitle, the "Pay with" line and the total's label.
 * Cash orders keep exactly the earlier text; a digital rail states its provider settlement and never says cash.
 */
export function receiptPaymentSummary(c: SummaryWords, role: Role | undefined, order: SummaryOrder, money: (shekels: number) => string,
  fill: Fill, language: 'ar' | 'en'): { line: string; subtitle: string; totalLabel: string } {
  if (isCashOrder(order)) {
    // A ride never records door cash (DRV-09), so "not recorded yet" would wait for ever: everyone reads who the cash goes to.
    const line = paymentLine(c, order.service === 'ride' ? undefined : role, order.collected, money, fill);
    return {
      line,
      subtitle: role === 'customer' && order.driverName ? fill(c.receiptPaidCashTo, { name: isolate(order.driverName) }) : line,
      totalLabel: order.service === 'ride' ? c.receiptCashPaid : c.total,
    };
  }
  const rail = railStatusLine(c, order, language, fill);
  // Door cash recorded on a digital order is dispute evidence: its driver and support still see it.
  const line = order.collected && (role === 'driver' || role === 'admin') ? `${rail} · ${paymentLine(c, role, order.collected, money, fill)}` : rail;
  return { line, subtitle: line, totalLabel: c.total };
}

type DoorOrder = Pick<Order, 'service' | 'status' | 'cashPayer' | 'safetyHold'> & Paying;
/**
 * The assigned captain's payment moment at the door (A11): a sender-paid parcel at pickup; a recipient-paid or legacy parcel,
 * and a shop order, at delivery. Never during a safety pause.
 */
export function doorMoment(order: DoorOrder, mine: boolean): boolean {
  if (!mine || order.safetyHold) return false;
  return order.service === 'parcel' && order.cashPayer === 'sender' ? order.status === 'at_pickup'
    : order.status === 'in_transit' && (order.service === 'parcel' || order.service === 'shop');
}
/** Door cash is collected only on a cash order; a digital rail never collects door cash, settled or not (Pillar 5). */
export const doorCashStep = (order: DoorOrder, mine: boolean) => isCashOrder(order) && doorMoment(order, mine);

/** What the customer pays at the door: shop orders carry goods plus fees; other orders the fare less any Wind-funded promo. */
export const receiptTotal = (order: { price: number; discount: number; shop?: { cashAgorot: number } }) =>
  order.shop ? order.shop.cashAgorot / 100 : order.price - order.discount;

type FareWords = { distance: string; km: string; recommendedPrice: string; fare: string; promoDiscount: string };
type Fare = { price: number; discount: number; routeKm?: number | null; recommendedPrice?: number | null };

/**
 * How the fare was set, from what the order stored when it was booked (never re-priced from today's tariff):
 * the distance Wind's suggested price used, that suggestion when the fare differs from it (a driver's offer, a cash-ceiling
 * cut), and any Wind-funded promo. A flat parcel fare stores no suggestion, so it shows no distance either.
 */
export function fareLines(c: FareWords, order: Fare, money: (shekels: number) => string): [string, string][] {
  const lines: [string, string][] = [];
  const suggested = order.recommendedPrice ?? null;
  if (suggested != null && order.routeKm != null && order.routeKm > 0) lines.push([c.distance, `${order.routeKm} ${c.km}`]);
  const differs = suggested != null && suggested !== order.price;
  if (differs) lines.push([c.recommendedPrice, money(suggested)]);
  if (differs || order.discount > 0) lines.push([c.fare, money(order.price)]);
  if (order.discount > 0) lines.push([c.promoDiscount, money(-order.discount)]);
  return lines;
}
