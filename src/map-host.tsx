// FLOWS D7 / MAP.md §5 "One map host": one MapLibre page lives under the customer stack, so Home, Book and a live order hand
// the same page from screen to screen instead of each booting its own WebView (the 1.5–3 s grey flash, MAP.md M6).
// A screen opts in with <SceneMap shared fill …>; SceneMap then claims this host with its props and renders nothing, and
// the screen's own ground is transparent so the page shows through. Every other screen is opaque and covers the host.
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { registerMapHost, type MapHost } from './map-host-state';
import { SceneMapView, type SceneMapProps } from './scene-map';
import { useTheme } from './theme-context';

/** Android and web keep one shared page under Home, Book and live Order. Metro replaces the navigation layers so pointerEvents
 * can pass empty map space through. iOS remains per-screen until its touch pass. */
export const HOST_PLATFORMS: readonly string[] = ['android', 'web'];
export const mapHostSupported = () => HOST_PLATFORMS.includes(Platform.OS);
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
      if (!store.latest || store.latest.id !== id) {
        try { (globalThis as { __windClientDiagnostics?: { incrementCounter: (name: string) => void } }).__windClientDiagnostics?.incrementCounter(store.latest ? 'map_host_reuse_total' : 'map_host_boot_total'); } catch {}
      }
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

export function MapHostProvider({ children, enabled = mapHostSupported() }: { children: ReactNode; enabled?: boolean }) {
  const { palette } = useTheme();
  const [claim, setClaim] = useState<Claim | null>(null);
  const [shown, setShown] = useState(false);
  const [hostHeight, setHostHeight] = useState(0);
  const [active, setActive] = useState(false); // some screen holds a claim now (not parked, not mid-handover)
  const [store] = useState(() => hostStore(setClaim, setShown, setActive));
  // The page's callbacks reach the screen on top now, and only while it holds its claim. What a finger does on the page
  // reaches it only while the map is live for it (not behind a full-screen panel).
  const [forward] = useState(() => {
    const live = () => store.live();
    const touched = () => { const on = store.live(); return on && !on.props.inert ? on : null; };
    return {
      onLoading: () => { store.status = 'loading'; live()?.props.onLoading?.(); },
      onReady: () => { store.status = 'ready'; live()?.props.onReady?.(); },
      onFail: () => { store.status = 'failed'; const on = live(); if (on) on.props.onFail?.(); else store.reset(); },
      onCenter: (point: Parameters<NonNullable<SceneMapProps['onCenter']>>[0]) => touched()?.props.onCenter?.(point),
      onCredits: (open: boolean) => live()?.props.onCredits?.(open),
      onAerialFallback: () => live()?.props.onAerialFallback?.(),
      onZoom: (zoom: number) => touched()?.props.onZoom?.(zoom),
      onGesture: () => touched()?.props.onGesture?.(),
      onMoving: () => touched()?.props.onMoving?.(),
      onPoi: (place: Parameters<NonNullable<SceneMapProps['onPoi']>>[0]) => touched()?.props.onPoi?.(place),
    };
  });
  // Registered while rendering, before the screens below run their effects (children's effects run first).
  registerMapHost(enabled ? store.host : null);
  useEffect(() => () => { registerMapHost(null); store.stop(); }, [store]);
  // A screen that takes a page which is already drawn is told so at once: its pin and buttons wait on onReady.
  const id = claim?.id;
  useEffect(() => {
    const current = store.live();
    if (!current || current.id !== id) return;
    if (store.status === 'ready') current.props.onReady?.();
    else if (store.status === 'failed') current.props.onFail?.();
  }, [id, store]);
  // Seen is not live: during a handover, parked, or behind a full-screen panel (inert) the page takes no touch and no
  // screen reader focus, so nothing bleeds through to a screen that no longer owns it.
  const live = shown && active && !!claim && !claim.props.inert;
  // The ground under transparent map screens: with no map claimed (or a screen narrower than the window) they read as before.
  // Android window dimensions can exclude system bars that the edge-to-edge
  // host fills. Compare layout measurements taken in the same coordinate system.
  const insets = claim?.props.insets;
  const sceneHeight = claim?.props.sceneHeight;
  const tabInset = sceneHeight ? Math.max(0, hostHeight - sceneHeight) : 0;
  const mapInsets = insets && tabInset ? { ...insets, bottom: (insets.bottom ?? 0) + tabInset } : insets;
  return <View onLayout={enabled ? e => { const h = e.nativeEvent.layout.height; setHostHeight(prev => prev === h ? prev : h); } : undefined} style={[styles.root, enabled && { backgroundColor: palette.paper }]}>
    {enabled && claim && <View style={[StyleSheet.absoluteFill, !shown && styles.parked]} pointerEvents={live ? 'box-none' : 'none'}
      accessibilityElementsHidden={!live} importantForAccessibility={live ? 'auto' : 'no-hide-descendants'} aria-hidden={!live}>
      <SceneMapView {...claim.props} insets={mapInsets} fill scene={claim.id} {...forward} />
    </View>}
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
