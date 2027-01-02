// The app's side of public/map.html, shared by the Android/iOS WebView and the web iframe (src/map-page*.tsx).
import { useEffect, useRef, useState } from 'react';
import type { Point } from './model';
import { mapReadyMs } from './runtime-config';
import { clientDiagnostics } from './client-diagnostics.ts';

// Native camera callbacks can round the requested point by a few metres.
export const PIN_CENTER_TOLERANCE = 0.00005;

/** A mapped place the user tapped in browse mode (P-Place); the map does not move. */
export type MapPlaceTap = Point & { name: string; class: string };
export type MapMessage = { type: 'ready' | 'failed' | 'drawing' | 'gesture' | 'moving' | 'aerial-fallback' } | { type: 'center'; latitude: number; longitude: number } | { type: 'zoom'; zoom: number }
  | { type: 'credits'; open: boolean }
  | ({ type: 'poi' } & MapPlaceTap);
export type MapEvents = {
  onCenter?: (point: Point) => void; onZoom?: (zoom: number) => void; onGesture?: () => void; onMoving?: () => void; onFail: () => void; onReady?: () => void;
  onCredits?: (open: boolean) => void;
  onAerialFallback?: () => void;
  onPoi?: (place: MapPlaceTap) => void;
};

/** The top-level fields of `next` whose JSON differs from what already crossed (all of them the first time). Large
 * unchanged fields — an OSRM road of hundreds of points — are not serialised into the page again on every render. */
export function changedFields(next: Record<string, unknown>, crossed: Record<string, string> | null) {
  const changed: Record<string, unknown> = {}, seen: Record<string, string> = { ...crossed };
  for (const [key, value] of Object.entries(next)) {
    const json = JSON.stringify(value);
    if (!crossed || crossed[key] !== json) changed[key] = value;
    seen[key] = json;
  }
  return { changed, seen };
}

const payloadEncoder = typeof TextEncoder === 'function' ? new TextEncoder() : { encode: String };

/** Sends `update` across the bridge when it changes and reads what the page says. A user's own map movement is never
 * echoed back as a camera command, and the page's old viewport is ignored while a fresh centre is crossing the bridge. */
export function useMapBridge(update: object | undefined, inject: (json: string) => void, events: MapEvents) {
  const reported = useRef<Point | null>(null);
  const reportedZoom = useRef<number | null>(null);
  const expectedCenter = useRef<Point | null>(null);
  const armed = useRef(''), sent = useRef(''); // the last centre that set the guard / the last update that crossed
  const cameraSent = useRef<{ center: Point; zoom?: number } | null>(null);
  const modeSent = useRef<string | undefined>(undefined);
  const sceneSent = useRef<unknown>(undefined); // a shared map host hands the page to another screen: its camera is sent again
  const crossed = useRef<Record<string, string> | null>(null); // each field as the page last received it; null until the first full snapshot
  const [state, setState] = useState<'loading' | 'drawing' | 'ready'>('loading');
  const [boot, setBoot] = useState(0); // a page that draws again after a reload is a new page: it gets the full snapshot
  const failed = useRef(events.onFail);
  const terminal = useRef(false);
  const bootStartedAt = useRef(0);
  const diagnosticOutcome = useRef<'ready' | 'failed' | null>(null);
  useEffect(() => { failed.current = events.onFail; });
  useEffect(() => { terminal.current = false; if (!bootStartedAt.current) bootStartedAt.current = Date.now(); return () => { terminal.current = true; }; }, []);
  const diagnosticDuration = () => bootStartedAt.current ? Math.max(0, Math.min(120_000, Date.now() - bootStartedAt.current)) : 0;
  const recordDiagnostic = (category: 'map_ready' | 'map_failed', outcome: 'ok' | 'error') => {
    if (diagnosticOutcome.current) return;
    diagnosticOutcome.current = category === 'map_ready' ? 'ready' : 'failed';
    try { clientDiagnostics.record(category, { durationMs: diagnosticDuration(), provider: 'maplibre', outcome }); } catch { /* diagnostics never affect map rendering */ }
  };
  const fail = () => { if (!terminal.current) { terminal.current = true; recordDiagnostic('map_failed', 'error'); failed.current(); } };
  const send = useRef(inject);
  useEffect(() => { send.current = inject; });
  useEffect(() => {
    // Parsing the style alone does not prove that map tiles can be drawn.
    if (state === 'ready') return;
    const timer = setTimeout(() => {
      if (!terminal.current) {
        terminal.current = true;
        if (!diagnosticOutcome.current) {
          diagnosticOutcome.current = 'failed';
          try {
            const durationMs = bootStartedAt.current ? Math.max(0, Math.min(120_000, Date.now() - bootStartedAt.current)) : 0;
            clientDiagnostics.record('map_failed', { durationMs, provider: 'maplibre', outcome: 'error' });
          } catch { /* diagnostics never affect map rendering */ }
        }
        failed.current();
      }
    }, mapReadyMs() + 5_000); // after the page's own deadline
    return () => clearTimeout(timer);
  }, [state]);
  const fieldCache = useRef<Record<string, { value: unknown; json: string }>>({});
  useEffect(() => {
    // The page can take updates as soon as its style is parsed; the tiles may still be loading.
    if (!update) return;
    const parsed = update as { center?: Point; zoom?: number; mode?: string; scene?: unknown } & Record<string, unknown>;
    const entries = Object.entries(parsed);
    let fingerprint = '';
    const cachedJson: Record<string, string> = {};
    for (let i = 0; i < entries.length; i++) {
      const [key, value] = entries[i]!;
      const cached = fieldCache.current[key];
      const serialized = cached && Object.is(cached.value, value) ? cached.json : JSON.stringify(value);
      if (serialized !== undefined) {
        if (!cached || !Object.is(cached.value, value)) fieldCache.current[key] = { value, json: serialized };
        cachedJson[key] = serialized;
        fingerprint += `${key}:${serialized}\0`;
      }
    }
    if (!fingerprint) return;
    const { center, ...rest } = parsed;
    // Only a new centre re-arms the guard: another field changing, or drawing→ready, must not undo a gesture that already took over.
    const centerKey = center ? (cachedJson.center ?? JSON.stringify(center)) : '';
    if (center && armed.current !== centerKey) {
      armed.current = centerKey;
      expectedCenter.current = center; // the centre the bridge must report; a gesture invalidates it
    }
    if (state === 'loading' || sent.current === fingerprint) return;
    sent.current = fingerprint;
    // A gesture report is already on screen, and a centre already sent must not pull the camera back when another field
    // changes: only a centre that is new, and not the one the map just reported, crosses as a camera command. Entering a
    // mode always carries it: the page goes back to the last centre it was told, which may be older than the camera.
    const entered = rest.mode !== modeSent.current || rest.scene !== sceneSent.current;
    modeSent.current = rest.mode; sceneSent.current = rest.scene;
    // Keep the centre in the message when only the zoom changed. Dropping it makes
    // the page update its state without calling centerPin, so the +/- controls appear dead.
    const previous = cameraSent.current;
    const sameZoom = previous?.zoom === parsed.zoom || (Number.isFinite(parsed.zoom) && reportedZoom.current !== null && Math.abs(reportedZoom.current - parsed.zoom!) < 0.01);
    const sameCenter = previous && center && previous.center.latitude === center.latitude && previous.center.longitude === center.longitude;
    const reportedCenter = center && reported.current && reported.current.latitude === center.latitude && reported.current.longitude === center.longitude;
    const sameCamera = center && sameZoom && (sameCenter || reportedCenter);
    const echo = !center || (!entered && sameCamera);
    if (center) cameraSent.current = { center, zoom: parsed.zoom };
    // Only fields that changed cross again; the page's first message (a fresh boot or reload) gets the whole snapshot.
    const prevCrossed = crossed.current;
    const changed: Record<string, unknown> = {}, seen: Record<string, string> = { ...prevCrossed };
    for (const [key, value] of Object.entries(rest)) {
      const serialized = cachedJson[key] ?? JSON.stringify(value);
      if (!prevCrossed || prevCrossed[key] !== serialized) changed[key] = value;
      seen[key] = serialized;
    }
    crossed.current = seen;
    // Entering a mode resets the page's map label: it is sent with the mode even when its words did not change.
    if (('mode' in changed || 'scene' in changed) && 'label' in rest) changed.label = rest.label;
    // A camera command carries its zoom, so the page centres and zooms in one move.
    const message = echo ? changed : { ...changed, center, ...(Number.isFinite(parsed.zoom) && { zoom: parsed.zoom }) };
    if (!Object.keys(message).length) return;
    const payload = JSON.stringify(message); try { clientDiagnostics.incrementCounter('map_bridge_bytes_total', payloadEncoder.encode(payload).length); clientDiagnostics.incrementCounter('map_bridge_messages_total'); } catch {} send.current(payload);
  }, [state, update, boot]);
  const receive = (data: unknown) => {
    if (terminal.current || typeof data !== 'string') return;
    let m: MapMessage;
    try {
      const parsed: unknown = JSON.parse(data);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      m = parsed as MapMessage;
    } catch { return; }
    if (m.type === 'ready') { recordDiagnostic('map_ready', 'ok'); setState('ready'); events.onReady?.(); }
    else if (m.type === 'failed') fail();
    // The style is parsed and the map is drawing: the tiles may still be coming, but the map works.
    else if (m.type === 'drawing') {
      if (crossed.current || diagnosticOutcome.current) {
        bootStartedAt.current = Date.now();
        diagnosticOutcome.current = null;
      } else if (!bootStartedAt.current) {
        bootStartedAt.current = Date.now();
      }
      // A reloaded page re-arms the centre guard too: its old viewport must not be reported over the centre it is sent.
      if (crossed.current) { crossed.current = null; sent.current = ''; armed.current = ''; modeSent.current = undefined; sceneSent.current = undefined; cameraSent.current = null; setBoot(n => n + 1); }
      setState('drawing');
    }
    else if (m.type === 'credits' && typeof m.open === 'boolean') events.onCredits?.(m.open);
    else if (m.type === 'aerial-fallback') events.onAerialFallback?.();
    else if (m.type === 'gesture') { expectedCenter.current = null; events.onGesture?.(); }
    else if (m.type === 'moving') { expectedCenter.current = null; events.onMoving?.(); }
    else if (m.type === 'zoom' && Number.isFinite(m.zoom)) { reportedZoom.current = m.zoom; events.onZoom?.(m.zoom); }
    else if (m.type === 'poi' && typeof m.name === 'string' && m.name.trim() && Number.isFinite(m.latitude) && Math.abs(m.latitude) <= 90 && Number.isFinite(m.longitude) && Math.abs(m.longitude) <= 180)
      events.onPoi?.({ name: m.name.trim().slice(0, 120), latitude: m.latitude, longitude: m.longitude, class: typeof m.class === 'string' ? m.class.slice(0, 40) : '' });
    else if (m.type === 'center' && Number.isFinite(m.latitude) && Math.abs(m.latitude) <= 90 && Number.isFinite(m.longitude) && Math.abs(m.longitude) <= 180) {
      const expected = expectedCenter.current;
      // Ignore the old viewport while a fresh fix is still crossing the bridge.
      if (expected && Math.abs(expected.latitude - m.latitude) + Math.abs(expected.longitude - m.longitude) > 0.000001) return;
      expectedCenter.current = null; // once the target centre arrives, non-gesture moves (e.g. keyboard arrow pan) can settle
      reported.current = { latitude: m.latitude, longitude: m.longitude };
      events.onCenter?.(reported.current);
    }
  };
  return { state, receive, fail };
}
