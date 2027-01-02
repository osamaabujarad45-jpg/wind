// The baseline self-hosted MapLibre page (public/map.html) as the screens use it. One SceneMap can change between a plain
// map, a centre pin and a drawn trip without reloading, so a booking keeps one map from search to request.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import type { MapPlaceTap } from './map-bridge';
import { currentMapHost, type MapHost } from './map-host-state';
import { MAP_GROUND, MAP_GROUND_NIGHT, MapPage } from './map-page';
import type { Point } from './model';
import { useReducedMotion } from './motion';
import RoutePreview, { type MapInsets, type PinMapProps, type RouteMapProps, type UserDot } from './route-preview';
import { fill as fillIn, maxScale, useCopy } from './ui'; // `fill` is also the full-screen prop
import { themedStyles, useTheme } from './theme-context';
import { face } from './theme';
import { aloud } from './model';
import { useMapRecovery } from './map-recovery';

export type SceneMapInsets = MapInsets;

export type SceneMapProps = {
  mode: 'browse' | 'pin' | 'route';
  pinKind?: 'pickup' | 'dropoff';
  center?: Point | null; zoom?: number;
  pickup?: Point | null; dropoff?: Point | null;
  driver?: RouteMapProps['driver']; driverVehicle?: RouteMapProps['driverVehicle']; road?: RouteMapProps['road']; approach?: RouteMapProps['approach']; closed?: RouteMapProps['closed'];
  focus?: RouteMapProps['focus']; stale?: boolean; follow?: boolean; journey?: boolean;
  night?: boolean; // design system v2: the Night map; follows the app theme when absent
  user?: UserDot | null; insets?: SceneMapInsets; labels?: { pickup?: string; dropoff?: string } | null; eta?: string | null;
  cars?: Point[] | null; // RIDE-14: unnamed nearby cars on a plain map (browse or pin)
  label?: string; height?: number; fill?: boolean;
  /** Margin kept around framed stops, in points. */
  padding?: number;
  onCenter?: (point: Point) => void; onZoom?: (zoom: number) => void; onGesture?: () => void; onMoving?: () => void; onReady?: () => void; onFail?: () => void;
  /** A new page is booting (Retry, or a language change): it is not ready until it says so again. */
  onLoading?: () => void;
  /** P-Place: a mapped place tapped in browse mode. The map does not move. */
  onPoi?: (place: MapPlaceTap) => void;
  /** What a failed map shows behind Retry; a plain panel when absent. */
  fallback?: React.ReactNode;
  /** Offer the 3D/2D control (browse and route; never in pin mode or with reduced motion). */
  tilt?: boolean;
  /** Pin mode only: show aerial orthophoto tiles under roads and labels. */
  aerial?: boolean;
  onAerialFallback?: () => void;
  /** The map's attribution toggle moves opposite outer controls so both remain tappable. */
  controlsSide?: 'left' | 'right';
  /** Hide the control under a sheet without resetting the camera pitch. */
  tiltHidden?: boolean;
  /** FLOWS D7: draw in the one persistent map host (Home, Book and a live order) instead of booting a page for this screen. Full-screen maps only. */
  shared?: boolean;
  /** Measured area above the tab bar when the shared map extends behind it. */
  sceneHeight?: number;
  /** Hidden from assistive tech (a full-screen panel covers it). */
  inert?: boolean;
  onCredits?: (open: boolean) => void;
  /** Set by the host: a new screen took the shared page, so its camera crosses again. */
  scene?: number;
};

let scenes = 0;
const EMPTY_CARS: { latitude: number; longitude: number }[] = [];
const carsCache = new WeakMap<Point[], { latitude: number; longitude: number }[]>();
function mapCars(cars?: Point[] | null) {
  if (!cars?.length) return EMPTY_CARS;
  let cached = carsCache.get(cars);
  if (!cached) { cached = cars.map(car => ({ latitude: car.latitude, longitude: car.longitude })); carsCache.set(cars, cached); }
  return cached;
}

export function SceneMap(props: SceneMapProps) {
  // The persistent host (src/map-host.tsx) draws a full-screen `shared` map on Android; iOS and web boot each screen's own page.
  const host = props.shared && props.fill ? currentMapHost() : null;
  if (host) return <HostedScene {...props} host={host} />;
  return <SceneMapView {...props} />;
}

/** Claims the host for this screen on every render (its props are the map's state) while the screen is focused, and lets
 * go when it leaves or another screen is pushed over it (Help, Roads, a place suggestion): a covered screen owns no page. */
function HostedScene({ host, ...props }: SceneMapProps & { host: MapHost }) {
  const [id] = useState(() => ++scenes);
  const focused = useIsFocused();
  useEffect(() => { if (focused) host.claim(id, props); });
  useEffect(() => {
    if (!focused) return undefined;
    return () => host.release(id);
  }, [host, id, focused]);
  return null;
}

function useWebMounted() {
  const [mounted, setMounted] = useState(Platform?.OS !== 'web');
  useEffect(() => {
    if (Platform?.OS !== 'web') return;
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return mounted;
}

function renderSceneMapFailure({ fill, height, ground, fallback, insets, failure, retryLabel, onRetry, styles }: {
  fill?: boolean; height: number; ground: string; fallback?: ReactNode;
  insets: { top: number; bottom: number; left: number; right: number };
  failure?: string; retryLabel: string; onRetry: () => void; styles: ReturnType<typeof useStyles>;
}) {
  return <View style={fill ? StyleSheet.absoluteFill : { height, width: '100%' }}>
    {fallback ?? <View style={[StyleSheet.absoluteFill, { backgroundColor: ground }]} />}
    <ScrollView style={{ position: 'absolute', ...insets }} contentContainerStyle={styles.slot}>
      <Pressable onPress={onRetry} accessibilityRole="button"
        accessibilityLiveRegion={failure ? 'polite' : 'none'}
        accessibilityLabel={aloud(failure ? `${failure} — ${retryLabel}` : retryLabel)}
        style={styles.retry}>
        {!!failure && <Text maxFontSizeMultiplier={maxScale} style={styles.failText}>{failure}</Text>}
        <Text maxFontSizeMultiplier={maxScale} style={styles.retryText}>{retryLabel}</Text>
      </Pressable>
    </ScrollView>
  </View>;
}

export function SceneMapView(props: SceneMapProps) {
  const theme = useTheme(), { palette } = theme;
  const styles = useStyles();
  const { mode, pinKind, height = 220, fill, center, zoom, pickup, dropoff, driver, road, approach, closed, focus, stale, follow, user, insets, labels, eta, label, cars } = props;
  const spokenLabel = aloud(label); // the frame title and the map's aria-label are only ever read aloud
  const { c, language } = useCopy();
  const still = useReducedMotion();
  const [attempt, setAttempt] = useState(0);
  const [drawn, setDrawn] = useState<string | null>(null);
  // A theme change (sunset, or a new choice in Account) restyles the running page in place; only the language or a Retry boots it again.
  const night = props.night ?? theme.name === 'night', ground = night ? MAP_GROUND_NIGHT : MAP_GROUND;
  const run = `${language}:${attempt}`;
  // A failure belongs to the page that failed: a Retry or a new language boots a new page, which loads before it is ready.
  const [failedRun, setFailedRun] = useState<string | null>(null);
  const webMounted = useWebMounted();
  const failed = failedRun === run;
  useMapRecovery(failed, () => setAttempt(n => n + 1));
  const loading = useRef(props.onLoading);
  useEffect(() => { loading.current = props.onLoading; });
  useEffect(() => { loading.current?.(); }, [run]);
  // The pin panel names the failure and explains how to recover without a map.
  const failure = mode === 'pin' && props.onFail ? undefined : c.mapLoadFailed;
  const { top = 0, bottom = 0, left = 0, right = 0 } = insets ?? {};
  if (failed) return renderSceneMapFailure({
    fill, height, ground, fallback: props.fallback, insets: { top, bottom, left, right },
    failure, retryLabel: c.retry, onRetry: () => setAttempt(n => n + 1), styles,
  });
  const liveDriver = driver ? { latitude: driver.latitude, longitude: driver.longitude, heading: driver.heading ?? null, accuracy: driver.accuracy ?? null, ...(props.driverVehicle && { vehicle: props.driverVehicle }) } : null;
  const dot = user ? { latitude: user.latitude, longitude: user.longitude, accuracy: user.accuracy ?? null } : null;
  const margin = props.padding ?? (fill ? 56 : Math.round(Math.min(56, height / 5))); // markers clear of the edges without zooming a short map out
  const config = { mode, ...(pinKind && { pinKind }), fullScreen: !!fill, language, still, center, zoom, pickup, dropoff, driver: liveDriver, user: dot, insets, recenter: c.recenter,
    tilt: !!props.tilt, tiltHidden: !!props.tiltHidden, aerial: !!props.aerial, controlsSide: props.controlsSide, creditsHidden: !!props.inert, buildings: c.map3d, flat: c.map2d,
    // the frame's name on the web, in the reader's language
    accessibleTitle: mode === 'pin' ? c.setOnMap : spokenLabel ?? c.routeOnMap, ...(night && { theme: 'night' as const }),
    padding: margin };
  const update = { mode, ...(pinKind && { pinKind }), ...(center && { center }), ...(Number.isFinite(zoom) && { zoom }), ...(mode === 'route' && pickup && dropoff ? { pickup, dropoff } : {}), driver: liveDriver, road: road ?? null, approach: approach ?? null,
    // Cleared fields cross as cleared: the next screen on a shared page never keeps the last one's focus or insets.
    closed: closed ?? [], focus: focus ?? null, stale: !!stale, follow: !!follow, journey: !!props.journey,
    user: dot, insets: insets ?? { top: 0, bottom: 0 }, labels: labels ?? null, eta: eta ?? null, ...(spokenLabel && { label: spokenLabel }),
    // Always send the collection so a later empty response removes markers from the page.
    cars: mapCars(cars),
    theme: night ? 'night' as const : 'day' as const, padding: margin, tilt: !!props.tilt, tiltHidden: !!props.tiltHidden, aerial: !!props.aerial, creditsHidden: !!props.inert, ...(props.scene !== undefined && { scene: props.scene }) };
  return <View style={fill ? StyleSheet.absoluteFill : { height, width: '100%' }}>
    {/* Never a blank box while the page loads over a slow connection. */}
    {drawn !== run && <View style={[StyleSheet.absoluteFill, styles.cover, { backgroundColor: ground }]} pointerEvents="none"
      accessible accessibilityRole="progressbar" accessibilityLiveRegion="polite" accessibilityLabel={aloud(c.loadingState)}>
      <ActivityIndicator color={palette.forest} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden />
    </View>}
    {webMounted && <MapPage key={run} config={config} update={update} height={height} fill onCenter={props.onCenter} onZoom={props.onZoom} onGesture={props.onGesture} onMoving={props.onMoving} onPoi={props.onPoi} onCredits={props.onCredits} onAerialFallback={props.onAerialFallback}
      onReady={() => { setDrawn(run); props.onReady?.(); }} onFail={() => { setFailedRun(run); props.onFail?.(); }} />}
  </View>;
}

/** A trip with the road, the driver and the stops. Pickup/dropoff can become exact after the first render. */
export function BaselineRoute(props: RouteMapProps) {
  const { c } = useCopy();
  const { pickup, dropoff, driver } = props;
  return <SceneMap mode="route" pickup={pickup} dropoff={dropoff} driver={driver} driverVehicle={props.driverVehicle} road={props.road} approach={props.approach} closed={props.closed} focus={props.focus}
    stale={props.stale} follow={props.follow} journey={props.journey} height={props.height} fill={props.fill} insets={props.insets} user={props.user} eta={props.eta} labels={props.stopLabels} padding={props.padding}
    shared={props.shared} tilt={props.tilt} tiltHidden={props.tiltHidden}
    label={`${c.routeOnMap}: ${fillIn(c.routeFromTo, { from: props.pickupTitle, to: props.dropoffTitle })}${driver ? ` · ${props.driverTitle ?? ''}` : ''}`} onFail={props.onFail}
    fallback={<RoutePreview {...props} insets={props.fallbackInsets ?? props.insets} />} />;
}

/** Fixed centre pin over a draggable map; reports the centre when the map stops moving. */
export function BaselinePin({ center, onChange, onGesture, onMoving, onLoading, onFail, onReady, height = 320, fill, insets, user, zoom, onZoom, onCredits, aerial, onAerialFallback }: PinMapProps) {
  // The sheet offers no pin to confirm until the map says it is ready again.
  return <SceneMap mode="pin" center={center} zoom={zoom} height={height} fill={fill} insets={insets} onCredits={onCredits} aerial={aerial} onAerialFallback={onAerialFallback} user={user} onCenter={onChange} onZoom={onZoom} onGesture={onGesture} onMoving={onMoving} onLoading={onLoading} onReady={onReady} onFail={onFail} />;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  cover: { alignItems: 'center', justifyContent: 'center' },
  slot: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  retry: { minWidth: 48, minHeight: 48, maxWidth: '100%', flexShrink: 0, alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: palette.card, borderWidth: 1, borderColor: palette.field, borderRadius: 12 },
  failText: { fontFamily: face.regular, fontSize: 13, lineHeight: 23, color: palette.secondary, textAlign: 'center' },
  retryText: { fontFamily: face.medium, fontSize: 15, lineHeight: 26, color: palette.ink, textAlign: 'center' },
}));
