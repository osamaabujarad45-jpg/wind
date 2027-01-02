// FLOWS D7 / MAP.md §5 "One map host": one MapLibre page lives under the customer stack, so Home, Book and a live order hand
// the same page from screen to screen instead of each booting its own WebView (the 1.5–3 s grey flash, MAP.md M6).
// A screen opts in with <SceneMap shared fill …>; SceneMap then claims this host with its props and renders nothing, and
// the screen's own ground is transparent so the page shows through. Every other screen is opaque and covers the host.
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { registerMapHost, unregisterMapHost, type MapHost } from './map-host-state';
import { SceneMapView, type SceneMapProps } from './scene-map';
import { useTheme } from './theme-context';

/** Android and web keep one shared page under Home, Book and live Order. Metro replaces the navigation layers so pointerEvents
 * can pass empty map space through. iOS remains per-screen until its touch pass. */
export const HOST_PLATFORMS: readonly string[] = ['android', 'web'];
export const mapHostSupported = () => HOST_PLATFORMS.includes(Platform.OS);
type DiagnosticHost = { __windClientDiagnostics?: { incrementCounter: (name: 'map_host_boot_total' | 'map_host_reuse_total') => void } };
function recordHostMetric(previous: Claim | null, id: number) {
  if (previous && previous.id === id) return;
  const counter = previous ? 'map_host_reuse_total' : 'map_host_boot_total';
  try { (globalThis as DiagnosticHost).__windClientDiagnostics?.incrementCounter(counter); } catch {}
}
/** A screen hands the page over in the same navigation; the page waits this long for the next claim before hiding. */
export const HANDOVER_MS = 600;
/** Unclaimed this long (the customer is in Orders, Account, Shop…), the page is freed; the next map screen boots one. */
export const IDLE_MS = 120_000;

type Claim = { id: number; props: SceneMapProps };

/** The host's bookkeeping, kept outside React's render: every mounted claimant (newest last), the one on the page, its state. */
function hostStore(setClaim: (claim: Claim | null) => void, setShown: (shown: boolean) => void, setActive: (active: boolean) => void) {
  const alive = new Map<number, SceneMapProps>();
  const top = () => Math.max(-1, ...alive.keys());
  const store = {
    latest: null as Claim | null,
    status: 'loading' as 'loading' | 'ready' | 'failed',
    hide: undefined as ReturnType<typeof setTimeout> | undefined,
    free: undefined as ReturnType<typeof setTimeout> | undefined,
    host: undefined as unknown as MapHost,
    stop() { clearTimeout(store.hide); clearTimeout(store.free); },
    /** The screen on the page while it still holds its claim: a released (blurred, unmounted) screen never hears the page again. */
    live() { return store.latest && alive.has(store.latest.id) ? store.latest : null; },
    /** Frees the page now: the next map screen boots a fresh one, and never hears this page's ready or failure. */
    reset() { store.stop(); store.latest = null; store.status = 'loading'; setClaim(null); setShown(false); },
  };
  const show = (claim: Claim) => { store.latest = claim; setClaim(claim); };
  // The stack's top screen owns the page. An older screen still mounted under it (Book under Order) keeps its props here,
  // takes the page back when the top one leaves, and never steals it meanwhile.
  store.host = {
    claim(id, props) {
      alive.set(id, props); setActive(true);
      if (id !== top()) return;
      recordHostMetric(store.latest, id);
      store.stop();
      show({ id, props }); setShown(true);
    },
    release(id) {
      alive.delete(id); setActive(alive.size > 0);
      if (store.latest?.id !== id) return; // not the screen on top: nothing on the page changes
      const next = top();
      if (next >= 0) { show({ id: next, props: alive.get(next)! }); return; }
      if (store.status === 'failed') { store.reset(); return; } // a failed page is never parked
      clearTimeout(store.hide);
      store.hide = setTimeout(() => {
        setShown(false);
        store.free = setTimeout(store.reset, IDLE_MS);
      }, HANDOVER_MS);
    },
  };
  return store;
}

type HostStore = ReturnType<typeof hostStore>;

function withLive(store: HostStore, callback: (props: SceneMapProps) => void) {
  const on = store.live();
  if (on) callback(on.props);
}

function withTouched(store: HostStore, callback: (props: SceneMapProps) => void) {
  const on = store.live();
  if (!on) return;
  if (on.props.inert) return;
  callback(on.props);
}

function handleHostFail(store: HostStore) {
  store.status = 'failed';
  const on = store.live();
  if (on) on.props.onFail?.();
  else store.reset();
}

function createLifecycleCallbacks(store: HostStore) {
  return {
    onLoading: () => { store.status = 'loading'; withLive(store, props => props.onLoading?.()); },
    onReady: () => { store.status = 'ready'; withLive(store, props => props.onReady?.()); },
    onFail: () => handleHostFail(store),
    onCredits: (open: boolean) => withLive(store, props => props.onCredits?.(open)),
    onAerialFallback: () => withLive(store, props => props.onAerialFallback?.()),
  };
}

function createTouchCallbacks(store: HostStore) {
  return {
    onCenter: (point: Parameters<NonNullable<SceneMapProps['onCenter']>>[0]) => withTouched(store, props => props.onCenter?.(point)),
    onZoom: (zoom: number) => withTouched(store, props => props.onZoom?.(zoom)),
    onGesture: () => withTouched(store, props => props.onGesture?.()),
    onMoving: () => withTouched(store, props => props.onMoving?.()),
    onPoi: (place: Parameters<NonNullable<SceneMapProps['onPoi']>>[0]) => withTouched(store, props => props.onPoi?.(place)),
  };
}

function createHostForwarder(store: HostStore) {
  return { ...createLifecycleCallbacks(store), ...createTouchCallbacks(store) };
}

function notifyClaimStatus(store: HostStore, id: number | undefined) {
  const current = store.live();
  if (!current || current.id !== id) return;
  if (store.status === 'ready') current.props.onReady?.();
  else if (store.status === 'failed') current.props.onFail?.();
}

function resolveHostInsets(claim: Claim | null, hostHeight: number) {
  const insets = claim?.props.insets;
  const sceneHeight = claim?.props.sceneHeight;
  const tabInset = sceneHeight ? Math.max(0, hostHeight - sceneHeight) : 0;
  return insets && tabInset ? { ...insets, bottom: (insets.bottom ?? 0) + tabInset } : insets;
}

function isHostLive(shown: boolean, active: boolean, claim: Claim | null) {
  return shown && active && !!claim && !claim.props.inert;
}

function renderHostedLayer({ claim, shown, live, mapInsets, forward }: {
  claim: Claim;
  shown: boolean;
  live: boolean;
  mapInsets: SceneMapProps['insets'];
  forward: ReturnType<typeof createHostForwarder>;
}) {
  return <View style={[StyleSheet.absoluteFill, !shown && styles.parked]} pointerEvents={live ? 'box-none' : 'none'}
    accessibilityElementsHidden={!live} importantForAccessibility={live ? 'auto' : 'no-hide-descendants'} aria-hidden={!live}>
    <SceneMapView {...claim.props} insets={mapInsets} fill scene={claim.id} {...forward} />
  </View>;
}

export function MapHostProvider({ children, enabled = mapHostSupported() }: { children: ReactNode; enabled?: boolean }) {
  const { palette } = useTheme();
  const [claim, setClaim] = useState<Claim | null>(null);
  const [shown, setShown] = useState(false);
  const [hostHeight, setHostHeight] = useState(0);
  const [active, setActive] = useState(false); // some screen holds a claim now (not parked, not mid-handover)
  const [store] = useState(() => hostStore(setClaim, setShown, setActive));
  // The page's callbacks reach the screen on top now, and only while it holds its claim. What a finger does on the page
  // reaches it only while the map is live for it (not behind a full-screen panel).
  const [forward] = useState(() => createHostForwarder(store));
  // Registered while rendering, before the screens below run their effects (children's effects run first).
  if (enabled) registerMapHost(store.host);
  else unregisterMapHost(store.host);
  useEffect(() => () => { unregisterMapHost(store.host); store.stop(); }, [store]);
  // A screen that takes a page which is already drawn is told so at once: its pin and buttons wait on onReady.
  const id = claim?.id;
  useEffect(() => { notifyClaimStatus(store, id); }, [id, store]);
  // Seen is not live: during a handover, parked, or behind a full-screen panel (inert) the page takes no touch and no
  // screen reader focus, so nothing bleeds through to a screen that no longer owns it.
  const live = isHostLive(shown, active, claim);
  // The ground under transparent map screens: with no map claimed (or a screen narrower than the window) they read as before.
  // Android window dimensions can exclude system bars that the edge-to-edge
  // host fills. Compare layout measurements taken in the same coordinate system.
  const mapInsets = resolveHostInsets(claim, hostHeight);
  const handleLayout = enabled ? (e: { nativeEvent: { layout: { height: number } } }) => {
    const h = e.nativeEvent.layout.height;
    setHostHeight(prev => prev === h ? prev : h);
  } : undefined;
  return <View onLayout={handleLayout} style={[styles.root, enabled && { backgroundColor: palette.paper }]}>
    {enabled && claim && renderHostedLayer({ claim, shown, live, mapInsets, forward })}
    {children}
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scene: { backgroundColor: 'transparent', pointerEvents: 'box-none' },
  parked: { opacity: 0 }, // alive (no reboot when the customer comes back), but neither seen nor touched
});

// RNW compiles box-none into rules for both the scene and its children only via StyleSheet.create.
export const mapSceneStyle = styles.scene;
