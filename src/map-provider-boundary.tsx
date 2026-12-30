import { useEffect, useRef, type ComponentType } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { effectiveMapProvider } from './map-provider';
import { recordMapFailure, retryMapProviders } from './map-failures';
import { currentMapMode, useMapMode } from './map-mode';
import { useMapRecovery } from './map-recovery';
import RoutePreview, { type PinMapProps, type RouteMapProps } from './route-preview';
import { maxScale, useCopy } from './ui';
import { themedStyles, useTheme } from './theme-context';
import { face } from './theme';
import { aloud } from './model';

/** Which renderer a map on this platform draws with now ('google', 'maplibre', 'apple', or null once every attempt failed). */
export function useMapRenderer(platform: string, forceBaseline?: boolean) {
  const [mode] = useMapMode();
  return effectiveMapProvider(platform, Constants.expoConfig?.extra?.googleMaps, mode, forceBaseline).renderer;
}

/** One owner for provider attempts: each attempt mounts the Google or the platform's baseline map fresh, and
 * renderers never retry or revive a failed policy attempt. Pass route or pin; google/baseline draw that kind. */
export function MapProviderBoundary({ platform, route, pin, google: Google, baseline: Baseline }: {
  platform: string; route?: RouteMapProps; pin?: PinMapProps;
  google: ComponentType<RouteMapProps> | ComponentType<PinMapProps>; baseline: ComponentType<RouteMapProps> | ComponentType<PinMapProps>;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const [mode] = useMapMode();
  const baked = Constants.expoConfig?.extra?.googleMaps;
  const forceBaseline = route?.forceBaseline ?? pin?.forceBaseline;
  const choice = effectiveMapProvider(platform, baked, mode, forceBaseline);
  const attemptKey = `${choice.key}:${choice.generation}:${choice.renderer}`;
  const mounted = useRef(true); // child effects run before this component's own, so start mounted
  const callbacks = useRef(pin);
  useEffect(() => { callbacks.current = pin; });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Every attempt starts unready (loading is not a failure: no error text); only an exhausted policy fails the pin.
  useEffect(() => {
    if (choice.renderer) callbacks.current?.onLoading?.();
    else callbacks.current?.onFail?.();
  }, [attemptKey, choice.renderer]);
  // Called from renderer events only, never during render: reads the live mode so a retired attempt cannot match.
  const current = () => {
    const next = effectiveMapProvider(platform, baked, currentMapMode(), forceBaseline);
    return mounted.current && next.key === choice.key && next.generation === choice.generation && next.renderer === choice.renderer;
  };
  // The recorded failure re-renders into the next attempt; the effect above fails the pin only once none is left.
  const fail = () => { if (current() && choice.renderer) recordMapFailure(choice.key, choice.renderer, choice.generation); };
  useMapRecovery(!choice.renderer, () => retryMapProviders(choice.key));
  const { c } = useCopy();
  if (choice.renderer) {
    const Map = (choice.renderer === 'google' ? Google : Baseline) as ComponentType<RouteMapProps & PinMapProps>;
    // The baseline page takes new stops in place (a destination edit never reboots MapLibre). The Google web renderer
    // places its stop markers once per map, so it alone starts again for new stops.
    const stops = route && choice.renderer === 'google' ? `${route.pickup.latitude},${route.pickup.longitude},${route.dropoff.latitude},${route.dropoff.longitude}:` : '';
    if (route) return <Map key={`${stops}${attemptKey}`} {...route as RouteMapProps & PinMapProps} onFail={fail} />;
    if (pin) return <Map key={attemptKey} {...pin as RouteMapProps & PinMapProps} onFail={fail}
      onReady={() => { if (current()) callbacks.current?.onReady?.(); }}
      onGesture={() => { if (current()) callbacks.current?.onGesture?.(); }}
      onMoving={() => { if (current()) callbacks.current?.onMoving?.(); }}
      onChange={point => { if (current()) callbacks.current?.onChange(point); }} />;
  }
  const props = route ?? pin;
  const { top = 0, bottom = 0, left = 0, right = 0 } = props?.insets ?? {};
  const column = !!route && !!route.fill; // the full-screen route fallback carries Retry in its own column
  return <View style={[props?.fill ? StyleSheet.absoluteFill : { height: props?.height ?? 220, width: '100%' }, { backgroundColor: palette.mapWash }]}>
    {route && <RoutePreview {...route} insets={route.fallbackInsets ?? route.insets} onRetry={column ? () => retryMapProviders(choice.key) : undefined} />}
    {/* Keep the scroll viewport itself clear of the header and sheet, even after rotation. */}
    {!column && <ScrollView style={{ position: 'absolute', top, bottom, left, right }} contentContainerStyle={styles.slot}>
      <View style={styles.failure}>
        {/* PinSheet already announces the failure with its own recovery instructions. */}
        {!pin?.onFail && !!c.mapLoadFailed && <Text accessible accessibilityRole="alert" accessibilityLiveRegion="polite" accessibilityLabel={aloud(c.mapLoadFailed)}
          maxFontSizeMultiplier={maxScale} style={styles.failText}>
          {c.mapLoadFailed}
        </Text>}
        <Pressable accessibilityRole="button" accessibilityLabel={aloud(c.retry)} onPress={() => retryMapProviders(choice.key)}
          style={styles.retry}>
          <Text maxFontSizeMultiplier={maxScale} style={{ fontFamily: face.medium, color: palette.ink }}>{c.retry}</Text>
        </Pressable>
      </View>
    </ScrollView>}
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  slot: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  failure: { maxWidth: '100%', flexShrink: 0, alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: palette.card, borderRadius: 12 },
  retry: { minHeight: 48, minWidth: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  failText: { fontFamily: face.regular, fontSize: 13, lineHeight: 23, color: palette.secondary, textAlign: 'center' },
}));
