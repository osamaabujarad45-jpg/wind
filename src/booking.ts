import { isCity, isValidPhone, optionsFor, services, validParcelPieceCount, validParcelPriority, type CashPayer, type CityId, type Order, type ParcelPriority, type Point, type Role, type Service } from './model.ts';
import { validFreightScope, type FreightScope } from './freight-scope.ts';
import { newRequestId } from './command-id.ts';
import { serverOffset } from './api-clock.ts';
import { isPaymentRailId, type PaymentRailId } from './payment-rails.ts';
export { newRequestId } from './command-id.ts';

/** A booking command can commit only until its own deadline; the server refuses it afterwards. */
export const BOOKING_COMMAND_TTL_MS = 10 * 60_000;
// The client's 20 s request timeout plus margin: past the deadline by this much, no POST can still be committing.
const SETTLED_AFTER_MS = 30_000;

function validDiscount(amount: unknown): boolean {
  return typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && amount <= 100
    && Number(amount.toFixed(2)) === amount;
}

export type BookingPayload = {
  service: Service; pickupCity: CityId; dropoffCity: CityId; pickupPoint: Point | null; dropoffPoint?: Point | null;
  pickupNote: string; dropoffNote: string; contact: string; detail: string;
  option: string; loadingHelp: boolean; shared: boolean; quotedPrice: number; scheduledFor?: number; // shared: a ride's seats only (RIDE-13)
  quoteId?: string; // server-locked quote (WP08); when set, the wire body omits quotedPrice
  declaredScope?: FreightScope;
  promoCode?: string; expectedDiscount?: number;
  recipientName?: string; recipientPhone?: string; // parcels and loads (SPEC-parcel-recipient.md)
  pricing?: 'smart'; // the server's recommended price (SPEC-driver-offers.md); absent = fixed tariff
  priority?: ParcelPriority; // A12: parcels only; absent is standard
  cashPayer?: CashPayer; // parcels only: sender pays at pickup vs recipient pays at delivery (7 Dec 2026)
  pieceCount?: number; // SHIP-01: parcels only; absent is one piece
  confirmCaptainOffline?: true;
  pickupContact?: string; riderConsent?: true; // G-U-04: a ride for someone else, with the booker's word that they agreed
  paymentMethod?: PaymentRailId; // Horizon 2 Pillar 4: the chosen non-cash rail; absent is cash (the wire body cash orders always had)
};
export type PendingBooking = {
  requestId: string; payload: BookingPayload;
  sentAt?: number; // first save; locates the order this command may have created
  attemptedAt?: number; // last POST start; absence is only trusted once the server can no longer be committing it
  commandExpiresAt?: number; // server clock; after it the server refuses this command, so a missing receipt is a real absence
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const newBooking = (payload: BookingPayload): PendingBooking => {
  const now = Date.now();
  return { requestId: newRequestId(), payload, sentAt: now, attemptedAt: now, commandExpiresAt: now + serverOffset() + BOOKING_COMMAND_TTL_MS };
};

/** The account's own slot: another account on the same device never reads this payload. */
export const pendingKey = (userId: number) => `booking.${userId}`;

/** Wire body for POST /orders: a locked quote travels by id alone (quotedPrice beside it is a 400). */
export function orderRequest(command: PendingBooking) {
  const deadline = command.commandExpiresAt === undefined ? {} : { commandExpiresAt: command.commandExpiresAt };
  const rest: BookingPayload & { requestId: string } = { ...command.payload, requestId: command.requestId, ...deadline };
  if (rest.service !== 'parcel') delete rest.pieceCount;
  if (!command.payload.quoteId) return rest;
  delete (rest as { quotedPrice?: number }).quotedPrice;
  return rest;
}

// Order again (SPEC-order-again.md): a customer's ended order refills the booking form.
export const canOrderAgain = (order: Pick<Order, 'status' | 'service'>, role: Role | undefined) =>
  role === 'customer' && order.service !== 'shop' && ['completed', 'returned', 'cancelled'].includes(order.status);
/** The route and item of an old order. Never its price, promo, time or request ID: those belong to the new booking. */
export function againForm(order: Order) {
  return {
    service: order.service, pickupCity: order.pickupCity, dropoffCity: order.dropoffCity,
    pickupPoint: order.pickupPoint ?? null, dropoffPoint: order.dropoffPoint ?? null,
    pickupNote: order.pickupNote, dropoffNote: order.dropoffNote, detail: order.detail, contact: order.contact ?? '',
    recipientName: order.recipientName ?? '', recipientPhone: order.recipientPhone ?? '',
    option: optionsFor(order.service).includes(order.option) ? order.option : optionsFor(order.service)[0],
    loadingHelp: order.loadingHelp, shared: order.service === 'ride' && !!order.shared,
    ...(order.service === 'parcel' && { priority: order.priority ?? 'standard', ...(order.cashPayer && { cashPayer: order.cashPayer }) }),
  };
}

// Send another (SPEC-send-another.md): a shop's next parcel from the same place; the buyer's details never carry over.
export const canSendAnother = (order: Pick<Order, 'status' | 'service'>, role: Role | undefined) =>
  role === 'customer' && order.service === 'parcel' && order.status !== 'cancelled';
export function pickupForm(order: Order) {
  const { service, option, pickupCity, pickupPoint, pickupNote } = againForm(order);
  return { service, option, pickupCity, pickupPoint, pickupNote };
}

export function readBooking(saved: string | null): PendingBooking | null {
  if (saved === null) return null;
  const booking: PendingBooking = JSON.parse(saved);
  const p = booking?.payload;
  if (typeof booking?.requestId !== 'string' || !uuid.test(booking.requestId) || !p || !services.includes(p.service) || !isCity(p.pickupCity) || !isCity(p.dropoffCity)
    || !optionsFor(p.service).includes(p.option) || typeof p.shared !== 'boolean' || (p.shared && p.service !== 'ride') || typeof p.loadingHelp !== 'boolean'
    || !Number.isFinite(p.quotedPrice) || p.quotedPrice < 1
    || ['pickupNote', 'dropoffNote', 'contact', 'detail'].some(key => typeof p[key as 'detail'] !== 'string')
    || (p.scheduledFor !== undefined && !Number.isInteger(p.scheduledFor))
    || (p.promoCode !== undefined && (typeof p.promoCode !== 'string' || !validDiscount(p.expectedDiscount)))
    || ['recipientName', 'recipientPhone'].some(key => p[key as 'recipientName'] !== undefined && typeof p[key as 'recipientName'] !== 'string')
    || (p.pricing !== undefined && p.pricing !== 'smart')
    || !validParcelPriority(p.service, p.priority)
    || !validParcelPieceCount(p.service, p.pieceCount)
    || (p.cashPayer !== undefined && (p.service !== 'parcel' || (p.cashPayer !== 'sender' && p.cashPayer !== 'recipient')))
    || (p.pickupContact !== undefined && (p.service !== 'ride' || typeof p.pickupContact !== 'string' || !isValidPhone(p.pickupContact) || p.riderConsent !== true))
    || (p.riderConsent !== undefined && (p.riderConsent !== true || p.pickupContact === undefined))
    || (p.paymentMethod !== undefined && (!isPaymentRailId(p.paymentMethod) || (p.paymentMethod !== 'cash' && p.cashPayer !== undefined)))
    || (p.quoteId !== undefined && (typeof p.quoteId !== 'string' || !uuid.test(p.quoteId)))
    || (p.declaredScope !== undefined && (p.service !== 'freight' || !validFreightScope(p.declaredScope)))
    || (booking.sentAt !== undefined && !Number.isFinite(booking.sentAt))
    || (booking.attemptedAt !== undefined && !Number.isFinite(booking.attemptedAt))
    || (booking.commandExpiresAt !== undefined && !Number.isSafeInteger(booking.commandExpiresAt))
    || [p.pickupPoint, p.dropoffPoint].some(point => point != null && (!Number.isFinite(point.latitude) || Math.abs(point.latitude) > 90
      || !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180))
    || p.pickupPoint === undefined) {
    throw new Error('invalid_pending_booking');
  }
  return booking;
}

/** The read-only answer to "did this stored command become an order?" Unknown is never an absence. */
export type PendingOutcome = { state: 'present'; orderId: number } | { state: 'absent' } | { state: 'unknown' };

/**
 * A command receipt identifies the exact booking even after its fare or destination changes.
 * A null order ID needs a recorded rejection or an elapsed command deadline to prove absence.
 */
export function pendingOutcome(receipt: unknown, command?: Pick<PendingBooking, 'commandExpiresAt'>, now = Date.now() + serverOffset()): PendingOutcome {
  if (!receipt || typeof receipt !== 'object' || !('orderId' in receipt)) return { state: 'unknown' };
  const { orderId } = receipt;
  if (typeof orderId === 'number' && Number.isSafeInteger(orderId) && orderId > 0) return { state: 'present', orderId };
  if (orderId !== null) return { state: 'unknown' };
  if ('rejection' in receipt) return isBookingRejection(receipt.rejection) ? { state: 'absent' } : { state: 'unknown' };
  return command?.commandExpiresAt !== undefined && now > command.commandExpiresAt + SETTLED_AFTER_MS ? { state: 'absent' } : { state: 'unknown' };
}

export function isBookingRejection(error: unknown): error is 'priority_cutoff' | 'invalid_city' | 'outside_area' {
  return error === 'priority_cutoff' || error === 'invalid_city' || error === 'outside_area';
}

/** When a missing receipt becomes a real absence, on this device's clock; null when the command has no deadline. */
export const pendingSettlesAt = (command: Pick<PendingBooking, 'commandExpiresAt'>) =>
  command.commandExpiresAt === undefined ? null : command.commandExpiresAt + SETTLED_AFTER_MS - serverOffset();

/** Editing or discarding is only safe on a server-confirmed absence; present or unknown keep the frozen form. */
export const pendingReleasable = (outcome: PendingOutcome | null) => outcome?.state === 'absent';

// Scheduling is in Palestine time whatever the phone's zone, matching how every booked time is displayed.
export const HEBRON = 'Asia/Hebron';
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: HEBRON, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const partsOf = (ms: number) => Object.fromEntries(clock.formatToParts(ms).map(p => [p.type, p.value])) as Record<string, string>;
/** Calendar day in Palestine, e.g. "2026-10-05". */
export const dayKey = (ms: number) => { const p = partsOf(ms); return `${p.year}-${p.month}-${p.day}`; };

/** 30-minute pickup slots from 06:00 to 22:00 Palestine time, one hour to just under seven days ahead. */
export function scheduleSlots(now = Date.now()) {
  const out: number[] = [];
  const step = 30 * 60_000; // Palestine's UTC offset is whole hours, so UTC half-hours are local half-hours
  for (let t = Math.ceil((now + 60 * 60_000) / step) * step; t <= now + 6.9 * 86_400_000; t += step) {
    const p = partsOf(t);
    const minutes = Number(p.hour) * 60 + Number(p.minute);
    if (minutes >= 6 * 60 && minutes <= 22 * 60) out.push(t);
  }
  return out;
}
