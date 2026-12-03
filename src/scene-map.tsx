// The baseline map (MapLibre + OpenFreeMap, public/map.html) as the screens use it. One SceneMap can change between a plain
// map, a centre pin and a drawn trip without reloading, so a booking keeps one map from search to request.
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { MAP_GROUND, MAP_GROUND_NIGHT, MapPage } from './map-page';
import type { Point } from './model';
import { useReducedMotion } from './motion';
import RoutePreview, { type MapInsets, type PinMapProps, type RouteMapProps, type UserDot } from './route-preview';
import { fill as fillIn, maxScale, useCopy } from './ui'; // `fill` is also the full-screen prop
import { themedStyles, useTheme } from './theme-context';
import { face } from './theme';

export type SceneMapInsets = MapInsets;

export type SceneMapProps = {
  mode: 'browse' | 'pin' | 'route';
  pinKind?: 'pickup' | 'dropoff';
  center?: Point | null; zoom?: number;
  pickup?: Point | null; dropoff?: Point | null;
  driver?: RouteMapProps['driver']; road?: RouteMapProps['road']; approach?: RouteMapProps['approach']; closed?: RouteMapProps['closed'];
  focus?: RouteMapProps['focus']; stale?: boolean; follow?: boolean;
  night?: boolean; // design system v2: the Night map; follows the app theme when absent
  user?: UserDot | null; insets?: SceneMapInsets; labels?: { pickup?: string; dropoff?: string } | null; eta?: string | null;
  cars?: Point[] | null; // RIDE-14: unnamed nearby cars on a plain map (browse or pin)
  label?: string; height?: number; fill?: boolean;
  /** Margin kept around framed stops, in points. */
  padding?: number;
  onCenter?: (point: Point) => void; onZoom?: (zoom: number) => void; onGesture?: () => void; onMoving?: () => void; onReady?: () => void; onFail?: () => void;
  /** What a failed map shows behind Retry; a plain panel when absent. */
  fallback?: React.ReactNode;
};

export function SceneMap(props: SceneMapProps) {
  const theme = useTheme(), { palette } = theme;
  const styles = useStyles();
  const { mode, pinKind, height = 220, fill, center, zoom, pickup, dropoff, driver, road, approach, closed, focus, stale, follow, user, insets, labels, eta, label, cars } = props;
  const { c, language } = useCopy();
  const still = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [drawn, setDrawn] = useState<string | null>(null);
  // The page reads its theme once, when it mounts: a theme change (sunset, or a new choice in Account) draws it again.
  const night = props.night ?? theme.name === 'night', ground = night ? MAP_GROUND_NIGHT : MAP_GROUND;
  const run = `${language}:${night ? 'night' : 'day'}:${attempt}`;
  if (failed) return <View style={fill ? StyleSheet.absoluteFill : { height, width: '100%' }}>
    {props.fallback ?? <View style={[StyleSheet.absoluteFill, { backgroundColor: ground }]} />}
    <View style={[StyleSheet.absoluteFill, styles.cover]}>
      <Pressable onPress={() => { setFailed(false); setAttempt(n => n + 1); }} accessibilityRole="button" style={[styles.retry, { transform: [
        { translateX: ((insets?.left ?? 0) - (insets?.right ?? 0)) / 2 },
        { translateY: ((insets?.top ?? 0) - (insets?.bottom ?? 0)) / 2 },
      ] }]}><Text maxFontSizeMultiplier={maxScale} style={{ fontFamily: face.medium }}>{c.retry}</Text></Pressable>
    </View>
  </View>;
  const liveDriver = driver ? { latitude: driver.latitude, longitude: driver.longitude, heading: driver.heading ?? null, accuracy: driver.accuracy ?? null } : null;
  const dot = user ? { latitude: user.latitude, longitude: user.longitude, accuracy: user.accuracy ?? null } : null;
  const config = { mode, ...(pinKind && { pinKind }), fullScreen: !!fill, language, still, center, zoom, pickup, dropoff, driver: liveDriver, user: dot, insets, recenter: c.recenter,
    // the frame's name on the web, in the reader's language
    accessibleTitle: mode === 'pin' ? c.setOnMap : label ?? c.routeOnMap, ...(night && { theme: 'night' as const }),
    padding: props.padding ?? (fill ? 56 : Math.round(Math.min(56, height / 5))) }; // markers clear of the edges without zooming a short map out
  const update = { mode, ...(pinKind && { pinKind }), ...(center && { center }), ...(Number.isFinite(zoom) && { zoom }), ...(mode === 'route' && pickup && dropoff ? { pickup, dropoff } : {}), driver: liveDriver, road: road ?? null, approach: approach ?? null,
    closed: closed ?? [], focus, stale: !!stale, follow: !!follow, user: dot, ...(insets && { insets }), labels: labels ?? null, eta: eta ?? null, ...(label && { label }),
    // Always send the collection so a later empty response removes markers from the page.
    cars: (cars ?? []).map(car => ({ latitude: car.latitude, longitude: car.longitude })) };
  return <View style={fill ? StyleSheet.absoluteFill : { height, width: '100%' }}>
    {/* Never a blank box while the page loads over a slow connection. */}
    {drawn !== run && <View style={[StyleSheet.absoluteFill, styles.cover, { backgroundColor: ground }]} pointerEvents="none"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      <ActivityIndicator color={palette.olive} />
    </View>}
    <MapPage key={run} config={config} update={update} height={height} fill onCenter={props.onCenter} onZoom={props.onZoom} onGesture={props.onGesture} onMoving={props.onMoving}
      onReady={() => { setDrawn(run); props.onReady?.(); }} onFail={() => { setFailed(true); props.onFail?.(); }} />
  </View>;
}

/** A trip with the road, the driver and the stops. Pickup/dropoff can become exact after the first render. */
export function BaselineRoute(props: RouteMapProps) {
  const { c } = useCopy();
  const { pickup, dropoff, driver } = props;
  return <SceneMap mode="route" pickup={pickup} dropoff={dropoff} driver={driver} road={props.road} approach={props.approach} closed={props.closed} focus={props.focus}
    stale={props.stale} follow={props.follow} height={props.height} fill={props.fill} insets={props.insets} user={props.user} eta={props.eta} labels={props.stopLabels} padding={props.padding}
    label={`${c.routeOnMap}: ${fillIn(c.routeFromTo, { from: props.pickupTitle, to: props.dropoffTitle })}${driver ? ` · ${props.driverTitle ?? ''}` : ''}`} onFail={props.onFail}
    fallback={<RoutePreview {...props} />} />;
}

/** Fixed centre pin over a draggable map; reports the centre when the map stops moving. */
export function BaselinePin({ center, onChange, onGesture, onMoving, onFail, onReady, height = 320, fill, insets, user }: PinMapProps) {
  // The sheet offers no pin to confirm until the map says it is ready again.
  return <SceneMap mode="pin" center={center} height={height} fill={fill} insets={insets} user={user} onCenter={onChange} onGesture={onGesture} onMoving={onMoving} onReady={onReady} onFail={onFail} />;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  cover: { alignItems: 'center', justifyContent: 'center' },
  retry: { minWidth: 48, minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, backgroundColor: palette.card, borderRadius: 12 },
}));
