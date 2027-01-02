import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MapView, { Circle, Marker, Polyline } from 'react-native-maps';
import { bearing, glider, fitBounds, fromLngLat, nativeFollowRegion, nativeRouteFrame, overviewFrame, pinFrame, routeFramePoints, routePadding, type OverviewFrame } from './map-math';
import GoogleRouteMap, { PinMap as GooglePinMap } from './google-map.native';
import { MapProviderBoundary } from './map-provider-boundary';
import { useReducedMotion } from './motion';
import RoutePreview, { type PinMapProps, type RouteMapProps } from './route-preview';
import { PIN_CENTER_TOLERANCE } from './map-bridge';
import { mapReadyMs } from './runtime-config';
import { fill, maxScale, useCopy } from './ui';
import { themedStyles, useTheme } from './theme-context';
import { face, mapColors, palettes } from './theme';
import { aloud } from './model';
// Google draws its map in the day style whatever the app theme, so what is drawn on the map keeps the Day colours.
const onMap = palettes.day;

export type { PinMapProps, RouteMapProps };
// iOS: Apple Maps is the baseline (no key). When this binary was built with a restricted Google key
// (extra.googleMaps.ios) and the user selected the Google mode, the shared native Google renderer draws.
export const canPin = true;
/** The full-screen pin's +/- buttons: neither Apple nor Google here takes a zoom from the app; pinch zooms. */
export const usePinZoom = () => false;

export default function RouteMap(props: RouteMapProps) {
  return <MapProviderBoundary platform="ios" route={props} google={GoogleRouteMap} baseline={AppleRouteMap} />;
}

function AppleRouteMap(props: RouteMapProps) {
  const { palette, shadow } = useTheme();
  const styles = useStyles();
  const { pickup, dropoff, pickupTitle, dropoffTitle, driver, driverTitle, height = 220 } = props;
  const { c, rtl } = useCopy();
  const { bounds, region } = nativeRouteFrame(routeFramePoints(props));
  // Follow the driver like web/Android: the camera rides with the car until the user touches the map, then recenter.
  const view = useRef<MapView>(null);
  const [moved, setMoved] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const failureCallback = useRef(props.onFail);
  useEffect(() => { failureCallback.current = props.onFail; });
  useEffect(() => { if (failed) failureCallback.current?.(); }, [failed]);
  const still = useReducedMotion();
  const key = JSON.stringify([bounds, props.insets, props.padding]);
  const [layout, setLayout] = useState<{ width: number; height: number } | null>(null);
  const overview = useRef<OverviewFrame | null>(null);
  const stop = props.focus === 'pickup' ? pickup : props.focus === 'dropoff' ? dropoff : undefined;
  // A physical touch, including pinch, stops follow; programmatic animations never do.
  useEffect(() => {
    if (moved || driver || failed || !ready || !layout) return;
    const edgePadding = routePadding(layout, props.insets, props.padding);
    if (edgePadding) view.current?.fitToCoordinates(bounds.map(fromLngLat), { animated: !still, edgePadding });
  }, [key, moved, driver, failed, ready, layout, still]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!driver || moved || failed || !layout || !ready) { overview.current = null; return; }
    if (!props.follow && stop) {
      const frameKey = JSON.stringify([props.focus, stop.latitude, stop.longitude, props.insets, layout]);
      const next = overviewFrame(overview.current, frameKey, driver, stop);
      if (next !== overview.current) {
        const corners = fitBounds([driver, stop]).map(fromLngLat);
        view.current?.fitToCoordinates(corners, { animated: !still,
          edgePadding: { top: 72 + (props.insets?.top ?? 0), right: 72 + (props.insets?.right ?? 0), bottom: 72 + (props.insets?.bottom ?? 0), left: 72 + (props.insets?.left ?? 0) } });
        overview.current = next;
      }
      return;
    }
    overview.current = null;
    view.current?.animateToRegion(nativeFollowRegion(driver, layout, props.insets), still ? 0 : 800);
  }, [driver?.latitude, driver?.longitude, props.follow, props.focus, stop?.latitude, stop?.longitude, props.insets?.top, props.insets?.bottom, props.insets?.left, props.insets?.right, moved, failed, ready, layout, still]); // eslint-disable-line react-hooks/exhaustive-deps
  // Returning to the foreground after a tunnel outage retries a failed map once, like web's online recovery.
  useEffect(() => {
    if (!failed) return;
    const sub = AppState.addEventListener('change', state => { if (state === 'active') { setLayout(null); setReady(false); setFailed(false); setMoved(false); setAttempt(n => n + 1); } });
    return () => sub.remove();
  }, [failed]);
  // A map that never becomes usable shows the diagram with a Retry, like web and Android (never a blank box).
  useEffect(() => {
    if (ready || failed) return;
    const timer = setTimeout(() => setFailed(true), mapReadyMs());
    return () => clearTimeout(timer);
  }, [ready, failed, attempt]);
  const retry = () => { setLayout(null); setReady(false); setFailed(false); setMoved(false); setAttempt(n => n + 1); };
  if (failed) return <View style={props.fill ? StyleSheet.absoluteFill : { height, width: '100%' }}>
    <RoutePreview {...props} onRetry={props.fill ? retry : undefined} />
    {!props.fill && <View style={[StyleSheet.absoluteFill, styles.cover]}>
      <Pressable onPress={retry} accessibilityRole="button" accessibilityLabel={c.retry} style={styles.retry}>
        <Text maxFontSizeMultiplier={maxScale} style={{ fontFamily: face.medium, color: palette.ink }}>{c.retry}</Text>
      </Pressable>
    </View>}
  </View>;
  return <View style={props.fill ? StyleSheet.absoluteFill : { height, width: '100%' }}>
  <MapView key={attempt} onLayout={event => {
      const { width, height } = event.nativeEvent.layout;
      setLayout(prev => prev?.width === width && prev.height === height ? prev : width > 0 && height > 0 ? { width, height } : null);
    }} ref={view} style={StyleSheet.absoluteFill} initialRegion={region} pitchEnabled={false} rotateEnabled={false}
    accessibilityLabel={aloud(`${c.routeOnMap}: ${fill(c.routeFromTo, { from: pickupTitle, to: dropoffTitle })}${driver ? ` · ${driverTitle ?? ''}` : ''}`)}
    onMapReady={() => setReady(true)} onTouchStart={() => setMoved(true)} onPanDrag={() => setMoved(true)}>
    {/* Lines follow roads only (OSRM geometry); never a straight pickup→dropoff line. */}
    {props.road && <Polyline coordinates={props.road.map(([longitude, latitude]) => ({ latitude, longitude }))} strokeColor={onMap.forest} strokeWidth={4} />}
    <Marker coordinate={pickup} title={pickupTitle} pinColor={onMap.forest} />
    <Marker coordinate={dropoff} title={dropoffTitle} pinColor={onMap.forest} />
    {(props.closed ?? []).map(p => <Marker key={`${p.latitude},${p.longitude}`} coordinate={p} anchor={{ x: 0.5, y: 0.5 }}>
      <Ionicons name="remove-circle" size={24} color={onMap.error} />
    </Marker>)}
    {driver && <Car driver={driver} title={driverTitle} approach={props.approach} still={still} stale={!!props.stale} />}
  </MapView>
  {/* The recenter button only clears the gesture: the follow effect then animates the camera (one animation, not two). */}
  {moved && <Pressable onPress={() => setMoved(false)}
    accessibilityRole="button" accessibilityLabel={c.recenter}
    style={[styles.recenter, { bottom: 34 + (props.insets?.bottom ?? 0) }, rtl ? { left: 10 + (props.insets?.left ?? 0) } : { right: 10 + (props.insets?.right ?? 0) }, shadow]}>
    <Ionicons name="locate" size={20} color={palette.forest} />
  </Pressable>}
  </View>;
}

// The driver marker glides to each fix over the gap between fixes, like web/Android: still moving when the next fix
// lands, no hop-and-wait. Driven from JS, not animateMarkerToCoordinate: on iOS that drops a request while one runs
// and truncates its duration to whole seconds. Own component so a frame re-renders the marker, not the map.
// Exported for the Google renderer (google-map.native.tsx): marker motion is provider-agnostic.
export function Car({ driver, title, approach, still, stale }: { driver: NonNullable<RouteMapProps['driver']>; title?: string; approach: RouteMapProps['approach']; still: boolean; stale: boolean }) {
  const styles = useStyles();
  const [glide] = useState(() => glider({ latitude: driver.latitude, longitude: driver.longitude, rotation: driver.heading ?? 0 }));
  const [pose, setPose] = useState(() => glide.frame(0).now);
  const [haloAt, setHaloAt] = useState(pose); // Only the accuracy circle follows the animated marker.
  const [heading, setHeading] = useState<number | null>(driver.heading ?? null);
  const previous = useRef({ latitude: driver.latitude, longitude: driver.longitude });
  useEffect(() => {
    // A device that reports no heading still moves: the direction of travel is the bearing between the two fixes.
    const moved = Math.abs(previous.current.latitude - driver.latitude) + Math.abs(previous.current.longitude - driver.longitude) > 0.0001;
    const direction = driver.heading ?? (moved ? bearing(previous.current, driver) : null);
    previous.current = { latitude: driver.latitude, longitude: driver.longitude };
    setHeading(direction);
    glide.fix({ ...driver, heading: direction }, Date.now(), still);
    let frame = 0, drawn = -Infinity;
    const step = () => {
      const t = Date.now(), { now, done } = glide.frame(t);
      setPose(now);
      if (done || t - drawn >= 100) { drawn = t; setHaloAt(now); }
      if (!done) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [driver.latitude, driver.longitude, driver.heading, still]); // eslint-disable-line react-hooks/exhaustive-deps
  const line = useMemo(() => approach && !stale && approach.map(([longitude, latitude]) => ({ latitude, longitude })), [approach, stale]);
  return <>
    {line && <Polyline coordinates={line} strokeColor={onMap.forest} strokeWidth={5} />}
    {/* The halo belongs to the drawn car, not to the raw fix, and fades with it when the signal is lost. */}
    {!!driver.accuracy && <Circle center={haloAt} radius={driver.accuracy}
      fillColor={`${onMap.forest}${stale ? '0D' : '1F'}`} strokeColor={`${onMap.forest}${stale ? '26' : '4D'}`} strokeWidth={1} />}
    <Marker coordinate={pose} title={title} flat rotation={heading != null ? (pose.rotation - 45 + 360) % 360 : 0} anchor={{ x: 0.5, y: 0.5 }} opacity={stale ? 0.45 : 1}>
      <Ionicons name={heading != null ? 'navigate-circle' : 'ellipse'} size={34} color={onMap.clay} style={styles.vehicle} />
    </Marker>
  </>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  recenter: { position: 'absolute', width: 48, height: 48, borderRadius: 24, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  user: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: onMap.onFill, backgroundColor: mapColors.user },
  vehicle: { backgroundColor: onMap.ink, borderRadius: 17, overflow: 'hidden' },
  cover: { alignItems: 'center', justifyContent: 'center' },
  retry: { minWidth: 48, minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, backgroundColor: palette.card, borderRadius: 12 },
}));

export function PinMap(props: PinMapProps) {
  return <MapProviderBoundary platform="ios" pin={props} google={GooglePinMap} baseline={ApplePin} />;
}

function ApplePin({ center, onChange, onGesture, onMoving, onLoading, onFail, onReady, fill, user, height = 320, insets }: PinMapProps) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c } = useCopy();
  const view = useRef<MapView>(null);
  const touching = useRef(false);
  const reported = useRef(center);
  const frame = fill ? StyleSheet.absoluteFill : { height, width: '100%' as const };
  const pendingCenter = useRef<PinMapProps['center'] | null>(null);
  const gesture = () => { pendingCenter.current = null; onGesture?.(); onMoving?.(); };
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const callbacks = useRef({ onFail, onReady });
  useEffect(() => { callbacks.current = { onFail, onReady }; });
  useEffect(() => {
    if (reported.current.latitude === center.latitude && reported.current.longitude === center.longitude) { pendingCenter.current = null; return; }
    const target = { latitude: center.latitude, longitude: center.longitude };
    pendingCenter.current = target;
    if (!ready) return;
    view.current?.animateToRegion({ ...target, latitudeDelta: 0.01, longitudeDelta: 0.01 }, 0);
    const timer = setTimeout(() => {
      if (pendingCenter.current !== target) return;
      pendingCenter.current = null; setFailed(true); callbacks.current.onFail?.();
    }, mapReadyMs());
    return () => clearTimeout(timer);
  }, [center.latitude, center.longitude, ready, attempt]);
  // The sheet offers no pin to confirm until the map says it is ready; a map that never loads says so.
  useEffect(() => {
    if (ready) { callbacks.current.onReady?.(); return; }
    const timer = setTimeout(() => { setFailed(true); callbacks.current.onFail?.(); }, mapReadyMs());
    return () => clearTimeout(timer);
  }, [ready, attempt]);
  if (failed) return <View style={[frame, styles.cover, { backgroundColor: palette.mapWash }]}>
    <Pressable onPress={() => {
      pendingCenter.current = null; reported.current = center; onLoading?.();
      setReady(false); setFailed(false); setAttempt(n => n + 1);
    }} accessibilityRole="button" accessibilityLabel={c.retry} style={styles.retry}>
      <Text maxFontSizeMultiplier={maxScale} style={{ fontFamily: face.medium, color: palette.ink }}>{c.retry}</Text>
    </Pressable>
  </View>;
  // The map's centre is the pin: its frame is centred on what the top bar and the panel leave visible.
  return <View style={frame}><View style={pinFrame(insets)}>
    <MapView key={attempt} ref={view} style={StyleSheet.absoluteFill} initialRegion={{ ...center, latitudeDelta: 0.01, longitudeDelta: 0.01 }}
      accessibilityLabel={c.pinHint}
      pitchEnabled={false} rotateEnabled={false} // Apple does not report isGesture. A region change under a touch also catches a pinch.
      onTouchStart={() => { touching.current = true; }} onTouchEnd={() => { touching.current = false; }} onTouchCancel={() => { touching.current = false; }}
      onRegionChange={() => { if (touching.current) gesture(); }} onPanDrag={gesture} onMapReady={() => setReady(true)}
      onRegionChangeComplete={r => {
        const target = pendingCenter.current;
        if (target && Math.abs(target.latitude - r.latitude) + Math.abs(target.longitude - r.longitude) > PIN_CENTER_TOLERANCE) return;
        pendingCenter.current = null; reported.current = { latitude: r.latitude, longitude: r.longitude }; onChange(reported.current);
      }}>
      {user && !!user.accuracy && <Circle center={user} radius={user.accuracy}
        fillColor={`${mapColors.user}1F`} strokeColor={`${mapColors.user}40`} strokeWidth={1} />}
      {user && <Marker coordinate={user} anchor={{ x: 0.5, y: 0.5 }} tappable={false}><View style={styles.user} /></Marker>}
    </MapView>
    <View pointerEvents="none" style={{ position: 'absolute', left: '50%', top: '50%', marginLeft: -22, marginTop: -42 }}>
      <Ionicons name="location-sharp" size={44} color={palette.forest} />
    </View>
  </View></View>;
}
