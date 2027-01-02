import { deadlineMilliseconds } from './api-clock.ts';
import { newBooking, type BookingPayload, type PendingBooking } from './booking.ts';
import type { FreightScope } from './freight-scope.ts';
import { isValidPhone, type CashPayer, type CityId, type ParcelPriority, type Point, type PriceQuote, type Service } from './model.ts';
import type { PaymentRailId } from './payment-rails.ts';

export type BookingProblems = Partial<Record<
  'pickupNote' | 'dropoffNote' | 'detail' | 'contact' | 'recipientPhone' | 'goods' | 'riderPhone' | 'rider',
  string
>>;

export type BookingValidationInput = {
  pending: boolean;
  service: Service;
  pickupNote: string;
  dropoffNote: string;
  detail: string;
  contact: string;
  recipientPhone: string;
  recipientName: string;
  goodsOk: boolean;
  forOtherRide: boolean;
  riderPhone: string;
  riderOk: boolean;
  fieldRequired: string;
  prohibitedNeeded: string;
  invalidPhone: string;
};

function missingText(input: { value: string; message: string }) {
  return input.value.trim() ? undefined : input.message;
}

function missingForService(input: BookingValidationInput) {
  return input.service === 'ride' ? undefined : missingText({ value: input.detail, message: input.fieldRequired });
}

function invalidPhone(input: BookingValidationInput) {
  return isValidPhone(input.contact) ? undefined : input.invalidPhone;
}

function invalidConditionalPhone(input: BookingValidationInput) {
  const enabled = !input.pending && input.forOtherRide;
  return enabled && !isValidPhone(input.riderPhone) ? input.invalidPhone : undefined;
}

function invalidOptionalPhone(input: BookingValidationInput) {
  const entered = !!input.recipientPhone.trim() || !!input.recipientName.trim();
  const enabled = !input.pending && input.service !== 'ride' && entered;
  return enabled && !isValidPhone(input.recipientPhone) ? input.invalidPhone : undefined;
}

function missingGoods(input: BookingValidationInput) {
  const enabled = input.service !== 'ride' && !input.pending;
  return enabled && !input.goodsOk ? input.prohibitedNeeded : undefined;
}

function missingRiderConsent(input: BookingValidationInput) {
  const enabled = !input.pending && input.forOtherRide;
  return enabled && !input.riderOk ? input.fieldRequired : undefined;
}

/** The field rules shared by the pinned action and the form's visible reasons. */
export function bookingProblems(input: BookingValidationInput): BookingProblems {
  const parcelForm = input.service !== 'ride';
  return {
    pickupNote: missingText({ value: input.pickupNote, message: input.fieldRequired }),
    dropoffNote: missingText({ value: input.dropoffNote, message: input.fieldRequired }),
    detail: missingForService(input),
    contact: invalidPhone(input),
    recipientPhone: parcelForm ? invalidOptionalPhone(input) : undefined,
    goods: missingGoods(input),
    riderPhone: invalidConditionalPhone(input),
    rider: missingRiderConsent(input),
  };
}

export type BookingCommandInput = {
  pending: PendingBooking | null;
  attemptedAt: number;
  service: Service;
  pickupCity: CityId;
  dropoffCity: CityId;
  pickupPoint: Point | null;
  dropoffPoint: Point | null;
  pickupNote: string;
  dropoffNote: string;
  contact: string;
  detail: string;
  option: string;
  loadingHelp: boolean;
  sharedSeats: boolean;
  quotedPrice: number;
  declaredScope?: FreightScope | null;
  askCaptainOffline: boolean;
  priority: ParcelPriority;
  sameDayAllowed: boolean;
  payCash: boolean;
  cashPayer: CashPayer;
  selectedRail: PaymentRailId;
  pieceCount: number;
  recipientName: string;
  recipientPhone: string;
  scheduledFor: number | null;
  forOtherRide: boolean;
  riderPhone: string;
  applied: { code: string; discount: number } | null;
  smart: Pick<PriceQuote, 'quoteId'> | null | undefined;
};

type RequiredBookingPayload = Pick<BookingPayload, 'service' | 'pickupCity' | 'dropoffCity' | 'pickupPoint' | 'pickupNote' | 'dropoffNote' | 'contact' | 'detail' | 'option' | 'loadingHelp' | 'shared' | 'quotedPrice'>;

function baseBookingPayload(input: BookingCommandInput): RequiredBookingPayload {
  return {
    service: input.service,
    pickupCity: input.pickupCity,
    dropoffCity: input.dropoffCity,
    pickupPoint: input.pickupPoint,
    ...(input.dropoffPoint && { dropoffPoint: input.dropoffPoint }),
    pickupNote: input.pickupNote,
    dropoffNote: input.dropoffNote,
    contact: input.contact,
    detail: input.detail,
    option: input.option,
    loadingHelp: input.loadingHelp,
    shared: input.sharedSeats,
    quotedPrice: input.quotedPrice,
  };
}

function scopeOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.declaredScope ? { declaredScope: input.declaredScope } : {};
}

function captainOfflineOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.service === 'ride' && input.askCaptainOffline ? { confirmCaptainOffline: true } : {};
}

function priorityOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.service === 'parcel' && input.priority === 'same_day' && input.sameDayAllowed ? { priority: input.priority } : {};
}

function cashOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.service === 'parcel' && input.payCash ? { cashPayer: input.cashPayer } : {};
}

function paymentOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.payCash ? {} : { paymentMethod: input.selectedRail };
}

function pieceCountOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.service === 'parcel' ? { pieceCount: input.pieceCount } : {};
}

function recipientOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.service !== 'ride' && input.recipientPhone.trim()
    ? { recipientName: input.recipientName.trim(), recipientPhone: input.recipientPhone.trim() }
    : {};
}

function scheduleOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.scheduledFor === null ? {} : { scheduledFor: input.scheduledFor };
}

function riderOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.forOtherRide ? { pickupContact: input.riderPhone.trim(), riderConsent: true } : {};
}

function promoOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.applied ? { promoCode: input.applied.code, expectedDiscount: input.applied.discount } : {};
}

function pricingOption(input: BookingCommandInput): Partial<BookingPayload> {
  return input.smart ? { pricing: 'smart', ...(input.smart.quoteId ? { quoteId: input.smart.quoteId } : {}) } : {};
}

/** Builds the durable command once, so retry and first-send payloads cannot drift apart. */
export function buildBookingCommand(input: BookingCommandInput): PendingBooking {
  if (input.pending) return { ...input.pending, attemptedAt: input.attemptedAt };
  return newBooking({
    ...baseBookingPayload(input),
    ...scopeOption(input),
    ...captainOfflineOption(input),
    ...priorityOption(input),
    ...cashOption(input),
    ...paymentOption(input),
    ...pieceCountOption(input),
    ...recipientOption(input),
    ...scheduleOption(input),
    ...riderOption(input),
    ...promoOption(input),
    ...pricingOption(input),
  });
}

export function quoteHoldExpired(
  pending: PendingBooking | null,
  quote: Pick<PriceQuote, 'quoteId' | 'quoteExpiresAt' | 'eta'> | null | undefined,
  remaining = deadlineMilliseconds,
) {
  return !pending && !!quote?.quoteId && quote.quoteExpiresAt !== undefined
    && remaining(quote.quoteExpiresAt, quote.eta) === 0;
}

export type BookingApiErrorActions = {
  confirmOffline: boolean;
  consentNeeded: boolean;
  clearSavedCommand: boolean;
  recheckPending: boolean;
  refreshAfterPriceChange: boolean;
  requoteAfterExpiry: boolean;
  refreshPromo: boolean;
  reapplyPromo: boolean;
};

const protectedBookingStatuses = new Set([401, 408, 426, 429]);
const preservedBookingCodes = new Set(['idempotency_conflict', 'booking_command_expired']);
const requoteBookingCodes = new Set(['quote_expired', 'quote_consumed', 'itinerary_changed', 'quote_not_found']);
const refreshPromoCodes = new Set(['invalid_promo', 'promo_used', 'invite_first_order_only', 'promo_wrong_service']);

function isClearableBookingStatus(input: { status: number | undefined }) {
  return typeof input.status === 'number' && input.status > 0 && input.status < 500 && !protectedBookingStatuses.has(input.status);
}

function shouldClearSavedCommand(input: { code: string | undefined; status: number | undefined; retrying: boolean }) {
  const refusalIsPreserved = preservedBookingCodes.has(input.code ?? '');
  const retryIsProtected = input.retrying && input.code !== 'priority_cutoff';
  return isClearableBookingStatus(input) && !refusalIsPreserved && !retryIsProtected;
}

/** Classifies server refusals without mixing their policy with React state updates. */
export function classifyBookingApiError(code: string | undefined, status: number | undefined, retrying: boolean): BookingApiErrorActions {
  const clearSavedCommand = shouldClearSavedCommand({ code, status, retrying });
  const codes = new Set(code ? [code] : []);
  return {
    confirmOffline: !retrying && codes.has('captain_confirm_offline'),
    consentNeeded: codes.has('rider_consent_needed'),
    clearSavedCommand,
    recheckPending: !clearSavedCommand,
    refreshAfterPriceChange: !retrying && codes.has('price_changed'),
    requoteAfterExpiry: !retrying && requoteBookingCodes.has(code ?? ''),
    refreshPromo: !retrying && refreshPromoCodes.has(code ?? ''),
    reapplyPromo: !retrying && codes.has('promo_changed'),
  };
}
