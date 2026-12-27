import { deadlineMilliseconds, serverOffset } from '../api-clock';
// Route, service details, payment and one confirm action; uncertain submissions keep their identity.
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, BackHandler, Keyboard, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { api, ApiError, apiSessionRevision, errorCode, storage, useApi } from '../api';
import { againForm, orderRequest, pendingKey, pendingOutcome, pendingReleasable, pendingSettlesAt, pickupForm, newBooking, readBooking, scheduleSlots, type PendingBooking, type PendingOutcome } from '../booking';
import { pickupErrorKey, pickupHintMs, watchPickupHint } from '../customer-location';
import { pickupLocation, rememberedHere, rememberHere } from '../pickup-location';
import { city, clampParcelPieceCount, CLOSED_MINUTES, isLocalParcel, isServiceCity, isServiceStop, isolate, isValidPhone, ltr, normalizePhone, offerRange, optionsFor, orderCode, parcelTierFare, quote, roadAlerts, sameDayBookingOpen, servedCity, sharedRideAllowed, SLOW_MINUTES, smartPrice, type CashPayer, type CityId, type PricePart, type Order, type ParcelPriority, type Places, type Point, type PriceQuote, type RecentRecipient, type Referral, type Road, type SavedPlace, type Service, aloud } from '../model';
import { roadPath } from '../map-math';
import { canShowOnRenderer, routeProvider } from '../map-provider';
import { MapSheet, SIDE_SHEET, useSideSheet } from '../map-sheet';
import { PinLocationNotice } from '../pin-sheet';
import { etaShort, RouteLine, ServiceIcon, SlotPicker, useFormat } from '../parts';
import { SceneMap } from '../scene-map';
import { ControlStrip, Note, Skeleton, StopMark } from '../wind-kit';
import { PictureChoices, Plate, PriceChoice, PriceSign, RoutePlate, sizeArt } from '../booking-views';
import { pinPanel } from '../pin-layout';
import { parcelCashTerms, ParcelPinNeededCard, ParcelPriceSection, pinSupportDraft, routeSupportDraft, RouteUnavailableCard, type RouteUnavailableMode } from '../parcel-pricing-views';
import { RideReviewSection } from '../ride-pricing-views';
import { mapHostActive } from '../map-host-state';
import { reversePlace } from '../reverse-place';
import { useAerialMode } from '../map-aerial';
import { PostcodeLine } from '../postcode-line';
import { sharedMessage, TripSearch, type TripField, type TripPlace } from '../trip-search';
import { resolveIncomingShareText, type SharedLocationError } from '../shared-location';
import { pinCaption } from '../place-search';
import { placePhone, placeWebsite, websiteHost, type EnrichedMapHit } from '../place-detail';
import { roadCityIds, sortRoadsByUrgency } from '../roads-utils';
import { RouteCheckpoints, type RoadRoute } from '../road';
import { useSession } from '../session';
import { PaymentMethodSelector } from '../payment-method-selector';
import { effectivePaymentRail, paymentRailLabel, type PaymentRailId } from '../payment-rails';
import { takeFormDraft, useFormDraft } from '../form-draft';
import { readBookingDraft, type BookingDraft } from '../form-draft-state';
import { emptyFreightDraft, freightDraftFromScope, freightScope } from '../freight-scope';
import { FreightScopeForm } from '../freight-details';
import { PinDragCoach } from '../guide-coach';
import { bookingService, readHomeDestination } from '../personal-services';
import { loadHomePlacesCache } from '../home-places-cache';
import { Button, Card, Check, Choices, confirm, ErrorText, fill, Field, haptic, Header, IconButton, ListRow, Loading, maxScale, Press, RailContext, Reason, Row, Screen, Stepper, Txt, useCopy } from '../ui';
import { layers, radius, sheet, sizes, space, type as typeRole } from '../theme';
import { useTextScale } from '../use-text-scale';
import { themedStyles, useTheme } from '../theme-context';

const pointKey = (p: Point | null) => p ? `${p.latitude},${p.longitude}` : '';

type FormSection = 'pickup' | 'dropoff' | 'detail' | 'goods' | 'recipient' | 'rider' | 'contact' | 'scope' | 'schedule';

export default function Book() {
  const { me } = useSession();
  // An account or profile switch remounts the form: no field from the previous one stays on screen.
  return <BookForm key={`${me?.user.id ?? 0}:${me?.user.role ?? ''}:${me?.accountProfile?.mode ?? ''}`} />;
}

function BookForm() {
  const { palette, colors, sheetShadow } = useTheme();
  const styles = useStyles();
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ service?: string; from?: string; to?: string; toLat?: string; toLng?: string; toNote?: string; fromCity?: string; fromLat?: string; fromLng?: string; fromNote?: string; pick?: string; when?: string; again?: string; keep?: string; saved?: string; sharedLat?: string; sharedLng?: string; sharedLink?: string; sharedError?: string; sharedSeq?: string }>();
  const homeDestination = params.saved ? `saved:${params.saved}` : params.again && params.keep === 'dropoff' ? `${params.again}:dropoff` : null;
  const { me, refresh, paymentMethods } = useSession();
  const { c, language, money, err, row, rtl, openLink } = useCopy();
  const { time } = useFormat();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const [service, setService] = useState<Service>(() => {
    const allowed = me?.capabilities?.enabledServices ?? ['parcel'];
    if (params.service === 'ride' && allowed.includes('ride')) return 'ride';
    if (params.service === 'freight' && allowed.includes('freight')) return 'freight';
    return allowed.includes('parcel') ? 'parcel' : allowed.find(s => s !== 'shop') ?? 'parcel';
  });
  const [freight, setFreight] = useState(emptyFreightDraft);
  const [loadingHours, setLoadingHours] = useState(2);
  // a ride meets its passenger and drops them off: its place words differ from a parcel's
  const word = (k: 'pickupNote' | 'dropoffNote' | 'pickupOnMap' | 'dropoffOnMap') => service === 'ride' ? c[`${k}_ride` as const] : c[k];
  const [pickupCity, setPickupCity] = useState<CityId>(isServiceCity(params.from) ? params.from : 'ramallah');
  const [dropoffCity, setDropoffCity] = useState<CityId>(isServiceCity(params.to) ? params.to : 'nablus');
  const [pickupChosen, setPickupChosen] = useState(isServiceCity(params.from));
  const [dropoffChosen, setDropoffChosen] = useState(isServiceCity(params.to));
  const routeChosen = pickupChosen && dropoffChosen;
  const [pickupPoint, setPickupPoint] = useState<Point | null>(null);
  const [gpsPoint, setGpsPoint] = useState<Point | null>(null); // the chip says "from your location" only while the GPS fix is the pickup
  const pickupNow = useRef({ city: pickupCity, chosen: pickupChosen }); // read when a slow GPS fix lands, not at the tap
  useEffect(() => { pickupNow.current = { city: pickupCity, chosen: pickupChosen }; }, [pickupCity, pickupChosen]);
  const [dropoffPoint, setDropoffPoint] = useState<Point | null>(null);
  // One map from search to request: `search` covers it, `pin` moves it under a fixed pin, `trip` draws the route.
  const [step, setStep] = useState<'search' | 'pin' | 'trip'>(isServiceCity(params.from) && isServiceCity(params.to) ? 'trip' : 'search');
  const [field, setField] = useState<TripField>('dropoff');
  const [pinFor, setPinFor] = useState<TripField>('dropoff');
  const [localityPreview, setLocalityPreview] = useState(false);
  const [pinMoved, setPinMoved] = useState(false);
  const localityPin = step === 'pin' && localityPreview;
  const [pinCenter, setPinCenter] = useState<Point | null>(null); // where the camera is sent; a drag moves pinPoint only
  const [pinPoint, setPinPoint] = useState<Point | null>(null);
  const pinPointRef = useRef<Point | null>(null);
  useEffect(() => { pinPointRef.current = pinPoint; }, [pinPoint]);
  // UX-03 (Fable): the pin without a drag gesture. Zoom buttons TalkBack and a keyboard can use and the pin's coordinates read
  // aloud. Coordinates, a Google Maps link or a Plus Code go in Search (GEO-03's parser), which opens this pin at the point,
  // so a typed point still waits for the same confirm button and is never booked unseen.
  const [pinZoomState, setPinZoomState] = useState<{ stop: TripField; zoom: number }>({ stop: 'dropoff', zoom: 15 });
  const { aerial, toggle: toggleAerial, fallback: aerialFallback } = useAerialMode();
  const pinZoom = pinZoomState.stop === pinFor ? pinZoomState.zoom : 15;
  const setPinZoom = (next: number | ((z: number) => number)) =>
    setPinZoomState(cur => ({ stop: pinFor, zoom: typeof next === 'function' ? next(cur.stop === pinFor ? cur.zoom : 15) : next }));
  // The window does not resize under the keyboard (A53, 1.1.1 QA); the trip sheet reads its height to keep its actions clear.
  // On mobile web/Safari keyboardDidShow/Hide do not fire and RN Web Dimensions follows visualViewport.height * scale,
  // so compare visualViewport.height against layout height only while a text input is focused and zoom is unpinched.
  const [nativeKeyboardInset, setNativeKeyboardInset] = useState(0);
  const [webKeyboardInset, setWebKeyboardInset] = useState(0);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', e => setNativeKeyboardInset(e.endCoordinates.height));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setNativeKeyboardInset(0));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      const el = document.activeElement as HTMLElement | null;
      const focusedInput = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      const scale = vv.scale ?? 1;
      const layoutH = Math.max(window.innerHeight || 0, document.documentElement?.clientHeight || 0);
      const shrink = layoutH - vv.height;
      setWebKeyboardInset(focusedInput && scale <= 1.05 && shrink > 120 ? Math.round(shrink) : 0);
    };
    sync();
    vv.addEventListener('resize', sync);
    window.addEventListener('resize', sync);
    document.addEventListener('focusin', sync);
    document.addEventListener('focusout', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      window.removeEventListener('resize', sync);
      document.removeEventListener('focusin', sync);
      document.removeEventListener('focusout', sync);
    };
  }, []);
  const keyboardInset = Math.max(nativeKeyboardInset, webKeyboardInset);
  const [pinMoving, setPinMoving] = useState(false);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [pinLabel, setPinLabel] = useState<EnrichedMapHit | null>(null);
  const [pinNote, setPinNote] = useState(''); // a saved landmark keeps its words while its spot is confirmed
  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [hint, setHere] = useState<{ point: Point & { accuracy: number }; capturedAt: number } | null>(null);
  const here = hint?.point ?? null;
  useEffect(() => {
    if (!hint) return;
    return watchPickupHint(hint.capturedAt, () => setHere(current => current === hint ? null : current),
      check => AppState.addEventListener('change', check));
  }, [hint]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetPeek, setSheetPeek] = useState(0);
  const [topBar, setTopBar] = useState(0);
  const [pinTopHeight, setPinTopHeight] = useState(0);
  // MAP-3 (design system 2026-12): the pin panel has one height. It is never measured, so nothing it shows (an address
  // arriving, a skeleton, an error) changes the map's padding and moves the pin under the customer's finger.
  const safe = useSafeAreaInsets();
  useEffect(() => { if (step !== 'pin') Keyboard.dismiss(); }, [step]);
  const pickupTouched = useRef(isServiceCity(params.from) || !!params.fromLat || (!!params.again && params.keep !== 'dropoff')); // the customer chose: GPS must not move it
  const [locating, setLocating] = useState(false);
  const [pickupNote, setPickupNote] = useState('');
  const [dropoffNote, setDropoffNote] = useState('');
  const [contact, setContact] = useState(me?.user.phone ?? '');
  const [detail, setDetail] = useState('');
  const [goodsOk, setGoodsOk] = useState(false); // SHIP-16: the sender confirms each booking holds nothing prohibited
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  // G-U-04: a ride for someone else sends the rider's phone as the pickup contact, with the booker's word that they agreed.
  const [forOther, setForOther] = useState(false);
  const [riderPhone, setRiderPhone] = useState('');
  const [riderOk, setRiderOk] = useState(false);
  const forOtherRide = service === 'ride' && forOther;
  const [option, setOption] = useState(optionsFor(service)[0]);
  const [pieceCount, setPieceCount] = useState(1);
  const [shared, setShared] = useState(false); // RIDE-13: seats in a car that may pick up other riders going the same way
  const pooling = !!me?.capabilities?.pooling;
  const sharedCorridor = sharedRideAllowed(pickupCity, dropoffCity);
  const sharedSeats = service === 'ride' && shared && pooling && sharedCorridor;
  const [priority, setPriority] = useState<ParcelPriority>('standard'); // A12: parcels only
  const [cashPayer, setCashPayer] = useState<CashPayer>('sender'); // B-ParcelPrice (7 Dec 2026): sender at pickup vs recipient at delivery
  // 12:00 Jerusalem, judged on the server's clock; the form re-judges it every 15 s (no re-render until the cutoff flips).
  const [sameDayOpen, setSameDayOpen] = useState(() => sameDayBookingOpen(Date.now() + serverOffset()));
  useEffect(() => {
    const timer = setInterval(() => setSameDayOpen(sameDayBookingOpen(Date.now() + serverOffset())), 15_000);
    return () => clearInterval(timer);
  }, []);
  const [loadingHelp, setLoadingHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offlineAskedFor, setOfflineAskedFor] = useState<string | null>(null);
  const fixMarked = useRef(false); // the banner is the fix-marked one, whatever the language
  const [swapNotice, setSwapNotice] = useState('');
  const [locationError, setLocationError] = useState('');
  useEffect(() => { if (locationError && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(locationError)); }, [locationError]);
  const locationRequest = useRef<AbortController | null>(null);
  const shareRequest = useRef<AbortController | null>(null);
  const shareNoticeText = useRef<string | null>(null);
  const cancelIncomingShare = useCallback(() => {
    shareRequest.current?.abort();
    shareRequest.current = null;
    const notice = shareNoticeText.current;
    if (notice !== null) {
      shareNoticeText.current = null;
      setError(cur => (cur === notice ? '' : cur));
    }
  }, []);
  useEffect(() => () => { locationRequest.current?.abort(); shareRequest.current?.abort(); }, []);
  const [pending, setPending] = useState<PendingBooking | null>(null);
  // Horizon 2 Pillar 4: the checkout rail. A saved command keeps the rail it was sent with; a new one uses the selection,
  // fail-closed to the market's active rails. Cash (every Palestine order) keeps the cash-only button and terms verbatim.
  const [railChoice, setRailChoice] = useState<PaymentRailId | null>(null);
  const selectedRail: PaymentRailId = pending ? pending.payload.paymentMethod ?? 'cash' : effectivePaymentRail(paymentMethods, railChoice) ?? 'cash';
  const payCash = selectedRail === 'cash';
  const railName = paymentRailLabel(paymentMethods, selectedRail, language);
  const [outcome, setOutcome] = useState<PendingOutcome | null>(null); // the last read-only answer; null = not checked
  const [resolving, setResolving] = useState(false);
  const reading = useRef(false);
  const settled = useRef(false);
  const alive = useRef(true);
  const latest = useRef<PendingBooking | null>(null); // what the screen is actually holding, for late answers
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [ready, setReady] = useState(false);
  const [copiedFrom, setCopiedFrom] = useState<number | null>(null); // order-again source, for the caption
  const [copyFailed, setCopyFailed] = useState(false);
  const [sameFrom, setSameFrom] = useState(false); // send another: only the pickup was copied
  const copied = useRef<string | null>(null); // copy once: a language switch re-runs the effect and must not undo edits
  // Now or a 30-minute slot in the next 7 days, at least an hour ahead (the server allows 30 minutes of slack).
  const [when, setWhen] = useState<'now' | 'later'>(params.when === 'later' ? 'later' : 'now');
  const [slot, setSlot] = useState<number | null>(null);
  // T40: the ~227 Intl formattings behind scheduleSlots belong to the half-hour bucket, not to every keystroke.
  // The bucket is derived in an effect; the render keeps the last list until the next half-hour begins.
  const [slotBucket, setSlotBucket] = useState(() => ({ bucket: Math.floor(Date.now() / (30 * 60_000)), at: Date.now() }));
  useEffect(() => {
    const timer = setInterval(() => {
      const at = Date.now(), bucket = Math.floor(at / (30 * 60_000));
      setSlotBucket(previous => previous.bucket === bucket ? previous : { bucket, at });
    }, 60_000);
    return () => clearInterval(timer);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- slotBucket is the recompute trigger; slots read the real clock
  const slots = useMemo(() => scheduleSlots(), [slotBucket]);
  // Keep an aged-out manual choice intact so submit() surfaces err_invalid_schedule instead of silently changing the time.
  const chosen = slot !== null ? slot : slots[0] ?? null;
  const scheduledFor = pending ? pending.payload.scheduledFor ?? null : when === 'later' ? chosen : null;
  const wantsScope = service === 'freight' && me?.capabilities?.declaredScope === true;
  // The offline-captain consent belongs to the trip it was asked for: change the service, either end or the time and the question is gone.
  const consentKey = `${service}|${pickupCity}|${pointKey(pickupPoint)}|${dropoffCity}|${pointKey(dropoffPoint)}|${scheduledFor ?? ''}`;
  const askCaptainOffline = offlineAskedFor === consentKey;
  // An immediate load's window starts when its quote does: every re-quote (expiry, price change, retry) restarts it,
  // so the declared start is at most one quote lifetime old, not a half-hour bucket.
  const [quotedAt, setQuotedAt] = useState(() => Date.now());
  const windowStart = scheduledFor ?? Math.max(slotBucket.at, quotedAt); // shown and declared alike
  const declaredScope = useMemo(() => pending?.payload.declaredScope ?? (wantsScope ? freightScope(freight, windowStart, loadingHours) : undefined),
    [pending?.payload.declaredScope, wantsScope, freight, windowStart, loadingHours]);
  const scopeInvalid = wantsScope && declaredScope === null;
  const freightPinsMissing = wantsScope && (!pickupPoint || !dropoffPoint);
  const scopeIncomplete = scopeInvalid || freightPinsMissing;
  const sending = useRef(false);
  const accountId = me!.user.id;
  const savedKey = pendingKey(accountId);
  const releasable = pendingReleasable(outcome);
  const enabledServices = me?.capabilities?.enabledServices ?? ['parcel'];
  const servicesNow = useEffectEvent(() => enabledServices);
  const send = bookingService('send', enabledServices);
  const canChangeSendSize = enabledServices.includes('parcel') && enabledServices.includes('freight');
  const available = enabledServices.includes(service);
  const locked = busy || !!pending || !ready || locating || !available;
  const [storageAttempt, setStorageAttempt] = useState(0); // a failed read of the saved booking fails closed, and can be asked again
  const retryStorage = () => { setReady(false); setCopyFailed(false); setError(''); setStorageAttempt(attempt => attempt + 1); };
  const [refreshingAvailability, setRefreshingAvailability] = useState(false);
  async function retryAvailability() {
    if (refreshingAvailability || busy || sending.current || pending) return;
    setRefreshingAvailability(true); setError('');
    try { await refresh(true); if (alive.current) requote(); }
    catch (e) { if (alive.current) setError(err(e)); }
    finally { if (alive.current) setRefreshingAvailability(false); }
  }
  // Per-field problems, shown under each field; cleared as soon as that field is edited.
  const [invalid, setInvalid] = useState<Partial<Record<'pickupNote' | 'dropoffNote' | 'detail' | 'contact' | 'recipientPhone' | 'goods' | 'riderPhone' | 'rider', string>>>({});
  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef<Partial<Record<FormSection, number>>>({});
  const [asked, setAsked] = useState<FormSection | null>(null); // the missing thing the button led to: its reason shows only then
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsRaisedSheet = useRef(false);
  const resizeBookingSheet = (open: boolean) => {
    optionsRaisedSheet.current = false;
    if (open) scrollRef.current?.scrollTo({ y: 0, animated: false });
    setSheetOpen(open);
  };
  const toggleBookingOptions = () => {
    if (optionsOpen) {
      setOptionsOpen(false);
      if (optionsRaisedSheet.current) { optionsRaisedSheet.current = false; setSheetOpen(false); }
    } else {
      optionsRaisedSheet.current = !sheetOpen;
      setOptionsOpen(true);
      if (!sheetOpen) setSheetOpen(true);
    }
  };
  const [scheduleOpen, setScheduleOpen] = useState(params.when === 'later');
  const [promo, setPromo] = useState<{ code: string; discount: number; price: number } | null>(null);
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoInput, setPromoInput] = useState('');
  const [promoError, setPromoError] = useState('');
  const [checking, setChecking] = useState(false);
  const [credits, setCredits] = useState<Referral['credits']>([]);
  const edit = (key: keyof typeof invalid, set: (v: string) => void) => (v: string) => {
    set(v);
    if (!invalid[key]) return;
    const next = { ...invalid, [key]: undefined };
    setInvalid(next);
    if (fixMarked.current && !Object.values(next).some(Boolean)) { fixMarked.current = false; setError(''); } // the header banner goes with the last marked field (A53, 8 Nov)
  };
  const editConsentPhone = (key: 'contact' | 'riderPhone', current: string, set: (v: string) => void) => (next: string) => {
    const prevNorm = normalizePhone(current), nextNorm = normalizePhone(next);
    if (riderOk && (prevNorm !== nextNorm || (!prevNorm && next.trim() !== current.trim()))) setRiderOk(false);
    edit(key, set)(next);
  };
  // G-U-04: turning "For someone else" off forgets the rider's phone and consent, and their marks.
  const toggleForOther = (on: boolean) => {
    setForOther(on);
    if (on) return;
    setRiderPhone(''); setRiderOk(false);
    if (!invalid.riderPhone && !invalid.rider) return;
    const next = { ...invalid, riderPhone: undefined, rider: undefined };
    setInvalid(next);
    if (fixMarked.current && !Object.values(next).some(Boolean)) { fixMarked.current = false; setError(''); }
  };
  // Saved and recent places: landmarks are the address here, so reuse them instead of retyping.
  const isCustomer = me?.user.role === 'customer';
  const [places, setPlaces] = useState<Places>({ saved: [], recent: [] });
  const placesRequest = useRef<Promise<Places> | null>(null);
  useEffect(() => {
    if (!isCustomer) return;
    let mounted = true;
    const request = api<Places>('/me/places');
    placesRequest.current = request;
    void request.then(result => { if (mounted) setPlaces(result); }).catch(() => undefined);
    return () => { mounted = false; placesRequest.current = null; };
  }, [isCustomer]);
  // SHIP-02: the sender's own parcel recipients of the last 30 days, under the recipient fields; removal hides one for good.
  const parcelForm = service === 'parcel';
  const recipientUserId = me?.user.id;
  const recipientUserIdRef = useRef(recipientUserId);
  const [pastRecipientsState, setPastRecipientsState] = useState<{ userId: number | undefined; items: RecentRecipient[] }>({ userId: recipientUserId, items: [] });
  const pastRecipients = pastRecipientsState.userId === recipientUserId ? pastRecipientsState.items : [];
  const recipientsSeqRef = useRef(0);
  const removedRecipientsRef = useRef<Set<string>>(new Set());
  const loadRecipients = useCallback(() => api<{ recipients: RecentRecipient[] }>('/me/recipients').then(r => r.recipients), []);
  useEffect(() => {
    recipientUserIdRef.current = recipientUserId;
    removedRecipientsRef.current.clear();
    recipientsSeqRef.current++;
  }, [recipientUserId]);
  useEffect(() => {
    if (!isCustomer || !parcelForm) return;
    let mounted = true;
    const ownerId = recipientUserId;
    const seq = ++recipientsSeqRef.current;
    void loadRecipients().then(list => {
      if (mounted && seq === recipientsSeqRef.current && ownerId === recipientUserIdRef.current)
        setPastRecipientsState({ userId: ownerId, items: list.filter(item => !removedRecipientsRef.current.has(item.phone)) });
    }).catch(() => undefined);
    return () => { mounted = false; };
  }, [isCustomer, parcelForm, recipientUserId, loadRecipients]);
  const pickRecipient = (item: RecentRecipient) => { haptic.tap(); setRecipientName(item.name); edit('recipientPhone', setRecipientPhone)(item.phone); };
  const removeRecipient = (phone: string) => {
    const ownerId = recipientUserId;
    removedRecipientsRef.current.add(phone);
    recipientsSeqRef.current++;
    setPastRecipientsState(prev => ({
      userId: ownerId,
      items: (prev.userId === ownerId ? prev.items : []).filter(item => item.phone !== phone),
    }));
    api<{ ok: true }>('/me/recipients/remove', { phone }).catch(e => {
      if (ownerId !== recipientUserIdRef.current) return;
      removedRecipientsRef.current.delete(phone);
      const seq = ++recipientsSeqRef.current;
      setError(err(e));
      void loadRecipients().then(list => {
        if (seq === recipientsSeqRef.current && ownerId === recipientUserIdRef.current)
          setPastRecipientsState({ userId: ownerId, items: list.filter(item => !removedRecipientsRef.current.has(item.phone)) });
      }).catch(() => undefined);
    });
  };
  useEffect(() => { if (isCustomer) api<Referral>('/me/referral').then(r => setCredits(r.credits)).catch(() => undefined); }, [isCustomer]);
  const roads = useApi<Road[]>('/roads', 60_000).data ?? [];
  const alerts = sortRoadsByUrgency(roadAlerts(roads, pickupCity, dropoffCity));
  const hasClosedAlert = alerts.some(r => r.status === 'closed');
  const alertCities = roadCityIds(alerts);
  // The booking map is the baseline renderer, so its line is the free OSRM route; the provenance guard stays.
  // Money never reads it: fares, feasibility and the servedCity bound stay on the server's /price and /orders policy.
  const previewFrom = pickupPoint ?? city(pickupCity), previewTo = dropoffPoint ?? city(dropoffCity);
  const osrmPreview = useApi<RoadRoute>(routeChosen ? roadPath(previewFrom, previewTo, 5) : null);
  const preview = osrmPreview.data && canShowOnRenderer(routeProvider(osrmPreview.data.provider), 'maplibre') ? osrmPreview.data : undefined;
  // The pin goes with the landmark when there is one (research #6), so the place reopens exactly where it was.
  const savePlace = (label: SavedPlace['label'], placeCity: CityId, note: string, point: Point | null, pinOnly = false) => api<Places>('/me/places', { label, city: placeCity, note: note.trim(), ...(point && { point }) })
    .then(next => { setPlaces(next); haptic.success(); AccessibilityInfo.announceForAccessibility(aloud(pinOnly ? c.pinSaved : c.placeSaved)); }).catch(e => setError(err(e)));

  // Cached per ~11 m cell and language (src/reverse-place.ts); a request the customer dragged away from is aborted.
  const describe = (point: Point, signal?: AbortSignal) => reversePlace(point, language, signal);
  const describeSeq = useRef(0);
  // Where the customer is becomes the pickup until they choose another, like every ride app. A note they typed stays.
  const adoptFix = (fix: { city: CityId; point: Point; accuracy: number }) => {
    const seq = ++describeSeq.current;
    setPickupCity(fix.city); setPickupChosen(true); setPickupPoint(fix.point); setGpsPoint(fix.point);
    setPickupNote(note => pickupNow.current.chosen && fix.city !== pickupNow.current.city ? '' : note);
    // The driver always gets words with the pin: the street or place if we know it, else the town.
    const town = city(fix.city)[language];
    void describe(fix.point)
      .then(label => { if (describeSeq.current === seq) setPickupNote(note => note || label.name || town); })
      .catch(() => { if (describeSeq.current === seq) setPickupNote(note => note || town); });
  };
  async function locate() {
    cancelIncomingShare();
    locationRequest.current?.abort();
    const request = new AbortController();
    locationRequest.current = request;
    setLocating(true);
    setLocationError('');
    try {
      // Permission setup shares the timeout: dismissing/backgrounding a native
      // prompt must not leave the booking form locked indefinitely.
      const result = await pickupLocation(request.signal);
      if (request.signal.aborted) return;
      setHere({ point: { ...result.point, accuracy: result.accuracy }, capturedAt: result.capturedAt }); rememberHere(accountId, result);
      if (step === 'pin') { pinPointRef.current = result.point; setPinCenter(result.point); setPinPoint(result.point); setPinLabel(null); setPinMoving(false); } // a place the customer still has to confirm; on a destination pin it says nothing about the pickup
      if (step === 'pin') setPinMoved(true);
      // In either pin picker a GPS fix is just a preview. Confirm applies it; Back must retain the previous route.
      if (step !== 'pin') { pickupTouched.current = true; setPickupNote(''); adoptFix(result); }
      if (step === 'search') { setField('dropoff'); if (dropoffChosen) setStep('trip'); }
    } catch (e) {
      if (!request.signal.aborted) setLocationError(c[pickupErrorKey(e)]);
    } finally { if (!request.signal.aborted) setLocating(false); }
  }
  // Opening the screen reuses consent already given, silently; only the customer's own tap may raise the system prompt.
  const quietFix = (fix: { city: CityId; point: Point; accuracy: number }) => {
    setPickupNote('');
    adoptFix(fix);
    if (step === 'search' && dropoffChosen) { setField('dropoff'); setStep('trip'); } // they were asked for a pickup and now have one
  };
  const firstFix = useRef(quietFix);
  useEffect(() => { firstFix.current = quietFix; });
  useEffect(() => {
    const request = new AbortController();
    // A cached hint may center the preview but cannot by itself select a pickup, request a quote
    // or change a route. Only a live fix below may auto-fill an untouched pickup.
    const known = rememberedHere(accountId);
    if (known && !pickupTouched.current) {
      setHere({ point: { ...known.point, accuracy: known.accuracy }, capturedAt: known.capturedAt });
    }
    pickupLocation(request.signal, false).then(fix => {
      if (request.signal.aborted) return;
      setHere({ point: { ...fix.point, accuracy: fix.accuracy }, capturedAt: fix.capturedAt }); rememberHere(accountId, fix);
      if (!pickupTouched.current) firstFix.current(fix);
    }).catch(() => undefined);
    return () => request.abort();
  }, [accountId]);

  const applyPlace = (which: TripField, place: TripPlace) => {
    cancelIncomingShare();
    if (!isServiceStop(place.city, place.point)) { setError(c.placeUnavailable); return; }
    locationRequest.current?.abort(); setLocating(false);
    if (which === 'pickup') { pickupTouched.current = true; describeSeq.current++; }
    if (!place.point && !place.note.trim()) {
      // A city result is already a valid route stop. Keep the city-level booking flow used by
      // the offline list. Saved landmarks and smaller localities carry a note and still need a pin.
      if (which === 'pickup') {
        setPickupCity(place.city); setPickupPoint(null); setPickupChosen(true); setPickupNote(city(place.city)[language]);
        if (dropoffChosen) setStep('trip'); else { setField('dropoff'); setStep('search'); }
      } else {
        setDropoffCity(place.city); setDropoffPoint(null); setDropoffChosen(true); setDropoffNote(city(place.city)[language]);
        if (pickupChosen) setStep('trip'); else { setField('pickup'); setStep('search'); }
      }
      return;
    }
    if (!place.point) { // a town or a saved landmark: confirm the spot on the map, keeping its words
      const at = city(place.city);
      setLocalityPreview(false); setPinMoved(false);
      pinPointRef.current = at;
      setPinFor(which); setPinNote(place.note); setPinCenter(at); setPinPoint(at); setPinLabel(null); setPinMoving(false); setStep('pin');
      return;
    }
    if (which === 'pickup') {
      setPickupCity(place.city); setPickupPoint(place.point); setPickupChosen(true); edit('pickupNote', setPickupNote)(place.note);
      if (dropoffChosen) { resizeBookingSheet(false); setStep('trip'); } else { setField('dropoff'); setStep('search'); }
    } else {
      setDropoffCity(place.city); setDropoffPoint(place.point); setDropoffChosen(true); edit('dropoffNote', setDropoffNote)(place.note);
      if (pickupChosen) { resizeBookingSheet(false); setStep('trip'); } else { setField('pickup'); setStep('search'); }
    }
  };
  const applyHomeDestination = useEffectEvent((place: TripPlace) => applyPlace('dropoff', place));
  const applyHomePickup = useEffectEvent((place: TripPlace) => applyPlace('pickup', place)); // P-Place "Set as pickup"
  // A shared location (GEO-03) starts the pin at its point; the customer still confirms it on the map.
  const openPin = (which: TripField, shared?: Point, locality?: EnrichedMapHit) => {
    cancelIncomingShare();
    locationRequest.current?.abort(); setLocating(false);
    // An explicit locality search wins over startup GPS in either field. Existing stops stay as they were.
    if (which === 'pickup' || locality) { pickupTouched.current = true; describeSeq.current++; }
    const chosen = which === 'pickup' ? (pickupChosen ? pickupPoint : null) : (dropoffChosen ? dropoffPoint : null);
    const current = here && hint && pickupHintMs(hint.capturedAt) > 0 ? here : null;
    const start = shared ?? chosen ?? current ?? (which === 'dropoff' && pickupChosen ? previewFrom : city(which === 'pickup' ? pickupCity : dropoffCity));
    const at = { latitude: start.latitude, longitude: start.longitude };
    setLocalityPreview(!!locality); setPinMoved(false);
    pinPointRef.current = at;
    setPinFor(which); setPinNote(''); setPinCenter(at); setPinPoint(at); setPinLabel(locality ?? null); setPinMoving(false); setLocationError(''); setStep('pin');
  };
  const pinServed = pinPoint ? servedCity(pinPoint) : null;
  const openSharedPin = useEffectEvent((point: Point) => openPin('dropoff', point));
  const showSharedError = useEffectEvent((code: SharedLocationError) => {
    setStep('search');
    const message = c[sharedMessage[code]];
    shareNoticeText.current = message;
    setError(message);
  });
  const handledShare = useRef<string | null>(null);
  useEffect(() => {
    const shareKey = params.sharedSeq
      ?? (params.sharedLat || params.sharedLng ? `pt:${params.sharedLat},${params.sharedLng}`
        : params.sharedLink ? `link:${params.sharedLink}`
        : params.sharedError ? `err:${params.sharedError}` : null);
    if (!shareKey || !ready || pending || handledShare.current === shareKey) return;
    let live = true;
    const asking = new AbortController();
    shareRequest.current?.abort();
    shareRequest.current = asking;
    void Promise.resolve().then(async () => {
      if (!live || asking.signal.aborted || handledShare.current === shareKey) return;
      handledShare.current = shareKey;
      if (params.sharedLat !== undefined || params.sharedLng !== undefined) {
        const latitude = Number(params.sharedLat), longitude = Number(params.sharedLng);
        const point = Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
        if (point && servedCity(point)) openSharedPin(point);
        else showSharedError(point ? 'outside_area' : 'bad_link');
        return;
      }
      if (params.sharedLink) {
        const checked = await resolveIncomingShareText(params.sharedLink);
        if (!live || asking.signal.aborted || shareRequest.current !== asking) return;
        if ('point' in checked) { openSharedPin(checked.point); return; }
        if (!('shortLink' in checked)) { showSharedError(checked.error); return; }
        try {
          const r = await api<Point>(`/places/resolve-link?url=${encodeURIComponent(checked.shortLink)}`, undefined, 'GET', asking.signal);
          if (!live || asking.signal.aborted || shareRequest.current !== asking) return;
          shareRequest.current = null;
          const point = { latitude: r.latitude, longitude: r.longitude };
          if (servedCity(point)) openSharedPin(point);
          else showSharedError('outside_area');
        } catch {
          if (live && !asking.signal.aborted && shareRequest.current === asking) {
            shareRequest.current = null;
            showSharedError('bad_link');
          }
        }
        return;
      }
      if (params.sharedError) {
        const key: SharedLocationError = params.sharedError in sharedMessage ? params.sharedError as SharedLocationError : 'bad_link';
        showSharedError(key);
      }
    });
    return () => {
      live = false;
      if (shareRequest.current === asking) shareRequest.current = null;
      try { asking.abort(); } catch { /* ignore */ }
    };
  }, [params.sharedSeq, params.sharedLat, params.sharedLng, params.sharedLink, params.sharedError, ready, pending]);
  const pinLine = pinCaption(pinLabel, pinNote, language);
  const pinPhone = pinLabel ? placePhone(pinLabel) : '', pinWebsite = pinLabel ? placeWebsite(pinLabel) : '';
  useEffect(() => {
    if (step !== 'pin' || !pinPoint || pinMoving || (localityPin && !pinMoved)) return; // untouched locality preview keeps its indexed label without reverse-looking it up
    // moveend already waits for the pan's inertia to settle: a short pause is enough. Dragging again or leaving aborts the request.
    const request = new AbortController();
    const timer = setTimeout(() => {
      describe(pinPoint, request.signal).then(label => { if (!request.signal.aborted) setPinLabel(label); }).catch(() => { if (!request.signal.aborted) setPinLabel(null); });
    }, 100);
    return () => { request.abort(); clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- describe only closes over the language, which re-renders this anyway
  }, [step, pinPoint, pinMoving, language, localityPin, pinMoved]);
  function confirmPinSpot() {
    if (locating || !mapReady || !pinPoint || !pinServed || pinMoving) return;
    haptic.success();
    const note = pinNote || pinLabel?.name || city(pinServed)[language];
    setPinNote('');
    applyPlace(pinFor, { city: pinServed, point: pinPoint, note });
  }
  useEffect(() => {
    const leave = () => {
      if (step === 'pin') { locationRequest.current?.abort(); setLocating(false); setStep(routeChosen ? 'trip' : 'search'); return true; }
      if (step === 'search' && routeChosen) { setStep('trip'); return true; }
      return false;
    };
    if (!focused) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', leave);
    return () => subscription.remove();
  }, [focused, step, routeChosen]);

  // Read-only reconciliation uses the exact command receipt, never mutable order details.
  const checkPending = useCallback(async (command: PendingBooking) => {
    const revision = apiSessionRevision();
    const current = () => alive.current && revision === apiSessionRevision();
    if (!current() || reading.current || settled.current) return;
    reading.current = true;
    setResolving(true);
    try {
      const answer = pendingOutcome(await api<unknown>(`/orders/commands/${encodeURIComponent(command.requestId)}`), command);
      const held = latest.current;
      // Only apply an answer about the attempt this screen still holds: a late reply must not act for another account.
      if (!current() || settled.current || held?.requestId !== command.requestId || held?.attemptedAt !== command.attemptedAt) return;
      setOutcome(answer);
      if (answer.state === 'present') {
        settled.current = true;
        await storage.set(savedKey, null, true).catch(() => {}); // a retained successful command safely re-finds this order
        if (!current()) return;
        latest.current = null;
        setPending(null);
        router.replace(`/order/${answer.orderId}`);
      }
    } catch {
      if (current() && !settled.current) setOutcome({ state: 'unknown' }); // a failed check never unlocks editing
    } finally {
      reading.current = false;
      if (alive.current) setResolving(false); // a same-account revision bump must not leave the form locked
    }
  }, [savedKey]);

  useEffect(() => {
    let mounted = true;
    storage.get(savedKey, true).then(async saved => {
      let existing: PendingBooking | null = null;
      if (saved !== null) {
        try { existing = readBooking(saved); }
        catch { await storage.set(savedKey, null).catch(() => {}); } // an unreadable command must not lock the form forever
      }
      const draft = existing ? null : readBookingDraft(await takeFormDraft(), servicesNow(), Date.now() + serverOffset());
      if (!mounted) return;
      setCopyFailed(false);
      const selectedPlace = !existing && homeDestination && copied.current !== homeDestination
        ? readHomeDestination(accountId, homeDestination) : null;
      if (existing) {
        if (homeDestination) copied.current = homeDestination; // recovery owns the draft, including after Edit or a language change
        const p = existing.payload;
        latest.current = existing;
        setPending(existing); setService(p.service); setPickupCity(p.pickupCity); setDropoffCity(p.dropoffCity);
        setPickupChosen(true); setDropoffChosen(true); setStep('trip'); pickupTouched.current = true;
        setPickupPoint(p.pickupPoint); setDropoffPoint(p.dropoffPoint ?? null); setPickupNote(p.pickupNote); setDropoffNote(p.dropoffNote);
        setContact(p.contact); setDetail(p.detail); setOption(p.option); setPieceCount(p.service === 'parcel' ? clampParcelPieceCount(p.pieceCount ?? 1) : 1); setLoadingHelp(p.loadingHelp); setShared(p.shared); setPriority(p.priority ?? 'standard');
        if (p.service !== 'ride') setGoodsOk(true);
        if (p.confirmCaptainOffline) setOfflineAskedFor(JSON.stringify([p.service, p.pickupCity, p.pickupPoint, p.dropoffCity, p.dropoffPoint ?? null, p.scheduledFor ?? null]));
        if (p.declaredScope) {
          setFreight(freightDraftFromScope(p.declaredScope));
          setLoadingHours((p.declaredScope.loadingBefore - p.declaredScope.loadingAfter) / 3_600_000);
        }
        setRecipientName(p.recipientName ?? ''); setRecipientPhone(p.recipientPhone ?? '');
        setForOther(!!p.pickupContact); setRiderPhone(p.pickupContact ?? ''); setRiderOk(p.riderConsent === true);
        setCashPayer(p.cashPayer ?? 'sender'); setRailChoice(p.paymentMethod ?? null);
        setWhen(p.scheduledFor ? 'later' : 'now'); setSlot(p.scheduledFor ?? null); // a retried booking keeps its time
        void checkPending(existing);
      } else if (draft) {
        // The page was dropped mid-form and started again: this is the same form, so what the address asks to copy is not copied over it.
        copied.current = homeDestination ?? (params.again ? `${params.again}:${params.keep}` : params.toLat ? `map:${params.toLat},${params.toLng}` : params.fromLat ? `pickup:${params.fromLat},${params.fromLng}` : null);
        const { from, to } = draft;
        setService(draft.service); setOption(draft.option); setPieceCount(draft.pieces); setLoadingHelp(draft.loadingHelp); setCashPayer(draft.payer);
        setPickupCity(from.city); setPickupChosen(from.chosen); setPickupPoint(from.point); setPickupNote(from.note); pickupTouched.current = from.chosen;
        setDropoffCity(to.city); setDropoffChosen(to.chosen); setDropoffPoint(to.point); setDropoffNote(to.note);
        setContact(draft.contact); setDetail(draft.detail); setRecipientName(draft.recipientName); setRecipientPhone(draft.recipientPhone);
        setForOther(draft.rider !== null); setRiderPhone(draft.rider ?? ''); setWhen(draft.when); setSlot(draft.slot);
        setStep(from.chosen && to.chosen ? 'trip' : 'search'); setField(to.chosen ? 'pickup' : 'dropoff');
      } else if (selectedPlace) {
        copied.current = homeDestination;
        applyHomeDestination(selectedPlace);
      } else if (!params.saved && !params.again && params.to && params.toLat && params.toLng && copied.current !== `map:${params.toLat},${params.toLng}`) {
        const latitude = Number(params.toLat), longitude = Number(params.toLng);
        const point = Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
        copied.current = `map:${params.toLat},${params.toLng}`;
        if (point && isServiceCity(params.to) && isServiceStop(params.to, point)) applyHomeDestination({ city: params.to, note: params.toNote ?? '', point });
        else setError(c.placeUnavailable);
      } else if (!params.saved && !params.again && params.fromCity && params.fromLat && params.fromLng && copied.current !== `pickup:${params.fromLat},${params.fromLng}`) {
        // P-Place "Set as pickup": the tapped place starts the trip; the destination is asked next.
        const latitude = Number(params.fromLat), longitude = Number(params.fromLng);
        const point = Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
        copied.current = `pickup:${params.fromLat},${params.fromLng}`;
        if (point && isServiceCity(params.fromCity) && isServiceStop(params.fromCity, point)) applyHomePickup({ city: params.fromCity, note: params.fromNote ?? '', point });
        else setError(c.placeUnavailable);
      } else if (params.saved && copied.current !== `saved:${params.saved}`) {
        const places = await placesRequest.current?.catch(() => null);
        if (!mounted) return;
        const cached = !places ? await loadHomePlacesCache(accountId).catch(() => null) : null;
        if (!mounted) return;
        const place = (places ?? cached)?.saved.find(item => String(item.id) === params.saved);
        copied.current = `saved:${params.saved}`;
        if (place && isServiceStop(place.city, place.point ?? null)) applyHomeDestination({ ...place, point: place.point ?? null });
        else setError(c.placeUnavailable);
      } else if (!params.saved && params.again && copied.current !== `${params.again}:${params.keep}`) {
        // Order again (SPEC-order-again.md): an in-flight pending booking above always wins over the old order.
        // Missing, foreign or offline: an empty form, and it says so rather than look like the old route was copied.
        const old = await api<Order>(`/orders/${encodeURIComponent(params.again)}`).catch(() => {
          if (mounted && copied.current !== 'manual') {
            if (!homeDestination) setCopyFailed(true);
            setError(homeDestination ? c.placeUnavailable : c.orderAgainFailed);
          }
          return null;
        });
        if (!mounted) return;
        const alreadyChosen = copied.current === 'manual';
        const unsupportedPickup = old && params.keep !== 'dropoff' && !isServiceStop(old.pickupCity, old.pickupPoint);
        const unsupportedDropoff = old && params.keep !== 'pickup' && !isServiceStop(old.dropoffCity, old.dropoffPoint);
        if (old && !alreadyChosen) setPieceCount(1); // Order again starts a fresh booking; a retry restores the stored payload above.
        if (alreadyChosen) {
          // User already picked a stop while the order-again lookup was in flight; do not overwrite their route.
        } else if (unsupportedPickup || unsupportedDropoff) {
          setError(homeDestination ? c.placeUnavailable : c.err_invalid_city);
        } else if (old && params.keep === 'dropoff') {
          applyHomeDestination({ city: old.dropoffCity, note: old.dropoffNote ?? '', point: old.dropoffPoint ?? null });
        } else if (old && params.keep === 'pickup') { // send another (SPEC-send-another.md): pickup only, the next recipient is typed fresh
          const p = pickupForm(old);
          setService(p.service); setPickupCity(p.pickupCity); setPickupPoint(p.pickupPoint); setPickupNote(p.pickupNote); setOption(p.option); setPriority('standard'); // a new parcel: not the old priority
          setSameFrom(true); setCopiedFrom(old.id);
          setPickupChosen(true);
        } else if (old) {
          const f = againForm(old);
          const canSameDay = sameDayBookingOpen(Date.now() + serverOffset());
          setService(f.service); setPickupCity(f.pickupCity); setDropoffCity(f.dropoffCity); setPickupPoint(f.pickupPoint); setDropoffPoint(f.dropoffPoint);
          setPickupNote(f.pickupNote); setDropoffNote(f.dropoffNote); setDetail(f.detail); setOption(f.option); setLoadingHelp(f.loadingHelp); setShared(f.shared); setPriority(f.priority === 'same_day' && canSameDay ? 'same_day' : 'standard'); setCashPayer(f.cashPayer ?? 'sender');
          if (f.contact) setContact(f.contact);
          setRecipientName(f.recipientPhone ? f.recipientName : ''); setRecipientPhone(f.recipientPhone); // the phone is redacted after a day: a name alone would block the form
          setSameFrom(false); setCopiedFrom(old.id);
          setPickupChosen(true); setDropoffChosen(true); setStep('trip');
        }
        if (!alreadyChosen && (old || homeDestination)) copied.current = `${params.again}:${params.keep}`;
      }
      setReady(true);
    }).catch(() => { if (mounted) setError(c.bookingStorageError); });
    return () => { mounted = false; };
  }, [accountId, savedKey, checkPending, c.bookingStorageError, c.err_invalid_city, c.orderAgainFailed, c.placeUnavailable, homeDestination, params.again, params.fromCity, params.fromLat, params.fromLng, params.fromNote, params.keep, params.saved, params.to, params.toLat, params.toLng, params.toNote, storageAttempt]);

  // A dropped page brings an unsent form back. Once sent, the saved command above owns it.
  const typed = dropoffChosen || !!(pickupNote || dropoffNote || detail || recipientName || recipientPhone);
  useFormDraft(ready && !pending && typed ? { service, from: { city: pickupCity, chosen: pickupChosen, point: pickupPoint, note: pickupNote },
    to: { city: dropoffCity, chosen: dropoffChosen, point: dropoffPoint, note: dropoffNote }, contact, detail, option, recipientName, recipientPhone,
    rider: forOther ? riderPhone : null, when, slot, pieces: pieceCount, loadingHelp, payer: cashPayer } satisfies BookingDraft : null);

  // While the answer is unknown, keep asking: the network returns long before the deadline, and by then a captain may be on the way.
  // At the command's deadline an unknown answer becomes a real absence, so Edit and Discard unlock by themselves.
  const settlesAt = pending && outcome?.state === 'unknown' ? pendingSettlesAt(pending) : null;
  // Legacy commands have no deadline and can settle only when a receipt appears.
  useEffect(() => {
    if (!pending || outcome?.state !== 'unknown') return;
    const recheck = () => { if (!sending.current) void checkPending(pending); };
    const again = setInterval(recheck, 15_000);
    const timer = settlesAt === null ? undefined : setTimeout(recheck, Math.max(0, settlesAt - Date.now()) + 1_000);
    return () => { clearTimeout(timer); clearInterval(again); };
  }, [pending, outcome?.state, settlesAt, checkPending]);

  // Coming back to the app re-asks the read-only question, so an answer from before a commit is not kept forever.
  useEffect(() => {
    if (!pending) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active' && !sending.current) void checkPending(pending);
    });
    return () => subscription.remove();
  }, [pending, checkPending]);

  const settings = me!.settings;
  const plus = me?.plan === 'plus';
  const parcelSize = service === 'parcel' ? option : 'small';
  const parcelTiers = {
    local: parcelTierFare(settings, true, parcelSize, plus),
    inter: parcelTierFare(settings, false, parcelSize, plus),
  };
  // Smart recommended price from the server (SPEC-driver-offers.md); without it (offline), the fixed tariff as before.
  const [priceTick, setPriceTick] = useState(0);
  const requote = () => { setQuotedAt(Date.now()); setPriceTick(n => n + 1); };
  // Each answer is keyed by its inputs: while the latest does not match the form, the price is still being worked out.
  // Same day is booked now: a scheduled slot quotes and books standard (the server refuses same_day with a schedule).
  const sameDayAllowed = sameDayOpen && scheduledFor == null;
  const quotePriority: ParcelPriority = sameDayAllowed ? priority : 'standard'; // a closed or scheduled same-day quotes as standard
  // A tariff refresh or a Plus plan starting or ending must re-run /price before showing a breakdown. Otherwise a stale local tariff can explain a
  // server quote with a different set of components, even when both totals happen to round to the same shekels.
  const parcelLocal = service === 'parcel' && isLocalParcel({ pickupCity, dropoffCity, pickupPoint, dropoffPoint });
  const parcelNeedsPin = service === 'parcel' && routeChosen && pickupCity === dropoffCity && (!pickupPoint || !dropoffPoint);
  const settingsKey = useMemo(() => (settings
    ? Object.entries(settings).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${String(v)}`).join('&')
    : ''), [settings]);
  const declaredScopeKey = useMemo(() => (declaredScope ? JSON.stringify(declaredScope) : ''), [declaredScope]);
  const priceKey = `${service}|${option}|${loadingHelp ? 1 : 0}|${sharedSeats ? 1 : 0}|${pickupCity}|${pointKey(pickupPoint)}|${dropoffCity}|${pointKey(dropoffPoint)}|${scheduledFor ?? ''}|${declaredScopeKey}|${quotePriority}|${plus ? 1 : 0}|${settingsKey}|${priceTick}`;
  const [priceOpen, setPriceOpen] = useState(false);
  const [quoted, setQuoted] = useState<{ key: string; quote: PriceQuote | null; error?: unknown } | null>(null);
  useEffect(() => {
    if (!isCustomer || pending || !routeChosen || scopeIncomplete || parcelNeedsPin) return; // a pending booking keeps its complete terms; unpinned same-town parcels resolve pins first
    let live = true;
    const timer = setTimeout(() => api<PriceQuote>('/price', { service, option, loadingHelp, ...(sharedSeats && { shared: true }), pickupCity, dropoffCity, ...(service === 'parcel' && quotePriority === 'same_day' && { priority: quotePriority }),
      ...(pickupPoint && { pickupPoint }), ...(dropoffPoint && { dropoffPoint }), ...(declaredScope && { declaredScope }), ...(scheduledFor !== null && { scheduledFor }) })
      .then(quote => { if (live) setQuoted({ key: priceKey, quote }); }, error => { if (live) setQuoted({ key: priceKey, quote: null, error }); }), 300);
    return () => { live = false; clearTimeout(timer); };
  }, [isCustomer, pending, routeChosen, parcelNeedsPin, priceKey, service, option, loadingHelp, sharedSeats, pickupCity, dropoffCity, pickupPoint, dropoffPoint, scheduledFor, scopeIncomplete, declaredScope, quotePriority, plus, settingsKey]);
  const quoting = isCustomer && !pending && routeChosen && !scopeIncomplete && !parcelNeedsPin && quoted?.key !== priceKey; // the Request button waits for it
  const currentQuote = !parcelNeedsPin && quoted?.key === priceKey ? quoted.quote : null;
  // A bound fare and a journey ETA have separate lifetimes. An unbound legacy tariff has no fare deadline.
  const quoteExpired = !pending && !!currentQuote?.quoteId && currentQuote.quoteExpiresAt !== undefined
    && deadlineMilliseconds(currentQuote.quoteExpiresAt, currentQuote.eta) === 0;
  const quoteFailed = isCustomer && !pending && routeChosen && !parcelNeedsPin && quoted?.key === priceKey && (quoted.quote === null || quoteExpired);
  const smart = quoteExpired ? null : currentQuote;
  const [, recheckQuoteClock] = useState(0);
  useEffect(() => {
    if (pending || !currentQuote?.quoteId || currentQuote.quoteExpiresAt === undefined) return;
    const deadline = currentQuote.quoteExpiresAt;
    const wake = () => recheckQuoteClock(n => n + 1);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (timer !== undefined) clearTimeout(timer);
      const remaining = deadlineMilliseconds(deadline, currentQuote.eta);
      // Re-arm if the timer fired early or the device clock was corrected. Never fetch from an idle form.
      if (remaining > 0) timer = setTimeout(check, Math.ceil(remaining));
      else wake();
    };
    check();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { if (timer !== undefined) clearTimeout(timer); sub.remove(); };
  }, [currentQuote, pending]);
  const [, expireQuoteEta] = useState(0);
  useEffect(() => {
    const eta = smart?.eta;
    if (!eta) return;
    const remaining = deadlineMilliseconds(eta.validity.expiresAt, eta);
    if (!remaining) return;
    const timer = setTimeout(() => expireQuoteEta(value => value + 1), remaining + 1);
    return () => clearTimeout(timer);
  }, [smart?.eta]);
  // The quote's minutes as one range, shown in the same "less than" wording as the order screen. A checkpoint delay keeps the range.
  const quoteEta: [number, number] | null = !smart ? null : smart.eta
    ? deadlineMilliseconds(smart.eta.validity.expiresAt, smart.eta) > 0 ? [Math.ceil(smart.eta.minSeconds / 60), Math.ceil(smart.eta.maxSeconds / 60)] : null
    : [smart.minutes, smart.minutes];
  const slowRoute = !!smart && (smart.slow.length > 0 || smart.closed.length > 0);

  const price = pending?.payload.quotedPrice ?? smart?.price ?? quote(settings, { service, pickupCity, dropoffCity, pickupPoint, dropoffPoint, option, loadingHelp, shared: sharedSeats, plus });
  const reasons = smart && [smart.night && c.nightRate,
    ...smart.slow.map(name => fill(c.slowDelay, { name, m: SLOW_MINUTES })), ...smart.closed.map(name => fill(c.closedDelay, { name, m: CLOSED_MINUTES }))]
    .filter(Boolean).join(' · ');
  // FLOWS S12: who pays how much and why, before confirm. Render the server-issued breakdown from /price directly
  // so cached client tariff settings can never explain a server quote with mismatched components.
  const shownBreakdown = smart && !smart.standard && !pending && smart.parts?.length
    && smart.parts.reduce((sum, part) => sum + part.amount, 0) === smart.price
    ? { parts: smart.parts, total: smart.price } : null;
  const partLabel = (part: PricePart) => part.key === 'base' ? c.priceBase : part.key === 'distance' ? fill(c.priceDistance, { km: ltr(String(Math.round((part.km ?? 0) * 10) / 10)) })
    : part.key === 'time' ? fill(c.priceTime, { m: ltr(String(part.minutes ?? 0)) }) : part.key === 'large' ? c.priceLarge : part.key === 'loading' ? c.priceLoading
    : part.key === 'shared' ? fill(c.priceShared, { n: ltr(String(part.seats ?? 1)) }) : part.key === 'night' ? c.nightRate : c.pricePlus;
  // A checked code holds for the fare it was checked against; the server re-checks it on booking.
  const applied = pending ? (pending.payload.promoCode ? { code: pending.payload.promoCode, discount: pending.payload.expectedDiscount ?? 0 } : null)
    : promo && promo.price === price ? promo : null;
  const pay = price - (applied?.discount ?? 0);
  const routeClosedNow = service === 'parcel' && !pending && routeChosen && !parcelNeedsPin && !quoting && !quoteFailed && !!smart && smart.closed.length > 0 && scheduledFor === null;
  const submitBlocked = !ready || locating || (!!pending && resolving) || (!pending && (quoting || quoteFailed || parcelNeedsPin || routeClosedNow || checking || !available));
  const promoBlocked = locked || !routeChosen || scopeIncomplete || quoting || quoteFailed;
  async function applyPromo(code: string) {
    const revision = apiSessionRevision();
    const current = () => alive.current && revision === apiSessionRevision();
    if (!current() || promoBlocked || checking || !code.trim()) return;
    setChecking(true); setPromoError('');
    try {
      const r = await api<{ code: string; discount: number }>('/promos/check', { code, price });
      if (!current()) return;
      setPromo({ ...r, price }); setPromoInput(''); haptic.success();
      AccessibilityInfo.announceForAccessibility(aloud(fill(c.promoApplied, { code: r.code, d: money(r.discount) })));
    } catch (e) { if (current()) { haptic.error(); setPromo(null); setPromoError(err(e)); } } finally { if (alive.current) setChecking(false); }
  }

  function switchService(next: Service) {
    haptic.tap();
    setService(next);
    setOption(optionsFor(next)[0]);
    setPieceCount(1);
    setPriority('standard');
    setLoadingHelp(false);
    setShared(false);
    setForOther(false); setRiderPhone(''); setRiderOk(false); // G-U-04: another service never carries the rider
    setError('');
    setSwapNotice('');
    setAsked(null);
    setInvalid({});
  }

  async function submit() {
    // The button belongs to this render's exact attempt. A queued press cannot overwrite a newer command or reopen a settled one.
    if (!alive.current || submitBlocked || sending.current || settled.current || pending !== latest.current) return;
    const revision = apiSessionRevision();
    const current = () => alive.current && revision === apiSessionRevision();
    if (!pending && scopeIncomplete) { setError(freightPinsMissing ? c.err_freight_pins_required : c.freightScopeInvalid); return; }
    if (!pending && !routeChosen) { setField(pickupChosen ? 'dropoff' : 'pickup'); setStep('search'); return; }
    if (!pending && scheduledFor !== null && scheduledFor < Date.now() + 60 * 60_000) { // the form sat open past the slot
      const at = Date.now();
      haptic.error(); setSlot(null); setSlotBucket({ bucket: Math.floor(at / (30 * 60_000)), at });
      setError(c.err_invalid_schedule); setScheduleOpen(true); setSheetOpen(true); return;
    }
    const problems = {
      pickupNote: pickupNote.trim() ? undefined : c.fieldRequired,
      dropoffNote: dropoffNote.trim() ? undefined : c.fieldRequired,
      detail: service === 'ride' || detail.trim() ? undefined : c.fieldRequired,
      contact: isValidPhone(contact) ? undefined : err('invalid_phone'),
      recipientPhone: !pending && service !== 'ride' && (!!recipientPhone.trim() || !!recipientName.trim()) && !isValidPhone(recipientPhone) ? err('invalid_phone') : undefined,
      goods: service === 'ride' || pending || goodsOk ? undefined : c.prohibitedNeeded, // a pending replay was confirmed when it was first sent
      riderPhone: !pending && forOtherRide && !isValidPhone(riderPhone) ? err('invalid_phone') : undefined,
      rider: !pending && forOtherRide && !riderOk ? c.fieldRequired : undefined,
    };
    if (Object.values(problems).some(Boolean)) {
      haptic.error();
      setInvalid(problems);
      if (error === c.fixMarked && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(c.fixMarked)); // the same text again changes nothing for ErrorText to announce
      setError(c.fixMarked); fixMarked.current = true;
      setSheetOpen(true);
      // The pinned action brings the first incomplete section into view.
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    if (!pending && service === 'parcel' && priority === 'same_day' && !sameDayOpen) { setPriority('standard'); haptic.error(); setError(c.err_priority_cutoff); setSheetOpen(true); return; } // the next Request sends standard
    // A queued tap may still hold the last rendered callback after a device resumes.
    // Never use the fresh-fare fence for an already-sent command: recovery keeps its original identity.
    const freshHoldExpired = () => !pending && !!smart?.quoteId && smart.quoteExpiresAt !== undefined
      && deadlineMilliseconds(smart.quoteExpiresAt, smart.eta) === 0;
    if (freshHoldExpired()) { recheckQuoteClock(n => n + 1); return; }
    setInvalid({});
    sending.current = true;
    setBusy(true);
    setError(''); fixMarked.current = false; // any later error is not the fix-marked banner
    const retrying = !!pending;
    let saved = retrying; // a pending command is already on the device
    try {
      // Retry keeps the stored identity and payload: the server's command idempotency makes a lost answer safe to repeat.
      const command = pending ? { ...pending, attemptedAt: Date.now() }
        : newBooking({ service, pickupCity, dropoffCity, pickupPoint, ...(dropoffPoint && { dropoffPoint }), pickupNote, dropoffNote,
          contact, detail, option, loadingHelp, shared: sharedSeats, quotedPrice: price,
          ...(declaredScope && { declaredScope }), ...(service === 'ride' && askCaptainOffline && { confirmCaptainOffline: true as const }),
          ...(service === 'parcel' && priority === 'same_day' && sameDayAllowed && { priority }),
          ...(service === 'parcel' && payCash && { cashPayer }), // who pays cash; a non-cash rail is paid by the booker
          ...(!payCash && { paymentMethod: selectedRail }),
          ...(service === 'parcel' && { pieceCount }),
          ...(service !== 'ride' && recipientPhone.trim() && { recipientName: recipientName.trim(), recipientPhone: recipientPhone.trim() }), ...(scheduledFor !== null && { scheduledFor }),
          ...(forOtherRide && { pickupContact: riderPhone.trim(), riderConsent: true as const }),
          ...(applied && { promoCode: applied.code, expectedDiscount: applied.discount }), ...(smart && { pricing: 'smart' as const }), ...(smart?.quoteId && { quoteId: smart.quoteId }) });
      setOutcome(null); // a new attempt invalidates the answer that arrived before it
      await storage.set(savedKey, JSON.stringify(command), true);
      saved = true;
      if (!current()) return; // the saved command remains with its original account, never POSTed as the next one
      if (freshHoldExpired()) {
        // The secure save was slow. No POST has started; discard this unsent draft command, not the form.
        try { await storage.set(savedKey, null, true); }
        catch { // Preserve the exact identity if storage did not confirm the clear.
          if (current()) { latest.current = command; setPending(command); setError(c.bookingStorageError); }
        }
        if (current()) recheckQuoteClock(n => n + 1);
        return;
      }
      latest.current = command;
      setPending(command);
      const order = await api<Order>('/orders', orderRequest(command));
      if (!current()) return;
      settled.current = true;
      latest.current = null;
      await storage.set(savedKey, null, true).catch(() => {}); // a retained successful command safely replays
      if (!current()) return;
      haptic.success();
      router.replace(`/order/${order.id}`);
    } catch (e) {
      if (!current()) return;
      haptic.error();
      setSheetOpen(true);
      // Once the command is persisted, a transport failure is "saved, awaiting connection" —
      // the pending card below is already on screen. A failed write never claims it was saved.
      // A lost connection is ApiError('network'); a plain Error is a failed storage write.
      if (!(e instanceof ApiError) || errorCode(e) === 'network') {
        setError(saved ? c.bookingOfflineSaved : c.bookingStorageError);
        if (saved && latest.current) void checkPending(latest.current); // an unknown answer arms the deadline re-check
      } else {
        const confirmOffline = !retrying && errorCode(e) === 'captain_confirm_offline';
        const consentNeeded = errorCode(e) === 'rider_consent_needed';
        if (consentNeeded) {
          setForOther(true);
          setInvalid(i => ({ ...i, rider: c.fieldRequired }));
          setError(c.fixMarked);
          fixMarked.current = true;
          if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(c.fixMarked));
        } else {
          setError(confirmOffline ? '' : err(e));
        }
        if (confirmOffline) setOfflineAskedFor(consentKey);
        if (e.status && e.status < 500 && ![401, 408, 426, 429].includes(e.status) && errorCode(e) !== 'idempotency_conflict'
          && (!retrying || errorCode(e) === 'priority_cutoff') && errorCode(e) !== 'booking_command_expired') {
          try { await storage.set(savedKey, null, true); if (!current()) return; latest.current = null; setPending(null); setOutcome(null); }
          catch { if (current()) setError(c.bookingStorageError); }
        // A retry refusal alone says nothing about an earlier POST. Check the durable receipt.
        } else if (latest.current) void checkPending(latest.current);
      }
      if (!retrying && errorCode(e) === 'price_changed') { await refresh(); if (!current()) return; requote(); } // new tariff or road state: customer confirms again
      if (!current()) return;
      if (!retrying && ['quote_expired', 'quote_consumed', 'itinerary_changed', 'quote_not_found'].includes(errorCode(e) ?? '')) requote();
      if (!retrying && ['invalid_promo', 'promo_used', 'invite_first_order_only'].includes(errorCode(e) ?? '')) {
        setPromo(null);
        api<Referral>('/me/referral').then(r => { if (current()) setCredits(r.credits); }).catch(() => undefined); // a used credit leaves the chip
      }
      if (!retrying && errorCode(e) === 'promo_changed' && applied) void applyPromo(applied.code); // show the new discount, customer confirms again
    } finally { sending.current = false; if (alive.current) setBusy(false); } // busy flags clear while mounted; only data writes are revision-gated
  }

  /** Drop a command the server has confirmed absent. Edit keeps the draft; discard leaves the form. */
  async function release(edit: boolean) {
    const revision = apiSessionRevision();
    const current = () => alive.current && revision === apiSessionRevision();
    if (!current() || !pending || pending !== latest.current || settled.current || busy || sending.current || !releasable) return;
    haptic.tap();
    sending.current = true; // Edit/Discard and Retry must not race writes to the same secure slot.
    try {
      await storage.set(savedKey, null, true);
      if (!current()) return;
      latest.current = null;
      setPending(null); setOutcome(null); setError('');
      if (!edit) { router.replace('/'); return; }
      const pickupAvailable = isServiceStop(pickupCity, pickupPoint);
      const dropoffAvailable = isServiceStop(dropoffCity, dropoffPoint);
      if (!pickupAvailable) { setPickupCity('ramallah'); setPickupChosen(false); setPickupPoint(null); setPickupNote(''); }
      if (!dropoffAvailable) { setDropoffCity('nablus'); setDropoffChosen(false); setDropoffPoint(null); setDropoffNote(''); }
      if (!pickupAvailable || !dropoffAvailable) {
        setError(c.err_invalid_city); setField(pickupAvailable ? 'dropoff' : 'pickup'); setStep('search');
      }
    } catch { if (current()) setError(c.bookingStorageError); }
    finally { sending.current = false; }
  }

  const located = !!pickupPoint && pickupPoint === gpsPoint;
  // Why Request waits, or what to do first (design §5, §10). Price shows only once it is quoted for this form: never dots or a guess.
  // A transient HTTP status is not a route decision, even if its body has a route
  // error code. Keep the recovery action consistent with the message we show.
  const quoteRefusal = quoted?.error instanceof ApiError && quoted.error.status !== undefined && quoted.error.status >= 400 && quoted.error.status < 500 && ![401, 408, 429].includes(quoted.error.status)
    ? quoted.error : undefined;
  const quoteFailure = quoteExpired ? c.destinationExpired : quoteRefusal ? err(quoteRefusal) : c.quote_failed;
  const requestReason = !ready ? c.form_loading : locating ? c.locating : !available && !pending ? c.serviceUnavailable
    : !routeChosen ? c.quote_pick_route : freightPinsMissing ? c.err_freight_pins_required : parcelNeedsPin ? c.err_parcel_pin_required : scopeInvalid ? c.freightScopeInvalid
    : quoting ? c.quote_calculating : quoteFailed ? quoteFailure : checking ? c.promo_checking : null;
  // The form-wide lock (promo and checks wait on it): the same sentence as the Request button, never a silent grey control.
  const lockedReason = !available ? c.serviceUnavailable : locating ? c.locating : busy || !!pending ? c.wait_busy : c.form_loading;
  const promoReason = promoBlocked ? requestReason ?? lockedReason : undefined;
  const pickupTitle = !pickupChosen ? '' : located ? c.pickupHere : pickupNote.trim() || city(pickupCity)[language];
  const dropoffTitle = !dropoffChosen ? '' : dropoffNote.trim() || city(dropoffCity)[language];
  const estimate = (s: Service) => s === service ? (smart && !quoting ? smart.price : null)
    : preview ? smartPrice(settings, { service: s, option: optionsFor(s)[0], pickupCity, dropoffCity, pickupPoint, dropoffPoint,
      km: preview.km, minutes: preview.minutes, delayMinutes: 0, at: slotBucket.at, plus }) : null;
  const minutes = quoteEta ?? (preview ? [preview.minutes, preview.minutes] as [number, number] : null);
  const eta = minutes !== null ? etaShort(c, minutes, slowRoute) : null;
  const swapStops = () => { // the landmark belongs to its place, so it travels with it
    describeSeq.current++;
    haptic.tap(); setPickupCity(dropoffCity); setDropoffCity(pickupCity); setPickupPoint(dropoffPoint); setDropoffPoint(pickupPoint);
    setPickupChosen(dropoffChosen); setDropoffChosen(pickupChosen); pickupTouched.current = true;
    setPickupNote(dropoffNote); setDropoffNote(pickupNote); setInvalid({ ...invalid, pickupNote: invalid.dropoffNote, dropoffNote: invalid.pickupNote });
    setSwapNotice(fill(c.swapDone, { from: isolate(dropoffTitle), to: isolate(pickupTitle) }));
  };
  const edit_ = (which: TripField) => { if (locked) return; haptic.tap(); setSwapNotice(''); setPinZoomState({ stop: which, zoom: 15 }); setField(which); setStep('search'); };
  const camera = step === 'pin' ? pinCenter ?? previewFrom : here ?? previewFrom;
  const side = useSideSheet();
  const narrowRoute = windowWidth - (side ? SIDE_SHEET : 0) - safe.left - safe.right < 350;
  const pinScale = Math.min(useTextScale(), maxScale);
  // React Native Web can keep the logical Dimensions orientation while a browser viewport rotates. Read the
  // document viewport for map chrome so the short-landscape rail and action dock switch sides with the actual frame.
  const viewportWidth = Platform.OS === 'web' && typeof document !== 'undefined' ? document.documentElement.clientWidth : windowWidth;
  const viewportHeight = Platform.OS === 'web' && typeof document !== 'undefined' ? document.documentElement.clientHeight : windowHeight;
  // In the short side layout, allow both compact 200%-text stop rows to be visible even
  // when RN Web reports the normal scale. This is a max, not a taller default plate.
  const routePlateMaxHeight = Platform.OS === 'web' && side
    ? Math.min(Math.max(0, viewportHeight - safe.top - safe.bottom - 2 * space[2]),
      Math.max(Math.round(viewportHeight * 0.3), 2 * Math.max(sizes.control, typeRole.title.line * maxScale) + 1))
    : Math.round(windowHeight * 0.3);
  // One fixed panel holds the address, the postcode and the button; the strip of map controls stands on it (src/pin-layout.ts).
  const pinConfirm = pinFor === 'pickup' ? c.confirmPickupSpot : c.confirmDropoffSpot;
  const pin = pinPanel({ scale: pinScale, width: viewportWidth, height: viewportHeight, bottom: safe.bottom, horizontal: safe.left + safe.right,
    labels: [pinConfirm, ...(service === 'parcel' ? [fill(c.pinNeededUse, { p: money(99) })] : [])] });
  const shortLandscape = viewportHeight < 520 && viewportWidth > viewportHeight;
  const pinRail = Math.max(sizes.control, viewportHeight - pinTopHeight - pin.height - space[6]);
  function reveal(section: FormSection) {
    setSheetOpen(true);
    if (section === 'schedule') setScheduleOpen(true);
    requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: offsets.current[section] ?? 0, animated: false }));
  }
  const missingStop = !routeChosen ? pickupChosen ? 'dropoff' : 'pickup'
    : (freightPinsMissing || parcelNeedsPin) ? pickupPoint ? 'dropoff' : 'pickup' : null;
  const missingField: { section: FormSection; label: string; reason: string } | null =
    scopeInvalid ? { section: 'scope', label: c.need_scope, reason: c.freightScopeInvalid }
      : !pickupNote.trim() ? { section: 'pickup', label: service === 'ride' ? c.need_pickup_ride : c.need_pickup, reason: c.fieldRequired }
      : !dropoffNote.trim() ? { section: 'dropoff', label: service === 'ride' ? c.need_dropoff_ride : c.need_dropoff, reason: c.fieldRequired }
      : service !== 'ride' && !detail.trim() ? { section: 'detail', label: c.need_detail, reason: c.fieldRequired }
      : service !== 'ride' && !goodsOk ? { section: 'goods', label: c.need_goods, reason: c.prohibitedNeeded }
      : !pending && service !== 'ride' && (!!recipientPhone.trim() || !!recipientName.trim()) && !isValidPhone(recipientPhone) ? { section: 'recipient', label: c.need_recipient, reason: err('invalid_phone') }
      : !pending && forOtherRide && !isValidPhone(riderPhone) ? { section: 'rider', label: c.need_rider, reason: err('invalid_phone') }
      : !pending && forOtherRide && !riderOk ? { section: 'rider', label: c.need_rider, reason: c.fieldRequired }
      : !isValidPhone(contact) ? { section: 'contact', label: c.need_contact, reason: err('invalid_phone') }
      : null;
  // The requirement stands beside the thing that is missing, once the button has led there; it goes when the thing is given.
  const askedFor = (section: FormSection) => asked === section && missingField?.section === section ? missingField.reason : undefined;
  const quoteErrCode = quoteFailed && quoteRefusal ? errorCode(quoteRefusal) : undefined;
  const routeUnavailableMode: RouteUnavailableMode | null = routeClosedNow ? 'closed'
    : quoteErrCode === 'invalid_city' ? 'not_open'
    : quoteErrCode === 'route_prohibited' ? 'prohibited'
    : quoteErrCode === 'outside_area' ? 'outside_area'
    : null;
  const outsidePickup = routeUnavailableMode === 'outside_area' && !isServiceStop(pickupCity, pickupPoint);
  const hasQuote = !pending && ready && available && routeChosen && !scopeIncomplete && !parcelNeedsPin && !routeClosedNow && !quoting && !quoteFailed && !!smart;
  const parcelSmallPrice = service === 'parcel' && option !== 'large' && smart ? smart.price
    : quote(settings, { service: 'parcel', pickupCity, dropoffCity, pickupPoint, dropoffPoint, option: 'small', shared: false, plus });
  const parcelLargePrice = service === 'parcel' && option === 'large' && smart ? smart.price
    : quote(settings, { service: 'parcel', pickupCity, dropoffCity, pickupPoint, dropoffPoint, option: 'large', shared: false, plus });
  const rideKm = smart?.km ?? preview?.km ?? null;
  const ridePrivatePrice = service === 'ride' && !sharedSeats && smart ? smart.price
    : rideKm != null ? smartPrice(settings, { service: 'ride', option, pickupCity, dropoffCity, pickupPoint, dropoffPoint,
      km: rideKm, minutes: smart?.minutes ?? preview?.minutes ?? 0, delayMinutes: smart?.delayMinutes ?? 0, at: slotBucket.at, plus, shared: false })
    : quote(settings, { service: 'ride', pickupCity, dropoffCity, pickupPoint, dropoffPoint, option, shared: false, plus });
  const freightPrice = (o: string) => service !== 'freight' ? null : o === option && smart ? smart.price
    : rideKm != null ? smartPrice(settings, { service, option: o, pickupCity, dropoffCity, pickupPoint, dropoffPoint, loadingHelp,
      km: rideKm, minutes: smart?.minutes ?? preview?.minutes ?? 0, delayMinutes: smart?.delayMinutes ?? 0, at: slotBucket.at, plus }) : null;
  const rideSeatPrice = service === 'ride' && sharedSeats && Number(option) === 1 && smart ? smart.price
    : rideKm != null ? smartPrice(settings, { service: 'ride', option: '1', pickupCity, dropoffCity, pickupPoint, dropoffPoint,
      km: rideKm, minutes: smart?.minutes ?? preview?.minutes ?? 0, delayMinutes: smart?.delayMinutes ?? 0, at: slotBucket.at, plus, shared: true })
    : quote(settings, { service: 'ride', pickupCity, dropoffCity, pickupPoint, dropoffPoint, option: '1', shared: true, plus });
  const pinParcelPrice = step === 'pin' && service === 'parcel' && !localityPin ? quote(settings, { service: 'parcel', pickupCity: pinFor === 'pickup' ? (pinServed ?? pickupCity) : pickupCity,
    dropoffCity: pinFor === 'dropoff' ? (pinServed ?? dropoffCity) : dropoffCity,
    pickupPoint: pinFor === 'pickup' ? pinPoint : pickupPoint, dropoffPoint: pinFor === 'dropoff' ? pinPoint : dropoffPoint,
    option, shared: false, plus }) : null;
  const openPinSupport = (location: CityId | Point | null, noteText: string) =>
    router.push({ pathname: '/support', params: {
      draft: pinSupportDraft(c, typeof location === 'string' ? city(location)[language] : location, noteText),
    } } as never);
  const openRouteSupport = () => router.push({ pathname: '/support', params: {
    draft: routeSupportDraft(c, pickupTitle || city(pickupCity)[language], dropoffTitle || city(dropoffCity)[language]),
  } } as never);
  const requestTitle = askCaptainOffline ? c.bookAndGoOffline
    : scheduledFor !== null ? c.scheduleRequest
    : service === 'parcel' && hasQuote ? payCash ? fill(c.parcelRequestCash, { p: money(pay) }) : fill(c.parcelRequestPay, { p: money(pay), m: railName })
    : service === 'ride' && hasQuote ? payCash ? fill(c.rideRequestCash, { p: money(pay) }) : fill(c.rideRequestPay, { p: money(pay), m: railName })
    : c.request;
  const reviewing = hasQuote && !missingField && !missingStop;
  // A completed form can be several screens below the fare. Bring the summary
  // back once, after editing, and whenever a submission needs attention.
  const reviewReady = reviewing && !keyboardInset && !busy;
  const needsAttention = !!error || !!pending || askCaptainOffline;
  const [reviewDeferred, setReviewDeferred] = useState(false);
  useLayoutEffect(() => {
    const open = step === 'trip' && sheetOpen;
    // A tap blurs a web input before the button fires. Keep Review fare in
    // place until its own press so that tap can never submit the order.
    const field = Platform.OS === 'web' && typeof document !== 'undefined' ? document.activeElement : null;
    const editing = !!field?.matches('input, textarea') && !!scrollRef.current?.getScrollableNode()?.contains(field);
    const defer = open && reviewReady && editing && !needsAttention;
    setReviewDeferred(defer);
    if (open && !defer && (reviewReady || needsAttention)) scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [step, sheetOpen, reviewReady, needsAttention, error, askCaptainOffline, pending]);
  function reviewFare() {
    Keyboard.dismiss();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    setReviewDeferred(false);
  }
  const showFare = hasQuote && !keyboardInset; // also while the form is open: the sign must not come and go as options re-quote
  // "Cash only" is a never-cut item (SKILL §2): once a route is chosen it stays in the summary while the quote loads or
  // fails on a slow network, not only after it lands. The amount itself stays in the quote window above, gated separately.
  const showCash = !!pending || ((showFare || quoting || quoteFailed) && !keyboardInset);
  const quoteStatus = ready && available && !pending && !parcelNeedsPin && !routeUnavailableMode && (quoting || quoteFailed) ? requestReason : null;
  const parcelCashLine = parcelCashTerms(c, cashPayer, recipientName);
  const serviceControlsLocked = busy || !!pending || !ready || locating;
  const holdReason = pending || scopeInvalid ? undefined : requestReason;
  // Expanded, the summary and form share one scroller. Only the primary action stays pinned.
  const onSign = { color: colors.onSign }, onSignSoft = { color: colors.onSignSoft };
  const bookingSummary = step === 'trip' && <View testID="booking-summary" style={styles.summary}>
    {!!swapNotice && <View accessibilityLiveRegion="polite"><Txt variant="caption">{swapNotice}</Txt></View>}
    {pending && <Card tone="warn">
      <Txt variant="title">{c.bookingPending}</Txt>
      <Txt variant="caption">{c.bookingRetryHint}</Txt>
      <View accessibilityLiveRegion="polite"><Txt variant="caption" style={{ marginTop: 4 }}>{resolving ? c.bookingRecoveryChecking : releasable ? c.bookingRecoveryAbsent : settlesAt !== null ? fill(c.bookingRecoveryUntil, { t: time(settlesAt) }) : c.bookingRecoveryUnknown}</Txt></View>
      <Row gap={8} style={{ marginTop: 4, flexWrap: 'wrap' }}>
        <ServiceIcon service={pending.payload.service} size={24} />
        <Txt variant="label">{c[pending.payload.service]}</Txt>
        <Txt variant="label">{scheduledFor === null ? c.now : fill(c.scheduledFor, { t: time(scheduledFor) })}</Txt>
      </Row>
      <Row gap={8} style={{ marginTop: 10, flexWrap: 'wrap' }}>
        <Button title={c.bookingCheckStatus} size="sm" variant="ghost" disabled={busy || resolving} onPress={() => { void checkPending(pending); }} />
        <Button title={c.bookingEdit} size="sm" variant="ghost" disabled={!releasable || busy || resolving} onPress={() => { void release(true); }} />
        <Button title={c.bookingDiscard} size="sm" variant="ghost" disabled={!releasable || busy || resolving} onPress={() => { void release(false); }} />
      </Row>
      {!releasable && !resolving && <Reason>{c.bookingRecoveryWait}</Reason>}
    </Card>}
    {/* In the header, not after the last field: a refused retry or offline save must read beside its card (review 8 Nov). */}
    <ErrorText>{error}</ErrorText>
    {!available && !pending && <Card tone="warn">
      <Txt variant="title">{c.serviceUnavailable}</Txt>
      <Button title={c.help} variant="ghost" onPress={() => router.push('/help')} />
    </Card>}
    {copyFailed && !pending && ready && <Button title={c.retry} variant="ghost" onPress={retryStorage} />}
    {!ready && error && <Button title={c.help} variant="ghost" onPress={() => router.push('/help')} />}
    {sheetOpen && copiedFrom !== null && !pending && <Txt variant="caption">{fill(sameFrom ? c.sendAnotherFrom : c.orderAgainFrom, { code: orderCode(copiedFrom) })}</Txt>}

    {(showFare || pending || quoteStatus) && !quoteFailed && <PriceSign loading={quoting} amount={money(pay)}
      label={quoting && quoteStatus ? quoteStatus : pending || applied ? c.total : smart?.standard ? c.standardParcel : sharedSeats ? fill(c.sharedPriceLabel, { n: option }) : c.recommendedPrice}>
      {showCash && (payCash ? <>
        <Txt variant="label" style={onSign}>{service === 'parcel' ? parcelCashLine : c.bookingCashTerms}</Txt>
        <Txt variant="caption" style={onSignSoft}>{c.noChangeBook}</Txt>
      </> : <Txt variant="label" style={onSign}>{fill(c.payByRail, { m: railName })}</Txt>)}
      {hasQuote && sheetOpen && plus && <Txt variant="caption" style={onSignSoft}>{c.plusApplied}</Txt>}
      {applied && <Txt variant="caption" style={onSignSoft}>{`${c.fare} ${money(price)} · ${fill(c.promoApplied, { code: isolate(applied.code), d: money(applied.discount) })}`}</Txt>}
      {hasQuote && !smart.standard && sheetOpen && service === 'freight' && <Txt variant="caption" style={onSignSoft}>{c.offersHint}</Txt>}
      {hasQuote && smart.estimated && <Txt variant="caption" style={onSignSoft}>{c.destinationEstimated}</Txt>}
    </PriceSign>}
    {quoteFailed && !!quoteStatus && <View accessibilityLiveRegion="polite" style={styles.quoteFailed}>
      <Note icon="alert-circle-outline" tone="attention">{quoteStatus}</Note>
      {showCash && <Txt variant="caption">{payCash ? service === 'parcel' ? parcelCashLine : c.bookingCashTerms : fill(c.payByRail, { m: railName })}</Txt>}
    </View>}
    {!!pending && <View style={styles.pendingTrip}>
      <RouteLine from={pickupTitle} to={dropoffTitle} ride={service === 'ride'} />
      <Txt variant="label">{[c[service], scheduledFor === null ? c.now : fill(c.scheduledFor, { t: time(scheduledFor) })].join(' · ')}</Txt>
    </View>}
    {showCash && declaredScope && <Txt variant="caption">{fill(c.freightWindow, { from: time(declaredScope.loadingAfter), to: time(declaredScope.loadingBefore) })}</Txt>}
    {askCaptainOffline && <Reason>{c.err_captain_confirm_offline}</Reason>}
    {holdReason && !quoteStatus && !routeUnavailableMode && <Reason>{holdReason}</Reason>}
    {!pending && <Plate><ListRow icon="time-outline" label={c.whenTitle} multiline below={windowWidth < 360 || side}
      value={scheduledFor !== null ? time(scheduledFor) : c.now} expanded={sheetOpen && scheduleOpen}
      onPress={() => { if (sheetOpen && scheduleOpen) setScheduleOpen(false); else reveal('schedule'); }} /></Plate>}
  </View>;
  // This screen's ground is transparent for the shared map: a page without one stays opaque, even beside a wide screen's column.
  if (!ready && (homeDestination || params.again)) return <View style={{ flex: 1, backgroundColor: palette.paper }}><Screen>
    <Header title={service === 'ride' ? c.whereTo : c.personalSendWhere} back />
    <ErrorText>{error}</ErrorText>
    <Loading failed={!!error} onRetry={retryStorage} />
  </Screen></View>;
  return <View pointerEvents={mapHostActive() ? 'box-none' : 'auto'} style={{ flex: 1, backgroundColor: mapHostActive() ? 'transparent' : palette.paper }}>
    {/* Keep the map sized while Search covers it, but remove its frame from keyboard and touch navigation. */}
    <View style={[StyleSheet.absoluteFill, Platform.OS === 'web' && step === 'search' && ({ visibility: 'hidden' } as object)]}
      pointerEvents={step === 'search' ? 'none' : 'box-none'} accessibilityElementsHidden={step === 'search'} importantForAccessibility={step === 'search' ? 'no-hide-descendants' : 'auto'} aria-hidden={step === 'search'}>
      <SceneMap fill shared inert={step === 'search'} tilt={step === 'trip'} tiltHidden={step === 'trip' && sheetOpen && !side} mode={step === 'pin' ? 'pin' : step === 'trip' && routeChosen ? 'route' : 'browse'} pinKind={pinFor} center={{ latitude: camera.latitude, longitude: camera.longitude }} zoom={step === 'pin' ? pinZoom : 15}
        aerial={step === 'pin' && aerial} onAerialFallback={aerialFallback}
        pickup={routeChosen && !localityPin ? previewFrom : null} dropoff={routeChosen && !localityPin ? previewTo : null} road={localityPin ? undefined : preview?.line} closed={localityPin ? undefined : preview?.closed} user={here}
        onCredits={setCreditsOpen}
        insets={step === 'pin'
          ? { top: pinTopHeight, bottom: pin.height, left: safe.left, right: safe.right }
          : { top: topBar, bottom: sheetPeek, ...(side && (rtl ? { left: SIDE_SHEET } : { right: SIDE_SHEET })) }} padding={40}
        labels={step === 'trip' && routeChosen ? { pickup: pickupTitle, dropoff: dropoffTitle } : null}
        eta={step === 'trip' && routeChosen ? eta : null}
        label={step === 'pin' ? `${pinFor === 'pickup' ? c.setPickupTitle : c.setDropoffTitle}. ${c.pinSheetHint}` : routeChosen
          ? [`${c.routeOnMap}: ${fill(c.routeFromTo, { from: pickupTitle, to: dropoffTitle })}`, eta].filter(Boolean).join(' · ') : c.routeOnMap}
        onMoving={() => {
          // A keyboard pan also sends moving, even when it does not send a drag gesture.
          // The manual point wins over GPS for any pin, not just a locality preview.
          locationRequest.current?.abort(); if (pinFor === 'pickup') pickupTouched.current = true; setLocating(false);
          setPinMoved(true); setPinMoving(true); setPinLabel(null); setLocationError('');
        }} onGesture={() => { locationRequest.current?.abort(); if (pinFor === 'pickup') pickupTouched.current = true; setLocating(false); setPinMoved(true); setPinMoving(true); setPinLabel(null); setLocationError(''); }}
        onCenter={point => { pinPointRef.current = point; setPinPoint(point); setPinMoving(false); }}
        onZoom={zoom => setPinZoom(Math.max(8, Math.min(19, zoom)))}
        onLoading={() => { setMapReady(false); setMapFailed(false); setPinMoving(false); setCreditsOpen(false); if (step === 'pin' && pinPointRef.current) setPinCenter(pinPointRef.current); }}
        onReady={() => { setMapReady(true); setMapFailed(false); }} onFail={() => { setMapReady(false); setMapFailed(true); setPinMoving(false); setCreditsOpen(false); if (step === 'pin' && pinPointRef.current) setPinCenter(pinPointRef.current); }} />
    </View>

    {step === 'trip' && <SafeAreaView edges={side ? rtl ? ['top', 'right'] : ['top', 'left'] : ['top', 'left', 'right']} pointerEvents="box-none" style={[styles.topBar, side && (rtl ? { left: SIDE_SHEET, right: 0 } : { right: SIDE_SHEET })]} onLayout={e => setTopBar(Math.ceil(e.nativeEvent.layout.height))}>
      <RoutePlate stacked={narrowRoute} maxHeight={routePlateMaxHeight} swapDisabled={locked} onSwap={swapStops}
        onBack={() => router.canGoBack() ? router.back() : router.replace('/')}
        from={{ label: service === 'ride' ? c.pickup_ride : c.pickup, place: pickupTitle || c.whereFrom, empty: !pickupTitle }} onFrom={locked ? undefined : () => edit_('pickup')}
        to={{ label: service === 'ride' ? c.dropoff_ride : c.dropoff, place: dropoffTitle || c.whereTo, empty: !dropoffTitle }} onTo={locked ? undefined : () => edit_('dropoff')} />
    </SafeAreaView>}

    {step === 'pin' && <>
      <SafeAreaView edges={['top', 'left', 'right']} pointerEvents="box-none" style={styles.pinTop} onLayout={e => setPinTopHeight(Math.ceil(e.nativeEvent.layout.height))}>
        <ControlStrip across style={styles.pinPlate}>
          <IconButton icon={rtl ? 'arrow-forward' : 'arrow-back'} label={c.back} onPress={() => { locationRequest.current?.abort(); setLocating(false); setStep(routeChosen ? 'trip' : 'search'); }} />
          <View style={[styles.pinTitle, { flexDirection: row }]}>
            <StopMark end={pinFor === 'dropoff'} size={18} />
            <Txt variant="title" header style={{ flexShrink: 1 }}>{pinFor === 'pickup' ? c.setPickupTitle : c.setDropoffTitle}</Txt>
          </View>
          {!mapFailed && <IconButton icon="search" label={c.searchLabel} onPress={() => { locationRequest.current?.abort(); setLocating(false); setField(pinFor); setStep('search'); }} />}
        </ControlStrip>
      </SafeAreaView>
      {/* One strip on the panel's top edge: it recedes while the map moves and scrolls inside the free height on a short window. */}
      <View pointerEvents={pinMoving ? 'none' : 'box-none'} accessibilityElementsHidden={pinMoving} importantForAccessibility={pinMoving ? 'no-hide-descendants' : 'auto'}
        style={[styles.locate, { bottom: pin.height + space[1] }, shortLandscape || rtl ? { left: safe.left + space[1] } : { right: safe.right + space[1] }, pinMoving && styles.pinHidden]}>
        <ScrollView style={{ maxHeight: pinRail, flexGrow: 0 }} contentContainerStyle={{ padding: space[2] }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <ControlStrip>
            <IconButton icon={locating ? 'hourglass-outline' : 'locate'} label={c.useLocation} disabled={locating} onPress={() => { void locate(); }} />
            <IconButton icon="add" label={c.pinZoomIn} disabled={!mapReady || pinZoom >= 19} onPress={() => { if (pinPoint) setPinCenter(pinPoint); setPinZoom(z => Math.min(19, Math.floor(z) + 1)); }} />
            <IconButton icon="remove" label={c.pinZoomOut} disabled={!mapReady || pinZoom <= 8} onPress={() => { if (pinPoint) setPinCenter(pinPoint); setPinZoom(z => Math.max(8, Math.ceil(z) - 1)); }} />
            <IconButton icon="layers-outline" tone={aerial ? 'forest' : 'card'} pressed={aerial} label={c.mapPhotoLabel} disabled={!mapReady} onPress={() => { if (!aerial && pinZoom < 15) { if (pinPoint) setPinCenter(pinPoint); setPinZoom(16); } toggleAerial(); }} />
            {!locating && !pinMoving && !!pinServed && !!pinPhone && <IconButton icon="call-outline" label={`${c.placeSuggestPhone}: ${pinPhone}`} onPress={() => openLink(`tel:${pinPhone}`)} />}
            {!locating && !pinMoving && !!pinServed && !!pinWebsite && <IconButton icon="globe-outline" label={`${c.placeSuggestWebsite}: ${websiteHost(pinWebsite)}`} onPress={() => openLink(pinWebsite)} />}
          </ControlStrip>
        </ScrollView>
      </View>
      <View style={[styles.pinPanel, sheetShadow, { height: pin.height, paddingBottom: space[3] + safe.bottom, paddingLeft: space[4] + safe.left, paddingRight: space[4] + safe.right }]}>
        <RailContext.Provider value><View style={[styles.pinPanelRow, pin.inline && { flexDirection: row, alignItems: 'center', gap: space[4] }]}>
          <View style={pin.inline && { flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: row, alignItems: 'center', height: pin.address + (mapFailed ? pin.slot : 0) }}>
              <ScrollView style={{ flex: 1, height: Math.round(pin.address + (mapFailed ? pin.slot : 0)) }} keyboardShouldPersistTaps="handled">
                <View accessible accessibilityLiveRegion="polite" style={[styles.pinAddress, { minHeight: pin.address }]}
                  accessibilityLabel={aloud(mapFailed ? `${pinFor === 'pickup' ? c.setPickupTitle : c.setDropoffTitle}. ${c.pinUnavailable}` : locating ? c.locating : pinMoving || !mapReady ? c.pin_wait : !pinServed ? c.pinOutsideArea
                    : [pinFor === 'pickup' ? c.setPickupTitle : c.setDropoffTitle, pinNote || pinLabel?.name || city(pinServed)[language], pinLine, pinPoint && fill(c.pinCoordinatesSpoken, { lat: pinPoint.latitude.toFixed(5), lng: pinPoint.longitude.toFixed(5) })].filter(Boolean).join('. '))}>
                  {mapFailed ? <Txt variant="label">{c.pinUnavailable}</Txt>
                    : locating || pinMoving || !mapReady ? <>
                      <Skeleton width="62%" height={16} style={{ alignSelf: rtl ? 'flex-end' : 'flex-start' }} />
                      <Skeleton width="38%" height={11} style={{ marginTop: space[2], alignSelf: rtl ? 'flex-end' : 'flex-start' }} />
                    </>
                    : !pinServed ? <Txt variant="label" style={{ color: palette.error }}>{c.pinOutsideArea}</Txt>
                    : <>
                      <Txt variant="title" clamp={1}>{isolate(pinNote || pinLabel?.name || city(pinServed)[language])}</Txt>
                      <Txt variant="caption" numberOfLines={1}>{pinLine}</Txt>
                    </>}
                </View>
              </ScrollView>
              {service === 'parcel' && mapReady && !mapFailed && !locating && !pinMoving && <IconButton icon="help-circle-outline" label={c.pinNeededAskWind}
                onPress={() => openPinSupport(pinPoint, pinNote || pinLabel?.name || '')} />}
            </View>
            {/* The row under the address keeps its height whether or not it has anything to say. */}
            {!mapFailed && <View style={[styles.pinSlot, { flexDirection: row, height: pin.slot }]}>
              {mapReady && !locating && !creditsOpen && !locationError && !shortLandscape && pinScale <= 1.3 && <PinDragCoach moving={pinMoving} />}
              <View style={{ flex: 1, minWidth: 0 }}>
                {!pinMoving && mapReady && !locating && !!pinServed && !!pinPoint && <PostcodeLine point={pinPoint} address={pinNote || pinLabel?.name || city(pinServed)[language]} tone="subtle" compact />}
              </View>
            </View>}
          </View>
          <View style={[styles.pinConfirm, { height: pin.confirm }, pin.inline && { flex: 1 }]}>
            {mapFailed ? <Button title={c.searchLabel} icon="search" onPress={() => { locationRequest.current?.abort(); setLocating(false); setField(pinFor); setStep('search'); }} />
              : <Button title={pinServed && pinParcelPrice !== null ? fill(c.pinNeededUse, { p: money(pinParcelPrice) }) : pinConfirm} disabled={locating || !mapReady || pinMoving || !pinServed} onPress={confirmPinSpot}
                // The skeleton above it is the visible reason; focusing the dimmed button says it too.
                hint={locating ? c.locating : !mapReady ? c.pin_wait : pinMoving ? undefined : !pinServed ? c.pinOutsideArea : undefined} />}
          </View>
        </View></RailContext.Provider>
      </View>
      {!!locationError && !creditsOpen && <PinLocationNotice message={locationError} top={pinTopHeight} bottom={pin.height} onError={setLocationError} />}
    </>}

    {step === 'trip' && <MapSheet open={sheetOpen} onOpenChange={resizeBookingSheet} onPeek={setSheetPeek} topClearance={topBar} scrollRef={scrollRef} scrollHeader synchronousClosedWeb
      header={sheetOpen ? null : bookingSummary}
      footer={<View testID="booking-action" style={{ flexShrink: 0 }}>
        {pending ? <Button title={c.retry} onPress={submit} loading={busy} disabled={submitBlocked} />
          : !ready && error ? <Button title={c.retry} onPress={retryStorage} />
          : !available ? <Button title={c.retry} onPress={retryAvailability} loading={refreshingAvailability} />
          : routeUnavailableMode === 'closed' ? <Button title={c.routePickLaterTime} icon="calendar-outline" onPress={() => { setWhen('later'); reveal('schedule'); }} />
          : routeUnavailableMode ? <Button title={outsidePickup ? c.routeChangePickup : c.routeChangeDestination} icon="search-outline" onPress={() => edit_(outsidePickup ? 'pickup' : 'dropoff')} />
          : quoteFailed ? <Button title={quoteExpired ? c.destinationQuote : c.retry} onPress={requote} />
          : missingStop && !locked ? <Button title={parcelNeedsPin ? c.setOnMap : freightPinsMissing ? word(missingStop === 'pickup' ? 'pickupOnMap' : 'dropoffOnMap') : missingStop === 'pickup' ? c.whereFrom : c.whereTo}
            onPress={() => (freightPinsMissing || parcelNeedsPin) ? openPin(missingStop) : edit_(missingStop)} />
          : missingField && !submitBlocked && !busy ? <Button title={missingField.label} onPress={() => { setAsked(missingField.section); reveal(missingField.section); }} />
          : (keyboardInset > 0 || reviewDeferred) && reviewing && !submitBlocked && !busy ? <Button title={c.bookingReviewFare} onPress={reviewFare} />
          : <Button title={requestTitle} onPress={submit} loading={busy} disabled={submitBlocked || scopeIncomplete} />}
      </View>}>
      {sheetOpen && bookingSummary}
      {!pending && <View onLayout={e => { offsets.current.schedule = e.nativeEvent.layout.y; }}>
        {scheduleOpen && <View style={styles.schedule}>
          {wantsScope && !pending && <View style={{ gap: 8, marginBottom: 10 }}>
            <Txt variant="label">{c.freightWindowHours}</Txt>
            <Stepper label={c.freightWindowHours} value={loadingHours} min={1} max={8} onChange={setLoadingHours} disabled={locked} />
            <Txt variant="caption">{fill(c.freightWindow, { from: time(windowStart), to: time(windowStart + loadingHours * 3_600_000) })}</Txt>
          </View>}
          <Choices label={c.whenTitle} items={[{ key: 'now', label: c.now }, { key: 'later', label: c.later }]} value={when}
            onChange={setWhen} disabled={locked} />
          {when === 'later' && !pending && chosen !== null && <View style={{ marginTop: 10 }}>
            <SlotPicker slots={slots} value={chosen} onChange={setSlot} />
            <Txt variant="caption">{c.scheduledHint}</Txt>
          </View>}
        </View>}
      </View>}
      {/* Service choices scroll with the form, so a short peek never cuts a row in half. */}
      {!pending && <PictureChoices label={c.personalServices} value={service} disabled={serviceControlsLocked} onChange={next => switchService(next as Service)}
        items={([enabledServices.includes('ride') ? 'ride' : undefined, send] as const).flatMap(line => {
          if (!line) return [];
          const s = line === 'parcel' && service === 'freight' && canChangeSendSize ? 'freight' : line;
          const value = s === service ? null : estimate(s), approx = s === 'parcel' ? '' : '≈ '; // the chosen line's price is the sign's
          return [{ key: s, label: line === 'ride' ? c.ride : c.personalSend, art: s === 'ride' ? 'car' : s === 'freight' ? 'truck' : 'parcel', artSize: 44, note: value !== null ? `${approx}${money(value)}` : undefined }];
        })} />}
      {!routeUnavailableMode && !pending && service === 'freight' && routeChosen && <Plate radio label={c.size}>
        {optionsFor('freight').map(o => { const p = freightPrice(o); return <PriceChoice key={o} {...sizeArt('freight', o)} title={c[o as 'small']} price={p !== null ? o === option && smart ? money(p) : `≈ ${money(p)}` : undefined}
          selected={o === option} disabled={locked} onPress={() => { haptic.tap(); setOption(o); }} />; })}
      </Plate>}
      <RouteCheckpoints avoids={preview?.avoids ?? []} through={preview?.through ?? []} />
      {!!locationError && <Txt variant="caption">{locationError}</Txt>}
      {routeUnavailableMode && !pending && <RouteUnavailableCard mode={routeUnavailableMode} tiers={service === 'parcel' ? parcelTiers : null}
        roadName={routeClosedNow ? smart!.closed[0] : undefined} detail={quoteFailed ? quoteFailure : undefined}
        onTellMe={routeUnavailableMode === 'not_open' ? openRouteSupport : undefined}
        onChangeDestination={routeUnavailableMode === 'closed' ? () => edit_('dropoff') : undefined} />}
      {!routeUnavailableMode && !parcelNeedsPin && !pending && service === 'parcel' && routeChosen && <ParcelPriceSection
        local={parcelLocal} option={option} tiers={parcelTiers}
        smallPrice={parcelSmallPrice} largePrice={parcelLargePrice} payAmount={pay} offersAllowed={!!smart}
        cashPayer={cashPayer} recipientName={recipientName} disabled={locked} cashPayment={payCash}
        pieceCount={pieceCount} onSelectOption={next => { haptic.tap(); setOption(next); }} onSelectPayer={next => { haptic.tap(); setCashPayer(next); }}
        onPieceCount={next => setPieceCount(clampParcelPieceCount(next))} />}
      {!routeUnavailableMode && !pending && service === 'ride' && routeChosen && <RideReviewSection
        dropoffTitle={dropoffTitle || city(dropoffCity)[language]} km={rideKm} etaText={eta}
        privatePrice={ridePrivatePrice} seatPrice={rideSeatPrice} quotedTotal={price} seats={Number(option) || 1}
        shared={sharedSeats} sharedEligible={pooling && sharedCorridor} payAmount={pay} disabled={locked} cashPayment={payCash}
        onSelectShared={next => { haptic.tap(); setShared(next); }}
        onSeats={n => { haptic.tap(); setOption(String(n)); }} />}
      {!routeUnavailableMode && !pending && routeChosen && <PaymentMethodSelector paymentMethods={paymentMethods} value={selectedRail}
        disabled={locked} onChange={next => { haptic.tap(); setRailChoice(next); }} />}
      {!routeUnavailableMode && !pending && parcelNeedsPin && <ParcelPinNeededCard
        cityName={city(pickupCity)[language]} tiers={parcelTiers} disabled={locked}
        onAskWind={() => openPinSupport(pickupCity, !pickupPoint ? pickupNote : dropoffNote)} />}
      {routeChosen && alerts.length > 0 && <View accessibilityLiveRegion="polite"><Card tone="warn">
        <Row gap={8} style={{ marginBottom: 6 }}><Ionicons name="warning-outline" size={18} color={hasClosedAlert ? palette.error : palette.warn} /><Txt variant="title" style={{ flex: 1 }}>{c.roadAlert}</Txt></Row>
        {alerts.map(r => <Txt key={r.id} variant="caption">{`${rtl ? '\u200f' : '\u200e'}${isolate(r.name)}: ${c[`road_${r.status!}`]}${r.note ? ` · ${isolate(r.note)}` : ''}`}</Txt>)}
        <Button title={c.roads} variant="ghost" size="sm" icon="trail-sign-outline" onPress={() => router.push(alertCities.length === 1 ? { pathname: '/roads', params: { city: alertCities[0] } } : '/roads')} />
      </Card></View>}

      {/* What people fill in together shares one plate; each part stays a direct child of the scroller, so its offset leads to it. */}
      <View style={[styles.group, styles.groupFirst, { flexDirection: row }]} onLayout={e => { offsets.current.pickup = e.nativeEvent.layout.y; }}>
        <View style={styles.groupMark}><View style={[styles.groupRoad, { top: 24, bottom: 0 }]} /><StopMark /></View>
        <View style={styles.groupField}>
          <Field label={word('pickupNote')} value={pickupNote} onChangeText={v => { pickupTouched.current = true; edit('pickupNote', setPickupNote)(v); }} placeholder={c.pickupHint} error={invalid.pickupNote ?? askedFor('pickup')} disabled={locked} maxLength={200} />
          {isCustomer && pickupChosen && !locked && <SavePlace city={pickupCity} note={pickupNote} point={pickupPoint} saved={places.saved} onSave={savePlace} />}
        </View>
      </View>
      <View style={[styles.group, styles.groupLast, { flexDirection: row }]} onLayout={e => { offsets.current.dropoff = e.nativeEvent.layout.y; }}>
        <View style={styles.groupMark}><View style={[styles.groupRoad, { top: -space[4], height: 24 }]} /><StopMark end size={18} /></View>
        <View style={styles.groupField}>
          <Field label={word('dropoffNote')} value={dropoffNote} onChangeText={edit('dropoffNote', setDropoffNote)} placeholder={c.dropoffHint} error={invalid.dropoffNote ?? askedFor('dropoff')} disabled={locked} maxLength={200} />
          {isCustomer && dropoffChosen && !locked && <SavePlace city={dropoffCity} note={dropoffNote} point={dropoffPoint} saved={places.saved} onSave={savePlace} />}
        </View>
      </View>
      <View style={[styles.group, styles.groupFirst, service !== 'ride' && locked && styles.groupLast]} onLayout={e => { offsets.current.detail = e.nativeEvent.layout.y; }}>
        <Field label={c[`${service}Detail`]} value={detail} onChangeText={edit('detail', setDetail)} placeholder={c[`${service}Hint`]} multiline error={invalid.detail ?? askedFor('detail')} disabled={locked} maxLength={500} />
      </View>
      {service !== 'ride' && <>
        {!locked && <View style={[styles.group, styles.groupLast]} onLayout={e => { offsets.current.goods = e.nativeEvent.layout.y; }}>
          <Txt variant="label">{c.prohibitedTitle}</Txt>
          <Txt variant="caption">{c.prohibitedList}</Txt>
          <Check checked={goodsOk} label={c.prohibitedConfirm} error={invalid.goods ?? askedFor('goods')}
            onChange={v => { setGoodsOk(v); if (v) setInvalid(i => ({ ...i, goods: undefined })); }} />
        </View>}
        <View style={[styles.group, styles.groupFirst]} onLayout={e => { offsets.current.recipient = e.nativeEvent.layout.y; }}>
          <Field label={c.recipientPhone} icon="call-outline" value={recipientPhone} onChangeText={edit('recipientPhone', setRecipientPhone)} placeholder={c.recipientPhoneHint}
            keyboardType="phone-pad" error={invalid.recipientPhone ?? askedFor('recipient')} disabled={locked} maxLength={20} />
          <Field label={c.recipientName} icon="person-outline" value={recipientName} onChangeText={v => { setRecipientName(v); if (invalid.recipientPhone && !v.trim() && !recipientPhone.trim()) edit('recipientPhone', () => {})(''); }} disabled={locked} maxLength={60} />
          {isCustomer && parcelForm && !locked && !recipientPhone.trim() && <PastRecipients items={pastRecipients} onPick={pickRecipient} onRemove={removeRecipient} />}
        </View>
      </>}
      {service === 'ride' && <View style={styles.group} onLayout={e => { offsets.current.rider = e.nativeEvent.layout.y; }}>
        <Check checked={forOther} label={c.rideForOther} disabled={locked} onChange={toggleForOther} />
        {forOther && <>
          <Field label={c.phone} icon="call-outline" value={riderPhone} onChangeText={editConsentPhone('riderPhone', riderPhone, setRiderPhone)} placeholder={c.phoneHint}
            keyboardType="phone-pad" error={invalid.riderPhone ?? (isValidPhone(riderPhone) ? undefined : askedFor('rider'))} disabled={locked} maxLength={20} />
          <Check checked={riderOk} label={c.riderAgreed} error={invalid.rider ?? (isValidPhone(riderPhone) ? askedFor('rider') : undefined)} disabled={locked}
            onChange={v => { setRiderOk(v); if (v) edit('rider', () => {})(''); }} />
        </>}
      </View>}
      <View style={[styles.group, styles.groupLast]} onLayout={e => { offsets.current.contact = e.nativeEvent.layout.y; }}>
        <Field label={c.contact} icon="call-outline" value={contact} onChangeText={editConsentPhone('contact', contact, setContact)} placeholder={c.phoneHint} keyboardType="phone-pad" autoComplete="tel" error={invalid.contact ?? askedFor('contact')} disabled={locked} maxLength={32} onSubmitEditing={Keyboard.dismiss} />
      </View>
      {wantsScope && !pending && <View style={[styles.group, styles.groupFirst, styles.groupLast]} onLayout={e => { offsets.current.scope = e.nativeEvent.layout.y; }}>
        <FreightScopeForm draft={freight} onChange={setFreight} disabled={locked} invalid={scopeInvalid} />
        {!!askedFor('scope') && <Reason>{askedFor('scope')!}</Reason>}
      </View>}
      {!pending && service !== 'ride' && <View style={styles.settings}>
        <ListRow icon="options-outline" label={c.bookingOptions} expanded={optionsOpen} onPress={toggleBookingOptions} />
        {optionsOpen && <View style={styles.disclosure}>
          <>
            {(service === 'parcel' || canChangeSendSize) && <Txt variant="label" style={{ marginBottom: space[2] }}>{c.size}</Txt>}
            {service === 'freight' && canChangeSendSize && <Choices label={c.size} items={[{ key: 'parcel', label: c.parcel }, { key: 'freight', label: c.freight }]}
              value={service} onChange={next => { if (next !== service) switchService(next); }} disabled={locked} />}
            {service === 'parcel' && <Plate radio label={c.size}>
              {[...optionsFor(service), ...(canChangeSendSize ? ['freight'] : [])].map(key => <PriceChoice key={key} {...(key === 'freight' ? sizeArt('freight', 'large') : sizeArt(service, key))}
                title={key === 'freight' ? c.freight : c[key as 'small']} selected={key === option} disabled={locked} onPress={() => key === 'freight' ? switchService('freight') : setOption(key)} />)}
            </Plate>}
            {service === 'parcel' && !enabledServices.includes('freight') && <Txt variant="caption">{c.personalFreightUnavailable}</Txt>}
          </>
          {service === 'parcel' && <>
            <Txt variant="label" style={{ marginVertical: 6 }}>{c.parcelPriority}</Txt>
            <Choices label={c.parcelPriority} disabled={locked}
              items={[{ key: 'standard', label: c.priority_standard }, { key: 'same_day', label: c.priority_same_day, disabled: !sameDayAllowed }]}
              value={sameDayAllowed ? priority : 'standard'} onChange={k => setPriority(k === 'same_day' ? 'same_day' : 'standard')} />
            <Txt variant="caption">{sameDayOpen ? c.priorityPolicy : c.priorityClosed}</Txt>
          </>}
          {service === 'freight' && <>
            <Txt variant="label" style={{ marginVertical: 6 }}>{c.loadingHelp}</Txt>
            <Choices label={c.loadingHelp} items={[{ key: 'no', label: c.no }, { key: 'yes', label: c.yes }]} value={loadingHelp ? 'yes' : 'no'} onChange={k => setLoadingHelp(k === 'yes')} disabled={locked} />
          </>}
        </View>}
      </View>}

      <View style={styles.settings}>
        {hasQuote && <View style={styles.tariff}>
          {!smart.standard && !!reasons && <Txt variant="caption">{reasons}</Txt>}
          {preview && <Txt variant="caption">{`${preview.km} ${c.km}`}</Txt>}
          {shownBreakdown && <ListRow icon="calculator-outline" label={c.priceHow} expanded={priceOpen} onPress={() => setPriceOpen(open => !open)} />}
          {shownBreakdown && priceOpen && <View style={styles.breakdown}>
            {shownBreakdown.parts.map(part => <PriceLine key={part.key} label={partLabel(part)} value={money(part.amount)} />)}
            <PriceLine label={c.recommendedPrice} value={money(shownBreakdown.total)} strong />
            <PriceLine label={c.priceOffers} value={fill(c.offerRange, { lo: money(offerRange(shownBreakdown.total, sharedSeats ? Number(option) : 1)[0]), hi: money(offerRange(shownBreakdown.total, sharedSeats ? Number(option) : 1)[1]) })} />
          </View>}
        </View>}
        {isCustomer && <View style={styles.promo}>
          {applied ? <Row gap={8}>
            <Ionicons name="pricetag" size={16} color={palette.forest} />
            <View style={{ flex: 1 }}>
              <Txt variant="label">{pending ? fill(c.promoApplied, { code: isolate(applied.code), d: money(applied.discount) }) : c.promoCode}</Txt>
            </View>
            {!pending && <IconButton icon="close" tone="muted" label={c.promoRemove} disabled={locked} onPress={() => { haptic.tap(); setPromo(null); AccessibilityInfo.announceForAccessibility(aloud(fill(c.promoRemoved, { p: money(price) }))); }} />}
          </Row>
          : promo && !pending ? <Row gap={8}>
            <Txt variant="caption" style={{ flex: 1 }}>{c.promoRecheck}</Txt>
            <Button title={c.promoApply} size="sm" variant="soft" loading={checking} disabled={promoBlocked} reason={promoReason} label={`${c.promoApply} ${promo.code}`} onPress={() => applyPromo(promo.code)} />
          </Row>
          : !pending && (promoOpen ? <>
            <Field label={c.promoCode} icon="pricetag-outline" value={promoInput} onChangeText={v => { setPromoInput(v); setPromoError(''); }}
              error={promoError} disabled={promoBlocked || checking} maxLength={16} returnKeyType="go" onSubmitEditing={() => applyPromo(promoInput)} />
            <Button title={c.promoApply} size="sm" variant="soft" loading={checking} disabled={promoBlocked || !promoInput.trim()} reason={promoInput.trim() ? promoReason : c.promo_need_code} onPress={() => applyPromo(promoInput)} />
          </> : <View>
            {/* Every credit the customer holds is offered: the first one alone hid the rest. */}
            {price >= 2 && credits.map(credit => <Press key={credit.code} accessibilityLabel={fill(c.useCredit, { r: money(credit.amount), code: credit.code })} onPress={() => applyPromo(credit.code)} disabled={promoBlocked || checking}>
              <Row gap={8} style={styles.textAction}><Ionicons name="gift-outline" size={16} color={palette.forest} /><Txt variant="label" style={{ flex: 1 }}>{fill(c.useCredit, { r: money(credit.amount), code: credit.code })}</Txt></Row>
            </Press>)}
            {!locked && <ListRow icon="pricetag-outline" label={c.promoAdd} onPress={() => setPromoOpen(true)} expanded={false} />}
          </View>)}
          {!promoOpen && !!promoError && <ErrorText>{promoError}</ErrorText>}
        </View>}
      </View>
    </MapSheet>}

    {step === 'search' && <TripSearch service={service} field={field} onField={setField} pickupText={pickupTitle} dropoffText={dropoffTitle} near={pickupChosen && !located ? previewFrom : null} distanceFrom={pickupChosen ? previewFrom : here} places={places}
      locating={locating} locationError={locationError} notice={error} onRetry={(!ready && error) || copyFailed ? retryStorage : undefined}
      intro={service !== 'ride' && enabledServices.includes('parcel') ? <PictureChoices label={c.size} value={service === 'freight' ? 'freight' : option === 'large' ? 'large' : 'small'} disabled={serviceControlsLocked}
        items={[{ key: 'small', label: c.parcelSizeSmallMed, ...sizeArt('parcel', 'small') }, { key: 'large', label: c.large, ...sizeArt('parcel', 'large') },
          ...(canChangeSendSize ? [{ key: 'freight', label: c.freight, ...sizeArt('freight', 'large') }] : [])]}
        onChange={next => { if (next === 'freight') switchService('freight'); else { if (service === 'freight') switchService('parcel'); else haptic.tap(); setOption(next); } }} /> : undefined}
      onPick={(which, place) => { copied.current = 'manual'; applyPlace(which, place); }}
      onMap={(which, shared, locality) => { copied.current = 'manual'; openPin(which, shared, locality); }}
      onLocate={() => { copied.current = 'manual'; void locate(); }}
      onForget={id => confirm(c.forgetPlaceConfirm, () => api<Places>(`/me/places/${id}`, undefined, 'DELETE').then(setPlaces).catch(e => setError(err(e))), c.forgetPlace, c.no)}
      onClose={() => { if (routeChosen) setStep('trip'); else if (router.canGoBack()) router.back(); else router.replace('/'); }}
      onSuggest={(target, name) => {
        // No automatic GPS position in the public form's URL. Use a chosen stop, otherwise its town.
        const selected = target === 'pickup' ? pickupPoint : dropoffPoint;
        const point = selected !== gpsPoint ? selected : null;
        router.push({ pathname: '/place-suggest', params: { city: target === 'pickup' ? pickupCity : dropoffCity, name,
          ...(point && { latitude: String(point.latitude), longitude: String(point.longitude) }) } } as never);
      }} />}
  </View>;
}

const placeIcons = { home: 'home-outline', work: 'briefcase-outline', other: 'star-outline' } as const;

/** One line of the price breakdown: label at the reading start, the amount left to right at the end. */
function PriceLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const { row } = useCopy();
  return <View accessible accessibilityLabel={aloud(`${label}: ${value}`)} style={{ flexDirection: row, justifyContent: 'space-between', gap: 12 }}>
    <Txt variant={strong ? 'label' : 'body'} style={{ flexShrink: 1 }}>{label}</Txt>
    <Txt variant={strong ? 'label' : 'body'} style={{ writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{value}</Txt>
  </View>;
}

// "Save to my places" under a landmark field: one tap reveals Home / Work / Other.
function SavePlace({ city: placeCity, note, point, saved, onSave }: { city: CityId; note: string; point: Point | null; saved: SavedPlace[]; onSave: (label: SavedPlace['label'], city: CityId, note: string, point: Point | null, pinOnly?: boolean) => Promise<void> }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row, rtl } = useCopy();
  const [open, setOpen] = useState(false);
  const trimmed = note.trim();
  const existing = saved.find(p => p.city === placeCity && p.note === trimmed);
  // Offered for an already-saved place only when it has no pin of its own and the customer placed one (not the pin it lent).
  const lent = !!point && !!existing?.point && existing.point.latitude === point.latitude && existing.point.longitude === point.longitude;
  if (!trimmed || (existing && (existing.pinSaved || !point || lent))) return null;
  const startAlign = rtl ? 'flex-end' : 'flex-start';
  // One action that adds this pin and keeps the place's label.
  if (existing) return <Press accessibilityLabel={c.savePin} onPress={() => void onSave(existing.label, placeCity, trimmed, point, true)} style={{ alignSelf: startAlign, marginTop: -6, marginBottom: 8 }}>
    <Row gap={6} style={styles.textAction}><Ionicons name="pin-outline" size={16} color={palette.forest} /><Txt variant="label">{c.savePin}</Txt></Row>
  </Press>;
  if (!open) return <Press accessibilityLabel={c.savePlace} onPress={() => setOpen(true)} style={{ alignSelf: startAlign, marginTop: -6, marginBottom: 8 }}>
    <Row gap={6} style={styles.textAction}><Ionicons name="bookmark-outline" size={16} color={palette.forest} /><Txt variant="label">{c.savePlace}</Txt></Row>
  </Press>;
  return <View style={{ flexDirection: row, flexWrap: 'wrap', gap: 8, marginTop: -6, marginBottom: 8 }}>
    {(['home', 'work', 'other'] as const).map(label => <Press key={label} accessibilityLabel={`${c.savePlace}: ${c[`place_${label}`]}`}
      onPress={() => { setOpen(false); void onSave(label, placeCity, trimmed, point); }}>
      <Row gap={6} style={styles.textAction}><Ionicons name={placeIcons[label]} size={16} color={palette.forest} /><Txt variant="label">{c[`place_${label}`]}</Txt></Row>
    </Press>)}
  </View>;
}

// Rows on the ground, split by hairlines: tap fills the recipient fields, the trailing button removes the row for good.
function PastRecipients({ items, onPick, onRemove }: { items: RecentRecipient[]; onPick: (item: RecentRecipient) => void; onRemove: (phone: string) => void }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row, align } = useCopy();
  if (!items.length) return null;
  return <View style={styles.recipients}>
    <Txt variant="caption" style={{ textAlign: align }}>{c.recentRecipients}</Txt>
    {items.map(item => <View key={item.phone} style={[styles.recipientRow, { flexDirection: row }]}>
      <Press containerStyle={{ flex: 1 }} accessibilityLabel={item.name ? `${item.name}, ${item.phone}` : item.phone} onPress={() => onPick(item)}
        style={[styles.recipientPick, { flexDirection: row }]}>
        <Ionicons name="person-outline" size={18} color={palette.secondary} />
        <View style={{ flex: 1 }}>
          {!!item.name && <Txt variant="label" numberOfLines={1} style={{ textAlign: align }}>{isolate(item.name)}</Txt>}
          <Txt variant={item.name ? 'caption' : 'label'} style={{ textAlign: align }}>{ltr(item.phone)}</Txt>
        </View>
      </Press>
      <IconButton icon="close" tone="muted" label={`${c.removeRecipient}: ${item.name ? `${item.name}, ${item.phone}` : item.phone}`} onPress={() => onRemove(item.phone)} />
    </View>)}
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  summary: { gap: space[2], paddingBottom: space[2] },
  quoteFailed: { gap: space[1], paddingVertical: space[2] },
  pendingTrip: { gap: space[1], paddingTop: space[2] },
  body: { gap: space[3] },
  textAction: { minHeight: sizes.control, paddingHorizontal: space[2] },
  promo: { paddingVertical: space[1] },
  // Parts of one plate: the first rounds its top, the last its bottom.
  group: { backgroundColor: palette.card, paddingHorizontal: space[4], paddingBottom: space[2], gap: space[1] },
  groupFirst: { marginTop: space[3], paddingTop: space[4], borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  groupLast: { paddingBottom: space[3], borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  groupMark: { width: 24, alignSelf: 'stretch', alignItems: 'center', paddingTop: 5 },
  groupRoad: { position: 'absolute', left: 10.5, width: 3, backgroundColor: palette.forest },
  groupField: { flex: 1, minWidth: 0 },
  recipients: { marginTop: space[1] },
  recipientRow: { alignItems: 'center', gap: space[2], borderTopWidth: 1, borderTopColor: palette.hair },
  recipientPick: { alignItems: 'center', gap: space[2], minHeight: sizes.control, paddingVertical: space[1] },
  settings: { marginTop: space[3], backgroundColor: palette.card, borderRadius: radius.lg, overflow: 'hidden' },
  disclosure: { paddingHorizontal: space[4], paddingBottom: space[4], gap: space[1] },
  schedule: { marginBottom: space[3], padding: space[4], borderRadius: radius.lg, backgroundColor: palette.card },
  tariff: { gap: space[1] },
  tariffNote: { paddingHorizontal: space[4], paddingTop: space[3] },
  breakdown: { gap: space[1], paddingHorizontal: space[4], paddingBottom: space[3] },
  promoForm: { padding: space[4] },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: space[3], paddingTop: space[2], paddingBottom: space[2], zIndex: layers.topBar },
  pinTop: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: space[3], paddingTop: space[2], zIndex: layers.topBar },
  pinPlate: { width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center' },
  pinTitle: { flex: 1, minWidth: 0, minHeight: sizes.control, alignItems: 'center', gap: space[2], paddingHorizontal: space[1] },
  locate: { position: 'absolute', zIndex: layers.controls },
  pinPanel: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: layers.dock, paddingTop: space[3], backgroundColor: palette.card, borderTopLeftRadius: sheet.radius, borderTopRightRadius: sheet.radius },
  pinPanelRow: { width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center' },
  pinAddress: { justifyContent: 'center' },
  pinSlot: { alignItems: 'center', gap: space[1], marginBottom: space[1] },
  pinConfirm: { justifyContent: 'flex-end' },
  pinHidden: { opacity: 0 },
}));
