// public/map.html in a same-origin iframe: the web app draws exactly the page the Android app does.
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { API_URL } from './api';
import { useMapBridge, type MapEvents } from './map-bridge';
import { mapReadyMs } from './runtime-config';
import { palettes } from './theme';

// The brand colours map.html draws its Day markers with; it draws Night from config.theme itself.
const day = palettes.day, colors = { forest: day.forest, olive: day.olive, clay: day.clay, blue: day.blue };
export const MAP_GROUND = '#F1EADD'; // equal to map.html's Day land (tests/map-ground-parity.test.mjs)
/** The Night map's land (public/map.html), shown before its tiles draw so a Night screen never flashes light. */
export const MAP_GROUND_NIGHT = '#15120E';
export type MapPageProps = MapEvents & { config: { mode?: string } & Record<string, unknown>; height?: number; fill?: boolean; update?: object };

/** Use the cached /map/v1/map.html route when served by the Wind API origin, and /map.html on standalone static/dev origins. */
export function webMapPath(apiUrl = API_URL, pageOrigin = typeof window !== 'undefined' ? window.location?.origin : undefined): string {
  if (!apiUrl || !pageOrigin) return '/map/v1/map.html';
  try {
    return new URL(apiUrl, pageOrigin).origin === pageOrigin ? '/map/v1/map.html' : '/map.html';
  } catch {
    return '/map.html';
  }
}

export function MapPage({ config, height, fill, update, onCenter, onZoom, onGesture, onMoving, onFail, onReady, onPoi, onCredits, onAerialFallback }: MapPageProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [src] = useState(() => `${webMapPath()}#${encodeURIComponent(JSON.stringify({ ...config, colors, readyMs: mapReadyMs() }))}`);
  const { receive, fail } = useMapBridge(update, json => {
    (frame.current?.contentWindow as (Window & { wind?: (update: unknown) => void }) | null)?.wind?.(JSON.parse(json));
  }, { onCenter, onZoom, onGesture, onMoving, onFail, onReady, onPoi, onCredits, onAerialFallback });
  const handle = useRef(receive);
  useEffect(() => { handle.current = receive; });
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.source === frame.current?.contentWindow) handle.current(event.data);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, []);
  return <View style={fill ? StyleSheet.absoluteFill : { height, width: '100%' }}>
    <iframe ref={frame} data-wind-map="" src={src} sandbox="allow-scripts allow-same-origin" title={String(config.accessibleTitle ?? 'map')} onError={fail} style={{ border: 0, width: '100%', height: '100%', display: 'block', background: config.theme === 'night' ? MAP_GROUND_NIGHT : MAP_GROUND }} />
  </View>;
}
