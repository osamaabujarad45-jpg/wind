// A12 same-day parcel priority: one parcel attribute, no surcharge and no reserved capacity.
// The time rule itself lives in src/model.ts so the booking screen and the server judge the same clock.
import { sameDayBookingOpen, validParcelPriority, type ParcelPriority } from '../../src/model.ts';

type Fail = (status: number, message: string) => never;

/** The priority a booking commits. Omitted means standard, so every pre-A12 client keeps its meaning. */
export function bookingPriority(service: unknown, value: unknown, fail: Fail, scheduledFor: unknown = null): ParcelPriority {
  if (!validParcelPriority(service, value)) fail(400, 'invalid_priority');
  if (value === 'same_day' && scheduledFor != null) fail(400, 'invalid_priority'); // same day is booked now, never for a later slot
  return (value ?? 'standard') as ParcelPriority;
}

/** Only an explicit same_day is refused by the clock; standard always books. */
export function checkPriorityCutoff(priority: ParcelPriority, fail: Fail, now = Date.now()) {
  if (priority === 'same_day' && !sameDayBookingOpen(now)) fail(409, 'priority_cutoff');
}

/** Replay identity: omitted and explicit defaults (priority='standard', pieceCount=null/1, paymentMethod=null/'cash') are one
 *  command, so stored historical hashes still match. */
export function priorityIdentity<T extends object>(body: T): T {
  const b = body as T & { service?: unknown; priority?: unknown; pieceCount?: unknown; paymentMethod?: unknown };
  const dropPriority = b.priority === 'standard';
  const dropPayment = Object.hasOwn(b, 'paymentMethod') && (b.paymentMethod === undefined || b.paymentMethod === null || b.paymentMethod === 'cash');
  const parcelLike = b.service === undefined || b.service === 'parcel';
  const dropPieceCount = Object.hasOwn(b, 'pieceCount')
    && (b.pieceCount === undefined || b.pieceCount === null || (parcelLike && b.pieceCount === 1));
  if (!dropPriority && !dropPieceCount && !dropPayment) return body;
  const copy = { ...b };
  if (dropPriority) delete copy.priority;
  if (dropPieceCount) delete copy.pieceCount;
  if (dropPayment) delete copy.paymentMethod;
  return copy as T;
}
