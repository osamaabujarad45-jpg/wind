// public/map.html in a WebView, served by the Wind API (SPEC-android-map.md): the baseline APK has no Google Maps key.
import { useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { API_URL } from './api';
import { useMapBridge, type MapEvents } from './map-bridge';
import { mapReadyMs } from './runtime-config';
import { palettes } from './theme';

const PAGE = `${API_URL}/map/v1/map.html`;
const MAP_ORIGIN = (() => { try { return new URL(PAGE).origin; } catch { return API_URL; } })();
const ATTRIBUTION_HOSTS = new Set(['openstreetmap.org', 'www.openstreetmap.org', 'openfreemap.org', 'www.openfreemap.org', 'maplibre.org', 'www.maplibre.org']);
const isAttributionUrl = (raw: string) => {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && ATTRIBUTION_HOSTS.has(u.hostname.toLowerCase());
  } catch { return false; }
};
// The brand colours map.html draws its Day markers with; it draws Night from config.theme itself.
const day = palettes.day, colors = { forest: day.forest, olive: day.olive, clay: day.clay, blue: day.blue };
export const MAP_GROUND = '#F1EADD'; // equal to map.html's Day land (tests/map-ground-parity.test.mjs)
/** The Night map's land (public/map.html), shown before its tiles draw so a Night screen never flashes light. */
export const MAP_GROUND_NIGHT = '#15120E';
export type MapPageProps = MapEvents & { config: { mode?: string } & Record<string, unknown>; height?: number; fill?: boolean; update?: object };

/** Calls onFail if the page fails or never says it is ready (offline, blocked, server without the page). */
export function MapPage({ config, height, fill, update, onCenter, onZoom, onGesture, onMoving, onFail, onReady, onPoi, onCredits, onAerialFallback }: MapPageProps) {
  const view = useRef<WebView>(null);
  // The fragment stays on the device (never sent in the request); the page reads it once.
  const [uri] = useState(() => `${PAGE}#${encodeURIComponent(JSON.stringify({ ...config, colors, readyMs: mapReadyMs() }))}`);
  const { receive, fail } = useMapBridge(update, json => view.current?.injectJavaScript(`window.wind&&window.wind(${json});true;`), { onCenter, onZoom, onGesture, onMoving, onFail, onReady, onPoi, onCredits, onAerialFallback });
  // Not an accessible group: that would hide the page's own Recenter button. The page labels its map itself.
  // The map owns the gesture stream. WebView nested scrolling competes with the sheet and slows pans/pinches.
  return <View style={fill ? StyleSheet.absoluteFill : { height, width: '100%' }}>
    <WebView ref={view} source={{ uri }} style={{ flex: 1, backgroundColor: config.theme === 'night' ? MAP_GROUND_NIGHT : MAP_GROUND }}
      originWhitelist={[MAP_ORIGIN]} textZoom={100}
      allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
      mixedContentMode="never" geolocationEnabled={false} javaScriptCanOpenWindowsAutomatically={false}
      scrollEnabled={false} bounces={false} nestedScrollEnabled={false} setSupportMultipleWindows={false} overScrollMode="never" androidLayerType="hardware"
      // Only our map page loads here; verified map attribution links open in the browser.
      onShouldStartLoadWithRequest={r => {
        if (r.url.split('#')[0] === PAGE) return true;
        if (isAttributionUrl(r.url)) void Linking.openURL(r.url);
        return false;
      }}
      // Android kills a background WebView's renderer to free memory; the view then stays blank.
      onError={fail} onHttpError={fail} onRenderProcessGone={fail}
      onMessage={e => receive(e.nativeEvent.data)} />
  </View>;
}
