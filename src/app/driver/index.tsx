import { useCallback, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View, type ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { api, ApiError, apiSessionRevision, SUPPORT_URL, useApi } from '../../api';
import { canTake, cashMeter, cities, city, commissionOn, counterOfferBounds, counterPresets, distanceKm, freeSeats, isolate, latinDigits, ltr, offerRangeChips, overCashCap, parcelPieceCountText, poolable, seatsOf, shopDeliveryFeeChips, type CityId, type Order, type Point } from '../../model';
import { CaptainOfferBreakdown } from '../../offer-pricing-views';
import { CaptainSharedJobCard } from '../../ride-pricing-views';
import { CaptainShopFeePanel } from '../../shop-pricing-views';
import { MapSheet, SIDE_SHEET, useSideSheet } from '../../map-sheet';
import { DriverMap } from '../../driver-map';
import { pickupLocation } from '../../pickup-location';
import { SafeAreaView } from 'react-native-safe-area-context';
import { acceptPosition, useDriverWork } from '../../driver-work';
import { FreightDetails } from '../../freight-details';
import { capacityCommand, dispatchAcceptance, secondsUntil } from '../../ride-flow';
import { BackgroundLocationAction, useDriverPresencePanel } from '../../driver-presence-card';
import { backgroundLocationEnabled } from '../../background-location';
import { CaptainNextStop, nextCaptainStop } from '../../captain-next-stop';
import { CaptainDisclosure } from '../../captain-disclosure';
import { AvailabilitySign } from '../../captain-availability';
import { FactRow, Plate, PlateRow } from '../../order-plates';
import { RouteLine, StarText, tripEnds, tripTitle, useFormat, VerifyEmailNudge } from '../../parts';
import { useSecondTick } from '../../use-second-tick';
import { localAlert, useNewIds } from '../../local-alert';
import { useOnce } from '../../use-once';
import { useSession } from '../../session';
import { DriverSupportCard } from '../../driver-support-card';
import { CaptainOnlineGuide } from '../../guide-coach';
import { OfferClock } from '../../driver-offer-clock';
import { openProfiles, profilesLabel, ProfileButton, useProfileUpdates } from '../../profile-switch';
import { BoundedFooter, Button, ErrorText, Field, FilterChips, fill, haptic, IconButton, iconSize, ListRow, Loading, Press, Pulse, Reason, Row, Screen, Txt, useCopy } from '../../ui';
import { layers, radius, sheet, sizes, space } from '../../theme';
import { useTextScale } from '../../use-text-scale';
import { themedStyles, useTheme } from '../../theme-context';
import { Banner, MapChip, MapControls, ProfileChip, SignPanel, SkeletonList, StopMark } from '../../wind-kit';
import { EmptyScene } from '../../art-scene';

type JobsPage = { version: 1; jobs: Order[]; nextCursor: string | null };

// Read in tap handlers only. The React compiler's purity check reads the accept handler as render code once the refusal
// reason grew a seats branch (23 Nov), so the clock is named here instead of calling Date.now() inline.
const wallClock = () => Date.now();
const offerWindowSeconds = (offer: { expiresAt: number; issuedAt: number }) => {
  const span = (offer.expiresAt - offer.issuedAt) / 1000;
  return Number.isFinite(span) && span > 0 ? Math.max(1, Math.round(span)) : 15;
};
type JobSelection = { page: string; id: number; chosen: boolean };

type AcceptReasonCtx = {
  busy: number | null;
  clockCurrent: boolean;
  now: number;
  workKnown: boolean;
  offline: boolean;
  cashFull: boolean;
  blocked: boolean;
  allParcels: boolean;
  pooledLoad: boolean;
  c: {
    accept_busy: string;
    accept_wait_status: string;
    dispatchExpired: string;
    accept_go_online: string;
    err_cash_cap_exceeded: string;
    accept_blocked_parcels: string;
    accept_blocked_exclusive: string;
  };
  seatsReason: string;
};

function resolveAcceptReason(order: Order, ctx: AcceptReasonCtx): string | null {
  if (ctx.busy !== null) return ctx.c.accept_busy;
  if (order.dispatch?.myOffer && !ctx.clockCurrent) return ctx.c.accept_wait_status;
  if (dispatchAcceptance(order, ctx.now) === null) return ctx.c.dispatchExpired;
  if (!ctx.workKnown) return ctx.c.accept_wait_status;
  if (ctx.offline) return ctx.c.accept_go_online;
  if (ctx.cashFull) return ctx.c.err_cash_cap_exceeded;
  if (!ctx.blocked) return null;
  if (order.service === 'parcel' && ctx.allParcels) return ctx.c.accept_blocked_parcels;
  return order.service === 'ride' && order.shared && ctx.pooledLoad ? ctx.seatsReason : ctx.c.accept_blocked_exclusive;
}

function canOfferJob(ctx: { busy: number | null; isBlocked: boolean; workKnown: boolean; order: Order; offline: boolean; isCashFull: boolean }) {
  return ctx.busy === null && !ctx.isBlocked && ctx.workKnown && !ctx.order.dispatch && !ctx.offline && !ctx.isCashFull;
}

function orderCashFull(ctx: { cashRemainingCents: number | undefined; order: Order; shopFeeChoice: { id: number; fee: number } | null; rate: number; fare?: number }) {
  const effectiveFare = ctx.fare ?? (ctx.shopFeeChoice?.id === ctx.order.id ? ctx.shopFeeChoice.fee : ctx.order.price);
  return overCashCap(ctx.cashRemainingCents, ctx.order, effectiveFare, ctx.rate);
}

function selectedAcceptTitle(order: Order | null | undefined, shopFee: number | null | undefined, c: { sharedJobAcceptSeat: string; sharedJobAcceptSeats: string; shopFeeAcceptAt: string; accept: string }, money: (n: number) => string) {
  if (order?.service === 'ride' && order.shared) {
    return seatsOf(order) === 1 ? c.sharedJobAcceptSeat : fill(c.sharedJobAcceptSeats, { n: seatsOf(order) });
  }
  if (order?.service === 'shop' && shopFee != null) return fill(c.shopFeeAcceptAt, { p: money(shopFee) });
  return c.accept;
}

export default function Jobs() {
  const { colors, palette, stateLook } = useTheme();
  const textScale = useTextScale();
  const styles = useStyles();
  const { me, refresh, setCaptainOnline } = useSession();
  const { c, money, err, language, rtl, market, openLink } = useCopy();
  const profileUpdates = useProfileUpdates();
  const side = useSideSheet();
  const { time } = useFormat();
  const active = me?.user.status === 'active';
  const profile = me?.accountProfile;
  const firstName = (me?.user?.name ?? '').trim().split(/\s+/)[0] ?? '';
  const canBrowse = active && (!profile || profile.captainOnline);
  const [availabilityPending, setAvailabilityPending] = useState(false);
  // A cursor is valid only for this driver and destination filter; changing either returns to the first page.
  const pageScope = `${me?.user.id ?? ''}:${me?.user.heading?.city ?? ''}:${me?.user.heading?.until ?? ''}:${canBrowse}`;
  const [pages, setPages] = useState<{ scope: string; cursors: string[] }>({ scope: '', cursors: [] });
  const cursors = pages.scope === pageScope ? pages.cursors : [];
  const cursor = cursors.at(-1);
  const driverId = me?.user.id ?? null;
  const work = useDriverWork();
  const carrying = work.orders;
  const assigned = carrying.length > 0;
  const mapActive = driverId !== null && (assigned || active && (profile ? profile.captainOnline : work.presenceState === 'online'));
  const [sample, setSample] = useState<{ driverId: number; point: Point } | null>(null);
  const setHere = (point: Point | null) => setSample(point && driverId !== null ? { driverId, point } : null);
  const [peek, setPeek] = useState(0);
  const [topBar, setTopBar] = useState(0);
  // Keep diagnostics open through a failed work poll during a support call.
  const [supportOpen, setSupportOpen] = useState(false);
  const [consenting, setConsenting] = useState(false);
  const [headingOpen, setHeadingOpen] = useState(false);
  const [selection, setSelection] = useState<JobSelection | null>(null);
  const [detailsFor, setDetailsFor] = useState<number | null>(null);
  const scroll = useRef<ScrollView>(null);
  const presenceOn = me?.capabilities?.driverPresence !== false;
  // The direct-acceptance pilot has no shift switch. A tap permits a short preview, not recurring GPS.
  const [manualFix, setManualFix] = useState<{ driverId: number; point: Point } | null>(null);
  const manualTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const preview = manualFix?.driverId === driverId && (!presenceOn || mapActive) ? manualFix.point : null;
  const [mapGpsFailed, setMapGpsFailed] = useState(false);
  const locateRequest = useRef<AbortController | null>(null);
  const [manualOpen, setManualOpen] = useState<boolean | null>(null); // until the driver chooses, the sheet opens when there are offers
  const [focused, setFocused] = useState(true);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => { setFocused(false); };
  }, []));
  useFocusEffect(useCallback(() => {
    if (driverId === null || (presenceOn && !mapActive)) return;
    return () => {
      locateRequest.current?.abort(); locateRequest.current = null;
      clearTimeout(manualTimer.current); setManualFix(null);
    };
  }, [driverId, mapActive, presenceOn]));
  const here = focused ? preview ?? (mapActive && sample?.driverId === driverId ? sample.point : null) : null;
  const { data, error, reload } = useApi<JobsPage | Order[]>(canBrowse ? `/jobs?page=1&capacityProtocol=1&lang=${language}${here ? `&near=${here.latitude.toFixed(3)},${here.longitude.toFixed(3)}` : ''}${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}` : null, 8000);
  const page = data && !Array.isArray(data) && data.version === 1 && Array.isArray(data.jobs)
    && (data.nextCursor === null || typeof data.nextCursor === 'string') ? data : undefined;
  const badCursor = !!page?.nextCursor && (!/^\d{1,16}:\d{1,16}$/.test(page.nextCursor) || page.nextCursor === cursor);
  // Older APIs ignore `page=1` and return an array. Never present a repeated first page as a new page.
  const pagingUnavailable = (Array.isArray(data) && (!!cursor || data.length === 50)) || (!!data && !Array.isArray(data) && !page) || badCursor;
  const jobs = Array.isArray(data) ? (cursor ? [] : data) : page?.jobs;
  // Without phone push (local-alert.ts), a new job on the first page rings while the board is open.
  useNewIds(focused && !cursor ? jobs?.map(job => job.id) : undefined, fresh => {
    const job = jobs?.find(j => j.id === fresh[0]);
    if (job) localAlert(fresh.length > 1 ? fill(c.alertJobsTitle, { n: fresh.length }) : c.alertJobTitle,
      `${city(job.pickupCity)[language]} ${rtl ? '←' : '→'} ${city(job.dropoffCity)[language]} · ${money(job.price - job.discount)}`, '/driver');
  });
  const matching = useApi<{ eligibleForMatching: boolean }>(active && work.presenceState === 'online' ? '/driver/presence' : null, 8000);
  const cash = useApi<{ owedCents: number; capCents?: number; exposureCents?: number }>(active ? '/driver/cash' : null, 30_000);
  const cashLive = !cash.error ? cash.data : undefined;
  const cashCapCents = cashLive?.capCents ?? (me?.settings?.driverCashCap ? Math.round(me.settings.driverCashCap * 100) : undefined);
  const cashUsedCents = cashLive ? (cashLive.exposureCents ?? cashLive.owedCents) : undefined;
  const cashRemainingCents = cashUsedCents !== undefined && cashCapCents !== undefined ? cashCapCents - cashUsedCents : undefined;
  const cashCapMeter = cashUsedCents !== undefined && cashCapCents !== undefined ? cashMeter(cashUsedCents, cashCapCents) : null;
  const { permission } = work;
  const once = useOnce(); // a busy state only blocks the next tap after a render: two quick taps both got through
  const [busy, setBusy] = useState<number | null>(null);
  const [actionError, setActionError] = useState('');
  const focusRevision = useRef(0);
  useFocusEffect(useCallback(() => {
    focusRevision.current++;
    return () => { focusRevision.current++; };
  }, []));
  // The clock only drives offer countdowns and expiry, so it ticks only while this screen is focused and shows an offer.
  // Until its first tick it is not current: no countdown is shown or announced and the offer cannot be answered.
  const clock = useSecondTick(focused && !!jobs?.some(job => job.dispatch?.myOffer));
  const now = clock.now;
  const [offering, setOffering] = useState<{ id: number; text: string; blurred?: boolean } | null>(null); // the open "offer your price" form
  const [shopFeeChoice, setShopFeeChoice] = useState<{ id: number; fee: number } | null>(null); // D-ShopFee downward-only chip choice
  const rate = me?.plan === 'pro' ? me.settings.proCommission : me?.settings.commission ?? 0;
  const located = work.tracking === 'sharing';
  const locating = work.tracking === 'starting';
  // Parcels and shared riders share the vehicle while it has room; a private ride, a load or a shop order is exclusive (RIDE-13).
  const vehicle = me?.user.vehicle ?? null;
  const blocked = (order: Order) => !canTake(carrying, order.service, order, vehicle);
  const cashFull = (order: Order, fare?: number) => orderCashFull({ cashRemainingCents, order, shopFeeChoice, rate, fare });
  const seatsReason = fill(c.accept_blocked_seats, { n: freeSeats(carrying, vehicle) });
  const pooledLoad = carrying.every(poolable); // a shared run: a refusal is about seats, not about finishing first
  // With presence on, an offline idle captain takes no work from any surface: accept, offer or detail (H-02, Sol R2-M5).
  // Refused papers do the same: the server sends that captain no job, whatever the switch says.
  const receiving = !!profile?.captainOnline && !profile.papersRefusal;
  const offline = profile ? !receiving : presenceOn && !assigned && work.presenceState !== 'online';
  // C-Offline (design system 3, G1): an offline captain with nothing in hand sees no job cards, only Heading to, Today and
  // Go online; the jobs near them show as the count on the map chip. Accept and Offer appear once they are online.
  const idleOffline = offline && !assigned;
  const earnings = useApi<{ today: { jobs: number; net: number; earnedNet?: number } }>(active && idleOffline ? '/driver/earnings' : null);

  const availabilityOnce = useOnce();
  async function toggleAvailability() {
    if (!profile || availabilityPending) return;
    await availabilityOnce(async () => {
      setAvailabilityPending(true); setActionError('');
      try { await setCaptainOnline(!profile.captainOnline); }
      catch (e) { setActionError(err(e)); }
      finally { setAvailabilityPending(false); }
    });
  }
  // Null exactly when Accept can be pressed. The reason belongs to the selected job or the whole board.
  const acceptReason = (order: Order, fare?: number) => resolveAcceptReason(order, {
    busy, clockCurrent: clock.current, now, workKnown: work.known, offline,
    cashFull: cashFull(order, fare), blocked: blocked(order),
    allParcels: carrying.every(o => o.service === 'parcel'), pooledLoad, c, seatsReason,
  });
  // After an answer that never came, or a refusal because things moved on: the order itself says whose job it is.
  const settledOrder = (order: Order) => api<Order>(`/orders/${order.id}?capacityProtocol=1&recoveryProtocol=1`).catch(() => null);
  const uncertain = (e: unknown) => e instanceof ApiError && (!e.status || e.status >= 500);
  const isMine = (order: Order) => order.driverId === me?.user.id && ['assigned','at_pickup','in_transit'].includes(order.status);
  async function acceptJob(order: Order) {
    if (acceptReason(order) !== null) return;
    setBusy(order.id);
    setActionError('');
    const session = apiSessionRevision(), focus = focusRevision.current;
    const current = () => apiSessionRevision() === session && focusRevision.current === focus;
    try {
      const prepared = await work.prepareTracking();
      if (!current()) return;
      if (!prepared) {
        haptic.error();
        setActionError(c.locationOff);
        return;
      }
      const lease = dispatchAcceptance(order, wallClock()); // tracking permission can outlive a short offer
      if (lease === null) { setActionError(c.dispatchExpired); reload(); return; }
      const position = await acceptPosition(order.service);
      if (!current()) return;
      const chosenFee = order.service === 'shop' && order.shop && shopFeeChoice?.id === order.id
        && shopDeliveryFeeChips(order.shop.deliveryFeeAgorot).includes(shopFeeChoice.fee)
        && shopFeeChoice.fee * 100 < order.shop.deliveryFeeAgorot ? shopFeeChoice.fee : undefined;
      work.update(await api<Order>(`/jobs/${order.id}/accept`, { ...lease, ...capacityCommand(order), position, ...(chosenFee !== undefined ? { deliveryFee: chosenFee } : {}) }));
      haptic.success();
      router.push(`/order/${order.id}`);
    } catch (e) {
      if (!current()) return;
      const failure = e instanceof ApiError ? e.offerFailure : undefined;
      if (failure?.recovery === 'reconcile' || uncertain(e)) {
        const fresh = await settledOrder(order); // unreadable: keep the refusal or unknown outcome; never resend acceptance automatically
        if (!current()) return;
        if (fresh && isMine(fresh)) { work.update(fresh); router.push(`/order/${fresh.id}`); return; }
      }
      haptic.error();
      setActionError(err(e));
      await Promise.all([reload(), work.reload()]);
    } finally { setBusy(null); }
  }

  // Driver offers (SPEC-driver-offers.md): any whole price in the band around the recommendation; the customer chooses.
  async function offerJob(order: Order, price: number) {
    if (!canOfferJob({ busy, isBlocked: blocked(order), workKnown: work.known, order, offline, isCashFull: cashFull(order, price) })) return;
    setBusy(order.id);
    setActionError('');
    const session = apiSessionRevision(), focus = focusRevision.current;
    const current = () => apiSessionRevision() === session && focusRevision.current === focus;
    try {
      // An accepted offer is an assignment: location sharing must be ready, exactly as for Accept.
      const prepared = await work.prepareTracking();
      if (!current()) return;
      if (!prepared) {
        haptic.error();
        setActionError(c.locationOff);
        return;
      }
      const saved = await api<Order>(`/jobs/${order.id}/offer`, { price, ...capacityCommand(order) });
      if (!current()) return;
      haptic.success();
      setOffering(null);
      if (isMine(saved)) { work.update(saved); router.push(`/order/${saved.id}`); return; } // the customer took it before this answer
      reload();
    } catch (e) {
      const fresh = uncertain(e) ? await settledOrder(order) : null;
      if (!current()) return;
      if (fresh && isMine(fresh)) { setOffering(null); work.update(fresh); router.push(`/order/${fresh.id}`); return; }
      if (fresh?.myOffer?.price === price) { haptic.success(); setOffering(null); reload(); return; } // it arrived; only the answer was lost
      haptic.error(); setActionError(err(e)); reload();
    } finally { setBusy(null); }
  }

  async function declineJob(order: Order) {
    const lease = dispatchAcceptance(order, wallClock());
    if (busy !== null || !lease || !('offerId' in lease)) return;
    setBusy(order.id); setActionError('');
    try { await api(`/offers/${lease.offerId}/decline`, {}); haptic.success(); await reload(); }
    catch (e) { haptic.error(); setActionError(err(e)); reload(); }
    finally { setBusy(null); }
  }

  async function withdrawOfferJob(order: Order) {
    if (busy !== null) return;
    setBusy(order.id); setActionError('');
    try { await api<Order>(`/jobs/${order.id}/offer`, undefined, 'DELETE'); haptic.success(); setOffering(null); reload(); }
    catch (e) { haptic.error(); setActionError(err(e)); reload(); }
    finally { setBusy(null); }
  }

  const accept = (order: Order) => once(() => acceptJob(order));
  const offer = (order: Order, price: number) => once(() => offerJob(order, price));
  const withdrawOffer = (order: Order) => once(() => withdrawOfferJob(order));
  const decline = (order: Order) => once(() => declineJob(order));

  // Destination filter (SPEC-driver-destination.md): only jobs dropping off in that city, for 3 hours.
  const [headingBusy, setHeadingBusy] = useState(false);
  async function head(target: CityId | 'any') {
    setActionError('');
    setHeadingBusy(true);
    try { await api('/driver/heading', { city: target === 'any' ? null : target }); setPages({ scope: '', cursors: [] }); await refresh(); reload(); }
    catch (e) { haptic.error(); setActionError(err(e)); } finally { setHeadingBusy(false); }
  }

  function locate() {
    if (locateRequest.current || driverId === null || (presenceOn && !mapActive)) return;
    const request = locateRequest.current = new AbortController();
    setActionError('');
    setMapGpsFailed(false);
    pickupLocation(request.signal)
      .then(fix => {
        if (request.signal.aborted) return;
        setManualFix({ driverId, point: fix.point });
        clearTimeout(manualTimer.current);
        manualTimer.current = setTimeout(() => setManualFix(null), 45_000);
      })
      .catch(() => { if (!request.signal.aborted) { setActionError(c.driverLocateFailed); setManualOpen(true); } }) // their tap: show why, even on a sheet they closed
      .finally(() => { if (locateRequest.current === request) locateRequest.current = null; });
  }

  // Location off on the phone: Android opens its location switch; otherwise, or if that page is missing, Wind's own settings page.
  // openSettings has no failure path on iOS or Android, so there is nothing to show if it rejects.
  function openLocationSettings(deviceOff: boolean) {
    const app = () => Linking.openSettings().catch(() => undefined);
    void (deviceOff && Platform.OS === 'android' ? Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS').catch(app) : app());
  }

  async function enableTracking() {
    try {
      if (permission?.canAskAgain === false && !permission.granted) await Linking.openSettings();
      else if (!await work.prepareTracking()) setActionError(c.locationOff);
    } catch { setActionError(c.locationOff); }
  }

  const showPresence = !profile && presenceOn && !(assigned && !work.presenceError && !work.presencePending);
  const consentOpen = showPresence && consenting && work.presenceState === 'offline' && !work.presenceConsentAccepted;
  const presence = useDriverPresencePanel({
    state: work.presenceState, consentAccepted: work.presenceConsentAccepted,
    requestsOn: work.presenceState === 'online' && matching.data?.eligibleForMatching === true,
    lead: !assigned && (!jobs?.length || offline),
    pending: work.presencePending, error: work.presenceError ? err(work.presenceError) : null,
    startDisabled: !work.known || assigned, startReason: !work.known ? c.presence_reason_status : assigned ? c.presence_reason_job : undefined,
    onConsentAndEnable: () => { void work.enablePresence(); },
    onConsentOpenChange: open => {
      setConsenting(open);
      if (open) setManualOpen(true);
      scroll.current?.scrollTo({ y: 0, animated: false });
    },
    onDisable: () => { void work.disablePresence(); },
    onOpenSettings: () => { void Linking.openSettings(); },
  }, consentOpen);

  const pageKey = `${pageScope}:${cursor ?? ''}`;
  const selectedOnPage = selection?.page === pageKey ? selection : null;
  // Preserve canTake capacity for parcel/shared runs: only auto-select a compatible job while carrying an active trip.
  const takeableJobs = jobs?.filter(job => !blocked(job)) ?? [];
  // C-Online is row-first. A normal open job waits for a row tap, while a live dispatched offer
  // remains an immediate decision because its countdown is already running.
  const defaultJob = assigned ? takeableJobs[0] : jobs?.find(job => !!job.dispatch?.myOffer);
  if (active && !selectedOnPage && defaultJob) {
    setSelection({ page: pageKey, id: defaultJob.id, chosen: !assigned && !!defaultJob.dispatch?.myOffer });
  }

  if (!active) return <Screen onRefresh={refresh} footer={SUPPORT_URL ? <BoundedFooter>
    <Button title={SUPPORT_URL.startsWith('https://wa.me/') ? c.whatsappSupport : c.support}
      icon={SUPPORT_URL.startsWith('https://wa.me/') ? 'logo-whatsapp' : 'chatbubble-ellipses-outline'} onPress={() => openLink(SUPPORT_URL!)} />
  </BoundedFooter> : undefined}>
    <SignPanel style={styles.approval}>
      <Ionicons name="time-outline" size={32} color={palette.warn} style={{ alignSelf: rtl ? 'flex-end' : 'flex-start' }} />
      <Txt variant="h1" header style={{ color: colors.onSign }}>{c.pendingTitle}</Txt>
      <Txt style={{ color: colors.onSign }}>{SUPPORT_URL ? c.pendingDesc : fill(c.pendingCallBack, { phone: ltr(me?.user.phone ?? '') })}</Txt>
    </SignPanel>
    <VerifyEmailNudge />
  </Screen>;

  // A poll can remove the order someone was reading. Require a new selection before showing another decision.
  const selected = jobs?.find(job => job.id === selectedOnPage?.id && (!assigned || selectedOnPage?.chosen || !blocked(job)));
  const selectedShopChips = selected?.service === 'shop' && selected.shop ? shopDeliveryFeeChips(selected.shop.deliveryFeeAgorot) : [];
  const selectedShopFee = selected?.service === 'shop' && selected.shop
    ? (shopFeeChoice?.id === selected.id && selectedShopChips.includes(shopFeeChoice.fee) ? shopFeeChoice.fee : selected.shop.deliveryFeeAgorot / 100)
    : null;
  const earn = (order: Order) => {
    const fare = order.id === selected?.id && selectedShopFee != null ? selectedShopFee : order.price;
    return money(fare - commissionOn(fare, rate));
  };
  // C-ToPickup (G4): the cash the next stop's order collects sits under the stop's name, in the job card's words.
  const nextStop = assigned ? nextCaptainStop(carrying) : undefined;
  const nextOrder = nextStop && nextStop.stage !== 'return' ? nextStop.order : undefined;
  const nextCash = nextOrder && (nextOrder.shop
    ? fill(c.shopJobCash, { shop: isolate(nextOrder.shop.merchantName), p: money(nextOrder.shop.cashAgorot / 100) })
    : fill(nextOrder.discount > 0 ? c.collectCash : c.customerPays, { p: money(nextOrder.price - nextOrder.discount) }));
  const waiting = selected && acceptReason(selected);
  const cashCeiling = me?.settings?.orderCashCeiling;
  const counterEligible = !!selected && !selected.dispatch && selected.recommendedPrice != null;
  const counterSeats = selected && selected.service === 'ride' && selected.shared ? seatsOf(selected) : 1;
  const [lo, hi] = counterEligible ? counterOfferBounds(selected.recommendedPrice!, cashCeiling, selected.codGoodsMinor, counterSeats) : [0, 0];
  const counterBlocked = counterEligible && hi < lo;
  const priceForm = counterEligible && offering?.id === selected.id
    ? { order: selected, text: offering.text, blurred: !!offering.blurred, recommended: selected.recommendedPrice! } : null;
  const presets = priceForm && !counterBlocked ? counterPresets(priceForm.recommended, cashCeiling, priceForm.order.codGoodsMinor, counterSeats) : [];
  const offerChips = priceForm && !counterBlocked ? offerRangeChips(lo, hi, priceForm.recommended) : presets;
  const proposed = Number(priceForm?.text);
  const priceOK = !!priceForm && !counterBlocked && Number.isInteger(proposed) && proposed >= lo && proposed <= hi && priceForm.text !== '';
  const activeLabel = carrying.length > 1 ? fill(c.carryingParcels, { n: carrying.length }) : c.activeOrder;
  const openActive = () => carrying.length > 1 ? router.push('/driver/trips') : router.push(`/order/${carrying[0]!.id}`);
  const resume = assigned && <Button title={activeLabel} icon="navigate-outline" onPress={openActive} />;
  const trouble = locating ? work.diagnostics.problem : null; // turning location on again does not cure these
  const needsTracking = assigned && work.known && !located && !trouble;
  // A failed send (no answer or a non-2xx) is not "starting": say Wind cannot be reached (K18).
  const trackingLabel = located ? c.sharingLocation : trouble ? c[`location_${trouble}`] : locating && work.diagnostics.lastSendFailed ? c.offline : locating ? c.locationStarting : c.locationOff;
  // The standard build stops sharing when Wind is left, so its healthy status is the instruction itself: one line that the closed sheet has room for.
  const foregroundOnly = Platform.OS !== 'web' && !backgroundLocationEnabled();
  // Trouble on the captain's own phone is a plate that says what to do; sharing that works is one quiet line.
  const trackingStatus = trouble || !located && !locating
    ? <Banner icon={trouble === 'clock' ? 'time-outline' : 'location-outline'} tone="attention" role="alert" text={trackingLabel} />
    : <Row gap={space[2]} style={{ alignItems: 'flex-start' }}>
      <Ionicons name={located ? 'locate' : 'location-outline'} size={iconSize.md} color={located ? palette.olive : palette.warn} style={{ marginTop: 4 }} />
      <Txt variant="label" style={{ flex: 1, color: located ? palette.secondary : palette.warn }}>{located && foregroundOnly ? c.keepWindOpen : trackingLabel}</Txt>
    </Row>;
  const changeAvailability = profile?.captain?.state === 'approved' && <Button title={profile.captainOnline ? c.captainGoOffline : c.captainGoOnline}
    variant={profile.captainOnline ? 'ghost' : assigned ? 'outline' : 'primary'} loading={availabilityPending} onPress={toggleAvailability} />;
  const connect = profile ? !profile.captainOnline && !profile.papersRefusal && changeAvailability : showPresence && presence.connect;
  const disconnect = profile ? profile.captainOnline && changeAvailability : showPresence && presence.disconnect;
  const resumeFirst = assigned && !selectedOnPage?.chosen;
  const acceptTitle = selectedAcceptTitle(selected, selectedShopFee, c, money);
  const acceptButton = selected && <Button title={acceptTitle} trailing={earn(selected)} icon="checkmark-circle-outline" disabled={!!waiting}
    hint={waiting ?? undefined}
    onPress={() => accept(selected)} loading={busy === selected.id && !priceForm} variant={priceForm || needsTracking || resumeFirst ? 'outline' : 'primary'} />;
  const sendIsPrimary = !needsTracking && !consentOpen && !(connect && offline);
  const offerWaiting = selected && acceptReason(selected, priceOK ? proposed : 0);
  const shownReason = priceForm ? offerWaiting : waiting;
  const offerHint = counterBlocked ? c.err_over_cash_ceiling : offerWaiting ?? (!priceOK ? fill(c.offerRange, { lo: money(lo), hi: money(hi) }) : undefined);
  const sendOfferButton = priceForm && <Button title={fill(c.sendOffer, { p: priceOK ? money(proposed) : '' }).trim()} icon="paper-plane-outline"
    onPress={() => offer(priceForm.order, proposed)} loading={busy === selected?.id} disabled={!priceOK || busy !== null || !!offerWaiting}
    hint={offerHint}
    variant={sendIsPrimary ? 'primary' : 'outline'} />;
  // A blocked board points to the action that clears the block. An active job remains reachable during a location failure.
  const primary = consentOpen ? null
    : needsTracking ? <Button title={permission?.canAskAgain === false && !permission.granted ? c.presence_open_settings : c.locationTurnOn}
        icon="location-outline" onPress={() => { void enableTracking(); }} />
    : connect && !assigned && (offline || !selected) ? connect
    : waiting === c.dispatchExpired && !resumeFirst && !priceForm ? <Button title={c.retry} icon="refresh-outline" onPress={reload} />
    : selected && !resumeFirst && (!waiting || !assigned || priceForm) ? null : resume || disconnect;

  const select = (order: Order) => {
    setSelection({ page: pageKey, id: order.id, chosen: true });
    setOffering(null);
    setShopFeeChoice(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const changePage = (next: string[]) => {
    setPages({ scope: pageScope, cursors: next });
    setSelection(null);
    setOffering(null);
    setShopFeeChoice(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const offerClock = (order: Order, spoken = true) => order.dispatch?.myOffer && clock.current && <OfferClock key={order.dispatch.myOffer.offerId} focused={focused} spoken={spoken}
    total={offerWindowSeconds(order.dispatch.myOffer)}
    seconds={secondsUntil(order.dispatch.myOffer.expiresAt, now, order.journey)} />;
  // Active-trip captains lead with their current stop and primary action over the map instead of auto-expanding blocked offers;
  // idle captains still open immediately on dispatched/available offers, and compatible parcel/shared offers stay 1-tap reachable.
  const open = consentOpen || (manualOpen ?? (!assigned && !idleOffline && (canBrowse && !jobs && !showPresence || !!jobs?.length)
    || cursors.length > 0 || pagingUnavailable || !!error || !!work.error || !!actionError));
  // Offline and idle, the sheet lists no jobs (C-Offline), so there is nothing for a Jobs button to open.
  const footer = primary || (!open && selected && !idleOffline && <Button title={c.jobs} onPress={() => setManualOpen(true)} />);
  const headingRow = <PlateRow style={styles.opens}>
    <CaptainDisclosure icon="trail-sign-outline" label={c.headingTo} value={me?.user.heading ? city(me.user.heading.city)[language] : c.headingAny}
      expanded={headingOpen} onPress={() => { setHeadingOpen(value => !value); setManualOpen(true); }} />
    {headingOpen && <FilterChips label={c.headingTo} items={[{ key: 'any' as const, label: c.headingAny }, ...cities.map(x => ({ key: x.id, label: x[language] }))]}
      value={me?.user.heading?.city ?? 'any'} disabled={headingBusy} onChange={key => { void head(key); }} />}
    {me?.user.heading && <Txt variant="caption" style={{ paddingBottom: space[2] }}>{fill(c.headingUntil, { city: city(me.user.heading.city)[language], t: time(me.user.heading.until) })}</Txt>}
  </PlateRow>;
  // Working or not is read from across the car: the sign is lit while Wind sends jobs, and a plain plate when it does not.
  const availabilityLeads = !assigned && (!selected || idleOffline);

  return <View style={{ flex: 1, backgroundColor: palette.paper }}>
    {focused && <DriverMap key={driverId} active={mapActive} preview={preview} top={topBar || 60} bottom={peek} label={c.jobs} onHere={setHere} onLocationError={setMapGpsFailed} />}
    <SafeAreaView edges={['top']} pointerEvents="box-none" style={[styles.top, side && (rtl ? { left: SIDE_SHEET, right: 0 } : { right: SIDE_SHEET })]} onLayout={e => { const h = Math.ceil(e.nativeEvent.layout.height); setTopBar(prev => prev === h ? prev : h); }}>
      <View style={{ flexDirection: rtl ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: space[2],
        // Beside "Road status" the captain's own state shrank to its dot at large text: the second chip goes under it instead.
        ...(textScale > 1.35 && { flexWrap: 'wrap' as const }) }} pointerEvents="box-none">
        {profile ? <ProfileChip initial={firstName.toUpperCase()} name={isolate(firstName)} dot={profileUpdates > 0} onPress={openProfiles}
          state={<Row gap={space[1]} style={{ flexShrink: 1 }}>
            {receiving
              ? <Pulse color={stateLook.live.mark} size={space[2]} />
              : <View style={{ width: space[2], height: space[2], borderRadius: radius.pill, backgroundColor: stateLook.wait.mark }} />}
            <Txt variant="caption" clamp={1} style={{ flexShrink: 1 }}>{receiving ? c.captainOnline : c.captainOffline}</Txt>
          </Row>}
          label={`${firstName ? `${firstName}. ` : ''}${receiving ? c.captainOnline : c.captainOffline}. ${profilesLabel(c, profileUpdates)}`} />
           : <MapChip label={idleOffline ? c.jobs : jobs?.length ? `${c.jobs} (${jobs.length})` : c.jobs} />}
        <View style={{ flexDirection: rtl ? 'row-reverse' : 'row', alignItems: 'center', gap: space[2] }}>
          <MapChip icon="trail-sign-outline" label={c.roads} onPress={() => router.push('/roads')} />
          {!profile && <ProfileButton />}
        </View>
      </View>
    </SafeAreaView>
    {!(open && !side) && <MapControls bottom={side ? 0 : peek} sideInset={side ? SIDE_SHEET : 0}>
      {!presenceOn && !mapActive && !preview && <IconButton icon="locate" label={c.useLocation} onPress={locate} />}
    </MapControls>}

    <MapSheet open={open} onOpenChange={value => {
      if (!value && consentOpen) setConsenting(false);
      setManualOpen(value);
    }} onPeek={setPeek} topClearance={topBar} safeBottom={false}
      expandedRatio={selected && !idleOffline && !consentOpen ? sheet.full : 0.78}
      scrollHeader scrollRef={scroll} onRefresh={async () => { await Promise.all([reload(), work.reload()]); }}
      footer={footer && <BoundedFooter>
        {!open && selected && offerClock(selected)}
        {footer}
      </BoundedFooter>}
      header={<View style={styles.summary}>
        {consentOpen ? <Txt variant="h1" header>{c.presence_consent_title}</Txt> : <>
          {assigned ? <CaptainNextStop orders={carrying} /> : selected && !open && !idleOffline ? <SignPanel style={styles.earnSign}>
            <Txt variant="label" style={{ color: colors.onSignSoft }}>{c.earnLabel}</Txt>
            <Txt variant="display" header style={[styles.earnFigure, { color: colors.onSign }]}>{earn(selected)}</Txt>
            <Txt variant="label" style={{ color: colors.onSign }}>{tripTitle(selected, language, rtl)}</Txt>
          </SignPanel> : !showPresence && !profile && jobs?.length === 0 && !pagingUnavailable && cursors.length === 0 && <Txt variant="h1" header>{c.noJobs}</Txt>}
          {nextCash && <Row gap={space[2]} style={styles.fact}>
            <Ionicons name="cash-outline" size={iconSize.md} color={palette.olive} style={{ marginTop: 4 }} />
            <Txt variant="title" style={{ flex: 1 }}>{nextCash}</Txt>
          </Row>}
          {assigned && !open && primary !== resume && <Plate style={styles.plate}><View testID="captain-active-order" style={styles.linkRow}>
            <ListRow icon="navigate-outline" label={activeLabel} onPress={openActive} />
          </View></Plate>}
          {assigned && !open && takeableJobs.length > 0 && <Plate style={styles.plate}><View testID="captain-open-offers" style={styles.linkRow}>
            <ListRow icon="flash-outline" label={`${c.jobs} (${takeableJobs.length})`} onPress={() => setManualOpen(true)} />
          </View></Plate>}
          {!!profile?.papersRefusal && <Banner icon="document-text-outline" tone="problem" role="alert" text={err(profile.papersRefusal)} action={c.support} onAction={() => router.push('/support')} />}
          {!here && !assigned && mapGpsFailed && !actionError && <Banner icon="location-outline" text={c.locationOff} tone="attention" action={c.useLocation} onAction={locate} />}
          {cashRemainingCents !== undefined && cashRemainingCents <= 0
            ? <Banner icon="alert-circle-outline" tone="attention" role="alert" text={c.cashCapFull} action={c.earnings} onAction={() => router.push('/driver/earnings')} />
            : cashCapMeter?.warn
              ? <Banner icon="cash-outline" tone="attention" text={c.cashCapNear} action={c.earnings} onAction={() => router.push('/driver/earnings')} />
              : null}
          <ErrorText>{actionError || ((error || work.error || cash.error) && err(error || work.error || cash.error))}</ErrorText>
          {assigned && work.known && (located || locating || (permission?.canAskAgain === false && !permission.granted)) && <View accessibilityLiveRegion="polite">
            {located ? <Press accessibilityLabel={foregroundOnly ? `${trackingLabel}. ${c.keepWindOpen}` : trackingLabel} style={styles.statusAction} onPress={() => { void enableTracking(); }}>{trackingStatus}</Press> : trackingStatus}
            {located && work.backgroundGranted === false && <View style={{ gap: 4 }}>
              <Txt variant="caption">{c.backgroundTrackingWarn}</Txt>
              <Button title={c.presence_open_settings} variant="ghost" size="sm" icon="settings-outline"
                onPress={() => openLocationSettings(false)} />
            </View>}
          </View>}
          {profile ? <View accessibilityLiveRegion="polite" style={{ gap: space[2] }}>
            {availabilityLeads
              ? <AvailabilitySign on={receiving} title={receiving ? c.captainOnline : c.captainOffline}
                detail={!selected && receiving && jobs?.length === 0 ? c.noJobsDesc : undefined} />
              : <Row gap={space[2]}>
                <View style={[styles.dot, { backgroundColor: receiving ? stateLook.live.mark : stateLook.wait.mark }]} />
                <Txt variant="label" style={{ flex: 1 }}>{receiving ? c.captainOnline : c.captainOffline}</Txt>
              </Row>}
            {!profile.captainOnline && profile.captainOfflineReason && <Txt variant="caption" style={styles.offlineNotice}>
              {profile.captainOfflineReason === 'idle' ? c.captainIdleNotice
                : profile.captainOfflineReason === 'ride_due' ? c.captainRideNotice : c.captainLaunchOfflineNotice}
            </Txt>}
            {profile.captain?.state !== 'approved' && <Txt variant="caption">{c.captainFinishWork}</Txt>}
          </View> : showPresence && presence.status}
          {!idleOffline && <>
            {here && !assigned && !selected && <Txt variant="caption">{c.nearbyVisible}</Txt>}
            {profile?.captainOnline && !assigned && !selected && <CaptainOnlineGuide />}
          </>}
          {/* C-Offline (G1): Heading to and Today sit in the peek, above the docked Go online. */}
          {idleOffline && <Plate style={styles.plate}>
            {headingRow}
            <PlateRow style={styles.opens}><View testID="captain-today">
              <CaptainDisclosure icon="wallet-outline" label={c.today} onPress={() => router.push('/driver/earnings')}
                value={earnings.data ? `${money(earnings.data.today.earnedNet ?? earnings.data.today.net)} · ${fill(c.tripsCount, { n: earnings.data.today.jobs })}` : undefined} />
            </View></PlateRow>
          </Plate>}
        </>}
      </View>}>

      {consentOpen ? presence.disclosure : <>
        <VerifyEmailNudge />
        {assigned && open && primary !== resume && <Plate>
          <View style={styles.linkRow}><ListRow icon="navigate-outline" label={activeLabel} onPress={openActive} /></View>
        </Plate>}
        {connect && primary !== connect && <View style={styles.section}>{connect}</View>}
                {idleOffline ? <View style={styles.section}><EmptyScene art="car" /></View> : selected ? <View testID={`captain-job-decision-${selected.id}`} style={styles.decision}>
          {/* What it pays leads; the sign is taken while a trip is running, so there it stays plain. */}
          <View style={[styles.earnSign, assigned ? styles.earnPlain : { backgroundColor: colors.sign }]}>
            <Row gap={space[3]} style={{ flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 0 }}>
              <Txt variant="label" style={{ color: assigned ? palette.secondary : colors.onSignSoft }}>{c.earnLabel}</Txt>
              <Txt variant="label" style={{ flexShrink: 1, color: assigned ? palette.ink : colors.onSign }}>
                {selected.service === 'ride'
                  ? fill(seatsOf(selected) === 1 ? c.jobRideSeatTag : c.jobRideSeatsTag, { n: seatsOf(selected) })
                  : selected.service === 'parcel' && selected.option in c
                    ? `${c[selected.service]} · ${c[selected.option as 'small']}${parcelPieceCountText(c.parcelPiecesValue, selected.pieceCount) ? ` · ${parcelPieceCountText(c.parcelPiecesValue, selected.pieceCount)}` : ''}`
                    : c[selected.service]}
              </Txt>
            </Row>
            <Txt variant={assigned ? 'h1' : 'display'} style={[styles.earnFigure, assigned && styles.earnFigurePlain, { color: assigned ? palette.ink : colors.onSign }]}>{earn(selected)}</Txt>
            <Txt variant="label" style={[styles.distance, { color: assigned ? palette.secondary : colors.onSignSoft }]}>
              {selected.pickupKm != null ? `${fill(c.pickupFromYou, { km: selected.pickupKm })} · ` : ''}
              {selected.pickupCity === selected.dropoffCity && selected.routeKm == null ? c.sameCity
                : `${selected.routeKm ?? `≈ ${distanceKm(city(selected.pickupCity), city(selected.dropoffCity))}`} ${c.km}`}
            </Txt>
          </View>
          {selected.service === 'ride' && selected.shared && <CaptainSharedJobCard order={selected} carrying={carrying} vehicle={vehicle} commissionRate={rate} />}
          {selected.service === 'shop' && selected.shop && selectedShopFee != null && <CaptainShopFeePanel order={selected} chosenFee={selectedShopFee} commissionRate={rate}
            disabled={busy !== null || blocked(selected) || !work.known || offline}
            onChooseFee={fee => setShopFeeChoice({ id: selected.id, fee })} />}
          <Plate style={styles.plate}>
            <PlateRow pad>
              <RouteLine from={selected.pickupArea || city(selected.pickupCity)[language]} to={selected.dropoffArea || city(selected.dropoffCity)[language]}
                fromNote={selected.pickupNote || undefined} toNote={selected.dropoffNote || (selected.service === 'parcel' ? c.jobParcelReceiverCode : undefined)} ride={selected.service === 'ride'} />
            </PlateRow>
            {selected.scheduledFor && <FactRow icon="calendar-outline" strong>{fill(c.pickupAt, { t: time(selected.scheduledFor) })}</FactRow>}
            <FactRow icon="cash-outline" strong>{selected.shop
              ? fill(c.shopJobCash, { shop: isolate(selected.shop.merchantName), p: money(selected.shop.cashAgorot / 100) })
              : fill(selected.discount > 0 ? c.collectCash : c.customerPays, { p: money(selected.price - selected.discount) })}</FactRow>
            <FactRow icon="wallet-outline">{c.noChangeDriver}</FactRow>
            {selected.service === 'ride' && <FactRow icon={selected.shared ? 'people-outline' : 'person-outline'}>{fill(selected.shared ? c.jobSharedSeats : c.jobPrivateRide, { n: selected.option })}</FactRow>}
          </Plate>
          <FreightDetails order={selected} />
          {selected.myOffer && <Txt variant="label">{fill(c.yourOffer, { p: money(selected.myOffer.price) })}</Txt>}
          {open && offerClock(selected)}
          {shownReason && !(shownReason === c.dispatchExpired && selected.dispatch?.myOffer && clock.current) && <Reason>{shownReason}</Reason>}
          {/* One decision at a time: while a price is being written, Accept at the fare waits behind Cancel. */}
          {priceForm ? <>
            <View style={styles.section}>
              <Txt variant="caption">{fill(c.recommendedIs, { p: money(priceForm.recommended) })}</Txt>
              {counterBlocked ? <Reason>{c.err_over_cash_ceiling}</Reason> : <>
                {offerChips.length > 0 && <FilterChips label={c.offerPrice} value={priceForm.text} disabled={busy !== null}
                  items={offerChips.map(n => ({ key: String(n), label: money(n) }))}
                  onChange={key => setOffering({ id: priceForm.order.id, text: key, blurred: false })} />}
                <Field label={`${c.offerPrice} (${market.currency.symbol[language]})`} keyboardType="number-pad" value={priceForm.text} maxLength={4} disabled={busy !== null}
                  onChangeText={text => setOffering({ id: priceForm.order.id, text: latinDigits(text).replace(/\D/g, ''), blurred: false })}
                  onBlur={() => setOffering(cur => cur ? { ...cur, blurred: true } : cur)}
                  error={priceForm.text && !priceOK && (priceForm.blurred || priceForm.text.length >= String(hi).length) ? fill(c.offerRange, { lo: money(lo), hi: money(hi) }) : undefined} />
                <CaptainOfferBreakdown order={priceForm.order} proposed={proposed} priceOK={priceOK}
                  commissionRate={rate} busy={busy !== null}
                  onWithdraw={priceForm.order.myOffer ? () => withdrawOffer(priceForm.order) : undefined} />
                {sendOfferButton}
              </>}
              <Button title={c.cancel} variant="ghost" disabled={busy !== null} onPress={() => setOffering(null)} />
            </View>
          </> : <>
            <Row gap={space[2]} style={styles.jobActions}>
              <View style={styles.acceptWrap}>{acceptButton}</View>
              {!selected.dispatch && selected.recommendedPrice != null && !(assigned && blocked(selected)) && <View style={styles.offerWrap}>
                <Button title={c.offerPrice} variant="outline"
                  disabled={busy !== null || blocked(selected) || !work.known || offline || counterBlocked}
                  hint={counterBlocked ? c.err_over_cash_ceiling : undefined}
                  onPress={() => setOffering({ id: selected.id, text: String(Math.max(lo, Math.min(selected.myOffer?.price ?? selected.recommendedPrice!, hi))) })} />
              </View>}
            </Row>
            {!selected.dispatch && selected.recommendedPrice != null && !(assigned && blocked(selected)) && counterBlocked && <Reason>{c.err_over_cash_ceiling}</Reason>}
          </>}
          {(!!selected.detail || !!selected.customerStats) && <Plate style={styles.plate}><PlateRow style={styles.opens}>
            <CaptainDisclosure icon="information-circle-outline" label={c.details} expanded={detailsFor === selected.id} onPress={() => setDetailsFor(detailsFor === selected.id ? null : selected.id)} />
            {detailsFor === selected.id && <>
              {!!selected.detail && <Txt>{isolate(selected.detail)}</Txt>}
              {selected.customerStats && <StarText style={{ color: palette.secondary }}>{selected.customerStats.trips ? [selected.customerStats.rating != null && fill(c.customerStars, { r: selected.customerStats.rating }),
                fill(c.tripsCount, { n: selected.customerStats.trips })].filter(Boolean).join(' · ') : c.newCustomer}</StarText>}
            </>}
          </PlateRow></Plate>}
          {selected.dispatch?.myOffer && <Button title={c.dispatchDecline} variant="ghost" disabled={busy !== null || !clock.current || dispatchAcceptance(selected, now) === null}
            onPress={() => decline(selected)} />}
          {/* Only once the offer has ended: leaving for Profile mid-offer stopped this screen's clock and let the offer lapse unseen. */}
          {selected.dispatch?.myOffer && clock.current && dispatchAcceptance(selected, now) === null
            && <Button title={c.dispatchOfferSettings} variant="ghost" onPress={() => router.push('/profile')} />}
        </View> : !!jobs?.length || profile && offline ? null : pagingUnavailable ? <View style={styles.section}>
          <Txt variant="h2" header>{c.jobsPagingTitle}</Txt><Txt>{c.jobsPagingUnavailable}</Txt>
        </View> : !jobs ? (error ? <Loading failed onRetry={reload} /> : <SkeletonList rows={3} />) : <View style={styles.section}><EmptyScene art="car" />
          {(cursors.length > 0 || assigned || !!profile || showPresence) && <Txt variant="h2" header>{cursors.length ? c.jobsNoMore : c.noJobs}</Txt>}
          <Txt>{cursors.length ? c.jobsNoMoreDesc : c.noJobsDesc}</Txt>
        </View>}

        {!idleOffline && !!jobs?.length && jobs.length > (selected ? 1 : 0) && <Txt variant="h2" header style={styles.jobsCount}>{fill(c.jobsNearCount, { n: jobs.length })}</Txt>}
        {!idleOffline && jobs?.filter(order => order.id !== selected?.id).map(order => <Plate key={order.id}><View testID={`captain-job-choice-${order.id}`} style={styles.offer}>
          <Press onPress={() => select(order)} accessibilityLabel={`${c[order.service]}, ${tripTitle(order, language, rtl)}, ${c.earnLabel} ${earn(order)}`} style={styles.offerRow}>
            <Row gap={space[3]} style={{ flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <Row gap={space[3]} style={{ flex: 1, minWidth: Math.min(150 * textScale, 230), alignItems: 'stretch' }}>
                <View style={styles.offerRail}><StopMark size={14} /><View style={styles.offerSpine} /><StopMark end size={16} /></View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  {tripEnds(order, language).map((place, i) => <Txt key={i} variant="title" numberOfLines={2}>{place}</Txt>)}
                </View>
              </Row>
              <View style={{ flexShrink: 0, alignItems: rtl ? 'flex-start' : 'flex-end' }}>
                <Txt variant="h1" style={styles.offerEarn}>{earn(order)}</Txt>
                <Txt variant="caption">{c.earnLabel}</Txt>
              </View>
            </Row>
            <Txt variant="caption" style={{ marginTop: space[1] }}>{[c[order.service], order.pickupKm != null && fill(c.pickupFromYou, { km: order.pickupKm }), order.scheduledFor && fill(c.pickupAt, { t: time(order.scheduledFor) })].filter(Boolean).join(' · ')}</Txt>
          </Press>
          {offerClock(order, false)}
        </View></Plate>)}
        {!idleOffline && pagingUnavailable && !!jobs?.length && <Txt variant="caption" style={styles.section}>{c.jobsPagingUnavailable}</Txt>}
        {!idleOffline && cursors.length > 0 && <Button title={c.jobsPreviousPage} variant="ghost" onPress={() => changePage(cursors.slice(0, -1))} />}
        {!idleOffline && page?.nextCursor && !badCursor && <Button title={c.jobsNextPage} variant="ghost" onPress={() => changePage([...cursors, page.nextCursor!])} />}
        {/* What the captain sets once and leaves: under the offers, which are what the sheet is for. */}
        <Plate style={styles.options}>
          {!idleOffline && headingRow}
          {(Platform.OS === 'web' || backgroundLocationEnabled()) && <PlateRow style={styles.opens}><BackgroundLocationAction onRequest={() => work.requestBackgroundTracking()}
            onOpenSettings={openLocationSettings} /></PlateRow>}
          {assigned && work.known && <PlateRow style={styles.opens}>
            <DriverSupportCard diagnostics={work.diagnostics} open={supportOpen} onToggle={() => setSupportOpen(value => !value)} />
          </PlateRow>}
        </Plate>
        {primary !== disconnect && disconnect}
      </>}
    </MapSheet>
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: space[3], paddingVertical: space[2], zIndex: layers.topBar },
  approval: { gap: space[2], marginVertical: space[5] },
  summary: { paddingBottom: space[3], gap: space[2] },
  // The collapsed sheet reserves the footer after measuring its header. Keep the offline reason above the docked
  // location/availability action on tall tablets where the two are otherwise close to the same baseline.
  offlineNotice: { marginBottom: space[6] },
  statusAction: { minHeight: sizes.touchMin, justifyContent: 'center' },
  section: { paddingVertical: space[3], gap: space[2] },
  plate: { marginBottom: 0 },
  linkRow: { backgroundColor: palette.card, paddingHorizontal: space[4] },
  opens: { paddingHorizontal: space[4] },
  dot: { width: 10, height: 10, borderRadius: 5 },
  earnSign: { borderRadius: radius.xl, paddingHorizontal: space[4], paddingVertical: space[3], gap: 0 },
  earnPlain: { backgroundColor: palette.card },
  earnFigure: { fontSize: 36, lineHeight: 62, fontVariant: ['tabular-nums'] },
  earnFigurePlain: { fontSize: 24, lineHeight: 41 },
  decision: { gap: space[3], marginBottom: space[4] },
  distance: { fontVariant: ['tabular-nums'] },
  jobsCount: { marginTop: space[3], marginBottom: space[2] },
  jobActions: { flexWrap: 'wrap', alignItems: 'stretch' },
  acceptWrap: { flex: 1, minWidth: 160 },
  offerWrap: { minWidth: 120, flexShrink: 0 },
  fact: { alignItems: 'flex-start' },
  offer: { backgroundColor: palette.card, paddingHorizontal: space[4], paddingBottom: space[1] },
  offerRow: { minHeight: sizes.touchMin, paddingVertical: space[3], justifyContent: 'center' },
  offerRail: { width: 16, alignItems: 'center', paddingVertical: 7 },
  offerSpine: { flex: 1, width: 3, backgroundColor: palette.forest },
  offerEarn: { fontVariant: ['tabular-nums'] },
  options: { marginTop: space[3] },
}));
