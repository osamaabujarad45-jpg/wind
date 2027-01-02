// Live map and order details for the customer, assigned captain and support.
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ActivityIndicator, BackHandler, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { useReducedMotion, ZoomIn } from '../../motion';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { api, API_URL, ApiError, apiSessionCredential, apiSessionRevision, useApi, useLiveFix } from '../../api';
import { canOrderAgain, canSendAnother, newRequestId, scheduleSlots } from '../../booking';
import { accountOutboxStore, delivered, outboxKey, sendText, without, type Unsent } from '../../chat-outbox';
import { lastTheirs, newFromThem, readUpTo } from '../../chat-unread';
import { localAlert, useChange, useNewIds } from '../../local-alert';
import { storage } from '../../storage';
import { loadMessagesOnly, saveMessagesOnly } from '../../messages-only';
import { AdminAssign } from '../../admin-assign';
import { acceptPosition, useDriverWork } from '../../driver-work';
import { UnpaidFareCard } from '../../unpaid-fare-card';
import { activeStatuses, isOpen, bookedAhead, pickupPayCents, canTake, city, captainShareOf, crowKm, isServiceCity, serviceCities, withinCityRange, withinPickupCorrection, doorCashMaxCents, exceptionNextAction, exceptionReasons, isolate, parcelPieceCountText, pickupRefusal, pickupRefusalDetails, shopExceptionReasons, suggestedNextAction, finishedStatuses, minorFromText, ltr, orderCode, roadAlerts, safetyKinds, statusFlow, typedNumber, varianceAllowed, varianceReasons, type ExceptionReason, type Order, type PickupRefusalDetail, type Point, type Road, type SafetyKind, type VarianceReason, type CityId, aloud } from '../../model';
import { isLiveWatchableStatus, orderLiveStateTag, orderWindows } from '../../order-live-state';
import { serverOffset } from '../../api-clock';
import { shareableCode, shareMessage, sendToRecipient } from '../../share-message';
import { cachedPostcode, PostcodeLine } from '../../postcode-line';
import { SealToggles, sealsBody, sealsReady, ShopAdminPanel, ShopCustomerPanel, ShopHandover } from '../../shop-ui';
import { CustomerOffersPanel, ReassignedHigherOfferCard, sortOffersByCash } from '../../offer-pricing-views';
import { OrderEnded } from '../../order-ended';
import { CaptainCollectCard, CaptainDigitalPaymentCard, CaptainTripCodePanel, SenderPickupCodeCard } from '../../cash-code-views';
import { doorCashStep, doorMoment, isCashOrder, railStatusLine } from '../../receipt-payment';
import { CancelOrderCard, formatMmSs, NoShowDecisionCard, ProblemSheetCard, TripCallModal } from '../../flow-views';
import { EtaLine, etaShort, RouteLine, SlotPicker, statusText, tripTitle, comma, useFormat } from '../../parts';
import { codeInput } from '../../phone/flow';
import { locationState, newerFix } from '../../location-state';
import PinSheet from '../../pin-sheet';
import { DestinationChangeCard, type DestinationChangeDraft } from '../../destination-change';
import { CaptainCard, DrivingTools, FactRow, Plate, PlateRow } from '../../order-plates';
import { FreightDetails } from '../../freight-details';
import { arrivalDistanceKm, capacityCommand, dispatchAcceptance, parcelPickupFarKm, RIDE_ARRIVAL_RADIUS_METERS, rideStep, searchUnanswered, secondsUntil } from '../../ride-flow';
import { arrivingNow, kmLabel } from '../../map-math';
import { advanceRequest, type AdvanceRequest } from '../../driver-command';
import { recoverDriverAction } from '../../driver-recovery';
import { orderRecoveryBanner } from '../../order-recovery-banner';
import { useDriverRecovery } from '../../use-driver-recovery';
import { useSecondTick } from '../../use-second-tick';
import { effectiveRuntime } from '../../runtime-config';
import { MapSheet, SIDE_SHEET, useSideSheet } from '../../map-sheet';
import { offerFitsPeek, openForDecision } from '../../map-sheet-geometry';
import { maneuverDistance, maneuverIcon, maneuverText, nextManeuver } from '../../nav-steps';
import RouteMap from '../../route-map';
import { mapHostActive } from '../../map-host-state';
import { RouteCheckpoints, useRoad } from '../../road';
import { CustodyChain } from '../../custody';
import { OfficePanel } from '../../office-ui';
import { registerNativePush } from '../../native-push';
import { useSession, type Me } from '../../session';
import { announce, useAnnouncement } from '../../announcements';
import { orderDetailPath, sendSafetyReport, useOrderAnnouncements } from '../../order-announcements';
import {
  Appear, Avatar, Badge, BoundedFooter, Button, Card, Check, CodeField, confirm, ErrorText, Field, FilterChips, fill, haptic, Header, headingFont, IconButton, iconSize, ListRow, Loading, maxScale, Press, Radar, Rail, Row, Screen, Txt, useCopy, useViewportHeight,
} from '../../ui';
import { DoneArt } from '../../art-scene';
import { face, layers, motion, radius, sheet, sizes, space } from '../../theme';
import { wrapAbove } from '../../text-scale';
import { useOnce } from '../../use-once';
import { useTextScale } from '../../use-text-scale';
import { themedStyles, useTheme } from '../../theme-context';
import { Banner, CodeCells, ControlStrip, JourneyRail, Note, PersonRow, SignPanel, SkeletonCard, SkeletonList, StopMark } from '../../wind-kit';

const DONE = ZoomIn.duration(motion.appear.ms);

// Exact pins open turn-by-turn directions; without one, a search for the landmark is the best we can do.
function openMaps(point: Point | null, place: string, landmark: string, region: string): Promise<boolean> {
  const attempt = (url: string) => Linking.openURL(url).then(() => true, () => false);
  if (point) {
    const at = `${point.latitude},${point.longitude}`;
    const directions = `https://www.google.com/maps/dir/?api=1&destination=${at}&travelmode=driving&dir_action=navigate`;
    if (Platform.OS === 'android') return attempt(`google.navigation:q=${at}`).then(ok => ok || attempt(`geo:${at}?q=${at}`)).then(ok => ok || attempt(directions));
    return attempt(Platform.select({ ios: `maps:?daddr=${at}&dirflg=d`, default: directions }));
  }
  const q = encodeURIComponent(`${landmark}, ${place}, ${region}`);
  return attempt(Platform.select({ ios: `maps:0,0?q=${q}`, android: `geo:0,0?q=${q}`, default: `https://www.google.com/maps/search/?api=1&query=${q}` }));
}

/** Read inside the accept handler, never during render (React Compiler's purity rule cannot tell the two apart here). */
const tapTime = () => Date.now();
/** The A11 reasons that fit this amount, in the owner's order. */
const allowedReasons = (collected: number, due: number) => varianceReasons.filter(reason => varianceAllowed(collected, due, reason));

const emptyDestinationDraft = (order: Pick<Order, 'id' | 'dropoffCity'> | null | undefined): DestinationChangeDraft => ({
  orderId: order?.id ?? null,
  editing: false,
  selected: (order && isServiceCity(order.dropoffCity) ? order.dropoffCity : serviceCities[0]!.id) as CityId,
  note: '', point: null, preview: null, pin: false, busy: '', error: '',
});

export default function OrderScreen() {
  const { me } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  return <OrderDetail key={`${me?.user.id}:${me?.user.role}:${me?.accountProfile?.revision ?? ''}:${id ?? ''}`} me={me} />;
}

function liveOrderPath(id: string, order?: Order) {
  if (!order || !isLiveWatchableStatus(order.status)) return null;
  const path = `/orders/${id}/live?privacy=1`;
  if (!order.driverId || !tracksAssignment(order)) return path;
  const epoch = order.assignmentEpoch == null ? '' : `&assignment=${order.assignmentEpoch}`;
  return `${path}&driver=${order.driverId}${epoch}`;
}

function tracksAssignment(order: Order) {
  return !order.driverTrackingEnded && activeStatuses.includes(order.status);
}

function trackingKey(order?: Order) {
  if (!order || !tracksAssignment(order)) return null;
  return `${order.id}:${order.driverId}:${order.assignmentEpoch ?? order.assignedAt ?? ''}`;
}

// A stale fix is useful only for this assignment. Even an A→B→A reassignment starts with an empty map.
function useAssignmentFix(order: Order | undefined, pushed: Order['driverLocation'] | undefined) {
  const assignment = trackingKey(order);
  const fresh = pushed === undefined ? order?.driverLocation : newerFix(pushed, order?.driverLocation);
  const [kept, setKept] = useState<{ assignment: string | null; fix: Order['driverLocation'] }>({ assignment: null, fix: null });
  const fix = fresh ?? (kept.assignment === assignment ? kept.fix : null);
  const visible = assignment ? fix : null;
  if (kept.assignment !== assignment || kept.fix !== visible) setKept({ assignment, fix: visible });
  return visible;
}

function useMatchedOrder(id: string, captain: boolean) {
  const { data: polled, error, reload, setData, invalidateOrder } = useApi<Order>(orderDetailPath(id), effectiveRuntime().values.orderRefreshMs);
  const pushed = useLiveFix<NonNullable<Order['driverLocation']>>(liveOrderPath(id, polled), polled ? orderLiveStateTag(polled) : undefined);
  const revoked = pushed.matchEnded || (pushed.driverChanged && captain);
  const shown = useAssignmentFix(revoked || pushed.driverChanged ? undefined : polled, pushed.value);
  const order = useMemo(() => {
    if (revoked || !polled) return undefined;
    if (pushed.driverChanged) return { ...polled, driverName: undefined, driverPhone: undefined, driverLocation: null };
    return { ...polled, driverLocation: shown };
  }, [polled, shown, pushed.driverChanged, revoked]);
  const needsRefresh = revoked || pushed.driverChanged || pushed.orderChangeSeq > 0;
  useEffect(() => {
    if (revoked) invalidateOrder();
    if (needsRefresh) void reload();
  }, [pushed.orderChangeSeq, needsRefresh, revoked, invalidateOrder, reload]);
  return { order, pushed, error, reload, setData };
}

function useOrderContactDrafts(order: Order | null | undefined) {
  const [callTarget, setCallTarget] = useState<{ id: string; name: string; phone: string } | null>(null);
  const [recipientOpen, setRecipientOpen] = useState(false); // sender fixing recipient name/phone mid-delivery (Shiply pattern)
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const closedOrder = order && isOpen(order) ? null : order ?? undefined;
  const [previousClosedOrder, setPreviousClosedOrder] = useState(closedOrder);
  if (previousClosedOrder !== closedOrder) {
    setPreviousClosedOrder(closedOrder);
    setCallTarget(null);
    setRecipientOpen(false);
    setRecipientName('');
    setRecipientPhone('');
  }
  return { callTarget, setCallTarget, recipientOpen, setRecipientOpen, recipientName, setRecipientName, recipientPhone, setRecipientPhone };
}

function OrderDetail({ me }: { me: Me | null }) {
  const { palette, colors, stateLook } = useTheme();
  const textScale = useTextScale(), largeText = textScale > wrapAbove;
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const work = useDriverWork();
  const { c, language, money, err, rtl, openLink } = useCopy();
  // A reason this build has no words for (a newer build's, or support's own holds) shows the title alone, never "undefined".
  const reasonLine = (title: string, key: string) => {
    const label = (c as Record<string, string | undefined>)[key];
    return label ? `${title}: ${label}` : title;
  };
  const { time } = useFormat();
  const { order, pushed, error, reload, setData } = useMatchedOrder(id, me?.user.role === 'driver');
  // Destination editing appears in the order details and above the chat composer. Keep the draft in this stable
  // order screen so moving the card between those parents cannot discard a landmark, pin or quoted preview.
  const [destinationDraft, setDestinationDraft] = useState<DestinationChangeDraft>(() => emptyDestinationDraft(order));
  const destinationOrderId = order?.id;
  const destinationDropoffCity = order?.dropoffCity;
  const destinationSeed = useMemo(
    () => (destinationOrderId === undefined ? null : { id: destinationOrderId, dropoffCity: destinationDropoffCity! }),
    [destinationOrderId, destinationDropoffCity],
  );
  const visibleDestinationDraft = destinationDraft.orderId === (destinationOrderId ?? null) ? destinationDraft : emptyDestinationDraft(destinationSeed);
  const updateDestinationDraft = useCallback<Dispatch<SetStateAction<DestinationChangeDraft>>>(update => {
    setDestinationDraft(previous => {
      const base = destinationSeed && previous.orderId !== destinationSeed.id ? emptyDestinationDraft(destinationSeed) : previous;
      const next = typeof update === 'function' ? update(base) : update;
      return destinationSeed ? { ...next, orderId: destinationSeed.id } : next;
    });
  }, [destinationSeed]);
  // The server's attempt ceiling wins over the reason's suggestion (SHIP-08, Sol R2-M6): one recommendation, one primary action.
  const suggested = order?.reattemptAllowed === false ? 'return' : suggestedNextAction(order ? order.exceptionReason : null);
  useOrderAnnouncements(order, me?.user, c);
  const [busy, setBusy] = useState<string | null>(null);
  const acting = useRef(false); // two taps before a re-render both saw busy === null; accept, cancel and arrive carry no request id
  const focusRevision = useRef(0);
  useFocusEffect(useCallback(() => { focusRevision.current++; return () => { focusRevision.current++; }; }, []));
  // Only a customer Cancel with an uncertain reply is resolved by a later order snapshot.
  const [actionFailure, setActionError] = useState<string | {
    cancelId: number; customerId: number; service: Order['service']; updatedAt: number; session: number; error: ApiError;
  }>('');
  const proofContext = `${id}:${me?.user.id}:${order?.driverId}:${order?.assignedAt}:${order?.recovery?.assignmentEpoch}:${order?.journey?.boarding?.pinRevision}:${order?.ride?.boardingLocked}:${order?.status}:${order?.safetyHold}:${order?.proofVersion}`;
  const [proofInput, setProofInput] = useState({ context: proofContext, value: '' });
  if (proofInput.context !== proofContext) setProofInput({ context: proofContext, value: '' });
  const code = proofInput.context === proofContext ? proofInput.value : '';
  const setCode = (value: string) => setProofInput({ context: proofContext, value: codeInput(value, 4) });
  // WP-01: the cash taken at the door, typed by the driver; prefilled with what is due, so an exact payment is one tap.
  // A difference needs a reason the driver picks for this amount: never a default, and a new amount clears it.
  const [door, setDoor] = useState<{ context: string; text: string | null; reason: VarianceReason | null }>({ context: proofContext, text: null, reason: null });
  const [doorEdit, setDoorEdit] = useState<{ context: string; open: boolean }>({ context: proofContext, open: false });
  const [advanceLocked, setAdvanceLocked] = useState<string | null>(null);
  const advanceAttempt = useRef<{ orderId: number; body: AdvanceRequest } | null>(null);
  const [proofReset, setProofReset] = useState({ id, reason: '', done: false });
  const problemContext = `${id}:${order?.status}`;
  const [problemState, setProblemState] = useState<{ context: string; reason: ExceptionReason | 'wrong_or_missing_item' | typeof pickupRefusal; detail?: PickupRefusalDetail; note: string }>({ context: problemContext, reason: 'absent', note: '' });
  const problem = problemState.context === problemContext ? problemState : { context: problemContext, reason: 'absent' as const, note: '' };
  const setProblem = (next: { reason: ExceptionReason | 'wrong_or_missing_item' | typeof pickupRefusal; detail?: PickupRefusalDetail; note: string } | ((prev: { reason: ExceptionReason | 'wrong_or_missing_item' | typeof pickupRefusal; detail?: PickupRefusalDetail; note: string }) => { reason: ExceptionReason | 'wrong_or_missing_item' | typeof pickupRefusal; detail?: PickupRefusalDetail; note: string })) =>
    setProblemState(prev => {
      const base = prev.context === problemContext ? prev : { context: problemContext, reason: 'absent' as const, note: '' };
      return { ...(typeof next === 'function' ? next(base) : next), context: problemContext };
    });
  const [sealProof, setSealProof] = useState<{ context: string; checks: Record<number, boolean> }>({ context: proofContext, checks: {} });
  const seals = sealProof.context === proofContext ? sealProof.checks : {};
  const setSeals = (checks: Record<number, boolean>) => setSealProof({ context: proofContext, checks });
  const problemAttempt = useRef<{ orderId: number; status: string; proofVersion?: number; requestId: string } | null>(null);
  const driverRecovery = useDriverRecovery(order, me?.user.id, !error && me?.user.role === 'driver' && !busy,
    reload, next => { setData(next); work.update(next); }, () => { setAdvanceLocked(null); setActionError(''); advanceAttempt.current = null; problemAttempt.current = null; });
  const [decision, setDecision] = useState({ id, reason: '' });
  const [dispute, setDispute] = useState({ id, reason: '' });
  const [report, setReport] = useState({ id, open: false }); // keyed like the dispute draft: another order starts closed
  const reportOpen = report.id === id && report.open;
  const [sharedUrl, setSharedUrl] = useState<{ id: string; url: string } | null>(null);
  const [safety, setSafety] = useState<{ id: string; open: boolean }>();
  const [problemSheet, setProblemSheet] = useState<{ id: string; mode: 'problem' | 'no_show' } | null>(null);
  const [cancelSheet, setCancelSheet] = useState<{ id: string; open: boolean }>({ id, open: false });
  const { callTarget, setCallTarget, recipientOpen, setRecipientOpen, recipientName, setRecipientName, recipientPhone, setRecipientPhone } = useOrderContactDrafts(order);
  const [callAttempts, setCallAttempts] = useState<{ id: string; count: number }>({ id, count: 0 });
  const [captainMessages, setCaptainMessages] = useState<{ id: string; count: number }>({ id, count: 0 });
  const [unread, setUnread] = useState<{ chat: string; count: number } | null>(null); // the other side's messages this person has not opened
  const handleUnread = useCallback((next: { chat: string; count: number }) =>
    setUnread(prev => prev?.chat === next.chat && prev.count === next.count ? prev : next), []);
  const [extraWait, setExtraWait] = useState<{ id: string; until: number } | null>(null);
  const [messagesOnly, setMessagesOnly] = useState<{ id: string; on: boolean }>({ id, on: false });
  const messagesTouched = useRef<string | null>(null); // a toggle wins over a slower stored read
  const accountId = me?.user.id ?? null;
  const [openChatKey, setOpenChatKey] = useState<string | null>(null);
  const chatOutbox = useChatOutbox(me?.user.id);
  const [moving, setMoving] = useState<number | null>(null); // a scheduled parcel's new time while the customer picks it
  const [pickupEditor, setPickupEditor] = useState<number | null>(null);
  const [doorSeen, setDoorSeen] = useState(''); // the drop-off this captain has reached: GPS jitter must not close the door steps again
  const [slowNow, setSlowNow] = useState(Date.now);
  const customerView = me?.user.role === 'customer' && order && order.customerId === me.user.id;
  const baseLiveCountdown = (
    !!customerView && (
      (order?.status === 'searching' && !order.dispatch && !!order.offers?.length)
      || (order?.service === 'parcel' && order?.status === 'at_pickup' && !order.safetyHold && (order.journey?.waiting?.waitingEndsAt ?? order.ride?.graceUntil) != null)
    )
  ) || (problemSheet?.id === id && (order?.journey?.waiting?.waitingEndsAt ?? order?.ride?.graceUntil) != null);
  const hasExtraWait = extraWait?.id === id && extraWait.until > slowNow;
  const tick = useSecondTick(baseLiveCountdown || hasExtraWait);
  const now = tick.current ? Math.max(slowNow, tick.now) : slowNow;
  const reduced = useReducedMotion();
  const [sheetOpen, setSheetOpen] = useState<boolean | null>(null); // null until the viewer moves the sheet
  const [decisionSeen, setDecisionSeen] = useState<'offers' | 'pickup' | 'on_hold' | 'returning' | null>(null); // the last decision that could open the sheet by itself
  const [sheetBeforePanel, setSheetBeforePanel] = useState<{ open: boolean | null } | null>(null);
  const focused = useIsFocused();
  const sheetScroll = useRef<ScrollView>(null);
  const side = useSideSheet();
  const { height: windowHeight, width } = useWindowDimensions(), viewportHeight = useViewportHeight();
  const [peek, setPeek] = useState(0);
  const [topBar, setTopBar] = useState(0);
  const navigating = !!order && me?.user.role === 'driver' && order.driverId === me.user.id;
  const { road, approach, onRoute, eta, km, avoids, through, closed, steps: navSteps, navLine } = useRoad(order, navigating ? language : null);
  // Live ETA ignores checkpoints; a recent slow/closed report on the route drops its upper bound (SPEC-road-aware-eta.md).
  const roads = useApi<Road[]>(eta ? '/roads' : null, 60_000).data ?? [];
  const alerts = order ? roadAlerts(roads, order.pickupCity, order.dropoffCity) : [];
  const liveClock = !order || (!finishedStatuses.includes(order.status) && order.status !== 'cancelled') || !!order.blockReview;
  const offset = serverOffset();
  const windows = order && orderWindows(order, now + offset);
  const nextChange = liveClock ? null : windows?.next;
  useFocusEffect(useCallback(() => {
    setSlowNow(Date.now());
    if (!liveClock) {
      if (nextChange == null) return;
      const deadline = nextChange - offset;
      let timer: ReturnType<typeof setTimeout>;
      const wake = () => {
        const at = Date.now();
        if (at >= deadline) setSlowNow(at);
        else timer = setTimeout(wake, Math.min(deadline - at, 2_147_483_647));
      };
      wake();
      return () => clearTimeout(timer);
    }
    const timer = setInterval(() => setSlowNow(Date.now()), 5_000); // location age and arrival clock stay current
    return () => clearInterval(timer);
  }, [liveClock, nextChange, offset]));

  // "Messages only" is remembered per account on this device, so the next order opens with the rider's last choice.
  useEffect(() => {
    if (accountId === null) return;
    messagesTouched.current = null; // a toggle on an earlier visit must not hide this order's stored choice
    let active = true;
    void loadMessagesOnly(accountId).then(on => {
      if (active && messagesTouched.current !== id) setMessagesOnly({ id, on });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [accountId, id]);

  // A customer is asked for notifications here, with an order on its way: every route to a first order (booking, a recovered
  // booking, order again, shop checkout) lands on this screen, and "your driver accepted" is then the reason (product audit, 21 Nov).
  const customerLive = me?.user.role === 'customer' && !!order?.driverId && activeStatuses.includes(order.status);
  useEffect(() => { if (customerLive) void registerNativePush(language, 'once'); }, [customerLive, language]);
  // Without phone push (local-alert.ts): the customer's screen rings for a new driver offer, the driver taking the order and arriving.
  useNewIds(customerView && order.status === 'searching' ? (order.offers ?? []).map(o => o.driverId) : undefined,
    () => localAlert(c.alertOfferTitle, c.alertOfferBody, `/order/${order!.id}`));
  useChange(customerView ? order.status : undefined, (_, next) => {
    if (next === 'assigned') localAlert(c.alertAssignedTitle, order!.driverName ? fill(c.alertAssignedBody, { name: order!.driverName }) : c.alertAssignedTitle, `/order/${order!.id}`);
    else if (next === 'at_pickup') localAlert(order!.service === 'ride' ? c.alertArrivedRide : c.alertArrivedTitle, c.alertArrivedBody, `/order/${order!.id}`);
  });

  const extraWaitLeft = extraWait?.id === id ? Math.max(0, Math.ceil((extraWait.until - now) / 1000)) : 0;

  // Focused decision panels live above the early return so the cleanup effect below stays an unconditional hook.
  const waitingEndsAt = order?.journey?.waiting?.waitingEndsAt ?? order?.ride?.graceUntil;
  const rideNoShow = !!order && me?.user.role === 'driver' && order.driverId === me.user.id
    && order.service === 'ride' && !!order.ride && !order.safetyHold
    && ['assigned', 'at_pickup'].includes(order.status) && waitingEndsAt != null
    && order.recovery?.assignmentEpoch != null && secondsUntil(waitingEndsAt, now, order.journey) <= 0;
  const cancelOpen = me?.user.role === 'customer' && !!order && ['searching', 'assigned', 'at_pickup'].includes(order.status) && order.service !== 'shop' && cancelSheet.id === id && cancelSheet.open;
  const problemOpen = !!order && me?.user.role === 'driver' && order.driverId === me.user.id && !order.safetyHold && ['assigned', 'at_pickup'].includes(order.status) && problemSheet?.id === id && (problemSheet.mode === 'problem' || (problemSheet.mode === 'no_show' && rideNoShow));
  const safetyOpen = !!order && (me?.user.role === 'customer' || (me?.user.role === 'driver' && order.driverId === me.user.id)) && activeStatuses.includes(order.status) && safety?.id === id && safety.open;
  // P-Chat: on an active trip an open chat has the sheet to itself, so the newest message, the field and Send stay above the keyboard.
  // Safety, Problem or Cancel opened from it comes first; the chat is back when that one closes.
  const canChat = !pushed.driverChanged && !!order && !!order.driverId && activeStatuses.includes(order.status)
    && (me?.user.role === 'customer' || (me?.user.role === 'driver' && order.driverId === me.user.id));
  const chatAssignment = `${order?.driverId}:${order?.assignedAt ?? ''}`;
  const chatKey = canChat ? chatAssignment : 'history';
  const chatActive = canChat && openChatKey === chatKey;
  const readKey = `${accountId}:${apiSessionRevision()}:${id}:${chatAssignment}`; // two accounts or sessions can share this phone
  const newMessages = canChat && !chatActive && unread?.chat === readKey ? unread.count : 0;
  const chatPanel = chatActive && !cancelOpen && !problemOpen && !safetyOpen;
  // It opens at the newest message and stays there, until the reader scrolls up to older ones.
  const chatFollow = useRef({ on: true, since: 0 });
  const chatEnd = () => { if (chatPanel && chatFollow.current.on) sheetScroll.current?.scrollToEnd({ animated: false }); };
  const chatScrolled = (left: number) => { if (chatPanel && Date.now() - chatFollow.current.since > 500) chatFollow.current.on = left < space[12]; };
  const focusedPanel = cancelOpen || problemOpen || safetyOpen || chatPanel;
  // Clear stale panel state during render once an order-state or grace-window change makes it ineligible,
  // so a later expiry (e.g. extended ride grace ending) cannot silently re-enter focusedPanel while closed.
  // Restore the saved sheet detent in the same render pass so reassignment never flashes an open sheet or races a tap.
  const restoringSheet = !!order && !!me && !focusedPanel && sheetBeforePanel !== null;
  if (order && me) {
    if (problemSheet?.id === id && !problemOpen) setProblemSheet(null);
    if (cancelSheet.id === id && cancelSheet.open && !cancelOpen) setCancelSheet({ id, open: false });
    if (safety?.id === id && safety.open && !safetyOpen) setSafety({ id, open: false });
    if (openChatKey !== null && openChatKey !== chatKey) setOpenChatKey(null);
    if (restoringSheet) {
      setSheetOpen(sheetBeforePanel.open);
      setSheetBeforePanel(null);
    }
  }

  // Android hardware Back closes focused panels before leaving the order screen.
  useEffect(() => {
    if (!focusedPanel || !focused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      let othersOpen = false;
      if (safetyOpen) { setSafety({ id, open: false }); othersOpen = problemOpen || cancelOpen || chatActive; }
      else if (problemOpen) { setProblemSheet(null); othersOpen = cancelOpen || chatActive; }
      else if (cancelOpen) { setCancelSheet({ id, open: false }); othersOpen = chatActive; }
      else if (chatPanel) { setOpenChatKey(null); }
      else return false;
      if (!othersOpen && sheetBeforePanel !== null) {
        setSheetOpen(sheetBeforePanel.open);
        setSheetBeforePanel(null);
      }
      sheetScroll.current?.scrollTo({ y: 0, animated: false });
      return true;
    });
    return () => sub.remove();
  }, [focused, focusedPanel, safetyOpen, problemOpen, cancelOpen, chatActive, chatPanel, sheetBeforePanel, id]);

  // This screen's ground is transparent for the shared map: a page without one stays opaque, even beside a wide screen's column.
  if (!order || !me) {
    const terminal = error === 'not_found' || error === 'forbidden';
    return <View style={{ flex: 1, backgroundColor: palette.paper }}><Screen><Header title={/^\d+$/.test(id) ? orderCode(Number(id)) : c.orders} back /><ErrorText>{terminal && error ? err(error) : undefined}</ErrorText>{terminal ? <Button title={c.back} onPress={() => router.canGoBack() ? router.back() : router.replace('/')} /> : error ? <Loading failed onRetry={reload} error={error} /> : <View style={{ gap: space[4] }}><SkeletonCard /><SkeletonList rows={2} decorative /></View>}</Screen></View>;
  }

  const role = me.user.role;
  const isCustomer = role === 'customer', isDriver = role === 'driver', isAdmin = role === 'admin';
  const mine = isDriver && order.driverId === me.user.id;
  const toPickup = ['assigned', 'at_pickup', 'returning'].includes(order.status) && !mine;
  // Header chip and map label: the same words as EtaLine (arrival first, then the shared short wording).
  const etaChip = ([lo, hi]: [number, number]) => arrivingNow(lo, alerts.length > 0) ? (toPickup ? c.arrivingPickup : c.arrivingDropoff) : etaShort(c, [lo, hi], alerts.length > 0);
  const cancelled = order.status === 'cancelled';
  // Reconcile from the snapshot accepted by useApi, not reload()'s return value or the pre-request closure.
  // This also covers a live refresh that confirmed cancellation before the POST failed locally.
  let actionError = '';
  if (typeof actionFailure === 'string') actionError = actionFailure;
  else if (customerView && actionFailure.session === apiSessionRevision() && actionFailure.customerId === accountId
    && actionFailure.cancelId === order.id && order.id === Number(id) && actionFailure.service === order.service) {
    if (cancelled && order.updatedAt >= actionFailure.updatedAt) setActionError('');
    else actionError = err(actionFailure.error);
  }
  const returned = order.status === 'returned';
  const from = city(order.pickupCity), to = city(order.dropoffCity);
  const pickup = order.pickupPoint ?? from, dropoff = order.dropoffPoint ?? to;
  // A held or returning item is still past pickup; the bar does not move backwards.
  const railStep = Math.max(0, Math.min(4, statusFlow.indexOf(['on_hold', 'returning'].includes(order.status) ? 'in_transit' : order.status))) as 0 | 1 | 2 | 3 | 4;
  // a ride under way needs no step, for rider or driver: the bar shows it, and help sits at the foot.
  // Steps speak to the customer or the assigned driver; an admin is neither.
  // The delivery code is the recipient's only on a parcel or load that names one; the caption and the field agree.
  const codeFromRecipient = order.service !== 'shop' && !!order.recipientPhone;
  const nextHint = mine && order.status === 'in_transit' && order.service !== 'ride' && !codeFromRecipient ? c.driver_next_in_transit_customer
    : mine && order.status === 'returning' && order.service === 'shop' ? c.driver_next_returning_shop
    : mine && order.status === 'returning' && order.returnCash?.from === 'captain' ? fill(c.returnCashGive, { p: money(order.returnCash.cents / 100) })
    : (c as Record<string, string | undefined>)[`${mine ? 'driver_' : ''}${order.service === 'ride' ? 'ride_' : ''}next_${order.status}`];
  const live = order.status === 'searching' || activeStatuses.includes(order.status);
  const railLive = live && order.status !== 'on_hold' && order.status !== 'returning';
  const rate = me.plan === 'pro' ? me.settings.proCommission : me.settings.commission; // as the job board and the server's accept
  const captainShare = captainShareOf(order, rate);
  const canReopenProof = isAdmin && (order.status === 'returning' || order.status === 'in_transit' || (order.service === 'parcel' && order.status === 'at_pickup')); // as the server's proof-reset allows
  const resetFor = `${id}:${order.recovery?.assignmentEpoch ?? ''}`; // a typed reason belongs to the captain it was written about
  const resetReason = proofReset.id === resetFor ? proofReset.reason : '';
  const decisionReason = decision.id === id ? decision.reason : '';
  const disputeReason = dispute.id === id ? dispute.reason : '';
  const rideAction = rideStep(order);
  // Like a geofence prompt: Arrive leads only once the latest fix is inside the server's arrival radius.
  const arrivalKm = mine && rideAction === 'arrive' ? arrivalDistanceKm(order.pickupPoint, order.driverLocation, now) : null;
  const arrivalFar = arrivalKm !== null && arrivalKm * 1000 > RIDE_ARRIVAL_RADIUS_METERS;
  const parcelFarKm = mine ? parcelPickupFarKm(order, now) : null;
  const farFill = (pinned: string, cityLevel: string) => parcelFarKm === null ? '' // no pin: the distance is to the city centre
    : order.pickupPoint ? fill(pinned, { km: kmLabel(parcelFarKm) }) : fill(cityLevel, { km: kmLabel(parcelFarKm), city: from[language] });
  // Horizon 2 Pillar 5: a digital rail never collects door cash or a variance; its captain sees the rail's settlement instead.
  const cashOrder = isCashOrder(order);
  const doorStep = doorCashStep(order, !!mine);
  const digitalDoor = !cashOrder && doorMoment(order, !!mine);
  // A shop door collects the goods and both fees (DLV-15); a parcel door the fare less its discount.
  const dueCents = order.service === 'shop' && order.shop ? order.shop.cashAgorot : Math.round((order.price - order.discount) * 100);
  const shopProof = order.service === 'shop' && order.status === 'in_transit' ? { seals: sealsBody(order, seals) } : {};
  const doorOwn = door.context === proofContext ? door : { text: null, reason: null };
  const doorText = doorOwn.text ?? String(dueCents / 100);
  const collectedCents = minorFromText(doorText);
  const doorValid = Number.isSafeInteger(collectedCents) && collectedCents >= 0 && collectedCents <= doorCashMaxCents; // the server refuses more (invalid_input)
  const doorDiffers = doorValid && collectedCents !== dueCents;
  const doorReasons = doorDiffers ? allowedReasons(collectedCents, dueCents) : [];
  const doorReady = doorValid && varianceAllowed(collectedCents, dueCents, doorDiffers ? doorOwn.reason : null);
  const doorEditOpen = (doorEdit.context === proofContext && doorEdit.open) || doorDiffers;
  const showRideTripCode = !!mine && !order.safetyHold && order.service === 'ride' && order.status === 'in_transit';
  const showParcelPickupCard = isCustomer && !order.safetyHold && order.service === 'parcel' && order.status === 'at_pickup';
  const collectPayerName = order.service === 'parcel' && order.cashPayer === 'recipient'
    ? (order.recipientName || c.recipient)
    : order.service === 'parcel' && !order.cashPayer && order.recipientName
      ? order.recipientName
      : (order.customerName || c.customer);
  const doorProof = doorStep && doorReady ? { collectedCents, ...(doorDiffers && doorOwn.reason ? { varianceReason: doorOwn.reason } : {}) } : {};
  const needsParcelPickupCode = !order.safetyHold && order.service === 'parcel' && order.status === 'at_pickup' && !!order.pickupCodeRequired;
  // A ride ends with the rider's trip code too, given once they have paid (owner, 23 Nov 2026), like a parcel's delivery code.
  // The server refuses every advance during a safety pause, so no code or PIN is asked for then.
  const needsCode = !order.safetyHold && (rideAction === 'boarding' || needsParcelPickupCode || order.status === 'in_transit' || (order.status === 'returning' && !order.supportHasGoods));
  const codeLabel = rideAction === 'boarding' ? c.rideEnterCode : needsParcelPickupCode ? c.pickupCodeLabel : order.status === 'returning' ? (order.service === 'shop' ? c.codeFromShop : c.codeFromSender) : order.service === 'ride' ? c.codeFromRider : codeFromRecipient ? c.codeFromRecipient : c.codeFromCustomer;
  // A part-typed code must never start a command: the recovery path refuses it unsent and the field stayed locked. An empty
  // one is still sent, as before: the server completes an older ride saved without a code. Boarding and parcel pickup need all four.
  const codeShort = needsCode && !/^\d{4}$/.test(code) && (code !== '' || rideAction === 'boarding' || needsParcelPickupCode);
  // The advance button's state, in one place: what is announced is exactly what the button shows.
  const advanceShown = order.status !== 'on_hold' && !order.safetyHold && !(order.service === 'shop' && order.status === 'at_pickup') && !(order.status === 'returning' && order.supportHasGoods);
  const advanceDisabled = !!busy || !!order.proofLocked || rideAction === 'locked' || codeShort || doorStep && !doorReady || order.service === 'shop' && order.status === 'in_transit' && !sealsReady(order, seals);
  const advanceLoading = busy === 'advance' || busy === 'arrive';
  const advanceReason = order.proofLocked ? c.err_proof_locked : order.service === 'shop' && order.status === 'in_transit' && !sealsReady(order, seals) ? c.shopSealsNeeded : doorStep && !doorValid ? c.doorInvalid : doorStep && !doorReady ? c.doorReasonHint : rideAction === 'locked' ? undefined : codeShort ? (code ? c.codeFourDigits : codeLabel) : c.wait_busy;
  const boarding = order.journey?.boarding;
  const boardingPin = boarding ? boarding.shouldShow ? boarding.pin : undefined : order.ride?.boardingCode;
  // The captain can arrive (and start the waiting clock) while the order is still `assigned`.
  const arrived = order.service === 'ride' && order.status === 'assigned' && (order.ride?.arrivedAt != null || waitingEndsAt != null);
  const goodsTaken = order.status === 'returning' && !!(order.supportHasGoods || order.driverTrackingEnded); // the sender gets only the tracking flag
  const goodsWithSupport = !!mine && goodsTaken; // nothing left to return or drive to
  // No next step during a safety pause. A shop customer prepares and hands over nothing; a rider with a PIN already reads
  // "after checking the vehicle and driver"; a rider whose captain has arrived is not told to wait for them.
  const next = (isCustomer || mine) && (!order.safetyHold || order.status === 'on_hold') && !goodsWithSupport
    && !(isCustomer && (arrived || order.service === 'shop' && ['assigned', 'at_pickup'].includes(order.status) || order.status === 'at_pickup' && !!boardingPin))
    && nextHint;
  const fareChange = order.journey?.lastFareChange;
  // Same rule as the jobs board (H-02, Sol R2-M5): with presence on, an offline idle captain goes online first.
  const offlineIdle = me?.capabilities?.driverPresence !== false && !work.orders.length && work.presenceState !== 'online';
  const atPickup = order.status === 'at_pickup';
  const canDispute = isCustomer && windows?.disputable;
  const contactVisible = !order.pairBlocked && (activeStatuses.includes(order.status) || (finishedStatuses.includes(order.status) && windows?.recent));

  async function act(key: string, path: string, body: object = {}, after?: () => void) {
    if (!order || busy || acting.current || key === 'accept' && (!work.known || !canTake(work.orders, order.service, order, me?.user.vehicle ?? null))) return;
    acting.current = true;
    setBusy(key);
    setActionError('');
    const session = apiSessionRevision(), focus = focusRevision.current;
    // D-7: "The rider has no code" ends a ride without the trip code; it must reach the server on both send paths below.
    const noCode = key === 'advance' && (body as { noCode?: boolean }).noCode === true;
    try {
      if (mine && order.recovery && (key === 'advance' || key === 'problem')) {
        if (key === 'advance') setAdvanceLocked(proofContext);
        const result = await recoverDriverAction(me!.user.id, order, key === 'advance' ? 'advance' : 'exception',
          key === 'advance' ? { ...(noCode ? { noCode: true as const } : needsCode && code ? { code } : {}), ...doorProof, ...shopProof } : { reason: problem.reason as ExceptionReason, ...(problem.reason === pickupRefusal && { detail: problem.detail }), note: problem.note.trim(), ...shopProof },
          () => apiSessionRevision() === session && focusRevision.current === focus);
        if (result.state === 'previous') {
          // An earlier saved action was settled first: show where the order stands and let the driver repeat this one.
          const earlier = result.previous;
          if ('order' in earlier && earlier.order) { setData(earlier.order); work.update(earlier.order); }
          throw new ApiError('driver_command_previous', 409); // the catch below reloads once for every recovery 4xx
        }
        if (result.state === 'other_order') throw new ApiError('driver_command_other_order', 409);
        if (result.state === 'other_settled') throw new ApiError(result.notice, 409); // reloaded once by the catch, not twice
        if (result.state === 'conflict') throw new ApiError('order_changed', 409);
        if (result.state === 'rejected') throw new ApiError(result.error ?? 'server_error', result.httpStatus ?? 400);
        if (result.state !== 'applied') throw new ApiError('driver_command_pending', 409);
        setAdvanceLocked(null);
        if ('order' in result && result.order) { setData(result.order); work.update(result.order); } else await reload();
        haptic.success(); after?.(); return;
      }
      if (key === 'accept') {
        const prepared = await work.prepareTracking();
        if (apiSessionRevision() !== session || focusRevision.current !== focus) return;
        if (!prepared) { setActionError(c.locationOff); return; }
        const lease = dispatchAcceptance(order, tapTime());
        if (lease === null) { setActionError(c.dispatchExpired); return; }
        const position = await acceptPosition(order.service);
        if (apiSessionRevision() !== session || focusRevision.current !== focus) return;
        body = { ...lease, ...capacityCommand(order), position };
      }
      if (key === 'advance') {
        setAdvanceLocked(proofContext);
        const attempt = advanceAttempt.current = advanceRequest(advanceAttempt.current, order.id,
          { expectedStatus: order.status, expectedProofVersion: order.proofVersion ?? null, code: noCode || !needsCode ? '' : code,
            ...(noCode && { noCode: true as const }), ...doorProof, ...shopProof, ...(boarding ? { expectedPinRevision: boarding.pinRevision } : {}) }, newRequestId);
        body = attempt.body;
      }
      if (key === 'problem') { // one request id per order, so a lost acknowledgement replays instead of failing
        if (problemAttempt.current?.orderId !== order.id || problemAttempt.current.status !== order.status || problemAttempt.current.proofVersion !== order.proofVersion)
          problemAttempt.current = { orderId: order.id, status: order.status, proofVersion: order.proofVersion, requestId: newRequestId() };
        body = { ...body, requestId: problemAttempt.current.requestId, expectedStatus: order.status, expectedProofVersion: order.proofVersion ?? null };
      }
      if (key.startsWith('offer')) body = { ...body, ...capacityCommand(order) };
      const next = await api<Order | { ok: true }>(path, body);
      if (apiSessionRevision() !== session || focusRevision.current !== focus) return;
      if (key === 'advance') { advanceAttempt.current = null; setAdvanceLocked(null); }
      if (key === 'problem') problemAttempt.current = null;
      haptic.success();
      if ('id' in next) {
        setData(next);
        if (isDriver) work.update(next);
      } else {
        if (mine && key === 'release') work.update({ ...order, status: 'searching' });
        await reload(); // arrival/dispatch responses carry partial summaries, never an Order
      }
      after?.();
    } catch (e) {
      if (apiSessionRevision() !== session || focusRevision.current !== focus) return;
      if (key === 'cancel' && customerView && accountId !== null && order.id === Number(id)
        && ['ride', 'parcel', 'freight'].includes(order.service) && e instanceof ApiError
        && ((!e.status && e.message === 'network') || e.status === 408 || (e.status ?? 0) >= 500)) {
        const pending = { cancelId: order.id, customerId: accountId, service: order.service, updatedAt: order.updatedAt, session, error: e };
        setActionError(previous => previous || pending);
        void reload(); // One read-only refresh. Never replay Cancel or overwrite newer feedback on completion.
        return;
      }
      if (key === 'accept' && e instanceof ApiError && (e.offerFailure?.recovery === 'reconcile' || !e.status || e.status >= 500)) {
        const fresh = await api<Order>(orderDetailPath(order.id)).catch(() => null);
        if (apiSessionRevision() !== session || focusRevision.current !== focus) return;
        if (fresh?.driverId === accountId) { setData(fresh); work.update(fresh); haptic.success(); return; } // only the answer was lost
        await Promise.all([reload(), work.reload()]);
        if (apiSessionRevision() !== session || focusRevision.current !== focus) return;
      }
      // Reload the order before the next proof attempt when its snapshot has changed.
      if (e instanceof ApiError && (e.message === 'pickup_expired' || e.message === 'pickup_change_unavailable'
        || mine && (e.message === 'order_changed' || e.message === 'safety_hold'
        || order.recovery && e.status && e.status < 500 && ![401, 408, 429].includes(e.status)))) {
        await reload();
        if (apiSessionRevision() !== session || focusRevision.current !== focus) return;
      }
      if (key === 'advance' && e instanceof ApiError && e.status && e.status < 500 && ![401, 408, 429].includes(e.status)
        && e.message !== 'idempotency_conflict') { advanceAttempt.current = null; setAdvanceLocked(null); }
      if (key === 'problem' && e instanceof ApiError && e.status && e.status < 500 && ![401, 408, 429].includes(e.status)) problemAttempt.current = null;
      haptic.error();
      setActionError(err(e));
    } finally { acting.current = false; setBusy(null); }
  }

  const location = locationState(order.driverLocation, now);
  const age = location?.ageSeconds ?? 0;
  // The driver is close: get the parcel ready (Uber tells the rider when the car is around the corner).
  const nearby = live && isCustomer && !mine && !order.safetyHold && (order.service === 'parcel' || order.service === 'freight') && order.status === 'assigned'
    && !!order.pickupPoint && !!order.driverLocation && !location?.stale && crowKm(order.pickupPoint, order.driverLocation) * 1000 <= 500;
  const later = bookedAhead(order, now) ? order.scheduledFor! : 0; // booked ahead: the time
  const finding = order.status === 'searching' && !later;
  const searchMinutes = finding ? Math.max(0, Math.floor((now - Math.max(order.createdAt, order.scheduledFor ?? 0)) / 60_000)) : 0;
  const shortUpright = !side && windowHeight < 640; // split screen and small windows: the map keeps what room there is
  const proposal = order.pendingPickup && !order.safetyHold && order.status === 'assigned' && !arrived
    && secondsUntil(order.pendingPickup.expiresAt, now, order.journey) > 0 ? order.pendingPickup : null;
  // On the way to the drop-off the road matters, not the door: the sheet rests closed until the captain's fix is inside the arrival
  // radius of the pinned stop. Before that, or without a pin, the main button opens the same door steps (code, cash, seals).
  const driving = !!mine && order.status === 'in_transit' && !order.safetyHold;
  const doorKey = `${id}:${order.recovery?.assignmentEpoch ?? order.assignedAt ?? ''}`;
  const atDoor = driving && (doorSeen === doorKey || !!order.dropoffPoint && !!order.driverLocation && !location?.stale
    && crowKm(order.dropoffPoint, order.driverLocation) * 1000 <= RIDE_ARRIVAL_RADIUS_METERS);
  if (atDoor && doorSeen !== doorKey) setDoorSeen(doorKey);
  // P-Searching (G2): offers sit at peek, sorted by customer cash due, and only the first Accept is filled (O-Offers, 7 Dec 2026).
  const offersAtPeek = isCustomer && finding && !order.dispatch && !!order.offers?.length;
  const reassignedHigherOffer = isCustomer && order.status === 'searching' && !order.dispatch && order.reassignedFrom && order.offers?.length
    ? sortOffersByCash(order.offers, order.promoAmount ?? order.discount).find(offer => offer.price > order.reassignedFrom!.agreedPrice) ?? null
    : null;
  // Something the customer must act on opens the sheet by itself when the closed one would cut it: an offer whose Accept would sit
  // under Cancel (or a reassigned higher-offer card), or the code and the captain at the parcel's door. A sheet closed before it
  // arrived opens once; closed after, it stays. Support opens a held or returning order to decide it, so theirs opens too.
  const customerDecision = offersAtPeek && (!!reassignedHigherOffer || !offerFitsPeek(viewportHeight, textScale)) ? 'offers' : showParcelPickupCard ? 'pickup'
    : isAdmin && (order.status === 'on_hold' || order.status === 'returning') ? order.status : null;
  const decided = openForDecision(decisionSeen, customerDecision, sheetOpen, focusedPanel || restoringSheet);
  if (decided) {
    setDecisionSeen(customerDecision);
    if (decided.open) setSheetOpen(null);
  }
  // The sheet's effective shown state, including the defaults that pin it open before the viewer ever moves it: a
  // searching captain's accept card on a short window, a pickup proposal, a shop pickup, a door step once the captain is there,
  // or a customer decision that peek would cut. Panel open/close saves and restores sheetOpen so Keep returns to the sheet
  // as it stood without pinning it open after the decision ends.
  const sheetShown = sheetOpen ?? (isDriver && order.status === 'searching' && shortUpright
    || mine && !!proposal || mine && atPickup && !!order.shop && !order.safetyHold || (doorStep || digitalDoor || showRideTripCode) && (!driving || atDoor)
    || !!customerDecision);
  const doorLater = driving && !atDoor && !sheetShown && code === '' && advanceShown; // the road first: one button, which opens the door steps
  // Help with this order, one tap from the top on every state (it opened only from the foot of a long page): the help page
  // prefills the support message with the order number (product audit, 21 Nov).
  const panelActive = (key: 'safety' | 'problem' | 'cancel' | 'chat') =>
    key === 'safety' ? safetyOpen : key === 'problem' ? problemOpen : key === 'cancel' ? cancelOpen : chatActive;
  const openPanel = (key: 'safety' | 'problem' | 'cancel' | 'chat', openFn: () => void) => {
    // A repeated tap on the same panel is a no-op, so the saved sheet state stays exact.
    if (panelActive(key)) return;
    // Save sheetOpen itself (including null when following a default like an auto-opened decision or short-window job):
    // Keep restores the same detent, and accepting an offer afterwards lets null collapse back to the live map.
    if (!focusedPanel && sheetBeforePanel === null) setSheetBeforePanel({ open: sheetOpen });
    openFn();
    setSheetOpen(true);
    sheetScroll.current?.scrollTo({ y: 0, animated: false });
  };
  const closePanel = (key: 'safety' | 'problem' | 'cancel' | 'chat', closeFn: () => void) => {
    closeFn();
    // An inner panel closing must not consume the state the outer panel still needs; only the last close restores it.
    const othersOpen = (key !== 'safety' && safetyOpen) || (key !== 'problem' && problemOpen)
      || (key !== 'cancel' && cancelOpen) || (key !== 'chat' && chatActive);
    if (othersOpen) return;
    if (sheetBeforePanel !== null) {
      setSheetOpen(sheetBeforePanel.open);
      setSheetBeforePanel(null);
    }
    // Reset while the restored body is mounted so the next panel opens at its top, not at a stale scroll offset.
    sheetScroll.current?.scrollTo({ y: 0, animated: false });
  };
  const handleSheetOpenChange = (next: boolean) => {
    setSheetOpen(next);
    if (!next) {
      setDecisionSeen(customerDecision);
      setSheetBeforePanel(null);
      setCancelSheet({ id, open: false });
      setProblemSheet(null);
      setSafety({ id, open: false });
      setOpenChatKey(null);
    }
  };
  const showSafety = (isCustomer || mine) && activeStatuses.includes(order.status);
  const openSafety = () => openPanel('safety', () => setSafety({ id, open: true }));
  const openChat = canChat ? () => openPanel('chat', () => { chatFollow.current = { on: true, since: Date.now() }; setOpenChatKey(chatKey); }) : undefined;
  const closeChat = () => closePanel('chat', () => setOpenChatKey(null));
  const openDoor = () => {
    setSheetOpen(true);
    sheetScroll.current?.scrollTo({ y: 0, animated: false });
  };
  const hearingMode = messagesOnly.id === id && messagesOnly.on;
  const openCall = (name: string, phone: string) => {
    setCallTarget({ id, name, phone });
  };
  const openProblemSheet = (mode: 'problem' | 'no_show') => openPanel('problem', () => setProblemSheet({ id, mode }));
  const openCancelSheet = () => openPanel('cancel', () => setCancelSheet({ id, open: true }));
  const safetyButton = showSafety && <IconButton icon="shield-checkmark-outline" label={c.safety} tone="muted" onPress={openSafety} />;
  const topSafetyButton = showSafety && <IconButton icon="shield-checkmark-outline" label={c.safety} onPress={openSafety} />;
  const openHelp = () => router.push({ pathname: '/help', params: { order: orderCode(order.id) } });
  const helpButton = <IconButton icon="help-circle-outline" label={c.helpWithOrder} tone="muted" onPress={openHelp} />;
  const topHelpButton = <IconButton icon="help-circle-outline" label={c.helpWithOrder} onPress={openHelp} />;
  // The booked time stays in the closed sheet until pickup, including the last 30 minutes while drivers already see it.
  const booked = order.status === 'searching' && order.scheduledFor && now < order.scheduledFor ? order.scheduledFor : 0;

  const nextStop = ['assigned', 'at_pickup', 'returning'].includes(order.status) ? 'pickup' : 'dropoff';
  const journey = (mine || isCustomer) && onRoute && !!location && !location.stale && !location.reconnecting
    && !order.safetyHold && !order.sharedRun && !goodsTaken && !order.driverTrackingEnded
    && ['assigned', 'in_transit', 'returning'].includes(order.status);
  const maneuver = navigating && !goodsWithSupport && navSteps && navLine && order.driverLocation && !location?.stale ? nextManeuver(navSteps, order.driverLocation, navLine, order.driverLocation.heading) : null;
  const codeAtDoor = live && ['in_transit', 'on_hold', 'returning'].includes(order.status);
  const showBoarding = isCustomer && !!boardingPin && !order.safetyHold && ['assigned', 'at_pickup'].includes(order.status);
  const hideParcelDeliveryCode = order.service === 'parcel' && (order.status === 'at_pickup' || (!!order.pickupCode && ['searching', 'assigned'].includes(order.status)));
  const hasDeliveryCode = isCustomer && !!order.handoverCode && !hideParcelDeliveryCode && !order.safetyHold && activeStatuses.includes(order.status) && order.status !== 'returning' && order.status !== 'on_hold';
  const hasReturnCode = isCustomer && !!order.returnCode && !goodsTaken && !order.safetyHold;
  const hasLiveCode = hasDeliveryCode || hasReturnCode;
  const codes = <>
    {/* P-Searching (G2): no code before a captain is assigned; parcel delivery code stays hidden until pickup completes (SHIP-04 / O-PickupCode). */}
    {hasDeliveryCode &&
      <OrderCode digits={order.handoverCode!} label={order.service === 'ride' ? c.tripCode : c.handoverCode}
        hint={order.service === 'ride' ? cashOrder ? fill(c.tripCodePay, { p: money(dueCents / 100) }) : railStatusLine(c, order, language, fill) : codeFromRecipient ? c.handoverHintRecipient : c.handoverHint} />}
    {hasReturnCode &&
      <OrderCode digits={order.returnCode!} label={c.returnCode} hint={order.returnCash?.from === 'captain' ? fill(c.returnCashHint, { p: money(order.returnCash.cents / 100) }) : c.returnHint} />}
  </>;
  const showEta = !!eta && !!location && !location.stale && !atPickup && !arrived; // the captain said they arrived: no minutes left to that stop
  // P-OnTheWay (G5): the minutes lead the peek and the code follows as one row, so the map keeps its share of the screen.
  const etaLeads = showEta && !mine && !order.safetyHold && !['on_hold', 'returning'].includes(order.status);
  // The code is asked for at the door: it joins the closed sheet when the arrival is near (or cannot be estimated), and leads the open one before that.
  const codeSoon = codeAtDoor && (!etaLeads || !eta || eta[1] <= 10);
  const hasFocusCard = showParcelPickupCard || showBoarding || (codeSoon && hasLiveCode) || order.status === 'on_hold';
  const dirMark = rtl ? '\u200f' : '\u200e';
  const pickupHeadline = showParcelPickupCard
    ? `${dirMark}${fill(order.pickupCode ? c.pickupCodeGiveTitle : c.pickupAtDoorTitle, { captain: isolate(order.driverName ?? c.driver) })}`
    : '';
  const hasMessageTool = live && canChat && activeStatuses.includes(order.status) && (mine || (isCustomer && !!order.driverName));
  const parcelManageable = isCustomer && (order.service === 'parcel' || order.service === 'freight') && !finishedStatuses.includes(order.status) && order.status !== 'cancelled' && order.status !== 'returning';
  // Support physically took the goods before any return started: the server's flag decides who may record it and when (owner private
  // admin; in transit, held, or a shop order after the merchant handover). The order moves to returning; a safety hold stays open.
  const goodsDecision = isAdmin && (order.status === 'on_hold' || order.status !== 'returning' && order.canSupportTakeover) && <Card tone="warn">
    <Txt variant="title" header>{order.status === 'on_hold' ? c.exceptionTitle : c.takeoverTitle}</Txt>
    {!!order.returnRequestedAt && <Txt variant="label">{c.returnRequested}</Txt>}
    {order.status === 'on_hold' && !!order.resendRequestedAt && order.reattemptAllowed !== false && <Txt variant="label">{c.resendRequested}</Txt>}
    <Field label={c.proofResetReason} value={decisionReason} maxLength={500} disabled={!!busy}
      onChangeText={reason => setDecision({ id, reason })} />
    {order.status === 'on_hold' && suggested && <Txt variant="caption" style={{ marginBottom: 8 }}>
      {fill(c.suggestedNext, { a: suggested === 'return' ? (order.service === 'shop' ? c.returnToShop : c.returnToSender) : c.reattempt })}</Txt>}
    <View style={{ gap: 8 }}>
      {([...(order.status === 'on_hold' ? ['reattempt', 'return'] as const : []), ...(order.canSupportTakeover ? ['support_takeover'] as const : [])]).map(action => {
        const title = action === 'support_takeover' ? c.supportTakeover : action === 'reattempt' ? c.reattempt : order.service === 'shop' ? c.returnToShop : c.returnToSender;
        return <Button key={action} title={title} variant={action === (suggested ?? 'reattempt') ? 'primary' : 'outline'}
          icon={action === 'support_takeover' ? 'hand-left-outline' : action === 'reattempt' ? 'refresh-outline' : 'return-up-back-outline'}
          loading={busy === action} disabled={!!busy || decisionReason.trim().length < 5 || (action === 'reattempt' && order.reattemptAllowed === false)}
          reason={action === 'reattempt' && order.reattemptAllowed === false ? c.err_reattempt_limit : busy ? c.wait_busy : c.reason_min5}
          onPress={() => confirm(action === 'support_takeover' ? c.supportTakeoverHint : c.resolveConfirm, () => act(action, `/admin/orders/${order.id}/resolve`,
            { action, reason: decisionReason.trim() }, () => setDecision({ id, reason: '' })), title, c.no)} />;
      })}
    </View>
  </Card>;
  const showCancelRow = ((isCustomer || isAdmin) && ['searching', 'assigned', 'at_pickup'].includes(order.status)) && order.service !== 'shop' && !(isCustomer && finding);
  // The vehicle as the customer looks for it at the kerb: its kind, then the car itself when the captain gave it.
  const vehicleLine = [order.driverVehicle && c[order.driverVehicle], order.driverCar && isolate(order.driverCar)].filter(Boolean).join(' · ') || undefined;
  const isWaiting = (isCustomer || mine) && waitingEndsAt != null && ['assigned', 'at_pickup'].includes(order.status);
  const waitingLeft = waitingEndsAt == null ? 0 : secondsUntil(waitingEndsAt, now, order.journey);
  const canExtend = isWaiting && isCustomer && order.ride?.graceExtended === false && order.recovery?.assignmentEpoch != null && waitingLeft > 0;
  const repeat = canOrderAgain(order, role) ? <Button title={c.orderAgain} icon="refresh-outline"
    onPress={() => router.push({ pathname: '/book', params: { again: String(order.id), service: order.service } })} /> : undefined;
  // The handover code goes only into a message the customer sends on purpose, while the order is live and past parcel pickup; /track never shows it.
  const codeToShare = isCustomer && live && !order.safetyHold && !hideParcelDeliveryCode && !['returning', 'on_hold'].includes(order.status) ? shareableCode(order.service, order.handoverCode) : null;
  const shareOrder = async (key: 'share' | 'share-wa' | 'share-code', withCode: boolean, phone: string | null) => {
    if (acting.current) return; // a second tap before the re-render would mint and share twice
    acting.current = true; setBusy(key); setActionError('');
    try {
      const url = sharedUrl?.id === id ? sharedUrl.url : `${API_URL}${(await api<{ path: string }>(`/orders/${order.id}/share`, {})).path}`;
      if (sharedUrl?.id !== id) { setSharedUrl({ id, url }); void reload(); }
      // WhatsApp first (+970/+972 alike); when it cannot open, the system share sheet takes the same text. The link stays visible to copy.
      const baseText = shareMessage(c, order.service, url, withCode ? codeToShare : null);
      const stopPostcode = cachedPostcode(order.dropoffPoint ?? order.pickupPoint, language)?.postcode;
      const text = stopPostcode ? `${baseText}\n${fill(c.sharePostcodeLine, { code: stopPostcode })}` : baseText;
      await sendToRecipient(phone, text,
        { open: link => Linking.openURL(link).catch(e => { throw e; }), share: message => Share.share({ message }).catch(() => undefined) });
    } catch (e) { setActionError(err(e)); } finally { acting.current = false; setBusy(null); }
  };
  const toDropoffForMaps = order.status === 'in_transit' || order.status === 'on_hold';
  const mapPoint = toDropoffForMaps ? order.dropoffPoint : order.pickupPoint;
  const navigate = () => {
    void openMaps(mapPoint ?? null, (toDropoffForMaps ? to : from)[language],
      toDropoffForMaps ? order.dropoffNote : order.pickupNote, c.mapsRegion)
      .then(ok => { if (!ok) setActionError(c.mapUnavailable); });
  };

  // A waiting job's one action sits in the sheet's footer: in the body, a closed sheet hid it (and made it inert).
  // A shop's total can change whenever its goods are not ready, also after a pickup problem reopens them.
  const dueLabel = cashOrder ? c.cashToCollect : c.total; // a digital rail is not collected at the door
  const cashLabel = order.shop && order.shop.state !== 'ready' ? `${dueLabel} ${c.shopEstimateShort}` : dueLabel;
  // A job notification opens this screen with the sheet closed: the money shows with the button that takes the job. On a
  // short upright window a docked footer would cover the map, so they lead the sheet's body and the sheet opens itself.
  const accept = isDriver && order.status === 'searching' ? <View style={{ gap: 8 }}>
    <Txt variant="label">{order.service === 'ride' ? fill(order.shared ? c.jobSharedSeats : c.jobPrivateRide, { n: order.option }) : c[order.service]}</Txt>
    <Txt variant="caption">{tripTitle(order, language, rtl)}</Txt>
    {!!order.scheduledFor && <Txt variant="caption">{fill(c.pickupAt, { t: time(order.scheduledFor) })}</Txt>}
    <Row gap={12} style={{ alignItems: 'flex-start' }}>{/* side by side: the closed sheet stays short over the map */}
      {([[cashLabel, dueCents / 100], [c.youEarn, captainShare]] as const).map(([label, amount]) => <View key={label} style={{ flex: 1 }}>
        <Txt variant="caption">{label}</Txt>
        <Txt variant="title">{money(amount)}</Txt>
      </View>)}
    </Row>
    {order.service === 'freight' && <FreightDetails order={order} />}
    <Button title={c.accept} icon="checkmark-circle-outline" loading={busy === 'accept'} disabled={!!busy || !work.known || offlineIdle || !canTake(work.orders, order.service, order, me?.user.vehicle ?? null)}
    reason={busy ? c.wait_busy : !work.known ? c.accept_wait_status : offlineIdle ? c.accept_go_online : order.service === 'parcel' && work.orders.every(o => o.service === 'parcel') ? c.accept_blocked_parcels : c.accept_blocked_exclusive}
    onPress={() => act('accept', `/jobs/${order.id}/accept`)} />
  </View> : null;
  const dockAccept = !shortUpright;
  const advanceTitle = rideAction === 'arrive' ? c.rideArrive
    : showRideTripCode ? cashOrder ? fill(c.tripCodeEndCollect, { p: money(dueCents / 100) }) : c.advance_in_transit_ride
    : doorStep && !doorDiffers ? fill(c.collectGotCash, { p: money(dueCents / 100) })
    : c[order.service === 'ride' && order.status === 'at_pickup' ? 'advance_at_pickup_ride'
      : order.service === 'ride' && order.status === 'in_transit' ? 'advance_in_transit_ride' : order.service === 'shop' && order.status === 'returning' ? 'advance_returning_shop' : `advance_${order.status}` as 'advance_assigned'];
  const compactSearch = isCustomer && finding && !offersAtPeek && !focusedPanel && !sheetShown && shortUpright;
  const tightSearch = compactSearch && viewportHeight < 440;
  // RIDE-05: a request nobody takes is never left searching in silence, with or without a dispatch round.
  const unanswered = finding && (order.dispatch ? order.dispatch.state === 'exhausted' : searchUnanswered(order, now));
  const waitLabel = isCustomer && searchMinutes >= 1 && !unanswered && <Txt variant="label">{fill(c.minutesShort, { m: searchMinutes })}</Txt>;
  const acceptCustomerOffer = (offer: NonNullable<Order['offers']>[number]) =>
    act(`offer${offer.driverId}`, `/orders/${order.id}/offers/${offer.driverId}/accept`, { expectedPrice: offer.price, expectedRevision: offer.revision });
  const declineCustomerOffer = (offer: NonNullable<Order['offers']>[number]) =>
    act(`decline${offer.driverId}`, `/orders/${order.id}/offers/${offer.driverId}/decline`, {});
  const offerList = isCustomer && order.status === 'searching' && !order.dispatch && order.offers?.length
    ? reassignedHigherOffer
      ? <ReassignedHigherOfferCard order={order} offer={reassignedHigherOffer} now={now} busy={busy}
        onAccept={acceptCustomerOffer} onKeepLooking={declineCustomerOffer}
        onCancel={openCancelSheet} />
      : <CustomerOffersPanel order={order} now={now} busy={busy} onAccept={acceptCustomerOffer} />
    : null;
  const offerRows = offersAtPeek && <View>
    {!reassignedHigherOffer && <Txt variant="label" header>{c.driverOffers}</Txt>}
    {offerList}
  </View>;
  const active = activeStatuses.includes(order.status);
  const recoveryBanner = orderRecoveryBanner({
    mine,
    hasRecovery: !!order.recovery,
    recoveryState: driverRecovery.state,
    recoveryOrderId: driverRecovery.orderId,
    actionError,
    pendingMessage: c.err_driver_command_pending,
    otherOrderMessage: c.err_driver_command_other_order,
  });
  const pickupPin = order.pickupPoint;
  const canFixPickup = !!customerView && pickupPin && !order.safetyHold && order.service !== 'shop'
    && order.pickedUpAt == null && !arrived && isServiceCity(order.pickupCity)
    && ['requested', 'searching', 'assigned'].includes(order.status);
  const decidePickup = (decision: 'accept' | 'decline') => proposal && act(`pickup-${decision}`,
    `/orders/${order.id}/pickup/decision`, { id: proposal.id, decision });
  // An active order is live, or it waits on someone: that state keeps its own amber plate, readable on the sign too.
  const statusBadge = railLive ? <Badge label={statusText(c, order, mine, now)} status={order.status} />
    : <Badge label={statusText(c, order, mine, now)} tone={stateLook.attention} icon="alert-circle-outline" />;
  const holdLines = order.status === 'on_hold' && <>
    {next && <Txt variant="caption">{next}</Txt>}
    {order.exceptionReason && <Txt variant="caption" style={{ color: palette.warn }}>{reasonLine(c.exceptionTitle, `reason_${order.exceptionReason}`)}</Txt>}
  </>;
  const waitingClock = isWaiting && <View style={styles.waiting}>
    <GraceClock endsAt={waitingEndsAt} now={now} journey={order.journey} extended={!!order.ride?.graceExtended} onEnd={setSlowNow} />
    {mine && extraWaitLeft > 0 && <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{fill(c.noShowExtraWaiting, { t: ltr(formatMmSs(extraWaitLeft)) })}</Txt>}
    {isCustomer && order.ride?.graceExtended && waitingLeft > 0 && <Txt variant="caption">{c.rideGraceExtended}</Txt>}
    {canExtend && <Button title={c.rideGraceExtend} icon="time-outline" variant="outline"
      disabled={!!busy} loading={busy === 'grace'} onPress={() => act('grace', `/orders/${order.id}/ride/grace-extension`, { expectedAssignmentEpoch: order.recovery!.assignmentEpoch })} />}
  </View>;
  const pickupProposalContent = mine && proposal && pickupPin && <View style={{ gap: space[2] }}>
    <Txt variant="title">{c.routeChangePickup}</Txt>
    <Txt>{fill(c.mAway, { m: ltr(String(Math.round(crowKm(pickupPin, proposal.point) * 1000))) })}</Txt>
    {!!proposal.note && proposal.note !== order.pickupNote && <Txt>{isolate(proposal.note)}</Txt>}
    <Button title={c.openLocation} variant="ghost" icon="location-outline" size="sm"
      onPress={() => openLink(`https://www.google.com/maps/search/?api=1&query=${proposal.point.latitude},${proposal.point.longitude}`)} />
    <Button title={c.destinationAccept} variant="secondary" loading={busy === 'pickup-accept'} disabled={!!busy} onPress={() => decidePickup('accept')} />
    <Button title={c.destinationDecline} variant="outline" loading={busy === 'pickup-decline'} disabled={!!busy} onPress={() => decidePickup('decline')} />
  </View>;
  const pickupProposalCard = pickupProposalContent && <Card>{pickupProposalContent}</Card>;
  const pickupProposalInline = pickupProposalContent && <View style={{ gap: space[2], borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: space[2] }}>{pickupProposalContent}</View>;
  const destinationCard = <DestinationChangeCard key={`destination-${order.id}`} order={order} customer={isCustomer} driver={!!mine} now={now}
    draft={visibleDestinationDraft} onDraftChange={updateDestinationDraft} onChange={next => {
      setData(next); if (isDriver) work.update(next);
    }} />;
  const destinationContext = order.destinationChange ? destinationCard : null;
  // Chat occupies the sheet, but timed actions remain immediately above the composer so a proposal or grace expiry cannot
  // pass unnoticed while the user is messaging.
  const chatContext = chatPanel && (pickupProposalInline || destinationContext || waitingClock) ? <View style={{ gap: space[2], marginBottom: space[2] }}>
    {pickupProposalInline}
    {destinationContext}
    {waitingClock}
  </View> : null;
  // A driver's next stop leads the closed sheet, as in ride-hail driver apps: Open in Maps goes there, so the sheet names it (UI compare, 22 Nov).
  // Not on hold: the item is kept safe while support decides, so there is no stop to head for yet.
  const stopAhead = !!mine && order.status !== 'on_hold' && !goodsWithSupport && !order.safetyHold;
  const stopLabel = order.status === 'returning' ? (order.service === 'shop' ? c.returnToShop : c.returnToSender) // returning goes back to the sender
    : order.status === 'in_transit' ? (order.service === 'ride' ? c.dropoff_ride : c.dropoff) : (order.service === 'ride' ? c.pickup_ride : c.pickup);
  // What is true of the trip right now, most urgent first, on one plate: only facts that add something (C4).
  const tripFacts = [
    next && !nearby && !hasFocusCard && order.status !== 'on_hold' && <FactRow key="next" icon="arrow-forward-circle-outline" strong>{next}</FactRow>,
    parcelManageable && !!order.returnRequestedAt && <FactRow key="return-requested" icon="checkmark-circle-outline">{c.returnRequested}</FactRow>,
    parcelManageable && order.status === 'on_hold' && (order.resendHold?.allowed === false
      ? <FactRow key="reattempt-limit" icon="alert-circle-outline" tone="attention">{c.err_reattempt_limit}</FactRow>
      : !!order.resendRequestedAt && <FactRow key="resend-requested" icon="checkmark-circle-outline">{c.resendRequested}</FactRow>),
    order.exceptionReason && order.status === 'returning' &&
      <FactRow key="reason" icon="alert-circle-outline" tone="attention">{reasonLine(c.exceptionTitle, `reason_${order.exceptionReason}`)}</FactRow>,
    nearby && <FactRow key="nearby" icon="walk-outline" strong>{fill(c.driverNearby, { m: 500 })}</FactRow>,
    live && eta && location && !location.stale && alerts.length > 0 && <Press key="roads" accessibilityRole="link" accessibilityLabel={`${c.roadAlert}: ${c.roads}`} onPress={() => router.push('/roads')}>
      <FactRow icon="warning-outline" tone="attention">{(rtl ? '\u200f' : '\u200e') + alerts.map(r => `${isolate(r.name)}: ${c[`road_${r.status!}`]}`).join(' · ')}</FactRow>
    </Press>,
    live && (avoids.length > 0 || through.length > 0) && <PlateRow key="checkpoints"><RouteCheckpoints avoids={avoids} through={through} /></PlateRow>,
    order.scheduledFor && (order.status === 'assigned' || order.status === 'at_pickup' || order.status === 'searching' && !booked)
      && <FactRow key="booked" icon="calendar-outline" strong>{fill(c.pickupAt, { t: time(order.scheduledFor) })}</FactRow>,
    // Tells the people following the courier why there is no ETA; the courier's own screen does not need it.
    live && order.sharedRun && !mine && location && !location.stale && <FactRow key="run" icon="layers-outline">{order.service === 'ride' ? c.sharedRideRun : c.courierRun}</FactRow>,
    // The icon follows the fix, not the poll: hidden at at_pickup when no fix exists yet; stale and weak-signal stay shown.
    live && order.driverId && !order.driverTrackingEnded && (!!location || !atPickup) && <FactRow key="signal" icon={!location || location.stale || location.reconnecting ? 'time-outline' : 'locate-outline'}
      tone={location?.stale || location?.reconnecting ? 'attention' : undefined}>{location
        ? fill(location.stale ? c.lastDriver : location.reconnecting ? c.driverSignalWeak : mine ? c.liveYou : c.liveDriver, { s: age < 60 ? fill(c.agoSeconds, { n: age }) : fill(c.agoMinutes, { n: Math.floor(age / 60) }) })
        : mine ? c.noYourLocation : c.noDriverLocation}</FactRow>,
  ].filter(Boolean);
  const body = <>
    {!dockAccept && !focusedPanel && accept}
    {!focusedPanel && pickupProposalCard}
    {canFixPickup && !focusedPanel && pickupPin && <View style={{ gap: space[2], marginBottom: space[2] }}>
      {!!proposal && <Txt variant="caption">{c.entry_pending}</Txt>}
      <Button title={c.fixPickup} icon="location-outline" variant="outline" size="sm" disabled={!!busy} loading={busy === 'pickup'}
        onPress={() => setPickupEditor(order.id)} />
      {pickupEditor === order.id && <PinSheet title={c.fixPickup} start={pickupPin} onClose={() => setPickupEditor(null)}
        pointIssue={point => !withinPickupCorrection(order.bookedPickupPoint ?? pickupPin, point) ? c.err_pickup_too_far
          : !withinCityRange(order.pickupCity, point) ? c.placeOutsideArea
          : point.latitude === pickupPin.latitude && point.longitude === pickupPin.longitude ? c.guidePinDrag : undefined}
        onConfirm={point => {
          setPickupEditor(null);
          void act('pickup', `/orders/${order.id}/pickup`, { point });
        }} />}
    </View>}
    {showSafety && <Safety key={`safety-${order.id}`} order={order} viewerId={me.user.id} driver={mine} onChange={setData}
      open={safetyOpen} onClose={() => closePanel('safety', () => setSafety({ id, open: false }))} />}
    {!safetyOpen && problemOpen && problemSheet?.mode === 'problem' &&
      <ProblemSheetCard order={order} dueCents={dueCents} waitingLeft={extraWaitLeft > 0 ? extraWaitLeft : waitingLeft}
        hasWaitingClock={isWaiting || extraWaitLeft > 0}
        canNoShow={!!rideNoShow} busy={!!busy}
        onCantFind={() => {
          // Through closePanel, like every panel exit: a bare setProblemSheet(null) leaves the panel key set.
          // The chat opens first, so the sheet state saved before Problem is still the one it returns to.
          openChat?.();
          closePanel('problem', () => setProblemSheet(null));
          if (openChat) return;
          if (!hearingMode && order.contact) openCall(order.customerName ?? c.customer, order.contact);
        }}
        onNoShow={() => setProblemSheet({ id, mode: 'no_show' })}
        onRoadClosed={() => { closePanel('problem', () => setProblemSheet(null)); router.push('/roads'); }}
        onRelease={reason => confirm(c.releaseConfirm, () => { closePanel('problem', () => setProblemSheet(null)); void act('release', `/orders/${order.id}/release`, { reason }, () => router.canGoBack() ? router.back() : router.replace('/')); }, c.release, c.no)}
        onBack={() => closePanel('problem', () => setProblemSheet(null))} />}
    {!safetyOpen && rideNoShow && problemSheet?.id === id && problemSheet.mode === 'no_show' &&
      <NoShowDecisionCard riderName={order.customerName}
        waitedSeconds={order.ride?.graceUntil && order.ride.arrivedAt ? (order.ride.graceUntil - order.ride.arrivedAt) / 1000 : 5 * 60}
        callsTried={callAttempts.id === id ? callAttempts.count : 0}
        messagesSent={captainMessages.id === id ? captainMessages.count : 0}
        busy={busy === 'no-show'}
        onLeave={() => { void act('no-show', `/orders/${order.id}/ride/no-show`, { reason: 'absent', expectedAssignmentEpoch: order.recovery?.assignmentEpoch }, () => { closePanel('problem', () => setProblemSheet(null)); setExtraWait(null); void work.reload(); }); }}
        onWaitMore={() => { setExtraWait({ id, until: Date.now() + 5 * 60_000 }); closePanel('problem', () => setProblemSheet(null)); }} />}
    {cancelOpen && !safetyOpen &&
      <CancelOrderCard key={`cancel-${order.id}`} order={order} busy={busy === 'cancel'}
        onKeep={() => closePanel('cancel', () => setCancelSheet({ id, open: false }))}
        onConfirmCancel={reason => { void act('cancel', `/orders/${order.id}/cancel`, reason ? { reason } : {}, () => { setSheetBeforePanel(null); setCancelSheet({ id, open: false }); }); }} />}
    {callTarget?.id === id && (isAdmin || contactVisible) && (callTarget.phone === order.contact || callTarget.phone === order.driverPhone) && <TripCallModal visible name={callTarget.name} phone={callTarget.phone}
      onDial={() => {
        const p = callTarget.phone;
        setCallAttempts(prev => ({ id, count: (prev.id === id ? prev.count : 0) + 1 }));
        setCallTarget(null);
        openLink(`tel:${p}`);
      }}
      onMessage={canChat ? () => { setCallTarget(null); openChat?.(); } : undefined}
      onClose={() => setCallTarget(null)} />}
    {!focusedPanel && <>
    {order.status === 'completed' && <Animated.View entering={reduced ? undefined : DONE}>
      <SignPanel style={styles.done}><Row gap={12}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Row gap={6}>
            <Ionicons name="checkmark-circle" size={iconSize.md} color={colors.onSign} />
            <Txt variant="title" style={{ flex: 1, color: colors.onSign }}>{statusText(c, order, mine)}</Txt>
          </Row>
          {!order.shop && <Txt variant="display" style={{ color: colors.onSign }}>{money(mine ? captainShare : isCustomer ? dueCents / 100 : order.price)}</Txt>}
          <Txt variant="caption" style={{ color: colors.onSignSoft }}>{[!order.shop && (!cashOrder && isCustomer && order.service !== 'parcel' ? c.total : mine ? c.youEarn : isCustomer && order.service !== 'parcel' ? c.cash : c.fare), time(order.status === 'completed' ? (order.completedAt ?? order.updatedAt) : order.updatedAt)].filter(Boolean).join(' · ')}</Txt>
        </View>
        <DoneArt name={order.shop ? 'bag' : order.service === 'ride' ? 'car' : order.service === 'freight' ? 'truck' : 'parcel'} size={92} rtl={rtl} fresh={now - (order.completedAt ?? order.updatedAt) < 10 * 60_000} />
      </Row></SignPanel>
    </Animated.View>}
    {order.status === 'completed' && isCustomer && <RateDriver order={order} busy={!!busy} onRate={body => act('rate', `/orders/${order.id}/rate`, body)} />}
    {order.status === 'completed' && isDriver && mine && <RateCustomer order={order} busy={!!busy} onRate={n => act('rate', `/orders/${order.id}/rate`, { customerRating: n })} />}

    {codeAtDoor && !codeSoon && <Plate><PlateRow pad>{codes}</PlateRow></Plate>}
    {!!later && <Plate><PlateRow pad>
      {!live && <Txt variant="h1">{fill(c.scheduledFor, { t: time(later) })}</Txt>}
      <Txt variant="caption">{c.scheduledHint}</Txt>
      {isCustomer && order.service === 'parcel' && (moving === null
        ? <View style={{ marginTop: space[3] }}><Button title={c.changeTime} variant="outline" size="sm" icon="time-outline"
          onPress={() => { const slots = scheduleSlots(); setMoving(slots.includes(later) ? later : slots[0] ?? null); }} /></View>
        : <View style={{ marginTop: space[3], gap: space[2] }}>
          <SlotPicker slots={scheduleSlots()} value={moving} onChange={setMoving} />
          <Row gap={8} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>{/* a disabled Save carries its reason underneath, and large text moves Keep to its own line */}
            <Button title={c.saveTime} size="sm" loading={busy === 'schedule'} disabled={!!busy || moving === later} reason={busy ? c.wait_busy : c.time_unchanged}
              onPress={() => act('schedule', `/orders/${order.id}/schedule`, { scheduledFor: moving }, () => setMoving(null))} />
            <Button title={c.keepTime} variant="ghost" size="sm" disabled={!!busy} reason={c.wait_busy} onPress={() => setMoving(null)} />
          </Row>
        </View>)}
    </PlateRow></Plate>}
    {parcelManageable && !order.resendRequestedAt && order.resendHold?.allowed !== false && order.status === 'on_hold' && !!order.exceptionReason && (exceptionReasons as string[]).includes(order.exceptionReason) && exceptionNextAction[order.exceptionReason as ExceptionReason] === 'reattempt' &&
      <View style={{ marginBottom: space[3] }}><Button title={c.reattempt} icon="refresh-outline" loading={busy === 'resend'} disabled={!!busy}
        onPress={() => act('resend', `/orders/${order.id}/resend-request`, { attempt: order.resendHold?.attempt })} /></View>}
    {order.shop && isCustomer && <ShopCustomerPanel key={`shop-${order.id}`} order={order} onReload={reload} />}
    {order.shop && mine && atPickup && !order.safetyHold &&
      <ShopHandover key={`${order.id}:${order.shop.readySnapshotId ?? ''}:${order.proofVersion ?? ''}`} order={order} onChange={setData} onReload={reload} />}
    {doorStep && <CaptainCollectCard order={order} commissionRate={rate} payerName={collectPayerName}
      differentAmountOpen={doorEditOpen} onToggleDifferentAmount={() => {
        if (doorEditOpen) { setDoorEdit({ context: proofContext, open: false }); setDoor({ context: proofContext, text: null, reason: null }); }
        else setDoorEdit({ context: proofContext, open: true });
      }} />}
    {digitalDoor && <CaptainDigitalPaymentCard order={order} />}
    {showRideTripCode && <CaptainTripCodePanel riderName={order.customerName || c.customer} dueCents={dueCents}
      paymentMethod={order.paymentMethod} paymentSettlement={order.paymentSettlement}
      onSupport={() => router.push({ pathname: '/support', params: { order: String(order.id) } })} />}
    {/* Driver offers (SPEC-driver-offers.md): cheapest first, with what the customer needs to choose a driver. */}
    <FreightDetails order={order} />
    {!focusedPanel && isCustomer && order.status === 'searching' && !order.dispatch && order.offers && !offersAtPeek && (order.offers.length === 0
      ? <Plate><PlateRow pad>
        <Txt variant="title" header>{c.driverOffers}</Txt>
        <Txt variant="caption">{fill(c.noOffers, { p: money(order.price) })}</Txt>
      </PlateRow></Plate>
      : <View style={{ marginBottom: space[3] }}><Txt variant="title" header>{c.driverOffers}</Txt>{offerList}</View>)}

    {!live && <Appear index={1}><View style={styles.map}>
        <RouteMap pickup={pickup} dropoff={dropoff} focus={['assigned', 'at_pickup', 'returning'].includes(order.status) ? 'pickup' : 'dropoff'} pickupTitle={from[language]} dropoffTitle={to[language]}
          driver={order.driverLocation} driverVehicle={order.driverVehicle} driverTitle={order.driverName} road={road} approach={approach} closed={closed}
          stale={!!location?.stale} height={220} />
      </View></Appear>}
    {cancelled && <OrderEnded order={order} mine={!!isCustomer} />}
    {live && showEta && eta && !etaLeads && !stopAhead && <View style={{ marginBottom: space[3] }}><EtaLine eta={eta} km={km} now={now} slow={alerts.length > 0} toPickup={toPickup} /></View>}
    {tripFacts.length > 0 && <Plate>{tripFacts}</Plate>}

    {order.driverName && (isAdmin || (isCustomer && !live && contactVisible)) ? <Appear index={3}>
      <Plate><PlateRow pad>
        <CaptainCard title={isAdmin ? c.driver : c.yourDriver} name={order.driverName} rating={order.driverRating}
          vehicle={vehicleLine} vehicleKind={order.driverVehicle} plate={order.driverPlate ?? undefined} approved={isCustomer}
          onCall={order.driverPhone ? () => openLink(`tel:${order.driverPhone}`) : undefined} />
      </PlateRow></Plate>
    </Appear> : null}

    {/* Over the live map the sheet header already names the customer: only the extra contacts stay here (A53, 8 Nov). */}
    {(isAdmin || (mine && contactVisible)) && order.contact
      && (isAdmin || !live || (order.pickupContact && order.pickupContact !== order.contact) || !!order.recipientPhone) ? <Appear index={3}>
      <Plate>
        {(isAdmin || !live) && <PlateRow pad><Person title={c.customer} name={order.customerName ?? ''} phone={order.contact} /></PlateRow>}
        {order.pickupContact && order.pickupContact !== order.contact && <PlateRow pad>
          <Person title={c.pickupContact} name={order.pickupContact} phone={order.pickupContact} />
        </PlateRow>}
        {!!order.recipientPhone && <PlateRow pad>
          <Person title={c.recipient} name={order.recipientName || order.recipientPhone} phone={order.recipientPhone} />
        </PlateRow>}
      </Plate>
    </Appear> : null}

    {!codeAtDoor && codes}
    </>}

    {/* Codes sit above the chat: they are what the customer needs at the door. One mounted chat keeps its draft and announces while a panel is open. */}
    <Plate style={[focusedPanel && !chatPanel && styles.away, chatPanel && styles.chatPlate]}>
    {(isAdmin || ((isCustomer || mine) && contactVisible && !pushed.driverChanged)) && order.driverId &&
      <Chat key={`${me.user.id}:${order.id}:${chatAssignment}`} orderId={order.id} assignment={chatAssignment} queueState={chatOutbox} canWrite={canChat} live={activeStatuses.includes(order.status)}
        open={openChatKey === chatKey} hideClosedRow={hasMessageTool} peerName={mine ? (order.customerName ?? c.customer) : (order.driverName ?? c.driver)}
        minThreadHeight={Math.max(200, Math.round(viewportHeight * 0.42))}
        onHeight={chatEnd} newMessages={newMessages} readKey={readKey} onUnread={handleUnread}
        onOpenChange={open => { if (!canChat) setOpenChatKey(open ? chatKey : null); else if (open) openChat?.(); else closeChat(); }}
        messagesOnly={hearingMode} onToggleMessagesOnly={() => {
          const on = !hearingMode;
          messagesTouched.current = id;
          setMessagesOnly({ id, on });
          if (accountId !== null) void saveMessagesOnly(accountId, on).catch(() => undefined);
        }}
        onMyMessageCount={count => setCaptainMessages(prev => prev.id === id && prev.count === count ? prev : { id, count })}
        context={chatContext} />}

    {!focusedPanel && <>
    {destinationCard}
    {/* What only support can settle comes right after the people to call, before the order's record. */}
    {order.status === 'on_hold' && goodsDecision}
    {isAdmin && order.status === 'returning' && <Card tone="warn">
      <Txt variant="title">{c.confirmReturnTitle}</Txt>
      {(order.supportReturnRequired || order.supportHasGoods) && <Txt variant="caption" style={{ marginTop: 4, color: palette.warn }}>
        {order.supportHasGoods ? c.supportHasGoodsAdmin : c.supportReturnPendingAdmin}
      </Txt>}
      <Field label={c.proofResetReason} value={decisionReason} maxLength={500} disabled={!!busy}
        onChangeText={reason => setDecision({ id, reason })} />
      <View style={{ gap: 8 }}>
        {([
          ['confirm_sender_return', undefined, order.service === 'shop' ? c.confirmReturnShop : c.confirmReturn, order.service === 'shop' ? c.confirmReturnShopHint : c.confirmReturnHint],
          // Who brought the goods decides the captain's office leg: recorded by the button, never assumed.
          ['confirm_office_return', 'captain', c.confirmOfficeReturnCaptain, c.confirmOfficeReturnHint],
          ['confirm_office_return', 'staff', c.confirmOfficeReturnStaff, c.confirmOfficeReturnStaffHint],
          ['confirm_office_return', 'support', c.confirmOfficeReturnSupport, c.confirmOfficeReturnSupportHint],
          // Support collected the goods mid-return: recorded when they change hands, before any closure (Sol recheck of PR 101).
          ['support_takeover', undefined, c.supportTakeover, c.supportTakeoverHint],
        ] as const).filter(([action, carrier]) => action === 'support_takeover' ? !order.supportHasGoods
          : !(order.supportReturnRequired || order.supportHasGoods) || carrier === 'support').map(([action, carrier, title, hint]) => <Button key={`${action}-${carrier ?? ''}`} title={title} variant="outline" icon={action === 'support_takeover' ? 'hand-left-outline' : 'checkmark-done-outline'}
          loading={busy === `${action}-${carrier ?? ''}`} disabled={!!busy || decisionReason.trim().length < 5} reason={busy ? c.wait_busy : c.reason_min5}
          onPress={() => confirm(order.returnCash && action !== 'support_takeover'
            ? `${hint}\n${fill(action === 'confirm_sender_return' ? c.returnCashByCaptain : c.returnCashByOffice, { p: money(order.returnCash.cents / 100) })}` : hint, () => act(`${action}-${carrier ?? ''}`, `/admin/orders/${order.id}/resolve`,
            { action, ...(carrier && { carrier }), reason: decisionReason.trim() },
            () => setDecision({ id, reason: '' })), title, c.no)} />)}
      </View>
    </Card>}

    <OrderSection key={`details-${order.id}`} label={c.details} icon="list-outline">
      <RouteLine from={from[language]} to={to[language]} fromNote={order.pickupNote} toNote={order.dropoffNote} ride={order.service === 'ride'} />
      {!!order.pickupPoint && <PostcodeLine point={order.pickupPoint} address={[from[language], order.pickupNote].filter(Boolean).join(' · ')} tone="subtle" />}
      {!!order.dropoffPoint && <PostcodeLine point={order.dropoffPoint} address={[to[language], order.dropoffNote].filter(Boolean).join(' · ')} tone="subtle" />}
      {activeStatuses.includes(order.status) && (!live || order.assignedAt || order.pickedUpAt) && <View style={styles.divider}>
        {(mine || !live) && <JourneyRail step={railStep} label={c.tripProgress} live={railLive} />}
        {(order.assignedAt || order.pickedUpAt) && <Txt variant="caption" style={(mine || !live) && { marginTop: 8 }}>
          {[`${c.requested} ${time(order.createdAt)}`, order.assignedAt && `${c.driverAssigned} ${time(order.assignedAt)}`,
            order.pickedUpAt && `${c.in_transit} ${time(order.pickedUpAt)}`].filter(Boolean).join(' · ')}
        </Txt>}
      </View>}
      <View style={styles.divider}>
          {!!order.detail && <Detail label={c.details} value={isolate(order.detail)} />}
          {order.service === 'ride' && order.shared && <Detail label={c.rideKind} value={c.rideShared} />}
          {order.service !== 'shop' && <Detail label={order.service === 'ride' ? order.shared ? c.seats : c.passengers : c.size} value={order.service === 'ride' ? order.option : c[order.option as 'small']} />}
          {order.service === 'parcel' && parcelPieceCountText(c.parcelPiecesValue, order.pieceCount) && <Detail label={c.parcelPieces} value={parcelPieceCountText(c.parcelPiecesValue, order.pieceCount)!} />}
          {order.service === 'parcel' && <Detail label={c.parcelPriority} value={order.priority === 'same_day' ? c.priority_same_day : c.priority_standard} />}
          {order.loadingHelp && <Detail label={c.loadingHelp} value={c.yes} />}
          <Detail label={c.payWith} value={cashOrder ? c.cash : railStatusLine(c, order, language, fill)} />
          <Detail label={c.issued} value={time(order.createdAt)} />
          {/* a cancelled order was never charged and pays the driver nothing (earnings count finished jobs only) */}
          {/* A shop order's total is the goods plus both fees, collected at the door (its fee lines are in the shop card). */}
          {!(isCustomer && order.shop) && !(order.status === 'completed' && (!order.discount && isCustomer || isAdmin) && !order.shop) &&
            <Detail label={order.discount > 0 || cancelled || returned ? c.fare : c.total} value={money(order.shop ? order.shop.cashAgorot / 100 : order.price)} strong={!order.discount && !cancelled && !returned} />}
          {order.discount > 0 && <Detail label={c.promoDiscount} value={money(-order.discount)} />}
          {order.discount > 0 && !isAdmin && !cancelled && !returned && !(isCustomer && order.status === 'completed') && <Detail label={!cashOrder ? c.total : isDriver ? c.cashToCollect : c.youPayCash} value={money(order.price - order.discount)} strong />}
          {isCustomer && returned && !order.shop && cashOrder && <Detail label={c.youPayCash} value={money(0)} strong />}
          {order.returnCash && <Detail label={order.returnCash.from === 'office' ? c.returnCashOffice : c.returnCash} value={money(order.returnCash.cents / 100)} strong />}
          {isDriver && !cancelled && !returned && !accept && !(mine && order.status === 'completed') && <Detail label={c.youEarn} value={money(captainShare)} strong />}
          {isAdmin && !cancelled && order.commission != null && <Detail label={c.commission} value={money(order.commission)} />}
          {order.collected && (isAdmin || isDriver) && <Detail label={c.doorCollectedShort} value={money(order.collected.cents / 100)} />}
          {order.collected?.reason && (isAdmin || isDriver) && <Detail label={c.doorReasonShort} value={c[`variance_${order.collected.reason}`]} />}
      </View>
    </OrderSection>
    {parcelManageable && (recipientOpen ? <PlateRow pad style={{ gap: space[2] }}>
      <Field label={c.recipientName} icon="person-outline" value={recipientName} onChangeText={setRecipientName} maxLength={60} />
      <Field label={c.recipientPhone} icon="call-outline" value={recipientPhone} onChangeText={setRecipientPhone} keyboardType="phone-pad" placeholder={c.recipientPhoneHint} />
      <Row gap={8} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Button title={c.save} size="sm" loading={busy === 'recipient'} disabled={!!busy}
          onPress={() => act('recipient', `/orders/${order.id}/recipient`, { recipientName: recipientName.trim(), recipientPhone: recipientPhone.trim() }, () => setRecipientOpen(false))} />
        <Button title={c.cancel} variant="ghost" size="sm" disabled={!!busy} onPress={() => setRecipientOpen(false)} />
      </Row>
    </PlateRow> : <PlateRow><ListRow label={c.editRecipient} icon="person-outline" expanded={false}
      onPress={() => { setRecipientName(order.recipientName ?? ''); setRecipientPhone(order.recipientPhone ?? ''); setRecipientOpen(true); }} /></PlateRow>)}
    {isCustomer && (live || order.sharing) && <OrderSection key={`sharing-${order.id}`} label={c.trackingLink} icon="link-outline">
      <View style={{ gap: 8 }}>
      <Txt variant="caption">{c.shareHint}</Txt>
      {sharedUrl?.id === id && <Txt variant="caption" selectable>{sharedUrl.url}</Txt>}
      {live && <Button title={c.shareTracking} icon="share-social-outline" variant="outline" loading={busy === 'share'} disabled={!!busy} reason={c.wait_busy}
        onPress={() => shareOrder('share', false, null)} />}
      {live && !!order.recipientPhone && <Button title={codeToShare ? c.shareWithCode : c.shareRecipient} icon="logo-whatsapp" variant="ghost" loading={busy === 'share-wa'} disabled={!!busy} reason={c.wait_busy}
        onPress={() => shareOrder('share-wa', true, order.recipientPhone ?? null)} />}{/* the recipient gets the live link on WhatsApp, no SMS provider (SPEC-parcel-recipient.md) */}
      {live && !order.recipientPhone && !!codeToShare && <Button title={c.shareWithCode} icon="share-social-outline" variant="ghost" loading={busy === 'share-code'} disabled={!!busy}
        onPress={() => shareOrder('share-code', true, null)} />}
      {order.sharing && <Button title={c.stopSharing} variant="ghost" size="sm" loading={busy === 'unshare'}
        onPress={() => act('unshare', `/orders/${order.id}/share/revoke`, {}, () => { setSharedUrl(null); })} />}
      </View>
    </OrderSection>}
    {(isCustomer || isAdmin) && (order.service === 'parcel' || order.service === 'freight') && <CustodyChain orderId={order.id} />}
    {parcelManageable && !order.returnRequestedAt && ['at_pickup', 'in_transit', 'on_hold'].includes(order.status) && <PlateRow>
      <ListRow label={c.returnRequest} icon="arrow-back-outline" action loading={busy === 'return'} disabled={!!busy}
        onPress={() => act('return', `/orders/${order.id}/return-request`, {})} />
    </PlateRow>}
    {order.status === 'completed' && (isCustomer || mine || isAdmin) &&
      <PlateRow><ListRow label={c.viewReceipt} icon="receipt-outline" onPress={() => router.push(`/receipt/${order.id}`)} /></PlateRow>}
    {canSendAnother(order, role) && <PlateRow><ListRow label={c.sendAnother} icon="add-circle-outline"
      onPress={() => router.push({ pathname: '/book', params: { again: String(order.id), keep: 'pickup', service: order.service } })} /></PlateRow>}
    {maneuver && <PlateRow><ListRow label={c.helpWithOrder} icon="help-circle-outline"
      onPress={() => router.push({ pathname: '/help', params: { order: orderCode(order.id) } })} /></PlateRow>}
    {showCancelRow && <PlateRow><ListRow label={c.cancelOrder} danger icon="close-circle-outline" disabled={!!busy}
      onPress={() => isCustomer ? openCancelSheet() : confirm(c.cancelConfirm, () => act('cancel', `/orders/${order.id}/cancel`), c.cancelOrder, c.no)} /></PlateRow>}
    </>}
    </Plate>
    {!focusedPanel && <>

    {fareChange && (isCustomer || mine) && <Card>
      <Txt variant="title">{c.destinationAcceptedFare}</Txt>
      <Txt>{fill(c.destinationReview, { old: money(fareChange.before.dueMinor / 100), next: money(fareChange.after.dueMinor / 100) })}</Txt>
      <Txt variant="caption">{fill(c.destinationGross, { old: money(fareChange.before.grossMinor / 100), next: money(fareChange.after.grossMinor / 100) })}</Txt>
      <Txt variant="caption">{fill(c.destinationDiscounts, { old: money(fareChange.before.discountMinor / 100), next: money(fareChange.after.discountMinor / 100) })}</Txt>
      <Txt variant="caption">{c.destinationCash}</Txt>
    </Card>}

    {isAdmin && order.ride && ['assigned', 'at_pickup'].includes(order.status)
      && (order.ride.arrivedAt == null || order.ride.boardingLocked) && <Card tone="warn">
      <Txt variant="title">{order.ride.arrivedAt == null ? c.rideArrivalOverride : boarding ? c.rideBoardingRotate : c.rideBoardingReset}</Txt>
      <Txt variant="caption" style={{ marginTop: 4, marginBottom: 12 }}>{order.ride.arrivedAt == null ? c.rideArrivalOverrideHint : boarding ? c.rideBoardingRotateHint : c.rideBoardingResetHint}</Txt>
      <Field label={c.proofResetReason} value={resetReason} maxLength={500} disabled={!!busy}
        onChangeText={reason => setProofReset({ id: resetFor, reason, done: false })} />
      {([
        ...(order.ride.arrivedAt == null ? [{ key: 'ride-arrival', title: c.rideArrivalOverride, endpoint: 'arrival/override' }] : []),
        ...(order.ride.boardingLocked ? [{ key: 'ride-reset', title: boarding ? c.rideBoardingRotate : c.rideBoardingReset, endpoint: 'boarding-reset' }] : []),
      ]).map(action => <Button key={action.key} title={action.title} variant="outline" loading={busy === action.key}
        disabled={!!busy || resetReason.trim().length < 5} reason={busy ? c.wait_busy : c.reason_min5}
        onPress={() => confirm(c.rideRecoveryConfirm, () => act(action.key, `/admin/orders/${order.id}/${action.endpoint}`,
          { reason: resetReason.trim(), ...(action.key === 'ride-arrival' ? { expectedAssignmentEpoch: order.recovery?.assignmentEpoch ?? undefined } : boarding ? { rotate: true, expectedAssignmentEpoch: order.recovery?.assignmentEpoch, expectedPinRevision: boarding.pinRevision } : {}) }, () => setProofReset({ id: resetFor, reason: '', done: true })), action.title, c.no)} />)}
    </Card>}

    {isAdmin && ['searching', 'assigned', 'at_pickup'].includes(order.status) && <AdminAssign order={order} busy={!!busy} act={act} />}

    {order.status !== 'on_hold' && goodsDecision}

    {/* Rides and parcel pickup/delivery codes lock after five wrong tries; "the rider has no code" respects the lock (SHIP-04/05, D-7). */}
    {canReopenProof && <Card>
      <Txt variant="title">{c.proofResetTitle}</Txt>
      <Txt variant="caption" style={{ marginTop: 4, marginBottom: 12 }}>{c.proofResetHint}</Txt>
      <Field label={c.proofResetReason} value={resetReason} maxLength={500} disabled={!!busy}
        onChangeText={reason => setProofReset({ id: resetFor, reason, done: false })} />
      <Button title={c.proofResetAction} variant="outline" icon="refresh-outline" loading={busy === 'proof-reset'}
        disabled={!!busy || resetReason.trim().length < 5} reason={busy ? c.wait_busy : c.reason_min5}
        onPress={() => confirm(c.proofResetConfirm, () => act('proof-reset', `/admin/orders/${order.id}/proof-reset`,
          { reason: resetReason.trim() }, () => setProofReset({ id: resetFor, reason: '', done: true })), c.proofResetAction, c.no)} />
      {proofReset.id === resetFor && proofReset.done && <View accessibilityLiveRegion="polite" style={{ marginTop: 10 }}>
        <Txt variant="caption" style={{ color: palette.olive }}>{c.proofResetDone}</Txt>
      </View>}
    </Card>}

    {order.shop && isAdmin && <ShopAdminPanel order={order} onChange={setData} />}
    {isAdmin && order.fareUnpaid && <UnpaidFareCard key={`fare-${order.id}`} order={order} commissionCents={order.fareUnpaid.commissionCents} onDone={reload} />}
    {isAdmin && order.pickupPayReview && <PickupPayReviewCard key={`pickup-pay-${order.id}`} orderId={order.id} fareCents={Math.round(order.price * 100)} review={order.pickupPayReview} onDone={reload} />}
    {isAdmin && order.blockReview && <BlockReviewCard order={order} review={order.blockReview} me={me!.user.id} now={now} onDone={reload} />}
    {isAdmin && order.status === 'returned' && order.service !== 'ride' && <OfficePanel orderId={order.id} shop={order.service === 'shop'} />}

    <View style={{ gap: 8 }}>

      {isCustomer && boarding?.locked && ['assigned','at_pickup'].includes(order.status) && <ErrorText>{c.rideBoardingLocked}</ErrorText>}
      {mine && activeStatuses.includes(order.status) && <>
        {order.service === 'ride' && order.status === 'in_transit' && !order.safetyHold && <Button title={c.rideNoCode} variant="ghost" size="sm" disabled={!!busy}
          onPress={() => confirm(c.rideNoCodeConfirm, () => act('advance', `/orders/${order.id}/advance`, { noCode: true }), c.rideNoCodeAction, c.no)} />}
        {/* The arrived step went through without a location at the pickup, so no wait is running: the captain can start it here, and a refusal says what is missing. */}
        {order.service === 'ride' && order.status === 'at_pickup' && !order.ride?.arrivedAt && order.recovery?.assignmentEpoch != null && !order.safetyHold && <>
          <Txt variant="caption">{c.rideArrivalHint}</Txt>
          <Button title={c.rideArrive} variant="outline" icon="location-outline" disabled={!!busy} loading={busy === 'arrive'}
            onPress={() => act('arrive', `/orders/${order.id}/arrive`, { expectedAssignmentEpoch: order.recovery!.assignmentEpoch! })} />
        </>}
        {rideNoShow && !focusedPanel && <Button title={c.rideNoShow} variant="outline" disabled={!!busy} loading={busy === 'no-show'}
          onPress={() => openProblemSheet('no_show')} />}
        {!order.safetyHold && ((order.status === 'at_pickup' && order.service !== 'shop') || order.status === 'in_transit') && order.service !== 'ride' && <Plate style={styles.lone}><OrderSection key={`problem-${order.id}-${order.status}`} label={atPickup ? c.pickupProblem : c.reportProblem} icon="alert-circle-outline">
          {/* SHIP-17: at the pickup check a damaged parcel is a refusal with its own sub-reason, so `damaged` is not offered there */}
          <FilterChips label={atPickup ? c.pickupProblem : c.reportProblem} items={(order.service === 'shop' ? [...shopExceptionReasons] : atPickup ? [...exceptionReasons.filter(k => k !== 'damaged'), pickupRefusal] : exceptionReasons)
            .map(key => ({ key, label: atPickup ? c[`pickup_${key}` as keyof typeof c] : c[`reason_${key}` as keyof typeof c] }))} value={problem.reason}
            onChange={reason => setProblem(p => ({ ...p, reason: reason as typeof p.reason, detail: undefined }))} />
          {problem.reason === pickupRefusal && <FilterChips label={c.refusalPick} items={pickupRefusalDetails.map(key => ({ key, label: c[`refusal_${key}`] }))} value={problem.detail as PickupRefusalDetail}
            onChange={detail => setProblem(p => ({ ...p, detail: detail as PickupRefusalDetail }))} />}
          <Field label={c.problemNote} value={problem.note} maxLength={200} disabled={!!busy} onChangeText={note => setProblem(p => ({ ...p, note }))} />
          <Button title={atPickup ? c.pickupProblem : c.reportProblem} variant="outline" icon="alert-circle-outline" loading={busy === 'problem'}
            disabled={!!busy || order.service === 'shop' && order.status === 'in_transit' && !sealsReady(order, seals) || problem.reason === pickupRefusal && !problem.detail}
            reason={busy ? c.wait_busy : problem.reason === pickupRefusal && !problem.detail ? c.refusalPick : c.shopSealsNeeded}
            onPress={() => confirm(atPickup ? c.pickupConfirm : c.reportConfirm, () => act('problem', `/orders/${order.id}/exception`,
              { reason: problem.reason, ...(problem.reason === pickupRefusal && { detail: problem.detail }), note: problem.note.trim(), ...shopProof }, () => setProblem({ reason: 'absent', note: '' })), atPickup ? c.pickupProblem : c.reportProblem, c.no)} />
        </OrderSection></Plate>}
        {!order.safetyHold && (order.status === 'assigned' || atPickup) && !focusedPanel && <Button title={c.problemButton} variant="outline" icon="alert-circle-outline" loading={busy === 'release'}
          onPress={() => openProblemSheet('problem')} />}
      </>}

      {order.pairBlocked !== undefined && (isCustomer || mine) && <PairBlock blocked={order.pairBlocked} captain={isCustomer} busy={busy === 'pair'} disabled={!!busy}
        onChange={blocked => act('pair', `/orders/${order.id}/pair-block`, { blocked })} />}

      {isCustomer && order.dispute && !(order.shop?.review === 'open' && order.dispute.status === 'open' && !order.dispute.credit) && <Card tone={order.dispute.status === 'open' ? 'warn' : 'olive'}>
        <Txt variant="title">{order.dispute.status === 'open' ? c.disputeOpen : c.disputeResolved}</Txt>
        {!!order.dispute.resolution && <Txt variant="caption" style={{ marginTop: 4 }}>{order.dispute.reason}</Txt>}
        <Txt variant="caption" style={{ marginTop: 4 }}>{order.dispute.resolution ?? order.dispute.reason}</Txt>
        {order.dispute.credit && <Txt variant="label" selectable style={{ marginTop: 6 }}>{fill(c.disputeCredit, { r: money(order.dispute.credit.amount), code: order.dispute.credit.code })}</Txt>}
      </Card>}
      {canDispute && !order.dispute && <Plate style={styles.lone}>
        {!reportOpen && !disputeReason && <PlateRow><ListRow label={c.disputeTitle} icon="flag-outline" expanded={false} onPress={() => setReport({ id, open: true })} /></PlateRow>}
        <PlateRow pad>
          <Txt variant="caption">{c.disputeHint}</Txt>
          {(reportOpen || !!disputeReason) && <View style={{ marginTop: space[2] }}>
            <Field label={c.disputeReason} value={disputeReason} multiline maxLength={1000} disabled={!!busy}
              onChangeText={reason => setDispute({ id, reason })} />
            <Button title={c.disputeSend} variant="outline" icon="flag-outline" loading={busy === 'dispute'} disabled={!!busy || disputeReason.trim().length < 10} reason={busy ? c.wait_busy : c.reason_min10}
              onPress={() => act('dispute', `/orders/${order.id}/dispute`, { reason: disputeReason.trim() }, () => setDispute({ id, reason: '' }))} />
          </View>}
        </PlateRow>
      </Plate>}

    </View>
    </>}
  </>;
  // The metres to the turn are never cut: where the buttons leave too little beside them, they go under the buttons.
  const turnBelow = largeText || width - 208 < 110 * textScale;
  // clamp, not numberOfLines: a plain line cap is dropped past 1.35x, and the driving banner must not grow over the map
  const turn = maneuver && <>
    <Txt variant="h2" clamp={1} style={{ color: colors.onBanner }}>{maneuverDistance(maneuver.metres, c)}</Txt>
    <Txt variant="label" clamp={turnBelow ? 2 : 3} style={{ color: colors.onBanner }}>{maneuverText(maneuver.step, c)}</Txt>
  </>;
  // Open work happens on the map: it fills the screen and the rest of the order sits on the sheet over it.
  if (live) return <View pointerEvents={mapHostActive() ? 'box-none' : 'auto'} style={{ flex: 1, backgroundColor: mapHostActive() ? 'transparent' : palette.paper }}>
    <RouteMap fill shared tilt tiltHidden={sheetShown && !side} pickup={pickup} dropoff={dropoff} focus={nextStop} pickupTitle={from[language]} dropoffTitle={to[language]}
      journey={journey}
      driver={order.driverLocation} driverVehicle={order.driverVehicle} driverTitle={order.driverName} road={road} approach={approach} closed={closed} stale={!!location?.stale}
      // Keep route labels above the sheet rim on wide tablets. The measured peek clears the controls themselves,
      // while one label line needs a little extra camera padding to avoid landing under the sheet header.
      insets={{ top: topBar, bottom: peek + space[6], ...(side && (rtl ? { left: SIDE_SHEET } : { right: SIDE_SHEET })) }}
      fallbackInsets={{ top: topBar, bottom: peek, ...(side && (rtl ? { left: SIDE_SHEET } : { right: SIDE_SHEET })) }} padding={44} follow={mine} eta={showEta && eta ? etaChip(eta) : null}
      stopLabels={{ pickup: order.pickupNote || from[language], dropoff: order.dropoffNote || to[language] }} />
    <SafeAreaView edges={['top']} pointerEvents="box-none" style={[styles.topBar, side && (rtl ? { left: SIDE_SHEET, right: 0 } : { right: SIDE_SHEET })]} onLayout={e => { const h = Math.ceil(e.nativeEvent.layout.height); setTopBar(prev => prev === h ? prev : h); }}>
      {maneuver ? <View accessibilityLiveRegion="polite" style={styles.nav}>
        <Row gap={space[3]}>
          <IconButton icon={rtl ? 'arrow-forward' : 'arrow-back'} label={c.back} onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
          <Ionicons name={maneuverIcon(maneuver.step)} size={36} color={palette.clay} />
          <View style={{ flex: 1 }}>{!turnBelow && turn}</View>
          {safetyButton}
        </Row>
        {/* Large text or a narrow phone: the distance and the road take the width under the buttons instead of a tall narrow column between them. */}
        {turnBelow && turn}
      </View> : <ControlStrip across>
        <IconButton icon={rtl ? 'arrow-forward' : 'arrow-back'} label={c.back} onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
        <View style={styles.topPill}>
          <Txt variant="label" numberOfLines={1}>{orderCode(order.id)}</Txt>
          {!accept && <Txt variant="micro" numberOfLines={1}>{`${c[order.service]}${order.shared ? ` · ${c.shared}` : ''}`}</Txt>}
        </View>
        {topSafetyButton}
        {topHelpButton}
      </ControlStrip>}
    </SafeAreaView>
    <MapSheet open={sheetShown} onOpenChange={handleSheetOpenChange} onPeek={setPeek} topClearance={topBar} expandedRatio={cancelOpen || problemOpen ? 0.66 : sheet.full} onRefresh={reload} scrollRef={sheetScroll} onBodyHeight={chatEnd} onBodyScroll={chatScrolled}
      scrollHeader={!focusedPanel && (active || finding)} compactFooter={compactSearch} openHeaderScrolls
      notices={<>
    {/* In the header, not the body: a closed sheet hides its body, and a refused action must still say why. */}
    <ErrorText>{recoveryBanner?.suppressActionError ? '' : (rideStep(order) === 'locked' || order.safetyHold) && actionError === c.err_wrong_boarding_code ? c.rideBoardingPinWrong : actionError}</ErrorText>
    {error && <View accessibilityLiveRegion="polite" style={{ marginBottom: space[2] }}><Banner icon="refresh-outline" text={c.updatesPaused} tone="attention" action={c.retry} onAction={() => { void reload(); }} /></View>}
    {recoveryBanner?.kind === 'checking' && <View accessibilityLiveRegion="polite" style={{ marginBottom: space[2] }}><Banner icon="sync-outline" text={c.bookingRecoveryChecking} tone="neutral" /></View>}
    {order.proofLocked && (!isAdmin || canReopenProof) && <View style={{ marginBottom: space[2] }}><Banner icon="lock-closed-outline" tone="attention" role="alert" {...isAdmin ? { text: c.proofResetHint } // the admin is support: the reset is on this page
      : { text: c.err_proof_locked, action: c.support, onAction: () => router.push({ pathname: '/support', params: { order: String(order.id) } }) }} /></View>}
    {recoveryBanner?.kind === 'pending' && <View accessibilityLiveRegion="polite" style={{ marginBottom: space[2] }}><Banner icon="cloud-upload-outline" text={c.err_driver_command_pending} tone="attention" action={c.retry} onAction={() => { setActionError(''); void (error ? reload() : driverRecovery.retry()); }} /></View>}
    {recoveryBanner?.kind === 'other_order' && <View accessibilityLiveRegion="polite" style={{ marginBottom: space[2] }}><Banner icon="alert-circle-outline" text={c.err_driver_command_other_order} tone="attention" action={orderCode(recoveryBanner.orderId)} onAction={() => router.push(`/order/${recoveryBanner.orderId}`)} /></View>}
    {showSafety && order.safetyReport?.status === 'open' && !safetyOpen && <Txt variant="label">{c.safetyReported}</Txt>}
    {order.safetyHold && <View style={{ marginBottom: space[2] }}><Note icon="shield-outline" tone="attention">{c.safetyPaused}</Note></View>}
      </>}
      header={<View style={{ paddingBottom: focusedPanel || offersAtPeek || tightSearch ? 4 : 10 }}>
    {/* Booked ahead is neither finding nor active: without this the closed sheet is a bare grip. */}
    {!focusedPanel && !!booked && <Row gap={8} style={{ marginBottom: 4 }}>
      <Ionicons name="calendar-outline" size={18} color={palette.forest} />
      <Txt variant="h2" numberOfLines={2} style={{ flex: 1 }}>{fill(c.scheduledFor, { t: time(booked) })}</Txt>
    </Row>}
    {/* P-Searching (G2): the state line, then the offers at peek; Help is the top bar's, Cancel the footer's. */}
    {!focusedPanel && finding && !accept && <View style={{ gap: offersAtPeek || tightSearch ? 4 : 8, paddingBottom: offersAtPeek || tightSearch ? 0 : 8 }}>{/* the wait is the sender's: a captain's sheet is the money and Accept */}
      <Row gap={10}>
        {tightSearch ? <Ionicons name="hourglass-outline" size={iconSize.sm} color={palette.forest} /> : isCustomer && <Radar color={palette.forest} size={offersAtPeek || compactSearch ? 32 : 40}><Ionicons name="hourglass-outline" size={offersAtPeek ? 16 : 18} color={palette.forest} /></Radar>}
        <Txt variant={tightSearch ? 'caption' : compactSearch ? 'label' : 'h2'} header style={tightSearch ? { flex: 1, color: palette.ink, fontFamily: face.semibold } : { flex: 1 }}>{c.findingTitle}</Txt>
        {!compactSearch && waitLabel}
      </Row>
      {/* Keep a growing minute count from wrapping the title below the closed sheet's edge. */}
      {compactSearch && waitLabel}
      {/* Addressed to the sender; a driver or admin viewing the same order reads the title only. */}
      {isCustomer && (unanswered || !!order.scheduledFor && now > order.scheduledFor) && <Txt variant="caption">{unanswered ? c.dispatchExhausted : c.scheduledMissed}</Txt>}
      {isCustomer && unanswered && <Button title={c.dispatchRetry} disabled={!!busy} loading={busy === 'dispatch-retry'}
        onPress={() => act('dispatch-retry', `/orders/${order.id}/${order.dispatch ? 'dispatch/retry' : 'search-again'}`)} />}
      {offerRows}
    </View>}
        {!focusedPanel && activeStatuses.includes(order.status) && (mine ? <View style={styles.drive}>
          <Row gap={8} style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
            {statusBadge}
            {/* Directions replace the plate that names the order; a captain with several parcels still sees which one this is. */}
            {!!maneuver && <Txt variant="micro">{orderCode(order.id)}</Txt>}
          </Row>
          {holdLines}
          {stopAhead && <NextStop label={stopLabel} place={(order.status === 'in_transit' ? to : from)[language]} note={order.status === 'in_transit' ? order.dropoffNote : order.pickupNote}
            person={order.service === 'shop' && order.status !== 'in_transit' ? undefined : order.customerName} dropoff={order.status === 'in_transit'} eta={showEta && eta ? etaShort(c, eta, alerts.length > 0) : undefined} km={showEta && km != null ? `${kmLabel(km)} ${c.km}` : undefined} />}
          {!stopAhead && !!order.customerName && <Txt variant="title">{isolate(order.customerName)}</Txt>}
          {waitingClock}
          <DrivingTools lead={stopAhead && (doorLater || !advanceShown || arrivalFar || parcelFarKm !== null)} onNavigate={goodsWithSupport ? undefined : navigate}
            onMessage={openChat} newMessages={newMessages} onCall={!hearingMode && order.contact ? () => openCall(order.customerName || c.customer, order.contact!) : undefined} callName={order.customerName ?? ''} />
          {!goodsWithSupport && !mapPoint && <Txt variant="caption">{c.navigateLandmark}</Txt>}
        </View> : <>
          <SignPanel style={styles.liveHead}>
            {etaLeads && eta ? <>
              <Row gap={8} style={{ flexWrap: 'wrap' }}>
                {statusBadge}
              </Row>
              <EtaLine eta={eta} km={km} now={now} slow={alerts.length > 0} toPickup={toPickup} hero sign />
            </> : showParcelPickupCard ? (
              <Txt variant="h1" header style={{ color: colors.onSign }}>{pickupHeadline}</Txt>
            ) : order.status === 'on_hold' ? (
              <Row gap={space[2]} style={{ alignItems: 'center' }}>
                <Ionicons name="alert-circle-outline" size={22} color={stateLook.attention.mark} />
                <Txt variant="h1" header style={{ flex: 1, color: colors.onSign }}>{statusText(c, order, mine, now)}</Txt>
              </Row>
            ) : (
              <Txt variant="h1" header style={{ color: colors.onSign }}>{statusText(c, order, mine, now)}</Txt>
            )}
            <JourneyRail step={railStep} label={c.tripProgress} live={railLive} sign />
          </SignPanel>
          {holdLines}
          {showParcelPickupCard && <SenderPickupCodeCard order={order} dueCents={dueCents}
            waitingLeft={isWaiting ? waitingLeft : null} />}
          {showBoarding && boardingPin && <OrderCode digits={boardingPin} label={c.rideBoardingCode} hint={c.rideBoardingHint} selectable />}
          {!showParcelPickupCard && waitingClock}
          {codeSoon && <View>{codes}</View>}
          {isCustomer && order.driverName && <CaptainCard name={order.driverName} rating={order.driverRating}
            vehicle={vehicleLine} vehicleKind={order.driverVehicle} plate={order.driverPlate ?? undefined} approved onMessage={openChat} newMessages={newMessages}
            onCall={!hearingMode && order.driverPhone ? () => openCall(order.driverName!, order.driverPhone!) : undefined} />}
        </>)}
      </View>}
      footer={focusedPanel ? undefined : accept && dockAccept ? <BoundedFooter>{accept}</BoundedFooter> : doorLater ? <BoundedFooter>
        <Button title={advanceTitle} size="lg" icon="arrow-forward-circle-outline" variant="outline" loading={!!busy} disabled={!!busy} onPress={openDoor} />
      </BoundedFooter> : mine && active && (advanceShown || goodsWithSupport) ? <BoundedFooter><View style={{ gap: space[2] }}>
        {order.shop && order.status === 'in_transit' && !order.safetyHold && <SealToggles order={order} value={seals} onChange={setSeals} />}
        {doorStep && doorEditOpen && <>
          <Field label={fill(c.doorCollected, { p: money(dueCents / 100) })} icon="cash-outline" value={doorText} keyboardType="decimal-pad" maxLength={10}
            onChangeText={text => setDoor({ context: proofContext, text, reason: null })} disabled={!!busy || advanceLocked === proofContext}
            error={doorText.trim() && !doorValid ? c.doorInvalid : undefined} />
          {doorDiffers && <>
            <Txt variant="label">{c.doorReasonShort}</Txt>{/* names the chips; the button's reason below says to pick one */}
            <FilterChips label={c.doorReasonShort} items={doorReasons.map(key => ({ key, label: c[`variance_${key}`] }))} value={doorOwn.reason ?? ('' as VarianceReason)}
              disabled={!!busy || advanceLocked === proofContext} onChange={reason => setDoor({ context: proofContext, text: doorOwn.text, reason })} />
          </>}
        </>}
        {needsCode && (showRideTripCode || needsParcelPickupCode
          ? <CodeField label={codeLabel} length={4} value={code} onChangeText={setCode} disabled={!!busy || advanceLocked === proofContext} />
          : <Field label={codeLabel} icon="key-outline" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" maxLength={4} placeholder="0000"
            disabled={!!busy || advanceLocked === proofContext} />)}
        {needsCode && !busy && advanceLocked === proofContext && <Txt variant="caption">{c.codeHeldForRetry}</Txt>}
        {/* The button's reason changes while focus stays in the code field: said when it becomes the reason shown. */}
        <SayWhenShown text={advanceShown && advanceDisabled && !advanceLoading && advanceReason === c.codeFourDigits ? c.codeFourDigits : ''} />
        {order.status === 'returning' && order.supportHasGoods && <Txt variant="caption">{c.supportHasGoodsDriver}</Txt>}
        {order.status === 'returning' && order.returnCash?.from === 'office' && <Txt variant="caption">{fill(c.returnCashCaptainOwes, { p: money(order.returnCash.cents / 100) })}</Txt>}
        {rideAction === 'arrive' && !order.safetyHold && arrivalFar && <Txt variant="caption">{fill(c.rideArrivalFar, { km: kmLabel(arrivalKm!), m: RIDE_ARRIVAL_RADIUS_METERS })}</Txt>}
        {rideAction === 'arrive' && !order.safetyHold && <Txt variant="caption">{c.rideArrivalHint}</Txt>}
        {parcelFarKm !== null && !order.safetyHold && <Txt variant="caption">{farFill(c.parcelPickupFar, c.parcelPickupFarCity)}</Txt>}
        {rideAction === 'locked' && <ErrorText>{c.rideBoardingLocked}</ErrorText>}{/* announced when it appears; the locked button repeats nothing */}
        {advanceShown && <Button title={advanceTitle} size="lg"
          icon="arrow-forward-circle-outline" variant={arrivalFar || parcelFarKm !== null ? 'outline' : 'primary'} loading={advanceLoading} disabled={advanceDisabled}
          reason={advanceReason}
          onPress={() => rideAction === 'arrive' ? act('arrive', `/orders/${order.id}/arrive`, { expectedAssignmentEpoch: order.recovery?.assignmentEpoch ?? undefined })
            : parcelFarKm !== null ? confirm(farFill(c.parcelPickupFarConfirm, c.parcelPickupFarCityConfirm), () => act('advance', `/orders/${order.id}/advance`, { code }), c.continue, c.no)
            : act('advance', `/orders/${order.id}/advance`, { code })} />}
      </View></BoundedFooter> : isCustomer && finding && order.service !== 'shop' && !reassignedHigherOffer ? <BoundedFooter>
        <Button title={offersAtPeek ? c.offerCancelFree : c.cancelOrder} size={tightSearch ? 'sm' : 'md'} variant={offersAtPeek ? 'ghost' : 'outline'} icon="close-circle-outline" loading={busy === 'cancel'}
          onPress={openCancelSheet} />
      </BoundedFooter> : undefined}>
      {body}
    </MapSheet>
  </View>;
  return <View style={{ flex: 1, backgroundColor: palette.paper }}><Screen onRefresh={reload} footer={repeat}>
    <Header title={orderCode(order.id)} subtitle={`${c[order.service]}${order.shared ? ` · ${c.shared}` : ''}`} back right={helpButton} />
    {/* on its own line: beside the title, a long status left the order number no room on narrow screens and at large text */}
    {order.status === 'completed' || finding || activeStatuses.includes(order.status) ? null
      : <View style={{ marginTop: -6, marginBottom: 10 }}>{(() => {
        const yourTurn = isCustomer && order.shop?.state === 'awaiting_approval';
        return yourTurn
          ? <>
            <Row style={{ marginBottom: space[2] }}><Badge label={c.shopYourTurn} status={order.status} tone={stateLook.attention} icon="alert-circle-outline" /></Row>
            <JourneyRail step={railStep} label={c.tripProgress} live={false} />
          </>
          : <Row><Badge label={statusText(c, order, mine, now)} status={order.status} /></Row>;
      })()}</View>}
    {/* A failed cancel must still say so once the order left the map layout; the map header does this at peek (15 Dec review). */}
    <ErrorText>{recoveryBanner?.suppressActionError ? '' : actionError}</ErrorText>
    {/* completed: the banner below already says it, with the time; a second badge one line above only echoes */}
    {error && <View accessibilityLiveRegion="polite" style={{ marginBottom: space[2] }}><Banner icon="refresh-outline" text={c.updatesPaused} tone="attention" action={c.retry} onAction={() => { void reload(); }} /></View>}
    {body}
  </Screen></View>;
}

// Uber-style safety toolkit: emergency numbers work without Wind's server; a report reaches Wind's safety team.
const emergency = [['police', '100', 'shield-outline'], ['ambulance', '101', 'medkit-outline'], ['civilDefence', '102', 'flame-outline']] as const;
function Safety({ order, viewerId, driver, onChange, open, onClose }: {
  order: Order; viewerId: number; driver: boolean; onChange: (order: Order) => void; open: boolean; onClose: () => void;
}) {
  const { palette } = useTheme();
  const { c, err } = useCopy();
  // only a ride passenger sits through the driving; nothing is preselected but the neutral "other"
  const kinds = order.service === 'ride' && !driver ? safetyKinds : safetyKinds.filter(key => key !== 'unsafe_driving');
  const [kind, setKind] = useState<SafetyKind>('other');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [callFailure, setCallFailure] = useState('');
  const [sendFailure, setSendFailure] = useState<{ text: string; filedAt?: number }>();
  const sending = useRef(false);
  const report = order.safetyReport;
  const latestReport = useRef(report);
  useEffect(() => { latestReport.current = report; }, [report]);

  async function send(revision: number) {
    if (sending.current || revision !== apiSessionRevision()) return;
    sending.current = true;
    setBusy(true); setSendFailure(undefined);
    try {
      const next = await sendSafetyReport(order, viewerId, c, revision, { kind, note: note.trim() });
      if (!next || revision !== apiSessionRevision()) return;
      const recent = latestReport.current, filedAt = next.safetyReport?.filedAt;
      // An old POST reply can arrive after the poll saw the same report resolved, or a later report.
      if (filedAt === undefined || recent?.filedAt === undefined || recent.filedAt < filedAt
        || recent.filedAt === filedAt && (recent.status === 'open' || next.safetyReport?.status === 'resolved')) onChange(next);
      haptic.success(); setNote('');
    } catch (e) {
      if (revision === apiSessionRevision()) { haptic.error(); setSendFailure({ text: err(e), filedAt: report?.filedAt }); }
    } finally { sending.current = false; setBusy(false); }
  }
  if (!open) return null;
  return <Card tone="warn">
    <Row gap={8} style={{ marginBottom: 4 }}>
      <Ionicons name="shield-checkmark" size={22} color={palette.warn} />
      <Txt variant="title" style={{ flex: 1 }}>{c.safety}</Txt>
      <IconButton icon="close" label={c.close} onPress={onClose} />
    </Row>
    <Txt variant="caption" style={{ marginBottom: 10 }}>{c.safetyEmergencyHint}</Txt>
    <View style={{ gap: 8, marginBottom: 14 }}>
      {emergency.map(([key, number, icon]) => <Button key={key} title={c[key]} trailing={number} icon={icon} variant="danger"
        onPress={() => { Linking.openURL(`tel:${number}`).catch(() => setCallFailure(c.callUnavailable)); }} />)}
    </View>
    {report?.status === 'open' ? <View>
      <Txt variant="title">{c.safetyReported}</Txt>
      <Txt variant="caption" style={{ marginTop: 4 }}>{c.safetyReportedHint}</Txt>
    </View> : <>
      {report && <Txt variant="caption" style={{ marginBottom: 10 }}>{`${c.safetyResolved}: ${report.resolution ?? ''}`}</Txt>}
      <Txt variant="title" style={{ marginBottom: 8 }}>{c.safetyReport}</Txt>
      <FilterChips label={c.safetyReport} items={kinds.map(key => ({ key, label: c[`safety_${key}`] }))} value={kind} onChange={setKind} />
      <Field label={c.problemNote} value={note} maxLength={300} multiline disabled={busy} onChangeText={setNote} />
      <Button title={c.safetySend} icon="alert-circle-outline" variant="outline" loading={busy} disabled={busy} reason={c.wait_busy}
        onPress={() => {
          const revision = apiSessionRevision();
          confirm(c.safetyConfirm, () => { void send(revision); }, c.safetySend, c.no);
        }} />
    </>}
    <ErrorText>{callFailure || (report?.status !== 'open' && sendFailure?.filedAt === report?.filedAt ? sendFailure?.text : '')}</ErrorText>
  </Card>;
}

type Message = { id: number; mine: boolean; role: 'customer' | 'driver'; body: string; createdAt: number };
const quickReplies = ['qrHere', 'qrTwoMin', 'qrLandmark', 'qrCorner'] as const;

// OrderDetail is keyed by account and order. Keep the queue alive when a driver change resets the
// composer so a late response removes only its own entry, even after the new chat has queued a text.
function useChatOutbox(userId?: number) {
  const sessionRevision = apiSessionRevision();
  const [store] = useState(() => {
    if (userId == null) return null;
    const credential = apiSessionCredential();
    return accountOutboxStore(userId, {
      read: () => storage.get(outboxKey(userId), true),
      write: value => storage.set(outboxKey(userId), value, true),
      exclusive: (run, lock) => storage.exclusive(run, lock),
      canWrite: async () => credential !== null && credential === apiSessionCredential()
        && sessionRevision === apiSessionRevision() && (await storage.get('token', true)) === credential
        && credential === apiSessionCredential() && sessionRevision === apiSessionRevision(),
    }, Date.now, sessionRevision);
  });
  const [unsent, setUnsent] = useState<Unsent[]>(() => store?.list ?? []);
  const [loaded, setLoaded] = useState(!store);
  const keep = (list: Unsent[]) => store?.save(list) ?? Promise.resolve(false);
  useEffect(() => {
    let mounted = true;
    if (!store) return () => { mounted = false; };
    const unsubscribe = store.subscribe(() => { if (mounted) setUnsent(store.list); });
    let refreshTimer: ReturnType<typeof setInterval> | null = null;
    const syncTimer = () => {
      if (!mounted) return;
      const shouldPoll = Platform.OS === 'web' || store.readFailed;
      if (shouldPoll && refreshTimer === null) refreshTimer = setInterval(load, 5_000);
      if (!shouldPoll && refreshTimer !== null) { clearInterval(refreshTimer); refreshTimer = null; }
    };
    const load = () => {
      void store.load().then(() => {
        if (!mounted) return;
        setUnsent(store.list); setLoaded(true);
      }).then(syncTimer);
    };
    load();
    return () => { mounted = false; unsubscribe(); if (refreshTimer !== null) clearInterval(refreshTimer); };
  }, [store]);
  return { store, unsent, keep, loaded };
}

// In-trip chat: Uber/Careem/WhatsApp-style conversation when active, collapsible history section for admin/finished trips.
function Chat({ orderId, assignment, queueState, canWrite, live, open, hideClosedRow, peerName, minThreadHeight, onOpenChange, onHeight, messagesOnly, onToggleMessagesOnly, onMyMessageCount, context, newMessages = 0, readKey, onUnread }: {
  newMessages?: number; readKey: string; onUnread?: (unread: { chat: string; count: number }) => void;
  queueState: ReturnType<typeof useChatOutbox>;
  assignment: string;
  orderId: number; canWrite: boolean; live: boolean; open?: boolean; hideClosedRow?: boolean; peerName?: string; minThreadHeight?: number;
  onOpenChange?: (open: boolean) => void; onHeight?: () => void;
  messagesOnly?: boolean; onToggleMessagesOnly?: () => void; onMyMessageCount?: (count: number) => void; context?: ReactNode;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, err, language, rtl } = useCopy();
  const { stamp } = useFormat();
  const { width } = useWindowDimensions();
  const textScale = useTextScale();
  const { data, error, reload, setData } = useApi<Message[]>(`/orders/${orderId}/messages`, live ? 5000 : undefined);
  // Announce only new messages from the other side; a live region around the list would re-read it every poll.
  const seen = useRef<number | null>(null);
  const revision = apiSessionRevision();
  useEffect(() => {
    if (data && onMyMessageCount) onMyMessageCount(data.filter(m => m.mine).length);
  }, [data, onMyMessageCount]);
  useEffect(() => {
    const last = data?.at(-1);
    if (!last) return;
    // Every new message from the other side, in order and as one announcement (Android cuts a reading short with the next).
    const since = seen.current;
    const fresh = since === null ? [] : data!.filter(m => m.id > since && !m.mine);
    if (fresh.length) announce(fresh.map(m => `${c[m.role]}: ${m.body}`).join('. '), { revision });
    seen.current = last.id;
  }, [data, c, revision]);
  // Told in words and a number on the row and the message button: until now only a screen reader heard a new message while the chat was closed.
  useEffect(() => {
    if (!data || !onUnread) return;
    if (open) readUpTo(readKey, lastTheirs(data));
    onUnread({ chat: readKey, count: open ? 0 : newFromThem(readKey, data) });
  }, [readKey, data, open, onUnread]);
  const [draft, setDraft] = useState('');
  const [sending, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const { store, unsent, keep, loaded } = queueState;
  const busy = sending || !loaded;
  // A text the server lists as mine, newer than what was on screen when it was queued, landed although its reply was lost.
  const landedList = data ? delivered(unsent, orderId, data, assignment) : [];
  const landedIds = new Set(landedList.map(u => u.requestId));
  const landed = landedList.map(u => u.requestId).join();
  useEffect(() => {
    if (!landed) return;
    const ids = landed.split(',');
    void keep(store?.list.filter(u => !ids.includes(u.requestId)) ?? []);
  }, [landed]); // eslint-disable-line react-hooks/exhaustive-deps -- keep only writes the outbox; `landed` is the whole input
  async function send(body: string) {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true); setFailure('');
    const newest = data?.at(-1)?.id ?? (data ? 0 : null); // null: the history is not loaded, so delivery cannot be inferred
    const outcome = await sendText({ list: store?.list ?? [], orderId, assignment, body: text, now: Date.now() + serverOffset(), afterId: newest,
      latest: () => store?.list ?? [], save: keep, post: entry => api<Message[]>(`/orders/${orderId}/messages`, { body: entry.body, requestId: entry.requestId, expectedAssignment: entry.assignment }) });
    if (outcome.state === 'sent') {
      setData(outcome.reply);
      if (body === draft) setDraft('');
      haptic.success();
    } else if (outcome.state === 'full') setFailure(c.chatOutboxFull);
    else {
      haptic.error(); setFailure(err(outcome.error));
      if (outcome.state === 'refused') setDraft(text); // never delivered: give the words back to edit or copy
      else if (outcome.durable && body === draft) setDraft(''); // it waits below as "not sent yet", with its own resend
    }
    setBusy(false);
  }
  const mineUnsent = unsent.filter(u => u.orderId === orderId && !landedIds.has(u.requestId));
  const recent = [...new Map((data ?? []).map(m => [m.id, m])).values()].slice(-20);
  // Keep Chat mounted when hidden behind the CaptainCard/DrivingTools button so draft, outbox and unread polling stay live.
  if (hideClosedRow && !open) return null;
  // a closed chat with nothing in it is a card that says "nothing here"; a closed one with history still shows
  if (!canWrite && !recent.length && !error && !mineUnsent.length) return null;
  const compactHeader = width < 400 || textScale > wrapAbove;
  const canSend = !busy && !!draft.trim();
  const messagesOnlyControl = canWrite && onToggleMessagesOnly && (
    <Check checked={!!messagesOnly} pill onChange={() => onToggleMessagesOnly()} label={c.chatMessagesOnlyShort} accessibilityLabel={c.chatMessagesOnlySub} />
  );
  const thread = <>
    {error && !data ? <Loading failed onRetry={reload} error={error} /> : recent.length === 0
      ? <Txt variant="caption" style={{ marginBottom: space[2] }}>{c.chatEmpty}</Txt>
      : <View style={styles.chatList}>
        {recent.map((m, i) => {
          const showRole = !m.mine && (i === 0 || recent[i - 1].mine || recent[i - 1].role !== m.role);
          return <View key={m.id} style={[styles.bubble, { alignSelf: m.mine === rtl ? 'flex-start' : 'flex-end', backgroundColor: m.mine ? palette.forest : palette.muted }]}
            accessible accessibilityLabel={aloud(`${m.mine ? c.you : c[m.role]}: ${m.body}${comma(language)}${stamp(m.createdAt)}`)}>
            {showRole && <Txt variant="micro" style={styles.bubbleMeta}>{c[m.role]}</Txt>}
            <Txt style={{ color: m.mine ? palette.onFill : palette.ink }}>{isolate(m.body)}</Txt>
            <Txt variant="micro" style={m.mine ? styles.bubbleMetaMine : styles.bubbleMeta}>{stamp(m.createdAt)}</Txt>
          </View>;
        })}
      </View>}
    {/* Unknown legacy recipients and previous assignments are discard-only. Never display their text in a new chat. */}
    {mineUnsent.map(u => u.assignment !== assignment
      ? <Button key={u.requestId} variant="ghost" size="sm" title={c.chatDiscardPrevious} disabled={busy}
          onPress={() => confirm(c.chatDiscardConfirm, () => { void keep(without(store?.list ?? [], u.requestId)); }, c.chatDiscard, c.cancel)} />
      : <View key={u.requestId} style={[styles.bubble, styles.unsent, { alignSelf: rtl ? 'flex-start' : 'flex-end' }]}>
      <Txt accessibilityLabel={`${c.you}: ${u.body}${comma(language)}${c.chatNotSent}`}>{isolate(u.body)}</Txt>
      <Row gap={12} style={{ marginTop: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        <Txt variant="micro" style={{ color: palette.warn }}>{c.chatNotSent}</Txt>
        {canWrite && <Press accessibilityLabel={`${c.chatResend}: ${u.body}`} disabled={busy} onPress={() => send(u.body)} style={styles.unsentAction}>
          <Txt variant="label" style={{ color: palette.forest }}>{c.chatResend}</Txt>
        </Press>}
        <Press accessibilityLabel={`${c.chatDiscard}: ${u.body}`} disabled={busy} style={styles.unsentAction}
          onPress={() => confirm(c.chatDiscardConfirm, () => { void keep(without(store?.list ?? [], u.requestId)); }, c.chatDiscard, c.cancel)}>
          <Txt variant="label" style={{ color: palette.secondary }}>{c.chatDiscard}</Txt>
        </Press>
      </Row>
    </View>)}
    {error && data && <>{/* the history and the draft stay; say newer messages may be missing */}
      <ErrorText>{c.chatPaused}</ErrorText>
      <Button title={c.retry} icon="refresh" variant="ghost" size="sm" onPress={reload} />
    </>}
    {context}
    {canWrite && <>
      <View style={styles.chatComposerArea}>
        <View style={styles.quickRail}>
          <Rail label={c.chatQuickReplies} gap={space[2]} contentStyle={{ paddingVertical: 2 }}>
            {quickReplies.map(key => <Press key={key} accessibilityLabel={`${c.send}: ${c[key]}`} disabled={busy} onPress={() => send(c[key])} style={styles.quick}>
              <Txt variant="label" numberOfLines={1} style={{ color: palette.ink }}>{c[key]}</Txt>
            </Press>)}
          </Rail>
        </View>
        {/* Send sits beside the pill field, as in messaging apps: below it, the keyboard would cover it while typing. */}
        <Row gap={space[2]} style={{ alignItems: 'flex-end' }}>
          <View style={{ flex: 1 }}><Field bare label={c.chatMessage} placeholder={c.chatMessage} value={draft} onChangeText={setDraft} maxLength={500} multiline disabled={busy} /></View>
          <Press accessibilityLabel={c.send} accessibilityState={{ busy }} disabled={!canSend} dim={false} onPress={() => send(draft)}
            style={[styles.send, !canSend && { backgroundColor: palette.muted }]}>
            {busy ? <ActivityIndicator size="small" color={palette.secondary} />
              : <Ionicons name="send" size={iconSize.lg} color={canSend ? palette.onFill : palette.secondary} style={rtl ? { transform: [{ scaleX: -1 }] } : undefined} />}
          </Press>
        </Row>
      </View>
    </>}
    <ErrorText>{failure}</ErrorText>
  </>;
  if (canWrite && open) {
    return <PlateRow onLayout={onHeight} style={styles.chatFocused}>
      <View style={styles.chatHeaderWrap}>
        <Row gap={space[2]} style={styles.chatHeaderRow}>
          <Avatar name={peerName || c.messages} size={32} />
          <Txt variant="title" numberOfLines={1} style={{ flex: 1 }}>{isolate(peerName || c.messages)}</Txt>
          {!compactHeader && messagesOnlyControl}
          <IconButton icon="close" label={c.close} tone="muted" onPress={() => onOpenChange?.(false)} />
        </Row>
        {compactHeader && messagesOnlyControl && <View style={{ alignSelf: rtl ? 'flex-end' : 'flex-start' }}>{messagesOnlyControl}</View>}
        <Txt variant="caption" style={styles.chatPrivacy}>{c.chatPrivacyNote}</Txt>
      </View>
      <View style={[styles.chatThreadWrap, !!minThreadHeight && { minHeight: minThreadHeight }]}>
        {thread}
      </View>
    </PlateRow>;
  }
  return <OrderSection label={c.messages} value={newMessages ? fill(c.chatNew, { n: newMessages }) : undefined} icon="chatbubbles-outline" open={open} onOpenChange={onOpenChange} onHeight={onHeight}>
    <Txt variant="caption" style={[styles.chatPrivacy, { marginBottom: space[2] }]}>{c.chatPrivacyNote}</Txt>
    {messagesOnlyControl && <View style={{ marginBottom: space[2], alignSelf: rtl ? 'flex-end' : 'flex-start' }}>{messagesOnlyControl}</View>}
    {thread}
  </OrderSection>;
}

function OrderSection({ label, value, icon, children, open, onOpenChange, onHeight }: {
  label: string; value?: string; icon: React.ComponentProps<typeof ListRow>['icon']; children: React.ReactNode;
  open?: boolean; onOpenChange?: (open: boolean) => void; onHeight?: () => void;
}) {
  const styles = useStyles();
  const [localOpen, setLocalOpen] = useState(false);
  const expanded = open ?? localOpen;
  const toggle = () => {
    const next = !expanded;
    if (onOpenChange) onOpenChange(next);
    else setLocalOpen(next);
  };
  return <PlateRow onLayout={onHeight}>
    <ListRow label={label} value={value} icon={icon} expanded={expanded} onPress={toggle} />
    {expanded && <View style={styles.sectionBody}>{children}</View>}
  </PlateRow>;
}

/** Where the driver goes next, marked as on the map and the route line, with who is there and how long it takes. */
function NextStop({ label, place, note, person, dropoff, eta, km }: { label: string; place: string; note?: string; person?: string; dropoff: boolean; eta?: string; km?: string }) {
  const { palette } = useTheme();
  const { rtl, language } = useCopy();
  const large = useTextScale() > wrapAbove; // the town keeps the whole line; the minutes go under it
  const who = person ? `${label} · ${isolate(person)}` : label;
  return <Row gap={12} style={{ alignItems: 'flex-start' }}>
    <View style={{ paddingTop: 3 }}><StopMark end={dropoff} size={20} hole={palette.paper} /></View>
    <View accessible accessibilityLabel={aloud([who, place, note].filter(Boolean).join(comma(language)))} style={{ flex: 1, minWidth: 0 }}>
      <Txt variant="caption">{who}</Txt>
      <Txt variant="h1">{place}</Txt>
      {!!note && <Txt variant="label" numberOfLines={2} style={{ color: palette.secondary }}>{isolate(note)}</Txt>}
      {!!eta && large && <Txt variant="h2" style={{ fontVariant: ['tabular-nums'] }}>{km ? `${eta} · ${km}` : eta}</Txt>}
    </View>
    {!!eta && !large && <View style={{ alignItems: rtl ? 'flex-start' : 'flex-end', paddingTop: 24 }}>
      <Txt variant="h2" style={{ fontVariant: ['tabular-nums'] }}>{eta}</Txt>
      {!!km && <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{km}</Txt>}
    </View>}
  </Row>;
}

function Person({ title, name, sub, plate, phone, approved, onChat, onCall }: { title?: string; name: string; sub?: string; plate?: string; phone?: string | null; approved?: boolean; onChat?: () => void; onCall?: () => void }) {
  const { c, openLink } = useCopy();
  return <PersonRow title={title} name={name} initial={name} detail={sub} plate={plate} approved={approved} approvedLabel={c.driverApproved}
    onMessage={onChat} onCall={phone ? () => (onCall ? onCall() : openLink(`tel:${phone}`)) : undefined}
    messageLabel={c.messages} callLabel={`${c.call} ${name}`} />;
}

// Label at the start, value pushed to the far end: reads like a receipt line.
function Detail({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { rtl } = useCopy();
  const stack = useTextScale() > wrapAbove; // at large text the value takes its own line under the label
  return <Row style={[styles.detail, stack && { flexDirection: 'column', alignItems: 'stretch' }]} gap={stack ? 2 : 12}>
    <Txt variant="caption" style={{ flexShrink: 1 }}>{label}</Txt>
    <Txt variant={strong ? 'title' : 'body'} numberOfLines={stack ? undefined : 3} style={stack ? { color: palette.ink } : { flex: 1, color: palette.ink, textAlign: rtl ? 'left' : 'right' }}>{value}</Txt>
  </Row>;
}

// The driver and the price are rated separately (SPEC-driver-offers.md), each once.
function RateDriver({ order, busy, onRate }: { order: Order; busy: boolean; onRate: (body: { rating: number } | { priceRating: number }) => void }) {
  const { c } = useCopy();
  return <Plate>
    {order.driverId != null && <Rating title={order.rating ? c.thanksDriver : c.rateDriver} label={c.rateDriver} value={order.rating} busy={busy} onRate={n => onRate({ rating: n })} />}
    <Rating title={order.priceRating ? c.thanksPrice : c.ratePrice} label={c.ratePrice} value={order.priceRating} busy={busy} onRate={n => onRate({ priceRating: n })} />
  </Plate>;
}

// Drivers rate the customer once (SPEC-customer-rating.md); customers never see it.
function RateCustomer({ order, busy, onRate }: { order: Order; busy: boolean; onRate: (n: number) => void }) {
  const { c } = useCopy();
  return <Plate>
    <Rating title={order.customerRating ? c.thanks : c.rateCustomer} label={c.rateCustomer} value={order.customerRating} busy={busy} onRate={onRate} />
  </Plate>;
}

/** One question and five stars across the whole row, each a full touch target. */
function Rating({ title, label, value, busy, onRate }: { title: string; label: string; value?: number | null; busy: boolean; onRate: (n: number) => void }) {
  return <PlateRow pad style={{ paddingBottom: space[1] }}>
    <Txt variant="label">{title}</Txt>
    <Row gap={0} style={{ justifyContent: 'space-between' }}>
      {[1, 2, 3, 4, 5].map(n => <IconStar key={n} n={n} label={label} on={n <= (value ?? 0)} disabled={!!value || busy} onPress={() => onRate(n)} />)}
    </Row>
  </PlateRow>;
}

/** Keep these two apart from now on. The other person is never told, and it can be undone here. */
function PairBlock({ blocked, captain, busy, disabled, onChange }: { blocked: boolean; captain: boolean; busy: boolean; disabled: boolean; onChange: (blocked: boolean) => void }) {
  const { c } = useCopy();
  return <View style={{ alignItems: 'center' }}>
    <View accessibilityLiveRegion="polite">{blocked && <Txt variant="label" center>{c.pairBlocked}</Txt>}</View>
    <Button title={blocked ? c.pairUnblock : captain ? c.pairBlockCaptain : c.pairBlockCustomer} variant="ghost" size="sm"
      icon={blocked ? 'arrow-undo-outline' : 'person-remove-outline'} loading={busy} disabled={disabled} onPress={() => onChange(!blocked)} />
  </View>;
}

const starTarget = { flex: 1, minWidth: 48, height: 56, alignItems: 'center', justifyContent: 'center' } as const;
function IconStar({ n, label, on, disabled, onPress }: { n: number; label: string; on: boolean; disabled: boolean; onPress: () => void }) {
  const { palette } = useTheme();
  const { c } = useCopy();
  // A rating is sent once and cannot be changed: ask before it goes.
  return <Pressable accessibilityRole="button" accessibilityLabel={aloud(`${label} ${n}/5`)} accessibilityState={{ selected: on, disabled }} disabled={disabled} aria-disabled={disabled} onPress={() => confirm(`${label} ${n}/5`, onPress, c.send, c.no, false)} style={starTarget}>
    <Ionicons name={on ? 'star' : 'star-outline'} size={34} color={on ? palette.warn : palette.field} />{/* amber rating stars keep the same attention tone in both themes */}
  </Pressable>;
}

function OrderCode({ digits, label, hint, selectable }: { digits: string; label: string; hint: string; selectable?: boolean }) {
  const { rtl } = useCopy();
  const styles = useStyles();
  const large = useTextScale() > wrapAbove;
  const spoken = `${label} ${digits.split('').join(' ')}`;
  // P-OnTheWay (G5): one row. The digits come first in reading order (a screen reader says the code before the
  // instruction) but sit at the row's end, after the label and its one-line hint; at large text they wrap above the words.
  return <View style={[styles.code, { flexDirection: rtl ? 'row' : 'row-reverse' }]}>
    {selectable ? <Text selectable maxFontSizeMultiplier={maxScale} accessibilityLabel={aloud(spoken)}
      style={[styles.digitText, { letterSpacing: 5, writingDirection: 'ltr' }]}>{digits}</Text>
      : <CodeCells code={digits} label={label} />}
    <View style={[styles.codeText, large && { minWidth: 140 }]}>
      <Txt variant="label">{label}</Txt>
      <Txt variant="caption">{hint}</Txt>
    </View>
  </View>;
}

const useStyles = themedStyles((palette, { colors }) => StyleSheet.create({
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: space[3], paddingVertical: space[2], zIndex: layers.topBar },
  topPill: { flex: 1, minWidth: 0, minHeight: 56, justifyContent: 'center', paddingHorizontal: space[1], paddingVertical: space[1] },
  nav: { gap: space[1], backgroundColor: colors.banner, borderRadius: radius.lg, paddingHorizontal: space[3], paddingVertical: space[2] },
  liveHead: { gap: space[2], marginBottom: space[2] },
  drive: { gap: space[3] },
  away: { display: 'none' },
  waiting: { gap: space[1], marginBottom: space[2] },
  done: { marginBottom: space[3] },
  lone: { marginBottom: 0 },
  map: { borderRadius: 16, overflow: 'hidden', backgroundColor: palette.card, marginBottom: 12 },
  divider: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: palette.hair },
  sectionBody: { paddingHorizontal: space[4], paddingBottom: space[4] },
  code: { alignItems: 'center', flexWrap: 'wrap', gap: 12, paddingVertical: 8 },
  codeText: { flex: 1, minWidth: 96, gap: 2 }, // beside four cells on a 360 dp phone
  digitText: { fontSize: 24, lineHeight: 42, fontFamily: headingFont.bold, fontVariant: ['tabular-nums'], color: palette.ink, textAlign: 'center' },
  detail: { paddingVertical: 6, alignItems: 'flex-start', justifyContent: 'space-between' },
  bubble: { maxWidth: '85%', borderRadius: radius.lg, paddingHorizontal: space[3], paddingVertical: space[2], gap: 2 },
  unsent: { backgroundColor: colors.actionSoft, marginBottom: 6, borderWidth: 1, borderStyle: 'dashed', borderColor: palette.warn },
  unsentAction: { minHeight: 48, minWidth: 48, justifyContent: 'center', paddingHorizontal: 6 }, // 48 dp targets, as for Send
  bubbleMeta: { color: palette.secondary }, // faint is under 4.5:1 on the tinted bubbles
  bubbleMetaMine: { color: palette.onFill },
  chatPlate: { marginBottom: 0 },
  chatFocused: { paddingHorizontal: space[4], paddingVertical: space[3], gap: space[3] },
  chatHeaderWrap: { gap: space[2], paddingBottom: space[2], borderBottomWidth: 1, borderBottomColor: palette.hair },
  chatHeaderRow: { minHeight: sizes.control, alignItems: 'center' },
  chatPrivacy: { color: palette.secondary },
  chatThreadWrap: { justifyContent: 'flex-end', gap: space[2] },
  chatList: { gap: space[2], marginBottom: space[1] },
  chatComposerArea: { borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: space[3], gap: space[2] },
  quickRail: { marginHorizontal: -space[1] },
  send: { width: 48, height: 48, borderRadius: radius.pill, backgroundColor: palette.forest, alignItems: 'center', justifyContent: 'center' },
  quick: { minHeight: 48, justifyContent: 'center', paddingHorizontal: space[3], borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: palette.card },
}));

function PickupPayReviewCard({ orderId, fareCents, review, onDone }: { orderId: number; fareCents: number; review: NonNullable<Order['pickupPayReview']>; onDone: () => unknown }) {
  const { c, money, err, rtl } = useCopy();
  const { time } = useFormat();
  const [km, setKm] = useState(review.drivenKm?.toFixed(2) ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'' | 'grant' | 'deny'>('');
  const inFlight = useRef(false);
  const [failure, setFailure] = useState('');
  const distance = km.trim() ? typedNumber(km) : NaN;
  const canGrant = Number.isFinite(distance) && distance >= 0 && distance <= 200;
  const grantPay = canGrant ? money(pickupPayCents(fareCents, distance, review.rate) / 100) : '';
  const reasonShort = reason.trim().length < 5, target = `${ltr(orderCode(orderId))}${rtl ? '\u061F' : '?'}`;
  async function decide(granted: boolean) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(granted ? 'grant' : 'deny'); setFailure('');
    try {
      await api(`/admin/orders/${orderId}/pickup-pay-review`, { granted, km: granted ? distance : 0, reason: reason.trim() });
      await onDone();
    } catch (error) { setFailure(err(error)); }
    finally { inFlight.current = false; setBusy(''); }
  }
  const { decision, originKm, currentKm, originFixAt, currentFixAt, suggestedCents, drivenKm } = review;
  const distanceText = (km: number | null | undefined) => km == null ? c.pickupPayEvidenceUnavailable : fill(c.pickupPayDistance, { km: km.toFixed(2) });
  return <Card>
    <Txt variant="title">{c.pickupPayReview}</Txt>
    <Txt variant="caption">{c[`pickup_${review.reason}`]}</Txt>
    <Txt variant="caption">{fill(c.pickupPayOrigin, { distance: distanceText(originKm), time: originFixAt == null ? c.pickupPayEvidenceUnavailable : time(originFixAt) })}</Txt>
    <Txt variant="caption">{fill(c.pickupPayCurrent, { distance: distanceText(currentKm), time: currentFixAt == null ? c.pickupPayEvidenceUnavailable : time(currentFixAt) })}</Txt>
    {/* The origin fix is read just before the assignment by design (within 120 s): only a missing fix time is weak (Haiku r6 F1). */}
    {originFixAt == null && <Txt variant="caption">{c.pickupPayWeakOrigin}</Txt>}
    <Txt variant="caption">{suggestedCents == null ? c.pickupPayNoSuggestion : fill(c.pickupPaySuggestion, { pay: money(suggestedCents / 100) })}</Txt>
    {decision ? <>
      <Txt>{decision.granted ? fill(c.pickupPayCredited, { pay: money(decision.paidCents / 100) }) : c.pickupPayDenied}</Txt>
      <Txt variant="caption">{decision.reason}</Txt>
    </> : <>
      {drivenKm != null && <Txt variant="caption">{c.pickupPayDistanceBasis}</Txt>}
      <Field label={c.pickupPayKm} value={km} onChangeText={setKm} keyboardType="decimal-pad" disabled={!!busy} />
      {canGrant && <Txt variant="caption">{fill(c.pickupPayGrantAmount, { pay: grantPay })}</Txt>}
      <Field label={c.cashReason} value={reason} onChangeText={setReason} maxLength={500} disabled={!!busy} />
      <ErrorText>{failure}</ErrorText>
      <Row gap={8} style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <Button title={c.pickupPayGrant} size="sm" loading={busy === 'grant'} disabled={!!busy || !canGrant || reasonShort} reason={busy ? undefined : canGrant ? c.cashReason : c.pickupPayKm} hint={busy ? c.wait_busy : undefined}
          onPress={() => confirm(`${c.pickupPayGrant}: ${grantPay} · ${target}`, () => void decide(true), c.pickupPayGrant, c.cancel, false)} />
        <Button title={c.pickupPayDeny} size="sm" variant="outline" loading={busy === 'deny'} disabled={!!busy || reasonShort} hint={busy ? c.wait_busy : c.cashReason}
          onPress={() => confirm(`${c.pickupPayDeny}: ${target}`, () => void decide(false), c.pickupPayDeny, c.cancel)} />
      </Row>
    </>}
  </Card>;
}

// DRV-17: a second admin decides whether the captain is cleared and the trip pay can be posted.
function BlockReviewCard({ order, review, me, now, onDone }: { order: Order; review: NonNullable<Order['blockReview']>; me: number; now: number; onDone: () => unknown }) {
  const { c, money, err, rtl } = useCopy();
  const { time } = useFormat();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'' | 'yes' | 'no'>('');
  const [error, setError] = useState('');
  const once = useOnce();
  const pay = money(review.tripPayCents / 100);
  async function decide(cleared: boolean) {
    await once(async () => {
      setBusy(cleared ? 'yes' : 'no'); setError('');
      try { await api(`/admin/orders/${order.id}/block-review`, { cleared, note: note.trim() }); await onDone(); }
      catch (e) { setError(err(e)); }
      finally { setBusy(''); }
    });
  }
  if (review.decidedAt != null) return <Card>
    <Txt variant="title">{c.blockReview}</Txt>
    <Txt variant="caption">{review.cleared ? fill(c.blockReviewCleared, { pay, paid: money((review.paidCents ?? 0) / 100) }) : c.blockReviewNotCleared}</Txt>
  </Card>;
  const self = review.blockedBy === me, noteOk = note.trim().length >= 5;
  const noteNeeded = noteOk ? undefined : c.adminNoteNeeded; // shown once, under the note both answers wait for
  const target = `${ltr(orderCode(order.id))}${rtl ? '\u061F' : '?'}`;
  return <Card tone={review.dueAt < now ? 'warn' : undefined}>
    <Txt variant="title">{c.blockReview}</Txt>
    <Txt variant="caption">{fill(c.blockReviewDue, { pay, due: time(review.dueAt) })}</Txt>
    {self ? <Txt variant="caption">{c.blockReviewSecondAdmin}</Txt> : <>
      <Field label={c.adminNote} value={note} onChangeText={setNote} multiline maxLength={500} disabled={!!busy} hint={noteNeeded} />
      <Button title={c.blockReviewClear} size="sm" disabled={!noteOk || !!busy} hint={busy ? c.wait_busy : noteNeeded} loading={busy === 'yes'}
        onPress={() => confirm(`${c.blockReviewClear}: ${pay} · ${target}`, () => void decide(true), c.blockReviewClear, c.cancel, false)} />
      <Button title={c.blockReviewKeep} size="sm" variant="outline" disabled={!noteOk || !!busy} hint={busy ? c.wait_busy : noteNeeded} loading={busy === 'no'}
        onPress={() => confirm(`${c.blockReviewKeep}: ${target}`, () => void decide(false), c.blockReviewKeep, c.cancel)} />
    </>}
    <ErrorText>{error}</ErrorText>
  </Card>;
}

function SayWhenShown({ text }: { text: string }) { useAnnouncement(text); return null; }

/** A11Y-08 (Sol R2-M2): the waiting clock speaks when it crosses 2 min, 1 min and 30 s, at the end, and when an extension lands. */
function GraceClock({ endsAt, now, journey, extended, onEnd }: { endsAt: number; now: number; journey: Order['journey']; extended: boolean; onEnd: (at: number) => void }) {
  const { c } = useCopy();
  // It ticks by itself: the screen around it refreshes every five seconds, and need not redraw for a clock.
  const tick = useSecondTick(secondsUntil(endsAt, now, journey) > 0);
  const left = secondsUntil(endsAt, tick.current ? Math.max(now, tick.now) : now, journey);
  const ended = left <= 0;
  useEffect(() => { if (ended) onEnd(Date.now()); }, [ended, onEnd]); // the screen's own actions (extend, no-show) change with the clock
  const step = left > 120 ? 4 : left > 60 ? 3 : left > 30 ? 2 : left > 0 ? 1 : 0;
  const timeLeft = (added: boolean) => step === 0 ? c.rideGraceEnded : `${added ? `${c.rideGraceExtended} ` : ''}${fill(c.rideGrace, { t: fill(c.dispatchOfferSeconds, { n: left }) })}`;
  // The announcement holds still between steps: the clock redraws every second, and each changed text would be spoken.
  const [said, setSaid] = useState(() => ({ step, extended, text: timeLeft(false) }));
  if (said.step !== step || said.extended !== extended) setSaid({ step, extended, text: timeLeft(extended && !said.extended) });
  useAnnouncement(said.text);
  return <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{left > 0 ? fill(c.rideGrace, { t: ltr(formatMmSs(left)) }) : c.rideGraceEnded}</Txt>;
}
