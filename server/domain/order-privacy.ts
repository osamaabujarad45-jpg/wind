import { activeStatuses, finishedStatuses, isOpen, type ShopView } from '../../src/model.ts';
import type { Row } from '../db/persistence.ts';

type Viewer = { admin: boolean; personal: boolean; assigned: boolean; merchant: boolean; shopCustomerWindow: boolean };
type Context = { pairBlocked: boolean; now: number; driverTrackingEnded: boolean };

type Account = { id: number; role: string; accountMode?: string | null };

function inProfile(user: Account, id: number, mode: string) {
  return user.id === id && (user.accountMode ?? mode) === mode;
}

/** Scope identity to the profile used for this request, including for accounts with multiple roles. */
export function orderViewer(r: Row, user: Account) {
  const personal = inProfile(user, r.customer_id, 'personal');
  const assigned = inProfile(user, r.driver_id, 'captain');
  const admin = user.role === 'admin';
  return { personal, assigned, admin, owner: admin || personal };
}

// A dispute advances updated_at, but must never reopen phone, chat or public tracking access.
export function contactWindowStart(r: Row) {
  return Math.min(r.updated_at, r.completed_at ?? r.updated_at);
}

function withinLostItemWindow(r: Row, now: number) {
  return finishedStatuses.includes(r.status) && now - contactWindowStart(r) <= 86_400_000;
}

function access(r: Row, viewer: Viewer, context: Context) {
  const open = isOpen({ status: r.status });
  const connected = !context.pairBlocked && !context.driverTrackingEnded;
  const working = connected && viewer.assigned && activeStatuses.includes(r.status);
  const lostItem = withinLostItemWindow(r, context.now);
  const participant = viewer.personal || viewer.assigned;
  return { open, working, lostItem, party: connected && participant };
}

const nonEmptyPhone = (value: string | null | undefined) => value || null;

function ridePickupPhone(r: Row, duringJob: boolean, lostItem: boolean) {
  // A third-party rider's number expires even for staff.
  return duringJob || lostItem ? r.pickup_contact ?? r.contact : null;
}

function shopPickupPhone(r: Row, viewer: Viewer, duringJob: boolean, lostItem: boolean) {
  if (viewer.admin || duringJob) return nonEmptyPhone(r.pickup_contact);
  return viewer.personal && lostItem ? nonEmptyPhone(r.pickup_contact) : null;
}

function parcelPickupPhone(r: Row, viewer: Viewer, duringJob: boolean) {
  // A parcel pickup number is not a lost-item contact.
  return viewer.admin || duringJob ? r.pickup_contact ?? r.contact : null;
}

function pickupPhone(r: Row, viewer: Viewer, duringJob: boolean, lostItem: boolean) {
  if (r.service === 'ride') return ridePickupPhone(r, duringJob, lostItem);
  if (r.service === 'shop') return shopPickupPhone(r, viewer, duringJob, lostItem);
  return parcelPickupPhone(r, viewer, duringJob);
}

function phoneWindow(viewer: Viewer, scope: ReturnType<typeof access>) {
  if (viewer.admin) return { duringJob: scope.open, lostItem: scope.lostItem, contact: true, recipient: true };
  const duringJob = scope.working || (scope.open && viewer.personal && scope.party);
  const lostItem = scope.lostItem && scope.party;
  return { duringJob, lostItem, contact: duringJob || lostItem, recipient: duringJob || viewer.shopCustomerWindow };
}

function phones(r: Row, viewer: Viewer, scope: ReturnType<typeof access>) {
  const { duringJob, lostItem, contact, recipient } = phoneWindow(viewer, scope);
  return {
    contact: contact || viewer.shopCustomerWindow ? r.contact : null,
    driverPhone: contact ? r.driver_phone ?? undefined : undefined,
    pickupContact: pickupPhone(r, viewer, duringJob, lostItem),
    recipientPhone: recipient ? r.recipient_phone ?? null : null,
  };
}

function point(latitude: number | null, longitude: number) {
  return latitude == null ? null : { latitude, longitude };
}

function stops(r: Row, precise: boolean) {
  if (!precise) return { pickupPoint: null, dropoffPoint: null, pickupNote: '', exceptionDetail: null, recipientName: '' };
  return {
    pickupPoint: point(r.pickup_lat, r.pickup_lng),
    dropoffPoint: point(r.dropoff_lat, r.dropoff_lng),
    pickupNote: r.pickup_note,
    exceptionDetail: r.exception_detail ?? null,
    recipientName: r.recipient_name ?? '',
  };
}

/** Shop orders repeat the pickup pin inside the merchant snapshot. */
export function shopStops(view: ShopView | undefined, precise: boolean) {
  if (view?.role === 'driver' && !precise) return { ...view, merchantPoint: null };
  return view;
}

/** Senders keep their own address history. Only a current match grants the captain precise stops. */
export function addressExposure(r: Row, viewer: Viewer, context: Context) {
  const scope = access(r, viewer, context);
  const precise = viewer.admin || viewer.personal || scope.working;
  const merchantDetail = viewer.merchant && scope.open;
  return {
    precise,
    fields: {
      ...stops(r, precise),
      ...phones(r, viewer, scope),
      dropoffNote: precise || viewer.shopCustomerWindow ? r.dropoff_note : '',
      detail: precise || merchantDetail ? r.detail : '',
    },
  };
}
