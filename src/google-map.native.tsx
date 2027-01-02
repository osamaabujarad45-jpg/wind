// Google native renderer (T10 Android, T11 iOS): reached only when a restricted key is baked into this
// binary (extra.googleMaps via app.config.js) and the user selected the Google mode. Same visual contract
// as the baseline renderers — pins, gliding driver, road/approach lines, no-entry markers, follow camera,
// diagram-with-Retry on failure — but readiness waits for loaded tiles, not map initialization.
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MapView, { Circle, Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import { fitBounds, fromLngLat, nativeFollowRegion, nativeRouteFrame, overviewFrame, pinFrame, routeFramePoints, routePadding, type OverviewFrame } from './map-math';
import { useReducedMotion } from './motion';
import RoutePreview, { type PinMapProps, type RouteMapProps } from './route-preview';
import { PIN_CENTER_TOLERANCE } from './map-bridge';
import { mapReadyMs } from './runtime-config';
import { Car } from './route-map.native';
import { fill, maxScale, useCopy } from './ui';
import { themedStyles, useTheme } from './theme-context';
import { face, mapColors, palettes } from './theme';
import { aloud } from './model';
// Google draws its map in the day style whatever the app theme, so what is drawn on the map keeps the Day colours.
const onMap = palettes.day;

export type { PinMapProps, RouteMapProps };
export const canPin = true;

export default function RouteMap(props: RouteMapProps) {
  const { palette, shadow } = useTheme();
  const styles = useStyles();
  const { pickup, dropoff, pickupTitle, dropoffTitle, driver, driverTitle, height = 220 } = props;
  const { c, rtl } = useCopy();
  const { bounds, region } = nativeRouteFrame(routeFramePoints(props));
  const view = useRef<MapView>(null);
  const [moved, setMoved] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // A terminal failure goes to the provider boundary, which owns fallback and retry for this attempt.
  const reportFailure = useRef(props.onFail);
  useEffect(() => { reportFailure.current = props.onFail; });
  useEffect(() => { if (failed) reportFailure.current?.(); }, [failed]);
  const [attempt, setAttempt] = useState(0);
  const still = useReducedMotion();
  const key = JSON.stringify([bounds, props.insets, props.padding]);
  const [layout, setLayout] = useState<{ width: number; height: number } | null>(null);
  const overview = useRef<OverviewFrame | null>(null);
  const stop = props.focus === 'pickup' ? pickup : props.focus === 'dropoff' ? dropoff : undefined;
  useEffect(() => {
    if (moved || driver || failed || !ready || !layout) return;
    const edgePadding = routePadding(layout, props.insets, props.padding);
    if (edgePadding) view.current?.fitToCoordinates(bounds.map(fromLngLat), { animated: !still, edgePadding });
  }, [key, moved, driver, failed, ready, layout, still]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!driver || moved || failed || !ready || !layout) { overview.current = null; return; }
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
  // Tiles loaded, not map initialized, are the readiness signal: Google can initialize and still never
  // draw a tile (missing/revoked key, quota). A map that never loads tiles shows the diagram with a Retry.
  useEffect(() => {
    if (ready || failed) return;
    const timer = setTimeout(() => setFailed(true), mapReadyMs() + 5_000);
    return () => clearTimeout(timer);
  }, [ready, failed, attempt]);
  // A provider failure unmounts the map: its overlays go with it, and no Google content lingers anywhere.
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
    }} ref={view} style={StyleSheet.absoluteFill} provider={PROVIDER_GOOGLE} initialRegion={region} pitchEnabled={false} rotateEnabled={false}
    accessibilityLabel={aloud(`${c.routeOnMap}: ${fill(c.routeFromTo, { from: pickupTitle, to: dropoffTitle })}${driver ? ` · ${driverTitle ?? ''}` : ''}`)}
    onMapLoaded={() => setReady(true)} onPanDrag={() => setMoved(true)}
    // A pinch the native recogniser claims before React sees the touch still reports a gesture-driven region change.
    onRegionChangeStart={(_, details) => { if (details?.isGesture) setMoved(true); }}>
    {/* Lines follow roads only (provider geometry); never a straight pickup→dropoff line. */}
    {props.road && <Polyline coordinates={props.road.map(([longitude, latitude]) => ({ latitude, longitude }))} strokeColor={onMap.forest} strokeWidth={4} />}
    <Marker coordinate={pickup} title={pickupTitle} pinColor={onMap.forest} />
    <Marker coordinate={dropoff} title={dropoffTitle} pinColor={onMap.forest} />
    {(props.closed ?? []).map(p => <Marker key={`${p.latitude},${p.longitude}`} coordinate={p} anchor={{ x: 0.5, y: 0.5 }}>
      <Ionicons name="remove-circle" size={24} color={onMap.error} />
    </Marker>)}
    {driver && <Car driver={driver} title={driverTitle} approach={props.approach} still={still} stale={!!props.stale} />}
  </MapView>
  {moved && <Pressable onPress={() => setMoved(false)}
    accessibilityRole="button" accessibilityLabel={c.recenter}
    style={[styles.recenter, { bottom: 34 + (props.insets?.bottom ?? 0) }, rtl ? { left: 10 + (props.insets?.left ?? 0) } : { right: 10 + (props.insets?.right ?? 0) }, shadow]}>
    <Ionicons name="locate" size={20} color={palette.forest} />
  </Pressable>}
  </View>;
}

/** Fixed centre pin over a draggable Google map; reports the centre when the map stops moving. */
export function PinMap({ center, onChange, onGesture, onMoving, onLoading, onFail, onReady, fill, user, height = 320, insets }: PinMapProps) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c } = useCopy();
  const view = useRef<MapView>(null);
  const reported = useRef(center);
  const frame = fill ? StyleSheet.absoluteFill : { height, width: '100%' as const };
  const pendingCenter = useRef<PinMapProps['center'] | null>(null);
  const gesture = () => { pendingCenter.current = null; onGesture?.(); onMoving?.(); };
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const callbacks = useRef({ onFail, onReady, onChange });
  useEffect(() => { callbacks.current = { onFail, onReady, onChange }; });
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
  // The sheet offers no pin to confirm until the tiles are actually drawn; a map that never loads says so.
  useEffect(() => {
    if (ready) { callbacks.current.onReady?.(); return; }
    const timer = setTimeout(() => { setFailed(true); callbacks.current.onFail?.(); }, mapReadyMs() + 5_000);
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
    <MapView key={attempt} ref={view} style={StyleSheet.absoluteFill} provider={PROVIDER_GOOGLE}
      accessibilityLabel={c.pinHint}
      initialRegion={{ ...center, latitudeDelta: 0.01, longitudeDelta: 0.01 }}
      pitchEnabled={false} rotateEnabled={false} onPanDrag={gesture} onMapLoaded={() => setReady(true)}
      // A pinch never reaches onPanDrag: any user-driven camera start takes over from a pending GPS move.
      onRegionChangeStart={(_, details) => { if (details?.isGesture) gesture(); }}
      onRegionChangeComplete={r => {
        const target = pendingCenter.current;
        if (target && Math.abs(target.latitude - r.latitude) + Math.abs(target.longitude - r.longitude) > PIN_CENTER_TOLERANCE) return;
        pendingCenter.current = null; reported.current = { latitude: r.latitude, longitude: r.longitude }; callbacks.current.onChange(reported.current);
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

const useStyles = themedStyles(palette => StyleSheet.create({
  recenter: { position: 'absolute', width: 48, height: 48, borderRadius: 24, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  user: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: onMap.onFill, backgroundColor: mapColors.user },
  cover: { alignItems: 'center', justifyContent: 'center' },
  retry: { minWidth: 48, minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, backgroundColor: palette.card, borderRadius: 12 },
}));
