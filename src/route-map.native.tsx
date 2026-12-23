import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MapView, { Circle, Marker, Polyline } from 'react-native-maps';
import { bearing, glider, fitBounds, overviewFrame, pinFrame, routeFramePoints, type OverviewFrame } from './map-math';
import GoogleRouteMap, { PinMap as GooglePinMap } from './google-map.native';
import { MapProviderBoundary } from './map-provider-boundary';
import { useReducedMotion } from './motion';
import RoutePreview, { type PinMapProps, type RouteMapProps } from './route-preview';
import { mapReadyMs } from './runtime-config';
import { fill, maxScale, useCopy } from './ui';
import { themedStyles, useTheme } from './theme-context';
import { face, palettes } from './theme';
import { aloud } from './model';
// Google draws its map in the day style whatever the app theme, so what is drawn on the map keeps the Day colours.
const onMap = palettes.day;

export type { PinMapProps, RouteMapProps };
// iOS: Apple Maps is the baseline (no key). When this binary was built with a restricted Google key
// (extra.googleMaps.ios) and the user selected the Google mode, the shared native Google renderer draws.
export const canPin = true;
/** The full-screen pin's +/- buttons: neither Apple nor Google here takes a zoom from the app; pinch zooms. */
export const usePinZoom = () => false;
// The live camera: the car is centred at street level (Uber keeps it in the middle, not zoomed in and out).
const FOLLOW_DELTA = 0.012; // about 1.3 km across the screen

export default function RouteMap(props: RouteMapProps) {
  return <MapProviderBoundary platform="ios" route={props} google={GoogleRouteMap} baseline={AppleRouteMap} />;
}

function AppleRouteMap(props: RouteMapProps) {
  const { palette, shadow } = useTheme();
  const styles = useStyles();
  const { pickup, dropoff, pickupTitle, dropoffTitle, driver, driverTitle, height = 220 } = props;
  const { c, rtl } = useCopy();
  const points = routeFramePoints(props);
  const lats = points.map(p => p.latitude), lngs = points.map(p => p.longitude);
  const region = {
    latitude: (Math.min(...lats) + Math.max(...lats)) / 2,
    longitude: (Math.min(...lngs) + Math.max(...lngs)) / 2,
    latitudeDelta: Math.max((Math.max(...lats) - Math.min(...lats)) * 1.6, 0.02),
    longitudeDelta: Math.max((Math.max(...lngs) - Math.min(...lngs)) * 1.6, 0.02),
  };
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
  const key = JSON.stringify(region);
  const [layout, setLayout] = useState('');
  const overview = useRef<OverviewFrame | null>(null);
  const stop = props.focus === 'pickup' ? pickup : props.focus === 'dropoff' ? dropoff : undefined;
  // A physical touch, including pinch, stops follow; programmatic animations never do.
  useEffect(() => { if (!moved && !driver && !failed) view.current?.animateToRegion(region, still ? 0 : 800); }, [key, moved, driver, failed, still]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!driver || moved || failed || !layout || !ready) { overview.current = null; return; }
    if (!props.follow && stop) {
      const frameKey = JSON.stringify([props.focus, stop.latitude, stop.longitude, props.insets, layout]);
      const next = overviewFrame(overview.current, frameKey, driver, stop);
      if (next !== overview.current) {
        const corners = fitBounds([driver, stop]).map(([longitude, latitude]) => ({ longitude, latitude }));
        view.current?.fitToCoordinates(corners, { animated: !still,
          edgePadding: { top: 72 + (props.insets?.top ?? 0), right: 72 + (props.insets?.right ?? 0), bottom: 72 + (props.insets?.bottom ?? 0), left: 72 + (props.insets?.left ?? 0) } });
        overview.current = next;
      }
      return;
    }
    overview.current = null;
    view.current?.animateToRegion({ latitude: driver.latitude, longitude: driver.longitude,
      latitudeDelta: FOLLOW_DELTA, longitudeDelta: FOLLOW_DELTA }, still ? 0 : 800);
  }, [driver?.latitude, driver?.longitude, props.follow, props.focus, stop?.latitude, stop?.longitude, props.insets?.top, props.insets?.bottom, props.insets?.left, props.insets?.right, moved, failed, ready, layout, still]); // eslint-disable-line react-hooks/exhaustive-deps
  // Returning to the foreground after a tunnel outage retries a failed map once, like web's online recovery.
  useEffect(() => {
    if (!failed) return;
    const sub = AppState.addEventListener('change', state => { if (state === 'active') { setReady(false); setFailed(false); setMoved(false); setAttempt(n => n + 1); } });
    return () => sub.remove();
  }, [failed]);
  // A map that never becomes usable shows the diagram with a Retry, like web and Android (never a blank box).
  useEffect(() => {
    if (ready || failed) return;
    const timer = setTimeout(() => setFailed(true), mapReadyMs());
    return () => clearTimeout(timer);
  }, [ready, failed, attempt]);
  const retry = () => { setReady(false); setFailed(false); setMoved(false); setAttempt(n => n + 1); };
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
      setLayout(width > 0 && height > 0 ? [width, height].join('x') : '');
    }} ref={view} style={StyleSheet.absoluteFill} initialRegion={region} pitchEnabled={false} rotateEnabled={false}
    accessibilityLabel={aloud(`${c.routeOnMap}: ${fill(c.routeFromTo, { from: pickupTitle, to: dropoffTitle })}${driver ? ` · ${driverTitle ?? ''}` : ''}`)}
    onMapReady={() => setReady(true)} onTouchStart={() => setMoved(true)} onPanDrag={() => setMoved(true)}>
    {/* Lines follow roads only (OSRM geometry); never a straight pickup→dropoff line. */}
    {props.road && <Polyline coordinates={props.road.map(([longitude, latitude]) => ({ latitude, longitude }))} strokeColor={onMap.forest} strokeWidth={4} />}
    <Marker coordinate={pickup} title={pickupTitle} pinColor={onMap.olive} />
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
    <Ionicons name="locate" size={20} color={palette.blue} />
  </Pressable>}
  </View>;
}

// The driver marker glides to each fix over the gap between fixes, like web/Android: still moving when the next fix
// lands, no hop-and-wait. Driven from JS, not animateMarkerToCoordinate: on iOS that drops a request while one runs
// and truncates its duration to whole seconds. Own component so a frame re-renders the marker, not the map.
// Exported for the Google renderer (google-map.native.tsx): marker motion is provider-agnostic.
export function Car({ driver, title, approach, still, stale }: { driver: NonNullable<RouteMapProps['driver']>; title?: string; approach: RouteMapProps['approach']; still: boolean; stale: boolean }) {
  const [glide] = useState(() => glider({ latitude: driver.latitude, longitude: driver.longitude, rotation: driver.heading ?? 0 }));
  const [pose, setPose] = useState(() => glide.frame(0).now);
  const [lineAt, setLineAt] = useState(pose); // the approach line's first point: the marker, redrawn ~10x/s like web/Android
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
      if (done || t - drawn >= 100) { drawn = t; setLineAt(now); }
      if (!done) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [driver.latitude, driver.longitude, driver.heading, still]); // eslint-disable-line react-hooks/exhaustive-deps
  const line = useMemo(() => approach && !stale && [lineAt, ...approach.map(([longitude, latitude]) => ({ latitude, longitude }))], [approach, lineAt, stale]);
  return <>
    {line && <Polyline coordinates={line} strokeColor={onMap.blue} strokeWidth={5} />}
    {/* The halo belongs to the drawn car, not to the raw fix, and fades with it when the signal is lost. */}
    {!!driver.accuracy && <Circle center={lineAt} radius={driver.accuracy}
      fillColor={`${onMap.blue}${stale ? '0D' : '1F'}`} strokeColor={`${onMap.blue}${stale ? '26' : '4D'}`} strokeWidth={1} />}
    <Marker coordinate={pose} title={title} flat rotation={pose.rotation} anchor={{ x: 0.5, y: 0.5 }} opacity={stale ? 0.45 : 1}>
      <Ionicons name={heading != null ? 'navigate-circle' : 'ellipse'} size={34} color={onMap.blue} />
    </Marker>
  </>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  recenter: { position: 'absolute', width: 48, height: 48, borderRadius: 24, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  cover: { alignItems: 'center', justifyContent: 'center' },
  retry: { minWidth: 48, minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, backgroundColor: palette.card, borderRadius: 12 },
}));

export function PinMap(props: PinMapProps) {
  return <MapProviderBoundary platform="ios" pin={props} google={GooglePinMap} baseline={ApplePin} />;
}

function ApplePin({ center, onChange, onGesture, onFail, onReady, height = 320, insets }: PinMapProps) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c } = useCopy();
  const view = useRef<MapView>(null);
  const touching = useRef(false);
  const reported = useRef(center);
  const pendingCenter = useRef<PinMapProps['center'] | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const callbacks = useRef({ onFail, onReady });
  const gesture = () => { pendingCenter.current = null; onGesture?.(); };
  useEffect(() => { callbacks.current = { onFail, onReady }; });
  useEffect(() => {
    if (reported.current.latitude === center.latitude && reported.current.longitude === center.longitude) return;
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
  if (failed) return <View style={{ height, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.mapWash }}>
    <Pressable onPress={() => { setReady(false); setFailed(false); setAttempt(n => n + 1); }} accessibilityRole="button" accessibilityLabel={c.retry} style={styles.retry}>
      <Text maxFontSizeMultiplier={maxScale} style={{ fontFamily: face.medium, color: palette.ink }}>{c.retry}</Text>
    </Pressable>
  </View>;
  // The map's centre is the pin: its frame is centred on what the top bar and the panel leave visible.
  return <View style={{ height, width: '100%' }}><View style={pinFrame(insets)}>
    <MapView key={attempt} ref={view} style={StyleSheet.absoluteFill} initialRegion={{ ...center, latitudeDelta: 0.01, longitudeDelta: 0.01 }}
      accessibilityLabel={c.pinHint}
      pitchEnabled={false} rotateEnabled={false} // Apple does not report isGesture. A region change under a touch also catches a pinch.
      onTouchStart={() => { touching.current = true; }} onTouchEnd={() => { touching.current = false; }} onTouchCancel={() => { touching.current = false; }}
      onRegionChange={() => { if (touching.current) gesture(); }} onPanDrag={gesture} onMapReady={() => setReady(true)}
      onRegionChangeComplete={r => {
        const target = pendingCenter.current;
        if (target && Math.abs(target.latitude - r.latitude) + Math.abs(target.longitude - r.longitude) > 0.000001) return;
        pendingCenter.current = null; reported.current = { latitude: r.latitude, longitude: r.longitude }; onChange(reported.current);
      }} />
    <View pointerEvents="none" style={{ position: 'absolute', left: '50%', top: '50%', marginLeft: -22, marginTop: -42 }}>
      <Ionicons name="location-sharp" size={44} color={palette.forest} />
    </View>
  </View></View>;
}
