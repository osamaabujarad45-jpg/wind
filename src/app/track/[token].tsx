// Public trip page behind a shared link: no account, no personal details — status, cities, driver first name
// and vehicle, and a live position only while it is fresh. Polls like the order screen.
import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { SUPPORT_URL, useApi, useLiveFix } from '../../api';
import { locationState, newerFix, publicEtaRemainingMs, publicFixAgeMs, publicFixClock, retainedPublicFix } from '../../location-state';
import type { JourneyEta } from '../../journey-contracts';
import { etaRange, fromDriver } from '../../map-math';
import { city, ltr, type CityId, type OrderStatus, type Service, type Vehicle } from '../../model';
import { isLiveWatchableStatus, trackLiveStateTag } from '../../order-live-state';
import { EtaLine, RouteLine, statusText } from '../../parts';
import { shopStepOpen, trackShopKey, type TrackShopState } from '../../track-shop';
import RouteMap from '../../route-map';
import { BoundedFooter, Button, Empty, ErrorText, fill, Header, Logo, Row, Screen, Txt, useCopy } from '../../ui';
import { radius, space } from '../../theme';
import { themedStyles, useTheme } from '../../theme-context';
import { Plate, PlateRow } from '../../order-plates';
import { Banner, PersonRow, SignPanel, SkeletonCard, SkeletonList } from '../../wind-kit';

type Tracking = { orderCode: string; status: OrderStatus; service: Service; pickupCity: CityId; dropoffCity: CityId; updatedAt: number; scheduledFor?: number | null;
  driverTrackingEnded?: true; shopState?: TrackShopState;
  driver: { firstName: string; vehicle: Vehicle | null; ref: string } | null;
  driverLocation: { latitude: number; longitude: number; updatedAt: number; ageSeconds?: number; heading?: number | null } | null };

type TrackFix = NonNullable<Tracking['driverLocation']>;
type KeptFix = { assignment: string | null; fix?: TrackFix; clock?: ReturnType<typeof publicFixClock> };
type TrackLive = { value?: TrackFix | null; driverChanged: boolean; revoked?: boolean; orderChangeSeq: number };

const normalizeTrackToken = (token?: string) => {
  const normalized = (token ?? '').trim().toLowerCase();
  return { normalized, valid: /^[a-f0-9]{64}$/.test(normalized) };
};

const trackLivePath = (normalized: string, polled: Tracking | undefined, active: boolean) =>
  active && polled && isLiveWatchableStatus(polled.status)
    ? polled.driver ? `/track/${normalized}/live?driver=${polled.driver.ref}` : `/track/${normalized}/live`
    : null;

const trackEtaPath = (input: { normalized: string; polled: Tracking | undefined; shown: TrackFix | null; assignment: string | null; driverChanged: boolean }) =>
  input.shown && input.assignment && input.polled && !input.driverChanged
    ? `/track/${input.normalized}/eta?journeyProtocol=1&driver=${encodeURIComponent(input.assignment)}&status=${encodeURIComponent(input.polled.status)}`
    : null;

function resolveTrackDriver(input: { revoked: boolean; polled: Tracking | undefined; live: TrackLive }) {
  if (input.revoked || !input.polled) return { fresh: null, assignment: null };
  const fresh = input.live.value !== undefined ? newerFix(input.live.value, input.polled.driverLocation) : input.polled.driverLocation;
  return { fresh, assignment: input.polled.driver?.ref ?? null };
}

function resolveTrackData(input: { revoked: boolean; polled: Tracking | undefined; driverChanged: boolean; shown: TrackFix | null }) {
  if (input.revoked || !input.polled) return undefined;
  return { ...input.polled, ...(input.driverChanged ? { driver: null, driverLocation: null } : { driverLocation: input.shown }) };
}

function resolveTrackSample(opts: {
  revoked: boolean;
  polled: Tracking | undefined;
  live: TrackLive;
  kept: KeptFix | undefined;
  now: number;
  monotonic: number;
}) {
  const { fresh, assignment } = resolveTrackDriver(opts);
  const keptMatches = !opts.revoked && opts.kept?.assignment === assignment;
  const candidate = fresh ?? (keptMatches ? opts.kept?.fix ?? null : null);
  const fixClock = keptMatches ? opts.kept?.clock : undefined;
  const fixAge = candidate ? publicFixAgeMs(candidate, opts.now, fixClock, opts.monotonic) : Infinity;
  const shown = retainedPublicFix(candidate, opts.now, fixClock, opts.monotonic);
  const data = resolveTrackData({ revoked: opts.revoked, polled: opts.polled, driverChanged: opts.live.driverChanged, shown });
  return { fresh, assignment, candidate, fixClock, fixAge, shown, data };
}

function nextKeptFix(input: {
  kept: KeptFix | undefined; valid: boolean; revoked: boolean;
  assignment: string | null; fresh: TrackFix | null | undefined;
}) {
  if (input.revoked || !input.valid) {
    return input.kept === undefined ? { changed: false, value: input.kept } : { changed: true, value: undefined };
  }
  if (input.assignment !== input.kept?.assignment) {
    return { changed: true, value: { assignment: input.assignment, fix: input.fresh ?? undefined } };
  }
  if (input.fresh && input.fresh.updatedAt !== input.kept?.fix?.updatedAt) {
    return { changed: true, value: { assignment: input.assignment, fix: input.fresh } };
  }
  return { changed: false, value: input.kept };
}

export default function TrackScreen() {
  const { colors, palette } = useTheme();
  const styles = useStyles();
  const { token } = useLocalSearchParams<{ token: string }>();
  const { c, err, language } = useCopy();
  // Chat apps upper-case hex links: normalise before validating and before the request, so a valid link still opens.
  const { normalized: normalizedToken, valid } = normalizeTrackToken(token);
  const [linkFailed, setLinkFailed] = useState(false); // Maps or support would not open: say so instead of a dead tap
  const [revokedToken, setRevokedToken] = useState<string | null>(null);
  const { data: polled, error, reload } = useApi<Tracking>(valid && revokedToken !== normalizedToken ? `/track/${normalizedToken}` : null, 10_000);
  const revoked = error === 'not_found' || revokedToken === normalizedToken;
  // Driver position over the live push; the 10 s poll carries status and revocation.
  const live = useLiveFix<TrackFix>(trackLivePath(normalizedToken, polled, valid && !revoked), polled && !revoked ? trackLiveStateTag(polled) : undefined);
  // The server stops sending a fix after 120 s: keep the last one seen for this driver, faded as "last known",
  // instead of dropping the car (a reload or a new link starts without it).
  const [{ wall: now, monotonic }, setNow] = useState(() => ({ wall: Date.now(), monotonic: performance.now() }));
  const [kept, setKept] = useState<KeptFix>();
  // Both the poll and the live channel can retain an old answer during a network failure.
  // A reassignment invalidates the snapshot's driver: hide the old car and name
  // even while the refresh that brings the new driver is failing.
  const { fresh, assignment, candidate, fixClock, fixAge, shown, data } = resolveTrackSample({ revoked, polled, live, kept, now, monotonic });
  const keptUpdate = nextKeptFix({ kept, valid, revoked, assignment, fresh });
  if (keptUpdate.changed) setKept(keptUpdate.value);
  const etaApi = useApi<{ eta?: JourneyEta; minutes: number | null; sharedRun?: boolean; delayed?: boolean; approach?: [number, number][]; road?: [number, number][] | null; fixUpdatedAt?: number }>(
    valid && !revoked ? trackEtaPath({ normalized: normalizedToken, polled, shown, assignment, driverChanged: live.driverChanged }) : null,
    15_000,
  );
  const streamRevoked = !!live.revoked || etaApi.error === 'not_found';
  if (streamRevoked && revokedToken !== normalizedToken) setRevokedToken(normalizedToken);
  const ended = revoked || streamRevoked;
  // A fix change invalidates the ETA and its approach immediately, without adding a
  // route request for every GPS sample. The city-to-city road does not depend on that fix.
  const etaData = etaApi.data;
  const etaCurrent = !etaApi.error && !live.driverChanged && !!shown
    && publicEtaRemainingMs(shown, fixClock, etaData, now, monotonic) > 0;
  // Refresh at the earlier deadline, not at the next ten-second label tick. Reconcile
  // both clocks on navigation focus and resume; a suspended app may have missed a timer.
  useFocusEffect(useCallback(() => {
    if (ended || !valid) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const wall = Date.now(), elapsed = performance.now();
      setNow({ wall, monotonic: elapsed });
      // Anchor a just-arrived sample to receipt, not the preceding label tick.
      if (candidate && !fixClock) setKept(previous => previous?.fix?.updatedAt === candidate.updatedAt
        ? { ...previous, clock: publicFixClock(candidate, wall, elapsed) } : previous);
      const left = publicEtaRemainingMs(candidate, fixClock, etaData, wall, elapsed);
      timer = setTimeout(tick, left > 0 ? Math.min(10_000, Math.ceil(left)) : 10_000);
    };
    const resume = (state: string) => {
      clearTimeout(timer);
      if (state === 'active') tick();
    };
    const subscription = AppState.addEventListener('change', resume);
    resume(AppState.currentState ?? 'active');
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [candidate, ended, fixClock, etaData, valid]));
  useEffect(() => { if (!ended && (live.driverChanged || live.orderChangeSeq > 0)) void reload(); }, [ended, live.driverChanged, live.orderChangeSeq, reload]);
  const eta = etaCurrent ? etaData?.minutes : undefined, delayed = !!etaData?.delayed;

  // A failed poll must not leave revoked tracking or stale GPS visible — but it must not blank the page either:
  // the last answer stays with a note that the updates are paused.
  const homeAction = <Button title={c.home} onPress={() => router.replace('/')} />;
  if (ended) return <Screen><Header title={c.trackTitle} /><Empty icon="link-outline" title={c.trackEnded} action={homeAction} /></Screen>;
  if (!data) return <Screen><Header title={c.trackTitle} />
    {!valid ? <Empty icon="link-outline" title={c.trackEnded} action={homeAction} /> : error
      ? <Empty icon="cloud-offline-outline" title={err(error)} action={<Button title={c.retry} onPress={reload} />} />
      : <><SkeletonCard /><SkeletonList rows={2} decorative /></>}</Screen>;

  const from = city(data.pickupCity), to = city(data.dropoffCity);
  const freshness = locationState(data.driverLocation && { ...data.driverLocation, ageSeconds: Math.floor(fixAge / 1000) }, now);
  const age = freshness?.ageSeconds ?? 0;
  const location = data.driverLocation && freshness ? { ...data.driverLocation, ageSeconds: freshness.ageSeconds } : null;
  // The leg the driver is on: towards the pickup until it is collected, towards the dropoff after that.
  const toPickup = ['assigned', 'at_pickup', 'returning'].includes(data.status);
  const showEta = !!location && !freshness?.stale && eta != null && data.status !== 'at_pickup'; // arrived: no minutes left to that stop
  const open = (url: string) => { setLinkFailed(false); void Linking.openURL(url).catch(() => setLinkFailed(true)); };
  const mapsAction = location && !freshness?.stale ? <Button title={c.navigate} icon="map-outline"
    onPress={() => open(`https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`)} /> : undefined;
  // A guest has no account and no in-app inbox: the public support line is their way to ask about this trip. Second choice, so ghost.
  const supportAction = SUPPORT_URL ? <Button title={c.support} icon="chatbubble-ellipses-outline" variant="ghost" onPress={() => open(SUPPORT_URL!)} /> : undefined;
  const footer = (mapsAction || supportAction) && <BoundedFooter><ErrorText>{linkFailed ? c.err_link_open_failed : undefined}</ErrorText>{mapsAction}{supportAction}</BoundedFooter>;
  // Pull to refresh on a phone; Retry here too, because a shared link usually opens in a browser, which has no pull gesture.
  return <Screen onRefresh={reload} footer={footer}>
    <Header title={c.trackTitle} subtitle={ltr(data.orderCode)} />
    {error && <View style={styles.note}><Banner icon="cloud-offline-outline" tone="attention" text={c.trackPaused} action={c.retry} onAction={() => { void reload(); }} /></View>}
    <SignPanel style={styles.summary}>
      {/* Only the status is live: the ETA line changes with every estimate and would talk over the page. */}
      <View accessibilityLiveRegion="polite"><Txt variant={showEta ? 'label' : 'h1'} style={{ color: showEta ? colors.onSignSoft : colors.onSign }}>{statusText(c, data)}</Txt></View>
      {showEta && <EtaLine sign hero eta={etaData?.eta ? [Math.ceil(etaData.eta.minSeconds / 60), Math.ceil(etaData.eta.maxSeconds / 60)] : etaRange(eta)}
        now={now} slow={delayed} toPickup={toPickup} />}
      {data.shopState && shopStepOpen(data.status) && <Txt variant="label" style={{ color: colors.onSign }}>{c[trackShopKey(data.shopState)]}</Txt>}
      {showEta && delayed && <Txt variant="label" style={{ color: palette.warn }}>{c.trackDelayed}</Txt>}
    </SignPanel>
    <View style={styles.map}>
      {/* Anonymous tracking draws the free baseline only: a Google-keyed build still makes zero paid calls here (T15). */}
      <RouteMap forceBaseline pickup={from} dropoff={to} focus={toPickup ? 'pickup' : 'dropoff'} pickupTitle={from[language]} dropoffTitle={to[language]}
        driver={location} driverVehicle={data.driver?.vehicle} driverTitle={data.driver?.firstName} road={etaData?.road} height={location ? 300 : undefined}
        stale={!!freshness?.stale} approach={location && etaCurrent && etaData?.approach ? fromDriver(etaData.approach, location) : null} />
    </View>
    {location && <Txt variant="caption" style={[styles.note, freshness?.stale && { color: palette.warn }]}>
      {fill(freshness?.stale ? c.lastDriver : c.trackUpdated, { s: age < 60 ? fill(c.agoSeconds, { n: age }) : fill(c.agoMinutes, { n: Math.floor(age / 60) }) })}
    </Txt>}
    <Plate>
      {data.driver && <PlateRow pad><PersonRow name={data.driver.firstName} initial={data.driver.firstName} detail={data.driver.vehicle ? c[data.driver.vehicle] : undefined} />
        {location && etaData?.sharedRun && <Txt variant="caption">{c.courierRun}</Txt>}</PlateRow>}
      <PlateRow pad><RouteLine from={from[language]} to={to[language]} ride={data.service === 'ride'} /></PlateRow>
    </Plate>
    {/* The recipient may never have used Wind: say whose page this is (design review D-41). */}
    <Row gap={space[2]} style={{ justifyContent: 'center', marginTop: space[4] }}><Logo size={28} decorative /><Txt variant="h2">{c.brand}</Txt></Row>
  </Screen>;
}

const useStyles = themedStyles(() => StyleSheet.create({
  summary: { gap: space[1], marginBottom: space[3] },
  map: { borderRadius: radius.lg, overflow: 'hidden', marginBottom: space[2] },
  note: { marginBottom: space[3] },
}));
