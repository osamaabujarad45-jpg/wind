// Shared by the app and the API server (server/main.ts). Keep it free of React Native imports.
import { cities, crowKm, serviceCities, SERVICE_KM, WEST_BANK_BORDER_POCKETS, WEST_BANK_POCKET_MAX_KM, type CityId, type Point } from './service-area.ts';
import { isSameTownParcel, PRICING_AREAS_V1, type ParcelStops } from './pricing-areas.ts';
import type { ItemVariantGroup } from './shop-variants.ts';
import type { PrivatePayout } from './merchant-payout-rules.ts';
// The city catalogue and the service-area geometry live in service-area.ts, a leaf module that pricing-areas.ts also
// imports, so model.ts and pricing-areas.ts never import each other.
export { cities, crowKm, serviceCities, SERVICE_KM, WEST_BANK_BORDER_POCKETS, WEST_BANK_POCKET_MAX_KM };
export type { CityId, Point };

export const withinPickupCorrection = (booked: Point, point: Point) => crowKm(booked, point) * 1000 <= 150;

export const isServiceCity = (id: unknown): id is CityId => serviceCities.some(item => item.id === id);

export type Service = 'parcel' | 'ride' | 'freight' | 'shop';
// A12: a parcel's delivery priority. Standard is the default and the historical wire; same_day changes identity, never price.
export type ParcelPriority = 'standard' | 'same_day';
export const parcelPriorities: ParcelPriority[] = ['standard', 'same_day'];
/** Parcels only: an omitted or known value. Rides and loads carry no priority at all. */
export const validParcelPriority = (service: unknown, priority: unknown) =>
  priority === undefined || service === 'parcel' && parcelPriorities.includes(priority as ParcelPriority);

export const PARCEL_PIECE_MIN = 1;
export const PARCEL_PIECE_MAX = 9;
export const validParcelPieceCount = (service: unknown, count: unknown) =>
  count === undefined || service === 'parcel' && typeof count === 'number' && Number.isInteger(count) && count >= PARCEL_PIECE_MIN && count <= PARCEL_PIECE_MAX;
export function clampParcelPieceCount(value: number): number {
  if (!Number.isFinite(value)) return PARCEL_PIECE_MIN;
  return Math.min(PARCEL_PIECE_MAX, Math.max(PARCEL_PIECE_MIN, Math.trunc(value)));
}

export function tripCountKey(n: number): 'zero' | 'one' | 'two' | 'few' | 'many' {
  if (n === 0) return 'zero';
  if (n === 1) return 'one';
  if (n === 2) return 'two';
  const mod = n % 100;
  return mod >= 3 && mod <= 10 ? 'few' : 'many';
}
/** A compact parcel count for the sender, captain and order details. One piece is the default and stays implicit. */
export function parcelPieceCountText(template: string, count?: number | null): string | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= PARCEL_PIECE_MIN) return null;
  return template.replace('{n}', ltr(String(Math.trunc(count))));
}
const jerusalemHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' });
/** Same-day booking closes at 12:00 Jerusalem time. Intl follows daylight saving; a fixed offset would be wrong half the year. */
export const sameDayBookingOpen = (at: number) => Number.isFinite(at) && Math.abs(at) <= 8.64e15 && Number(jerusalemHour.format(at)) < 12;
export type Role = 'customer' | 'driver' | 'admin';
export type AccountMode = 'personal' | 'captain' | 'shop';
export type CaptainProfileState = 'draft' | 'under_review' | 'action_needed' | 'approved' | 'review' | 'paused' | 'closing' | 'rejected';
export type ProfilePreview = {
  mode: AccountMode;
  revision: number;
  role: Exclude<Role, 'admin'>;
  captain: { state: CaptainProfileState; available: boolean } | null;
  shop: { id: number; name: string; state: 'pending' | 'active' | 'paused' } | null;
};
export type Vehicle = 'motorcycle' | 'bicycle' | 'car' | 'van' | 'truck';
export type UserStatus = 'active' | 'pending' | 'blocked';
// `requested` is a shop order the merchant has not released to captains yet (SRS ONE-03): open for the customer, off the board.
export type OrderStatus = 'requested' | 'searching' | 'assigned' | 'at_pickup' | 'in_transit' | 'completed' | 'cancelled'
  | 'on_hold' | 'returning' | 'returned';
// Fable PROD-06: why a delivery (or pickup) could not happen. A typed list, separate from door-cash variance (A11) and from
// safety reports; each type maps to the recovery support usually takes, which the admin sees as the suggested decision.
export type ExceptionReason = 'absent' | 'refused' | 'unreachable' | 'wrong_address' | 'rescheduled' | 'access_blocked' | 'damaged';
export const exceptionReasons: ExceptionReason[] = ['absent', 'refused', 'unreachable', 'wrong_address', 'rescheduled', 'access_blocked', 'damaged'];
/** The usual next step for each failure: try again (absent, unreachable, a corrected address, a new time, a reopened road)
 *  or take it back to the sender (refused, damaged). Support still decides; this only orders the choices. */
export const exceptionNextAction: Record<ExceptionReason, 'reattempt' | 'return'> = {
  absent: 'reattempt', unreachable: 'reattempt', wrong_address: 'reattempt', rescheduled: 'reattempt', access_blocked: 'reattempt',
  refused: 'return', damaged: 'return',
};
/** SHIP-16/17: a captain refuses a parcel at pickup (prohibited goods, or a damaged parcel seen at the pickup check). The order is
 *  cancelled like any failed pickup, and the sub-reason is stored on its own (`exception_detail`), never as the `damaged` reason. */
export const pickupRefusal = 'captain_refused_pickup';
export const pickupRefusalDetails = ['prohibited_goods', 'damaged_parcel'] as const;
export type PickupRefusalDetail = typeof pickupRefusalDetails[number];
/** The suggestion for a stored hold reason. Holds also carry values outside the driver's list (support, scope_mismatch)
 *  and older or newer builds may send ones this build does not know: those have no suggestion. */
export const suggestedNextAction = (reason: string | null | undefined) =>
  reason && Object.hasOwn(exceptionNextAction, reason) ? exceptionNextAction[reason as ExceptionReason] : undefined;
// WP-01 / Fable A11: why the cash taken at the door differs from what was due. The owner-approved vocabulary
// (docs/fable/OWNER-DECISIONS-2026-11-14.md); evidence for disputes, never free text.
export type VarianceReason = 'PARTIAL_PAYMENT' | 'CUSTOMER_DID_NOT_PAY' | 'APPROVED_DISCOUNT' | 'RETURNED_ITEMS' | 'INCORRECT_CASH' | 'OTHER_ADMIN_REVIEW';
export const varianceReasons: VarianceReason[] = ['PARTIAL_PAYMENT', 'CUSTOMER_DID_NOT_PAY', 'APPROVED_DISCOUNT', 'RETURNED_ITEMS', 'INCORRECT_CASH', 'OTHER_ADMIN_REVIEW'];
/** Largest door-collected amount in minor units (1,000,000 shekels): far above any fare, below any float or overflow edge. */
export const doorCashMaxCents = 100_000_000;
/** A11 direction rule: an exact amount takes no reason; more than due only INCORRECT_CASH or OTHER_ADMIN_REVIEW;
 * less than due any reason, but CUSTOMER_DID_NOT_PAY means nothing was taken and PARTIAL_PAYMENT means something was. */
export function varianceAllowed(collectedCents: number, dueCents: number, reason: VarianceReason | null): boolean {
  if (collectedCents === dueCents) return reason === null;
  if (reason === null || !varianceReasons.includes(reason)) return false;
  if (reason === 'INCORRECT_CASH' || reason === 'OTHER_ADMIN_REVIEW') return true;
  if (collectedCents > dueCents) return false;
  return reason === 'PARTIAL_PAYMENT' ? collectedCents > 0 : reason === 'CUSTOMER_DID_NOT_PAY' ? collectedCents === 0 : true;
}
export type Dispute = { status: 'open' | 'resolved'; reason: string; resolution: string | null; credit?: { code: string; amount: number } | null };
export type Road = { id: number; name: string; cities: CityId[]; point: Point | null; status: 'open' | 'slow' | 'closed' | null; note: string; reportedAt: number | null; agreeing: number;
  reportId?: number | null; level?: '' | 'light' | 'heavy'; direction?: 'both' | 'inbound' | 'outbound';
  confidence?: 'fresh' | 'stale' | 'none'; uncertain?: boolean; youReported?: boolean; youConfirmed?: boolean; reportAgainAt?: number | null };
/** Checkpoints touching either city with a recent slow/closed report: booking warning and live ETA wording. */
export const roadAlerts = (roads: Road[], ...on: CityId[]) =>
  roads.filter(r => (r.status === 'slow' || r.status === 'closed') && r.cities.some(c => on.includes(c)));
export type SavedPlace = { id: number; label: 'home' | 'work' | 'other'; city: CityId; note: string; point?: Point; pinSaved?: boolean };
export type ShopDeliveryAddress = { id: number; city: CityId; note: string; point: Point };
/** SHIP-02: one of the sender's own parcel recipients of the last 30 days (GET /api/me/recipients, at most five). */
export type RecentRecipient = { name: string; phone: string; lastUsedAt: number };
export type Places = { saved: SavedPlace[]; recent: { city: CityId; note: string; point?: Point }[]; shopDelivery?: ShopDeliveryAddress | null };
export type SafetyKind = 'unsafe_driving' | 'harassment' | 'accident' | 'threat' | 'other';
// "other" leads: it is the preselected chip, and a chip rail's far end starts off-screen (Safety in order/[id].tsx)
export const safetyKinds: SafetyKind[] = ['other', 'unsafe_driving', 'harassment', 'accident', 'threat'];
export type Plan = 'plus' | 'pro';
export type DestinationChange = {
  id: string; city: CityId; point: Point | null; note: string;
  oldPrice: number; oldDiscount: number; price: number; discount: number;
  commission: number; expiresAt: number;
  road: { slow: string[]; closed: string[]; avoids: string[]; estimated: boolean; minutes: number };
};

export const services: Service[] = ['parcel', 'ride', 'freight', 'shop'];

type CustomerShopFix = { owner: number; point: Point; accuracy: number; capturedAt: number };
let customerShopFix: CustomerShopFix | null = null;
/** A five-minute, in-memory customer fix used only for the shop's far-address warning. */
export function rememberShopFix(owner: number, fix: Omit<CustomerShopFix, 'owner'>) {
  if (Number.isSafeInteger(owner) && owner > 0 && Number.isFinite(fix.capturedAt) && Number.isFinite(fix.accuracy))
    customerShopFix = { owner, point: { ...fix.point }, accuracy: fix.accuracy, capturedAt: fix.capturedAt };
}
export function readShopFix(owner: number | null, now = Date.now()) {
  if (!customerShopFix || customerShopFix.owner !== owner || now - customerShopFix.capturedAt > 5 * 60_000 || now < customerShopFix.capturedAt) {
    if (customerShopFix?.owner === owner) customerShopFix = null;
    return null;
  }
  return { point: { ...customerShopFix.point }, accuracy: customerShopFix.accuracy, capturedAt: customerShopFix.capturedAt };
}
export const vehicles: Vehicle[] = ['motorcycle', 'bicycle', 'car', 'van', 'truck'];
export const statusFlow: OrderStatus[] = ['searching', 'assigned', 'at_pickup', 'in_transit', 'completed'];
// on_hold and returning keep the driver assigned: they still hold the item.
export const activeStatuses: OrderStatus[] = ['assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning'];
// Both end states the driver is paid for: delivered, or handed back to the sender.
export const finishedStatuses: OrderStatus[] = ['completed', 'returned'];
// Drivers see a booked-ahead order 30 minutes before its time (server RELEASE_BEFORE): until then nobody is looking for one.
export const bookedAhead = (o: { status: OrderStatus; scheduledFor?: number | null }, now = Date.now()) =>
  o.status === 'searching' && !!o.scheduledFor && now < o.scheduledFor - 30 * 60_000;
// Home's "current order": a trip with a driver, then a search running now, then a booking for later (A53, 8 and 12 Nov).
export const currentRank = (o: { status: OrderStatus; scheduledFor?: number | null }, now = Date.now()) =>
  activeStatuses.includes(o.status) ? 2 : bookedAhead(o, now) ? 0 : 1;
export const isOpen = (o: Pick<Order, 'status'>) => o.status === 'requested' || o.status === 'searching' || activeStatuses.includes(o.status);
/** Ended orders per orders-list page (GET /orders, then ?before=<oldest ended id>); open work only comes on the first page. */
export const HISTORY_PAGE = 200;
/** The polled first page plus the older pages loaded below it: the first page wins for any order it still holds. */
export const withOlder = (latest: Order[], older: Order[]) => {
  const seen = new Set(latest.map(o => o.id));
  return [...latest, ...older.filter(o => !seen.has(o.id))].sort((a, b) => b.id - a.id);
};
/** Loaded older pages after a poll replaced the first page `was` with `now`: ended orders its window moved past stay listed.
 *  Null when an open order left it: that order ended below the window, maybe inside pages already loaded, so start over. */
export const keepOlder = (was: Order[], now: Order[], older: Order[]) => {
  const ids = new Set(now.map(o => o.id));
  return was.some(o => isOpen(o) && !ids.has(o.id)) ? null : withOlder(was.filter(o => !isOpen(o)), older);
};
// Motorcycles can carry small parcels and licensed passenger rides. Bicycles stay parcel-only:
// they never enter the passenger-ride pool, so dispatch does not create an unsafe assignment.
// Shop delivery (SRS §2.3): bicycles within one town only (the server checks the town), trucks never.
export const vehicleServices: Record<Vehicle, Service[]> = {
  motorcycle: ['parcel', 'ride', 'shop'], bicycle: ['parcel', 'shop'], car: ['parcel', 'ride', 'shop'], van: ['parcel', 'freight', 'shop'], truck: ['freight'],
};
export const planForRole: Partial<Record<Role, Plan>> = { customer: 'plus', driver: 'pro' };

export function optionsFor(service: Service): string[] {
  return service === 'ride' ? ['1', '2', '3', '4'] : service === 'shop' ? ['shop'] : ['small', 'medium', 'large'];
}

export const IN_CITY_DELIVERY_FARE = 10;
export const SHOP_DELIVERY_MIN_FARE = 7; // captain may lower shop delivery down to ₪7, never up (7 Dec 2026)
export const RIDE_MIN_FARE = 10;
export const SHARED_SEAT_MIN_FARE = 5;
/** Round half up once at each published whole-shekel price step (Wind cash pricing, 7 Dec 2026).
 *  Snap binary-float noise (e.g. 8 + 1.14 * 75 = 93.49999999999999) before floor(x + 0.5). */
export const roundHalfUp = (n: number) => Math.floor(Math.round(n * 1e9) / 1e9 + 0.5);
/** Shared seats launch on Tulkarm ↔ Nablus only (owner decision, 7 Dec 2026). */
export const SHARED_RIDE_CORRIDORS: readonly (readonly [CityId, CityId])[] = [['tulkarm', 'nablus']];
export const sharedRideAllowed = (from: CityId, to: CityId) =>
  SHARED_RIDE_CORRIDORS.some(([a, b]) => (from === a && to === b) || (from === b && to === a));

// Admin-editable; stored server-side. Discounts and commissions are fractions.
export const defaultSettings = {
  parcelPrice: 20, parcelLarge: 10, // intercity parcels (SPEC-parcel-standard.md): ₪10 same town, ₪20 between towns, +₪10 large
  rideBase: 8, ridePerKm: 1.1, // private ride: ₪8 + ₪1.10/km, min ₪10, rounded half up (7 Dec 2026)
  freightBase: 70, freightPerKm: 2.5, freightLarge: 50, loadingHelp: 30,
  pickupPayPerKm: 1, // DRV-18: pre-pickup shipping pay per km, capped at the booked fare
  // RIDE-13: shared seats are 30% of the private ride price, min ₪5 per seat.
  sharedDiscount: 0.7, plusDiscount: 0.15,
  commission: 0.15, proCommission: 0.05,
  plusPrice: 29, proPrice: 99,
  perMinute: 0, nightExtra: 0, // no time, night, delay or checkpoint extras in the cash pilot (7 Dec 2026)
  // Most a driver may owe Wind in cash commission, counting jobs in hand; past it, no new job until a handover.
  // ₪150 is about 50 standard parcels, a busy week. Sources checked 15 Nov 2026: docs/REA/2026-11-15-competitor-apps-vs-wind.md.
  driverCashCap: 150,
  // ADM-12 / owner decision D-1 (SRS §16a): the most cash any one order may collect at the door, in ₪. An order whose
  // highest reachable cash total is above it is refused at booking, and a later price change past it is refused too.
  orderCashCeiling: 500,
  // Shop delivery (SRS §7, ADM-06). The agreed limit is how far the weighed goods may pass the estimate without asking (DLV-04);
  // the timers are minutes: merchant accept (DLV-07), customer consent (DLV-06), wait for a captain after ready (DLV-12),
  // the captain's drive to the shop that dispatch starts ahead of ready (DLV-12), and how long a handover exception may stay
  // open before support decides (DLV-13).
  shopAgreeLimit: 0.1, shopAcceptMinutes: 5, shopConsentMinutes: 5, shopNoCaptainMinutes: 10, shopDispatchLeadMinutes: 15, shopHandoverMinutes: 10,
};
export type Settings = typeof defaultSettings;
/** ADM-12: shared integer-agorot ceiling threshold (never rounds fractional ceilings up; +1e-9 guards IEEE-754 n.99*100). */
export const cashCeilingMinor = (ceiling: number) => Math.floor(ceiling * 100 + 1e-9);
/** ADM-12: true when an order's highest reachable door cash (₪) is above the per-order ceiling. */
export const overCashCeiling = (s: Pick<Settings, 'orderCashCeiling'>, price: number) => Math.round(price * 100) > cashCeilingMinor(s.orderCashCeiling);
export type Referral = { code: string; reward: number; joined: number; earned: number; credits: { code: string; amount: number; expiresAt: number }[] };
export const fractionSettings: (keyof Settings)[] = ['sharedDiscount', 'plusDiscount', 'commission', 'proCommission', 'nightExtra', 'shopAgreeLimit'];

// One ceiling per setting, shared by the admin form and the server. Without it a blank
// field saved 0 (commission 0 throws in minorUnits; a plan price of 0 is free) and a
// fat-fingered 2000 quoted every parcel at 2000. Fractions are capped below 1 because
// 100% commission or discount is never a real tariff.
export const settingCeilings: Record<keyof Settings, number> = {
  parcelPrice: 500, parcelLarge: 500, rideBase: 500, ridePerKm: 100, freightBase: 5000, freightPerKm: 100, pickupPayPerKm: 10,
  freightLarge: 2000, loadingHelp: 1000, perMinute: 100, nightExtra: 1,
  sharedDiscount: 1, plusDiscount: 1, commission: 0.5, proCommission: 0.5,
  plusPrice: 1000, proPrice: 2000, driverCashCap: 5000,
  shopAgreeLimit: 0.5, shopAcceptMinutes: 60, shopConsentMinutes: 60, shopNoCaptainMinutes: 240, shopDispatchLeadMinutes: 120, shopHandoverMinutes: 120,
  orderCashCeiling: 10000, // the goods-COD hard bound (COD_LIMIT_MINOR, server/domain/payments.ts) stays above it
};
/** DRV-18: pickup pay for a distance at the recorded rate (₪/km), capped at the booked fare. The server pays it and the
 *  review card shows it before the grant (Sol R8-L1), so both use this one formula. */
export const pickupPayCents = (fareCents: number, km: number, rate: number) => Math.min(fareCents, Math.round(km * rate * 100));
// Zero disables DRV-18 pickup pay, time surcharges, or night surcharges in the cash pilot. Other settings require a positive value.
const zeroAllowedSettings = new Set<keyof Settings>(['pickupPayPerKm', 'perMinute', 'nightExtra']);
export function invalidSetting(values: Record<string, number>): keyof Settings | null {
  for (const [key, value] of Object.entries(values)) {
    const ceiling = settingCeilings[key as keyof Settings];
    if (ceiling === undefined || !Number.isFinite(value) || value < 0 || (value === 0 && !zeroAllowedSettings.has(key as keyof Settings)) || value > ceiling) return key as keyof Settings;
  }
  return null;
}

/** Validate a server-published service allowlist (fails closed to null on missing/malformed payloads). */
export function parseEnabledServices(raw: unknown): Service[] | null {
  if (!Array.isArray(raw)) return null;
  const valid = services.filter(s => raw.includes(s));
  return valid.length ? valid : null;
}

/** ONE-13: only show or edit tariffs that belong to active service lines (or core cash/commission controls). */
export function settingVisible(
  key: keyof Settings,
  enabled?: readonly Service[] | null,
  options?: { payrollAvailable?: boolean; pooling?: boolean; subscriptions?: boolean },
): boolean {
  const has = (s: Service) => (enabled ? enabled.includes(s) : s === 'parcel');
  switch (key) {
    case 'parcelPrice':
    case 'parcelLarge':
      return has('parcel');
    case 'pickupPayPerKm':
      return options?.payrollAvailable !== false && (has('parcel') || has('freight') || has('shop'));
    case 'rideBase':
    case 'ridePerKm':
      return has('ride');
    case 'sharedDiscount':
      return has('ride') && options?.pooling !== false;
    case 'freightBase':
    case 'freightPerKm':
    case 'freightLarge':
    case 'loadingHelp':
      return has('freight');
    case 'perMinute':
    case 'nightExtra':
      return has('ride') || has('freight');
    case 'shopAgreeLimit':
    case 'shopAcceptMinutes':
    case 'shopConsentMinutes':
    case 'shopNoCaptainMinutes':
    case 'shopDispatchLeadMinutes':
    case 'shopHandoverMinutes':
      return has('shop');
    case 'plusDiscount':
    case 'proCommission':
    case 'plusPrice':
    case 'proPrice':
      return options?.subscriptions !== false;
    case 'commission':
    case 'driverCashCap':
    case 'orderCashCeiling':
      return true;
  }
}

/** What a captain wrote about the car when applying. */
export type CaptainCar = { make?: string; colour?: string; year?: number; seats?: number; sharedRides?: boolean };
export type User = {
  captainApproval?: { applicationId: string; revision: number; state: 'under_review' | 'review'; papers?: { licence?: string; registration?: string } };
  captainCar?: CaptainCar; // admin lists only
  accountMode?: AccountMode;
  modeRevision?: number;
  id: number; phone: string; name: string; role: Role; status: UserStatus;
  vehicle: Vehicle | null; plate?: string | null; rating: number | null; createdAt: number;
  priceRating?: number | null; trips?: number; // drivers only
  heading?: { city: CityId; until: number } | null; // drivers only: destination filter (SPEC-driver-destination.md)
  email?: string | null; permanentlyApprovedAt?: number | null;
  phoneVerifiedAt?: number | null; emailVerifiedAt?: number | null;
};

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export type Subscription = { id: number; userId: number; plan: Plan; status: 'pending' | 'active' | 'expired' | 'rejected'; price: number; endsAt: number | null; createdAt: number; userName?: string; userPhone?: string };

export type CashPayer = 'sender' | 'recipient';
/** A digital rail's payment intent as the provider last reported it (Horizon 2 Pillar 5). Only `captured` is settled money. */
export const paymentSettlementStates = ['pending', 'captured', 'partially_refunded', 'refunded', 'failed', 'voided'] as const;
export type PaymentSettlementState = typeof paymentSettlementStates[number];
export type OrderPaymentSettlement = { state: PaymentSettlementState; amountMinor: number; currency: string; updatedAt: number };
export type Order = {
  journey?: import('./journey-contracts.ts').Journey;
  recovery?: { schemaVersion: 1; version: number | null; assignmentEpoch: number | null };
  id: number; customerId: number | null; driverId: number | null; service: Service; shared: boolean;
  priority?: ParcelPriority; // parcels only; orders from before A12 read as standard
  cashPayer?: CashPayer; // parcels only: sender pays at pickup vs recipient pays at delivery (7 Dec 2026)
  paymentMethod?: import('./payment-rails.ts').PaymentRailId; // the booked rail (Horizon 2 Pillar 4); absent from older servers means cash
  // The digital rail's provider evidence, to the order's parties and admins; absent when there is no intent (or no PostgreSQL).
  // A non-cash rail without a captured settlement is selected, never paid.
  paymentSettlement?: OrderPaymentSettlement | null;
  shop?: ShopView; // shop orders only, for the customer, the merchant, the assigned captain and support
  pickupCity: CityId; dropoffCity: CityId; pickupPoint: Point | null; dropoffPoint?: Point | null;
  pickupNote: string; dropoffNote: string; contact: string | null; pickupContact: string | null; detail: string;
  recipientName?: string; recipientPhone?: string | null; // parcels and loads (SPEC-parcel-recipient.md)
  returnRequestedAt?: number | null; // sender asked for the parcel back after pickup (Shiply pattern)
  resendHold?: { attempt: number; allowed: boolean }; // sender view; ordinal excludes non-delivery support holds
  resendRequestedAt?: number | null; // sender asked for a reattempt after a failed delivery (Shiply pattern)
  option: string; loadingHelp: boolean; price: number; commission: number | null;
  pendingPickup?: { id: string; point: Point; note: string; expiresAt: number } | null;
  bookedPickupPoint?: Point | null;
  destinationChange?: DestinationChange | null; canChangeDestination?: boolean;
  status: OrderStatus; handoverCode: string | null; pickupCode?: string | null; pickupCodeRequired?: boolean; proofLocked?: boolean; rating: number | null;
  collected?: { cents: number; reason: VarianceReason | null }; // door cash: the driver on the order and admins only
  fareUnpaid?: { commissionCents: number; canRestore?: boolean }; // the customer paid nothing: the commission Wind dropped, until support records a later payment; same readers as `collected`
  returnCode: string | null; exceptionReason: ExceptionReason | typeof pickupRefusal | null; exceptionDetail: PickupRefusalDetail | null; dispute: Dispute | null; sharing: boolean; scheduledFor: number | null; discount: number;
  reattemptAllowed?: boolean; // SHIP-08, admin view of a held parcel or freight order
  returnCash?: { cents: number; from: 'captain' | 'office' }; // fare a sender-paid parcel gives back when it returns
  supportHasGoods?: boolean; // a returning order whose goods support took from this captain (admin and the captain only)
  driverTrackingEnded?: true; // the Captain is no longer carrying the return, even though the assignment is retained
  supportReturnRequired?: true; // only support can confirm office intake (admin only)
  canSupportTakeover?: true; // the server lets this admin record support taking the goods now (in_transit, on_hold, shop at_pickup after handover)
  pickupPayReview?: { reason: ExceptionReason | typeof pickupRefusal | 'support_cancelled' | 'customer_cancelled' | 'partner_cancelled';
    rate: number; drivenKm: number | null; originKm?: number | null; currentKm?: number | null; suggestedCents?: number | null;
    originFixAt?: number | null; currentFixAt?: number | null;
    driverId: number; assignmentEpoch: number; decision: { granted: boolean; km: number; reason: string; paidCents: number; decidedBy: number; decidedAt: number } | null };
  assignmentEpoch?: number; // negotiated live tracking
  blockReview?: { dueAt: number; tripPayCents: number; decidedAt: number | null; cleared: boolean | null; paidCents: number | null; blockedBy: number }; // DRV-17, admin only
  safetyHold: boolean; safetyReport: { status: 'open' | 'resolved'; kind: SafetyKind; resolution: string | null; filedAt?: number } | null;
  cancelledBy?: 'customer' | 'support' | 'no_show' | 'expired'; // a cancelled order opened on its own: who ended it
  proofVersion?: number; // assigned Captain's proof version after a safety hold resolves
  createdAt: number; updatedAt: number;
  assignedAt?: number | null; pickedUpAt?: number | null; completedAt?: number | null; // status timeline
  customerName?: string; driverName?: string; driverPhone?: string; driverVehicle?: Vehicle | null; driverCar?: string;
  driverPlate?: string | null; driverRating?: number | null;
  pairBlocked?: boolean; // the viewer asked not to be matched with the other person again (completed orders, the viewer's own choice only)
  sharedRun?: boolean; // the driver carries other orders right now: no straight-to-you ETA (SPEC-courier-run-eta.md)
  driverLocation?: (Point & { updatedAt: number; ageSeconds: number; heading?: number | null; accuracy?: number | null }) | null;
  // Driver offers (SPEC-driver-offers.md): null for fixed-price orders (Souq, apps before 1.0.8).
  recommendedPrice?: number | null; priceRating?: number | null; routeKm?: number | null; // road km the recommended price used
  codGoodsMinor?: number; // open goods COD (agorot) on a searching order, counted toward orderCashCeiling (ADM-12)
  pickupArea?: string; dropoffArea?: string; pickupKm?: number | null; // job cards: the neighbourhoods, and how far the pickup is from the driver
  /** SHIP-01: parcel piece count (1-9, default 1), shown to sender and assigned captain; never changes price. */
  pieceCount?: number;
  myOffer?: { price: number; createdAt: number } | null; // the viewing driver's pending offer
  offers?: Offer[]; // the customer's open offers, cheapest first
  /** Uncapped promo/credit amount on a searching order when an earlier lower offer capped order.discount (O-Offers/O-PriceChanged/D-OfferRange). */
  promoAmount?: number;
  /** Set on a customer's searching order after an assigned captain released it: any higher price needs a new yes (O-PriceChanged, 7 Dec 2026). */
  reassignedFrom?: { driverName: string; agreedPrice: number };
  customerRating?: number | null; // stars the driver gave the customer (driver and admin only)
  customerStats?: { rating: number | null; trips: number }; // drivers only; rating from 3 ratings (SPEC-customer-rating.md)
  dispatch?: { roundId: string; state: string; closeReason: string | null; offersIssued: number; deadlineAt: number; startedAt: number;
    myOffer?: { id: string; offerId: string; expiresAt: number; issuedAt: number; leaseNonce: string | null; pickupEtaSeconds: number; idleSeconds: number; idleCreditSeconds: number; rankScore: number; etaEstimated: boolean } | null } | null; // WP10 additive
  ride?: { arrivedAt: number | null; graceUntil: number | null; arrivalSource: string | null; boardingRequired: boolean; boardingLocked: boolean; boardingCode?: string; graceExtended?: boolean } | null; // WP11 additive; graceExtended: RIDE-06 (absent before PG migration 38)
  measuredScope?: { requirementsRevision: number; grams: number; cm3: number; pieces: number; seats: number } | null;
  declaredScope?: { orderId: number; service: string; revision: number; itemCount: number | null; lengthMm: number | null; widthMm: number | null; heightMm: number | null;
    massGrams: number | null; volumeCm3: number | null; declaredValueMinor: number | null; equipment: string[]; crewCount: number | null;
    loadingAfter: number | null; loadingBefore: number | null; accessConstraints: string[]; pickupPromisedAfter: number | null;
    pickupPromisedBefore: number | null; dropoffPromisedBefore: number | null; sourceRef: string | null; createdAt: number; updatedAt: number } | null; // WP12 additive
};
export type DriverStats = { rating: number | null; priceRating: number | null; trips: number };
export type Offer = DriverStats & { driverId: number; name: string; vehicle: Vehicle | null; price: number; createdAt: number; revision: string };
/** What booking shows next to the recommended price. */
export type PriceQuote = { price: number; km: number; minutes: number; pricingMinutes?: number; delayMinutes: number; night: boolean; slow: string[]; closed: string[]; avoids: string[]; estimated: boolean;
  priority?: ParcelPriority; // parcels only: the quote carries the attribute it commits
  eta?: import('./journey-contracts.ts').JourneyEta; standard?: boolean; parts?: PricePart[]; quoteId?: string; quoteExpiresAt?: number }; // a parcel: one standard price, no breakdown; quoteId only when the server locked the quote

export function city(id: CityId) {
  return cities.find(item => item.id === id)!;
}

export function isCity(id: unknown): id is CityId {
  return cities.some(item => item.id === id);
}

export function nearestCity(point: Point): CityId {
  return cities.reduce((nearest, candidate) => {
    const distance = (item: typeof cities[number]) =>
      (item.latitude - point.latitude) ** 2 + (item.longitude - point.longitude) ** 2;
    return distance(candidate) < distance(nearest) ? candidate : nearest;
  }).id;
}

function inWestBankBorderPocket(point: Point): boolean {
  const { latitude: lat, longitude: lng } = point;
  return WEST_BANK_BORDER_POCKETS.some(ring => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
      if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  });
}
export const withinCityRange = (id: CityId, point: Point) =>
  crowKm(city(id), point) <= SERVICE_KM ||
  (isServiceCity(id) && inWestBankBorderPocket(point) && nearestCity(point) === id && crowKm(city(id), point) <= WEST_BANK_POCKET_MAX_KM);
export function servedCity(point: Point): CityId | null {
  const near = nearestCity(point);
  return isServiceStop(near, point) ? near : null;
}

/** Pinned and unpinned stops for new bookings. Nearby cities may have overlapping pin bounds. */
export function isServiceStop(id: CityId, point?: Point | null): boolean {
  if (!isServiceCity(id)) return false;
  return point == null || withinCityRange(id, point);
}

const PLACE_DIACRITICS = /[ً-ٰٟـ​-‏‪-‮⁦-⁩]/g;
const LATIN_COMBINING_MARKS = /[\u0300-\u036f]/g;
const PLACE_APOSTROPHES = /['’‘ʻʼʿʾ`]/g;
/** Arabic keyboards vary hamza, alef and ta-marbuta; Latin diacritics and Arabic-Indic digits fold; apostrophes join transliterated syllables. */
export const foldPlace = (text: string) => text.normalize('NFKC').normalize('NFD').replace(LATIN_COMBINING_MARKS, '').normalize('NFC')
  .toLowerCase().replace(PLACE_DIACRITICS, '').replace(PLACE_APOSTROPHES, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/[ىی]/g, 'ي').replace(/ک/g, 'ك').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
  .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/** The same place listed twice: the same folded name within a few hundred metres (also the server's rule for approved
 * suggestions, server/domain/place-index.ts). A namesake in another town, or a different place next door, is a different place. */
export const samePlace = (a: Point & { name: string }, b: Point & { name: string }) =>
  foldPlace(a.name) === foldPlace(b.name) && crowKm(a, b) < 0.3 && servedCity(a) === servedCity(b);

// ponytail: straight-line km x1.3 road factor; swap for a routing API once West Bank road data is validated.
export function distanceKm(a: Point, b: Point): number {
  return Math.round(crowKm(a, b) * 1.3 * 10) / 10;
}

/** Both stops must have pins in the same declared, served city. */
export function isLocalParcel(stops: ParcelStops): boolean {
  return isSameTownParcel(PRICING_AREAS_V1, stops);
}

/** Same-town parcels start at ₪10, inter-town at ₪20; a large parcel adds parcelLarge (₪10) on either tier (7 Dec 2026). */
export function parcelFare(s: Settings, o: ParcelStops & { option: string; plus?: boolean }): number {
  return parcelTierFare(s, isLocalParcel(o), o.option, o.plus);
}

/** Display both areas without fabricating stops. Round the complete fare once, including size. */
export function parcelTierFare(s: Settings, local: boolean, option: string, plus = false): number {
  const base = local ? IN_CITY_DELIVERY_FARE : s.parcelPrice;
  const fare = base + (option === 'large' ? s.parcelLarge : 0);
  return Math.max(1, roundHalfUp(fare * (plus ? 1 - s.plusDiscount : 1)));
}

/** Parcels a driver may carry at once; private rides, freight and shop orders are exclusive. */
export const PARCEL_LOAD = 200; // ponytail: the owner said 100+; raise when a van route carries more
/** Passenger seats available for a ride: a car has four and a motorcycle has one. */
export const seatsFor = (vehicle: Vehicle | null | undefined) => vehicle === 'car' ? 4 : vehicle === 'motorcycle' ? 1 : 0;
/** Seats a ride holds (its option, 1–4); other work holds none. */
export const seatsOf = (o: { service: Service; option?: string | null }) =>
  o.service === 'ride' ? Math.min(4, Math.max(1, Math.trunc(Number(o.option)) || 1)) : 0;
export const rideSeatDemand = (option: string | null | undefined, assessedSeats = 0) =>
  Math.max(seatsOf({ service: 'ride', option }), assessedSeats);
export const rideVehiclesFor = (option: string | null | undefined, assessedSeats = 0) =>
  vehicles.filter(vehicle => seatsFor(vehicle) >= rideSeatDemand(option, assessedSeats));
/** Work that may share a vehicle with other work: parcels and shared rides. A driver going Tulkarm → Ramallah fills the
 *  empty seats and the boot along the way, the way service taxis do here. Private rides, loads and shop orders stay alone. */
export const poolable = (o: { service: Service; shared?: boolean | number | null }) => o.service === 'parcel' || (o.service === 'ride' && !!o.shared);
export type Load = { service: Service; shared?: boolean | number | null; option?: string | null };
/** Whether a driver carrying `active` may take one more job of `service`. Without `next` a ride counts as private, so a
 *  caller that does not say "shared" stays as strict as before. The server always passes the vehicle; a screen that does
 *  not know it assumes a car and the server still decides. */
export const canTake = (active: Load[], service: Service, next?: { shared?: boolean | number | null; option?: string | null }, vehicle?: Vehicle | null) => {
  if (service === 'parcel') return active.every(poolable) && active.filter(o => o.service === 'parcel').length < PARCEL_LOAD;
  if (service === 'ride') {
    const seats = vehicle === undefined ? 4 : seatsFor(vehicle);
    const party = seatsOf({ service, option: next?.option });
    if (party > seats) return false;
    if (!next?.shared) return active.length === 0;
    return active.every(poolable) && active.reduce((n, o) => n + seatsOf(o), 0) + party <= seats;
  }
  return active.length === 0;
};
/** Seats still free for shared riders in a vehicle carrying `active`, or 0 when its load cannot share. */
export const freeSeats = (active: Load[], vehicle: Vehicle | null | undefined) =>
  active.every(poolable) ? Math.max(0, seatsFor(vehicle) - active.reduce((n, o) => n + seatsOf(o), 0)) : 0;

/** Towns a driver going from `from` to `to` passes close to: going through one adds at most a quarter of the straight
 *  distance plus 5 km. Straight lines between town centres widen the driver's board; they never promise a road. */
export function onTheWay(from: CityId, to: CityId): CityId[] {
  const a = city(from), b = city(to), direct = crowKm(a, b);
  return cities.filter(c => crowKm(a, c) + crowKm(c, b) <= direct * 1.25 + 5).map(c => c.id);
}
/** A job fits a driver's trip when both its ends are on the way and it moves toward the destination: its drop-off is no
 *  farther from the destination than its pickup, so nobody is carried backwards. */
export function alongTheWay(from: CityId, to: CityId, job: { pickupCity: CityId; dropoffCity: CityId }) {
  const way = onTheWay(from, to);
  return way.includes(job.pickupCity) && way.includes(job.dropoffCity) && crowKm(city(job.dropoffCity), city(to)) <= crowKm(city(job.pickupCity), city(to)) + 0.5;
}

export function quote(s: Settings, o: {
  service: Service; pickupCity: CityId; dropoffCity: CityId; option: string;
  loadingHelp?: boolean; shared: boolean; plus?: boolean;
} & ParcelStops): number {
  if (o.service === 'parcel') return parcelFare(s, o);
  const km = distanceKm(city(o.pickupCity), city(o.dropoffCity));
  const large = o.option === 'large';
  if (o.service === 'ride') {
    const privateFare = Math.max(RIDE_MIN_FARE, roundHalfUp(s.rideBase + s.ridePerKm * km));
    let total = o.shared ? Math.max(SHARED_SEAT_MIN_FARE, roundHalfUp(privateFare * (1 - s.sharedDiscount))) * seatsOf(o) : privateFare;
    if (o.plus) total = Math.max(1, roundHalfUp(total * (1 - s.plusDiscount)));
    return total;
  }
  let total = s.freightBase + s.freightPerKm * km + (large ? s.freightLarge : 0) + (o.loadingHelp ? s.loadingHelp : 0);
  if (o.shared) total *= 1 - s.sharedDiscount;
  if (o.plus) total *= 1 - s.plusDiscount;
  return Math.max(1, roundHalfUp(total));
}

/** Whether the server would refuse this job for the captain's cash limit (`guardCashCap`): its commission, and for a shop order the
 *  most cash its door can collect, must fit in what is left. Unknown room never holds a job back. */
export function overCashCap(leftCents: number | undefined, order: Pick<Order, 'shop'>, fare: number, rate: number): boolean {
  if (leftCents === undefined) return false;
  return Math.round(commissionOn(fare, rate) * 100) + (order.shop ? order.shop.goodsCapAgorot + order.shop.serviceFeeAgorot : 0) > leftCents;
}

// Smart recommended price (SPEC-driver-offers.md + cash pricing 7 Dec 2026): private ride ₪8 + ₪1.10/km (min ₪10),
// shared seat 30% of private (min ₪5), no time/night/checkpoint extras in the pilot. Drivers may accept or offer within OFFER_BAND.
export const SLOW_MINUTES = 15, CLOSED_MINUTES = 30; // ponytail: per slow / crossed-closed checkpoint; tune with driver reports
const hebronHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', hourCycle: 'h23' });
/** 22:00–05:59 Palestine time. */
export const isNight = (at: number) => { const h = Number(hebronHour.format(at)); return h >= 22 || h < 6; };
export function smartPrice(s: Settings, o: {
  service: Service; option: string; loadingHelp?: boolean; km: number; minutes: number; delayMinutes: number; at: number; plus?: boolean; shared?: boolean;
} & ParcelStops): number {
  if (o.service === 'parcel') return parcelFare(s, o);
  const large = o.option === 'large';
  const extraMinutes = Math.max(0, o.minutes - o.km * 1.2) + o.delayMinutes;
  if (o.service === 'ride') {
    let raw = s.rideBase + s.ridePerKm * o.km + s.perMinute * extraMinutes;
    if (isNight(o.at) && s.nightExtra > 0) raw *= 1 + s.nightExtra;
    const privateFare = Math.max(RIDE_MIN_FARE, roundHalfUp(raw));
    let total = o.shared ? Math.max(SHARED_SEAT_MIN_FARE, roundHalfUp(privateFare * (1 - s.sharedDiscount))) * seatsOf(o) : privateFare;
    if (o.plus) total = Math.max(1, roundHalfUp(total * (1 - s.plusDiscount)));
    return total;
  }
  let total = s.freightBase + s.freightPerKm * o.km + (large ? s.freightLarge : 0) + (o.loadingHelp ? s.loadingHelp : 0);
  total += s.perMinute * extraMinutes; // 1.2 min/km = 50 km/h, measured intercity
  if (isNight(o.at) && s.nightExtra > 0) total *= 1 + s.nightExtra;
  if (o.plus) total *= 1 - s.plusDiscount;
  return Math.max(1, roundHalfUp(total));
}
/** FLOWS S12 (wind-design §2): the breakdown of smartPrice, step by step in the same order and arithmetic, so the lines
 *  explain the recommended price before confirm. Additive parts first, then each multiplier as the amount it adds or takes.
 *  `total` equals smartPrice for the same inputs (tests/model.test.mjs); a parcel has one standard price and no parts. */
export const pricePartKeys = ['base', 'distance', 'large', 'loading', 'time', 'shared', 'night', 'plus'] as const;
export type PricePart = { key: typeof pricePartKeys[number]; amount: number; km?: number; minutes?: number; seats?: number };
export function smartPriceParts(s: Settings, o: {
  service: Service; option: string; loadingHelp?: boolean; km: number; minutes: number; delayMinutes: number; night: boolean; plus?: boolean; shared?: boolean;
}): { parts: PricePart[]; total: number } | null {
  if (o.service === 'parcel') return null;
  const ride = o.service === 'ride', large = o.option === 'large';
  const parts: PricePart[] = [{ key: 'base', amount: ride ? s.rideBase : s.freightBase }, { key: 'distance', amount: (ride ? s.ridePerKm : s.freightPerKm) * o.km, km: o.km }];
  if (!ride && large) parts.push({ key: 'large', amount: s.freightLarge });
  if (!ride && o.loadingHelp) parts.push({ key: 'loading', amount: s.loadingHelp });
  let total = parts.reduce((sum, part) => sum + part.amount, 0);
  const extra = Math.max(0, o.minutes - o.km * 1.2) + o.delayMinutes;
  total += s.perMinute * extra;
  if (s.perMinute * extra > 0) parts.push({ key: 'time', amount: s.perMinute * extra, minutes: Math.round(extra) });
  const scale = (key: PricePart['key'], next: number, extraFields: Partial<PricePart> = {}) => { if (next !== total) parts.push({ key, amount: next - total, ...extraFields }); total = next; };
  if (ride) {
    if (o.night && s.nightExtra > 0) scale('night', total * (1 + s.nightExtra));
    const privateFare = Math.max(RIDE_MIN_FARE, roundHalfUp(total));
    total = privateFare;
    if (o.shared) scale('shared', Math.max(SHARED_SEAT_MIN_FARE, roundHalfUp(privateFare * (1 - s.sharedDiscount))) * seatsOf(o), { seats: seatsOf(o) });
    if (o.plus) scale('plus', Math.max(1, roundHalfUp(total * (1 - s.plusDiscount))));
  } else {
    if (o.night && s.nightExtra > 0) scale('night', total * (1 + s.nightExtra));
    if (o.plus) scale('plus', total * (1 - s.plusDiscount));
  }
  // Whole-shekel lines that add up to the price shown. Round cumulative totals so positive distance/time additions
  // stay non-negative instead of pushing a rounding remainder onto a zero-distance line.
  const whole = ride ? total : Math.max(1, roundHalfUp(total));
  let actualTotal = 0, roundedTotal = 0;
  const shown = parts.map(part => {
    actualTotal += part.amount;
    const next = Math.round(actualTotal);
    const amount = next - roundedTotal;
    roundedTotal = next;
    return { ...part, amount };
  });
  // Any fare floor adjustment sits on the base line, where it cannot turn a distance line negative.
  shown[0]!.amount += whole - roundedTotal;
  return { parts: shown, total: whole };
}
/** The captain's cash-limit meter (design system 3.2, CashLimitMeter), from the exposure held against the cap.
 *  `used` is clamped to 0..1 (bad or negative numbers read as nothing held); the fill stays short of full until the cap
 *  is reached, turns amber from 75%, and `usedPercent` is what the accessibility value announces under "Cash limit
 *  used": never 100% while some room remains. No cap or a non-positive cap: no meter. */
export function cashMeter(exposureCents: number | undefined, capCents: number | undefined) {
  if (exposureCents === undefined || capCents === undefined || !Number.isFinite(capCents) || capCents <= 0) return undefined;
  const ratio = exposureCents / capCents;
  const used = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  const full = used >= 1;
  const percent = full ? 100 : Math.min(99, Math.round(used * 100));
  return { used, warn: used >= 0.75, fillPercent: percent, usedPercent: percent };
}
export const OFFER_BAND = [0.8, 1.25] as const; // cash pilot: 80%–125% of the price, rounded inward (7 Dec 2026)
export const OFFER_TTL_MS = 10 * 60_000; // captain offers stay open 10 minutes
/** Customer cash due on an offer after promo (promo never drops payable cash below ₪1). */
export function offerCustomerCash(offerPrice: number, discount = 0): number {
  const promo = discount > 0 ? Math.min(discount, Math.max(0, offerPrice - 1)) : 0;
  return Math.max(1, offerPrice - promo);
}
/** Captain earnings breakdown in shekels (agorot precision via commissionOn). */
export function captainEarningsBreakdown(price: number, commissionRate: number) {
  const fee = commissionOn(price, commissionRate);
  return { price, fee, earn: Math.round((price - fee) * 100) / 100 };
}
/** What the captain earned on an order, in shekels: the fare less Wind's commission, or on a fare nobody paid only what Wind's promo covers. */
export const captainShareOf = (order: Pick<Order, 'price' | 'discount' | 'commission' | 'fareUnpaid'>, commissionRate: number) =>
  order.fareUnpaid ? order.discount : order.price - (order.commission ?? commissionOn(order.price, commissionRate));
/** Captain cash-collection breakdown (D-Collect, 7 Dec 2026): agreed fare, Wind promo, payer cash due, Wind commission, captain net. */
export function collectCashSummary(order: Pick<Order, 'price' | 'discount' | 'commission' | 'service' | 'shop'>, commissionRate: number) {
  const shop = order.service === 'shop' && order.shop ? order.shop : null;
  const agreed = shop ? Math.round(shop.deliveryFeeAgorot) / 100 : order.price;
  const goods = shop ? Math.round(shop.goodsAgorot) / 100 : 0;
  const serviceFee = shop ? Math.round(shop.serviceFeeAgorot) / 100 : 0;
  const promo = shop ? 0 : Math.max(0, Math.min(order.price, order.discount));
  const collect = shop ? Math.round(shop.cashAgorot) / 100 : Math.max(0, Math.round((order.price - order.discount) * 100) / 100);
  const fee = order.commission ?? commissionOn(agreed, commissionRate);
  const earn = Math.round((agreed - fee) * 100) / 100;
  const pct = agreed > 0 ? Math.round((fee / agreed) * 100) : Math.round(commissionRate * 100);
  return { agreed, goods, serviceFee, promo, collect, fee, earn, pct };
}
/** Whole-shekel downward-only shop delivery fee chips (D-ShopFee, 7 Dec 2026): current fee down to ₪7 floor. */
export function shopDeliveryFeeChips(deliveryFeeAgorot: number): number[] {
  if (!Number.isFinite(deliveryFeeAgorot) || deliveryFeeAgorot <= 0) return [];
  const current = deliveryFeeAgorot / 100;
  if (!Number.isInteger(current) || current <= SHOP_DELIVERY_MIN_FARE) return [];
  const chips: number[] = [];
  for (let fee = current; fee >= SHOP_DELIVERY_MIN_FARE; fee -= 1) chips.push(fee);
  return chips;
}
/** Captain shop-delivery earnings & door-cash breakdown (D-ShopFee, 7 Dec 2026): goods belong to the shop; 15% applies only to delivery. */
export function shopDeliveryBreakdown(goodsAgorot: number, deliveryFeeShekels: number, serviceFeeAgorot: number, commissionRate: number) {
  const goods = Math.round(goodsAgorot) / 100;
  const serviceFee = Math.round(serviceFeeAgorot) / 100;
  const delivery = Math.round(deliveryFeeShekels * 100) / 100;
  const collect = Math.round(goodsAgorot + deliveryFeeShekels * 100 + serviceFeeAgorot) / 100;
  const fee = commissionOn(delivery, commissionRate);
  const earn = Math.round((delivery - fee) * 100) / 100;
  const pct = delivery > 0 ? Math.round((fee / delivery) * 100) : Math.round(commissionRate * 100);
  return { goods, delivery, serviceFee, collect, fee, earn, pct };
}
export function sharedRideSummary(
  order: Pick<Order, 'id' | 'service' | 'shared' | 'option' | 'price' | 'recommendedPrice'>,
  carrying: readonly Pick<Order, 'id' | 'service' | 'shared' | 'option' | 'price' | 'pickupCity' | 'customerName' | 'pickupArea' | 'pickupNote' | 'pickupKm'>[],
  vehicle: Vehicle | null | undefined,
  commissionRate: number,
) {
  const activeRiders = carrying.filter(o => o.service === 'ride' && !!o.shared && o.id !== order.id);
  const incomingSeats = seatsOf(order);
  const totalSeats = vehicle === undefined ? 4 : seatsFor(vehicle);
  const bookedSeats = activeRiders.reduce((n, o) => n + seatsOf(o), 0) + incomingSeats;
  const freeSeatsAfter = Math.max(0, totalSeats - bookedSeats);
  // A multi-seat Plus fare is rounded as a total. Explain its average without re-rounding
  // it to a whole shekel (e.g. ₪19 for two seats is ₪9.50/seat, not ₪10/seat).
  const pricedSeats = Math.max(1, incomingSeats);
  const perSeatPrice = order.price / pricedSeats;
  const totalFare = activeRiders.reduce((sum, o) => sum + o.price, 0) + order.price;
  const fee = commissionOn(totalFare, commissionRate);
  const earn = Math.round((totalFare - fee) * 100) / 100;
  const pct = totalFare > 0 ? Math.round((fee / totalFare) * 100) : Math.round(commissionRate * 100);
  // The paid/quoted fare and the recommendation can differ after a captain releases:
  // the server keeps the lower agreed fare but still uses the original recommendation
  // for its offer band. Legacy orders without one keep the existing fare fallback.
  const [offerMin, offerMax] = offerRange(order.recommendedPrice ?? order.price, pricedSeats);
  const seatOfferRange = [offerMin / pricedSeats, offerMax / pricedSeats] as const;
  return { activeRiders, incomingSeats, totalSeats, bookedSeats, freeSeatsAfter, perSeatPrice, totalFare, fee, earn, pct, seatOfferRange };
}
/** Whole-shekel offer band (80%–125%, rounded inward). Shared rides round per seat, then multiply by seats. */
export function offerRange(recommended: number, seats = 1): readonly [number, number] {
  const count = Number.isInteger(seats) && seats > 1 ? seats : 1;
  if (count === 1) return [Math.max(1, Math.ceil(recommended * OFFER_BAND[0])), Math.max(1, Math.floor(recommended * OFFER_BAND[1]))] as const;
  const perSeat = recommended / count;
  const lo = Math.max(1, Math.ceil(perSeat * OFFER_BAND[0]));
  const hi = Math.max(1, Math.floor(perSeat * OFFER_BAND[1]));
  return [lo * count, hi * count] as const;
}

/** Whole-shekel counter-offer range inside offerRange(recommended, seats) and the order's remaining cash ceiling after goods COD. */
export function counterOfferBounds(recommended: number, cashCeiling?: number | null, codGoodsMinor = 0, seats = 1): readonly [number, number] {
  if (!Number.isFinite(recommended) || recommended <= 0) return [1, 0];
  const [lo, rangeHi] = offerRange(recommended, seats);
  if (cashCeiling == null || !Number.isFinite(cashCeiling)) return [lo, rangeHi];
  const cod = Number.isFinite(codGoodsMinor) && codGoodsMinor > 0 ? codGoodsMinor / 100 : 0;
  const ceiling = { orderCashCeiling: cashCeiling };
  let hi = Math.min(rangeHi, Math.floor(cashCeiling - cod));
  while (hi < rangeHi && !overCashCeiling(ceiling, hi + 1 + cod)) hi += 1;
  while (hi >= lo && overCashCeiling(ceiling, hi + cod)) hi -= 1;
  return [lo, hi];
}

/** Quick counter-price chips around a recommended fare, strictly whole shekels inside offerRange(recommended, seats) and any cash ceiling. */
export function counterPresets(recommended: number, ceiling?: number | null, codGoodsMinor = 0, seats = 1): number[] {
  if (!Number.isFinite(recommended) || recommended <= 0) return [];
  const [lo, hi] = counterOfferBounds(recommended, ceiling, codGoodsMinor, seats);
  if (hi < lo) return [];
  const base = Math.max(1, Math.round(recommended));
  const step = base >= 40 ? 5 : 2;
  const raw = [base - step, base, base + step, base + step * 2];
  return [...new Set(raw.filter(n => n >= lo && n <= hi))];
}

/** Up to 5 whole-shekel offer chips spanning [lo..hi] including lo, recommended, and hi (D-OfferRange, 7 Dec 2026). */
export function offerRangeChips(lo: number, hi: number, recommended: number): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) return [];
  if (hi - lo <= 4) return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const mid = Math.max(lo, Math.min(hi, Math.round(recommended)));
  const lowMid = Math.round((lo + mid) / 2);
  const highMid = Math.floor((mid + hi) / 2);
  return [...new Set([lo, lowMid, mid, highMid, hi])].sort((a, b) => a - b);
}

export function commissionOn(price: number, rate: number): number {
  return roundHalfUp(price * rate * 100) / 100;
}

/** Arabic-Indic and Persian digits typed on an Arabic keyboard, as ASCII. */
export const latinDigits = (text: string) =>
  text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
/** A trade licence date written as YYYY-MM-DD or eight digits. Refuse rolled-over calendar dates. */
export function licenceExpiryFromText(text: string): number {
  const date = latinDigits(text.trim()).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date) ? time : NaN;
}
/** A number typed in a form: Arabic-Indic digits and the Arabic decimal separator (٫) or a comma are normal input here. */
export const typedNumber = (text: string) => Number(latinDigits(text.trim()).replace(/[٫,]/, '.'));

/** Tariff input uses a decimal point or Arabic decimal mark. A grouping comma is ambiguous. */
export const tariffNumber = (text: string) => text.trim() && !text.includes(',') ? typedNumber(text) : NaN;
/** Shekels typed by a person as exact integer agorot, never through a float: "12.5" → 1250, "٠٫٠٥" → 5, "-3" → -300.
 * Anything else (a third decimal, two separators, letters, empty) is NaN, so the form refuses it instead of rounding. */
export function minorFromText(text: string): number {
  // Pasted text brings the Arabic comma, the Unicode minus and direction marks; they are not part of the amount.
  const clean = latinDigits(text.trim().replace(/[\u200e\u200f\u061c]/g, '').replace(/\u060c/g, ',').replace(/\u2212/g, '-'));
  const m = /^(-?)(\d*)(?:[.٫,](\d{0,2}))?$/.exec(clean);
  if (!m || (!m[2] && !m[3])) return NaN; // ".5" and "5." are amounts; "." and "" are not
  const minor = Number(m[2] || '0') * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? (m[1] && minor ? -minor : minor) : NaN;
}

/** A minute of the day as HH:MM; 1440 (a close at midnight) reads 24:00. */
export const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
/** A time typed as H, HH:MM or with Arabic-Indic digits, as a minute of the day (0–1440); anything else is NaN. */
export function minuteFromText(text: string): number {
  const m = /^(\d{1,2})(?:[:.٫](\d{2}))?$/.exec(latinDigits(text.replace(/[\u200e\u200f\u061c]/g, '').trim()));
  if (!m) return NaN;
  const minute = Number(m[1]) * 60 + Number(m[2] ?? 0);
  return Number(m[2] ?? 0) < 60 && minute <= 1440 ? minute : NaN;
}

// Palestinian mobiles (Jawwal 059, Ooredoo 056). Accepts Arabic-Indic digits, spaces, dashes,
// and +970 / +972 / 00970 / 00972 / 0 prefixes. Returns canonical 05XXXXXXXX or null.
// A West Bank mobile (Jawwal 059, Ooredoo 056) is the same line written +970 or +972, so both map to one identity
// (owner decision 31 Oct 2026; docs/implementation/WP06.md). Israeli carrier blocks (050–055, 058) stay rejected.
// Contacts copied from an Arabic phone carry brackets, dots and invisible direction marks; they are not part of the number.
export function normalizePhone(input: string): string | null {
  const ascii = latinDigits(input).replace(/[\s\-().\u00ad\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '');
  const match = /^(?:(?:\+|00)?97[02]|0)?(5[69]\d{7})$/.exec(ascii);
  return match ? `0${match[1]}` : null;
}

export function isValidPhone(input: string): boolean {
  return normalizePhone(input) !== null;
}

/** Seven digits or more in one stretch of text without letters, in any script (Arabic-Indic, fullwidth, Devanagari...) and whatever
 *  sits between them (spaces, dashes, bidi marks from a pasted number): a phone number inside free text. Errs towards refusing: a
 *  full date also trips it, and the writer rewords. The server's one rule for public names and staff notes, and the app's for the
 *  place form (src/place-rules.ts). */
export function holdsPhoneNumber(text: string): boolean {
  return text.split(/\p{L}+/u).some(stretch => (stretch.match(/\p{N}/gu)?.length ?? 0) >= 7);
}

export function nextStatus(status: OrderStatus): OrderStatus {
  if (status === 'returning') return 'returned';
  const index = statusFlow.indexOf(status);
  return index < 0 ? status : statusFlow[Math.min(index + 1, statusFlow.length - 1)];
}

export function orderCode(id: number): string {
  return `W-${String(id).padStart(5, '0')}`;
}

const BIDI_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Wrap an LTR token (order code, receipt number) in Unicode isolates so
 * first-strong bidi layout cannot visually reorder it inside an Arabic
 * sentence; brief §8 requires codes to keep their direction.
 */
export function ltr(text: string): string {
  return text.replace(BIDI_MARKS, '') ? `\u2066${text}\u2069` : '';
}

/** First-strong isolate (FSI\u2026PDI) for free text of either direction (a name, a note) inside a line of the other.
 *  Its own direction marks are dropped: a stray PDI would close the isolate early. */
export function isolate(text: string): string {
  const clean = text.replace(BIDI_MARKS, '');
  return clean ? `\u2068${clean}\u2069` : '';
}

/** Text for a screen reader: the same words without direction marks (isolate, ltr, LRM/RLM), which a reader would say.
 *  Every shared component that speaks a label passes it through here, so callers hand over their visible text as it is. */
export function aloud(text: string): string;
export function aloud(text: string | undefined): string | undefined;
export function aloud(text: string | undefined) {
  return text === undefined ? undefined : text.replace(BIDI_MARKS, '').replace(/\u2060/g, '').replace(/\s+/g, ' ').trim();
}

/** The list comma of the reading language: Arabic "\u060c ", English ", ". */
export const listSep = (language: string) => language === 'ar' ? '\u060c ' : ', ';

// Run sheet (SPEC-run-sheet.md): a courier's active orders as courier companies print them, by stage then city.
export type RunStage = 'pickup' | 'deliver' | 'return' | 'support';
export function runSheet<T extends Pick<Order, 'id' | 'status' | 'pickupCity' | 'dropoffCity' | 'supportHasGoods'>>(orders: T[]) {
  // Once support has taken a returning order's goods there is nowhere to take them: listed last, with no city to head to.
  const stageOf = (o: T): RunStage | null => o.status === 'returning' && o.supportHasGoods ? 'support' : o.status === 'assigned' || o.status === 'at_pickup' ? 'pickup'
    : o.status === 'in_transit' || o.status === 'on_hold' ? 'deliver' : o.status === 'returning' ? 'return' : null;
  const groups = new Map<string, { stage: RunStage; city: CityId; orders: T[] }>();
  for (const o of orders) {
    const stage = stageOf(o);
    if (!stage) continue;
    const at = stage === 'deliver' ? o.dropoffCity : o.pickupCity; // returns go back to the sender's pickup
    const key = stage === 'support' ? stage : `${stage}:${at}`;
    if (!groups.has(key)) groups.set(key, { stage, city: at, orders: [] });
    groups.get(key)!.orders.push(o);
  }
  const rank: Record<RunStage, number> = { pickup: 0, deliver: 1, return: 2, support: 3 };
  return [...groups.values()]
    .map(g => ({ ...g, orders: g.orders.sort((a, b) => a.id - b.id) }))
    .sort((a, b) => rank[a.stage] - rank[b.stage] || b.orders.length - a.orders.length || a.city.localeCompare(b.city));
}

// ---- Shop delivery (SRS §7, DLV/MER). Money is integer agorot end to end (PAY-01). ----
export type ShopCategory = 'grocery' | 'bakery' | 'goods' | 'restaurant';
export type ShopKindKey = import('./shop-kinds').ShopKindKey;
/** DLV-19: only these categories open; pharmacy, tobacco and age-restricted goods stay closed until an owner policy exists.
 *  Restaurants open for the pilot (owner, 23 Nov 2026: "someone needs a meal"): a cooked meal is a counted item like any other. */
export const shopCategories: ShopCategory[] = ['restaurant', 'grocery', 'bakery', 'goods'];
export type ShopPolicy = 'remove' | 'ask_first' | 'similar';
export const shopPolicies: ShopPolicy[] = ['remove', 'ask_first', 'similar'];
export type MerchantState = 'accepted' | 'preparing' | 'awaiting_approval' | 'ready' | 'handed_over';
export type MerchantReject = 'merchant_closed' | 'out_of_stock' | 'merchant_rejected';
export const merchantRejects: MerchantReject[] = ['merchant_closed', 'out_of_stock', 'merchant_rejected'];
/** §2.1: the one typed reason a cancelled shop order carries; money follows it (DLV-23). */
export type ShopCancelReason = 'customer_before_accept' | 'customer_via_support_accepted' | 'accept_expired' | 'below_minimum' | 'no_captain'
  | 'operational' | MerchantReject | 'merchant_request' | 'handover_exception_unresolved';
/** The reasons an operator may give (DLV-23); accept_expired and below_minimum are set by the server alone. */
// At acceptance only the shop's recorded request permits this reason.
// Later support can also take the request directly from the shop.
export function merchantRequestAllowed(state: MerchantState | null, requestedAt?: number | null) {
  if (state === 'accepted') return requestedAt != null;
  return state === 'preparing' || state === 'awaiting_approval' || state === 'ready';
}
export const adminShopCancels: ShopCancelReason[] = ['customer_via_support_accepted', 'no_captain', 'operational', 'merchant_request', 'handover_exception_unresolved'];
export type HandoverException = 'missing_item' | 'wrong_item' | 'damaged' | 'package_count';
export const handoverExceptions: HandoverException[] = ['missing_item', 'wrong_item', 'damaged', 'package_count'];
/** DLV-20: the parcel failure list plus wrong or missing contents, for shop orders only. */
export const shopExceptionReasons = [...exceptionReasons, 'wrong_or_missing_item'] as const;
export type ShopFault = 'merchant' | 'wind' | 'none';
/** A weighed line's quantity is grams; a counted line's is units × 1000. Either way the estimate is price × qty / 1000, half up. */
export const lineAgorot = (unitAgorot: number, qtyMilli: number) => Math.round(unitAgorot * qtyMilli / 1000);
/** DLV-04: the agreed limit as a goods cap, in agorot, from the estimate and the customer's chosen fraction over it. */
export const goodsCapFor = (estimateAgorot: number, fraction: number) => estimateAgorot + roundHalfUp(estimateAgorot * fraction);
export type MerchantItem = { id: number; section: string; nameAr: string; nameEn: string; descriptionAr?: string | null; descriptionEn?: string | null; priceAgorot: number; byWeight: boolean; available: boolean; unavailableUntil?: number | null; photo?: string; variantGroups?: ItemVariantGroup[] };
export type Merchant = PrivatePayout & {
  id: number; name: string; category: ShopCategory; city: CityId; point: Point; phone: string | null;
  kind?: ShopKindKey; cover?: string;
  status: 'pending' | 'active' | 'paused'; pausedNew: boolean; open: boolean;
  minOrderAgorot: number; deliveryFeeAgorot: number; serviceFeeAgorot: number; prepMinutes: number;
  hours: { weekday: number; openMinute: number; closeMinute: number }[];
  dayOff?: true; // closed all of today, whatever the hours say
  nextOpening?: { date: string; minute: number }; // shop owner only, in Hebron wall time
  busyExtraMinutes?: number; busyUntil?: number | null; daysOff?: string[]; // operator and owner only: a running rush, and whole days closed
  commissionBps?: number; licenceNo?: string; licenceExpiresAt?: number; updatedAt?: number; // operator and owner only
  ownerPhone?: string; // operator only
  rating?: number | null; ratingCount?: number | null; rejectedAt?: number | null; rejectReason?: string | null; autoPublish?: boolean; publishedAt?: number | null;
};
export type ShopLine = { id: number; itemId: number | null; nameAr: string; nameEn: string; policy: ShopPolicy; byWeight: boolean;
  qtyMilli: number; unitAgorot: number; estimateAgorot: number; finalAgorot: number | null; removed: boolean; substituteFor: number | null; photo?: string };
export type ShopBatchChangeItem = {
  lineId: number; kind: 'removal' | 'weight' | 'substitution';
  nameAr: string; nameEn: string; fromAgorot: number; toAgorot: number;
  fromNameAr?: string; fromNameEn?: string;
};
export type ShopChange = { id: number; lineId: number; kind: 'weight' | 'substitution'; nameAr: string; nameEn: string;
  fromAgorot: number; toAgorot: number; goodsAfterAgorot: number; expiresAt: number; extended: boolean; extensionMinutes?: number;
  /** the missing item a single substitution replaces */ fromNameAr?: string; fromNameEn?: string;
  minimumAgorot?: number; batchItems?: ShopBatchChangeItem[] };
export type ShopView = {
  merchantId: number; merchantName: string; merchantPoint: Point | null; state: MerchantState | null;
  acceptDeadline: number; acceptExtended: boolean; shopAcceptUntil?: number; acceptExtensionMinutes?: number; prepMinutes: number | null; acceptedAt: number | null; readyAt: number | null; handedOverAt: number | null;
  goodsEstimateAgorot: number; goodsCapAgorot: number; goodsAgorot: number; deliveryFeeAgorot: number; serviceFeeAgorot: number;
  /** Pre-lowering delivery fee (agorot) when the assigned captain lowered delivery at accept (P-DriverLowered, 7 Dec 2026). */
  originalDeliveryFeeAgorot?: number;
  /** What the captain collects at the door now: goods so far plus both fees. */
  cashAgorot: number;
  minimumAgorot?: number; // the owning shop only: goods below this end the order
  commissionBps?: number; // the owning shop only: Wind's share of the goods, as agreed when the order was placed
  shareAgorot?: number; // the owning shop only, once delivered: what its book holds for this order, refunds included
  captainName?: string; // owning shop, during an unblocked assignment at the counter
  lines: ShopLine[]; change: ShopChange | null; cancelReason: ShopCancelReason | null; handoverException: HandoverException | null;
  handoverOverdue?: boolean; // DLV-13, admin view: the exception is past the owner-set minutes
  handoverExceptionAt?: number | null; // admin view: the open exception episode a support decision binds to
  office?: { until: number; closed: null | { action: 'collected' | 'donated' | 'destroyed'; at: number } } | null; // owning shop only
  packages: { no: number; sealed: boolean; lineIds: number[] }[] | null;
  readySnapshotId?: number;
  pickupCode: string | null; // the merchant and support only (§2.1a)
  returnCode: string | null; // the merchant, while the goods come back (DLV-21)
  merchantRating: number | null;
  customerRatingByMerchant: number | null; // the shop's stars for the customer (the merchant and support only)
  review: 'open' | 'done' | null;
  refundAgorot: number;
  fault: ShopFault | null;
  shopNote?: string; landmark?: string | null; customerPhone?: string | null; prepDueAt?: number | null; prepPaused?: boolean; captainEtaMinutes?: number;
  cancelRequestedAt?: number | null; cancelRequestReason?: string | null;
  attention?: ('no_captain' | 'late' | 'handover' | 'locked' | 'fault')[]; // admin attention list only
  canCancel: boolean; canEditLines: boolean; /** sent back with an edit; only while the basket is open */ basketRevision?: number; role: 'customer' | 'merchant' | 'driver' | 'admin';
};
