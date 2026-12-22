import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme, useRootNavigationState } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as Font from 'expo-font';
import Animated, { useReducedMotion } from '../motion';
import { Intro } from '../intro';
import { DriverWorkProvider } from '../driver-work';
import { SessionProvider, useSession } from '../session';
import { SUPPORT_URL, UPDATE_URL } from '../api';
import { clientUpdateRequired, subscribeClientUpdate } from '../api-client';
import { syncNativePushNavigation } from '../native-push';
import { Button, Card, Empty, fill, Txt, useCopy } from '../ui';
import { useFormat } from '../parts';
import { city, orderCode } from '../model';
import { statusText } from '../copy';
import type { OfflineSummary } from '../offline-summary';
import { ThemeProvider, useTheme } from '../theme-context';
import { AnnouncementRegion } from '../announcements';
import { MapHostProvider, mapHostSupported } from '../map-host';

SplashScreen.preventAutoHideAsync();
// Native builds embed the heading fonts (expo-font plugin in app.json). Web fonts are declared by the HTML shell so
// the first screen can preload one Arabic subset without importing four TTF files into the JavaScript graph.
if (Platform.OS !== 'web') Font.loadAsync({
  'ReadexPro-Regular': require('../../assets/fonts/ReadexPro-Regular.ttf'),
  'ReadexPro-Medium': require('../../assets/fonts/ReadexPro-Medium.ttf'),
  'ReadexPro-Bold': require('../../assets/fonts/ReadexPro-Bold.ttf'),
  'ReadexPro-SemiBold': require('../../assets/fonts/ReadexPro-SemiBold.ttf'),
}).catch(() => { /* headings fall back to the system font at regular weight: still the largest, darkest text on screen */ });

export default function RootLayout() {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const disabled = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('sw=off');
    if (disabled) { void navigator.serviceWorker.getRegistration('/').then(registration => registration?.unregister()); return; }
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* offline shell is an enhancement, never a startup gate */ });
  }, []);
  return <SessionProvider><ThemeProvider>
    <AnnouncementRegion />
    <ThemedStatusBar />
    <DriverWorkProvider><Routes /></DriverWorkProvider>
    <IntroOverlay />
  </ThemeProvider></SessionProvider>;
}

// Dark status bar icons on Day, light ones on Night.
function ThemedStatusBar() {
  return <StatusBar style={useTheme().name === 'night' ? 'light' : 'dark'} />;
}

// Keep the splash frame through startup, then let the resolved screen accept input immediately.
const FADE_MS = 180;
function IntroOverlay() {
  const session = useSession(), theme = useTheme();
  const ready = session.ready && theme.ready;
  const reduced = useReducedMotion();
  const [gone, setGone] = useState(false);
  const [laidOut, setLaidOut] = useState(false);
  const leaving = ready && laidOut && !reduced;
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setGone(true), FADE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);
  if (gone || (ready && laidOut && reduced)) return null;
  // A CSS fade rather than an exit animation, so the web build (no Reanimated, see motion.tsx) fades too.
  return <Animated.View pointerEvents={ready ? 'none' : 'auto'} aria-hidden={ready} style={[StyleSheet.absoluteFill, leaving && {
    animationName: { from: { opacity: 1 }, to: { opacity: 0 } }, animationDuration: `${FADE_MS}ms`, animationFillMode: 'forwards',
  }]}
    onLayout={() => { if (!laidOut) { setLaidOut(true); SplashScreen.hide(); } }}>
    <Intro />
  </Animated.View>;
}

// Read-only: the orders this account last saw, so an offline launch is not a dead end. Nothing here acts until
// the server answers again.
function OfflineOrders({ summary }: { summary: OfflineSummary }) {
  const { c, language, rtl } = useCopy();
  const { time } = useFormat();
  return <Card tone="muted" style={{ marginTop: 16 }}>
    <Txt variant="caption">{fill(c.offlineSaved, { t: time(summary.savedAt) })}</Txt>
    <Txt variant="caption">{c.offlineSavedWarning}</Txt>
    {summary.orders.map(order => <View key={order.id} style={{ marginTop: 10 }}>
      <Txt variant="title">{city(order.pickupCity)[language]} {rtl ? '←' : '→'} {city(order.dropoffCity)[language]}</Txt>
      <Txt variant="caption">{orderCode(order.id)}, {order.service === 'shop' && order.status === 'requested' ? c.offlineShopOrder : statusText(c, order, summary.role === 'driver')}</Txt>
    </View>)}
  </Card>;
}

function Routes() {
  const { palette } = useTheme();
  const { ready, offline, locationCleanupRequired, offlineSummary, me, onboarded, refresh } = useSession();
  const { c, openLink } = useCopy();
  const mustUpdate = useSyncExternalStore(subscribeClientUpdate, clientUpdateRequired);
  const rootKey = useRootNavigationState()?.key;
  const canOpenNotification = ready && !offline && !locationCleanupRequired && !mustUpdate && !!rootKey;
  useEffect(() => {
    syncNativePushNavigation(canOpenNotification, me);
    return () => syncNativePushNavigation(false, null);
  }, [canOpenNotification, me]);
  // The server refused this build (426): nothing else works, so nothing else is shown.
  if (mustUpdate) return <View style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: palette.paper }}>
    <Empty icon="cloud-download-outline" title={c.updateRequired} body={c.updateRequiredDesc} action={Platform.OS === 'web'
      ? <Button title={c.updateRequiredWeb} onPress={() => window.location.reload()} />
      : <View style={{ gap: 10, alignSelf: 'stretch' }}>
        {UPDATE_URL && <Button title={c.updateRequired} icon="cloud-download-outline" onPress={() => openLink(UPDATE_URL!)} />}
        {SUPPORT_URL && <Button title={c.support} icon="chatbubble-outline" variant="ghost" onPress={() => openLink(SUPPORT_URL!)} />}
      </View>} />
  </View>;
  if (!ready) return null;
  if (locationCleanupRequired) return <View style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: palette.paper }}>
    <Empty icon="location-outline" title={c.profileLocationCleanup} action={<Button title={c.retry} onPress={refresh} />} />
  </View>;
  const summary = !me || (offlineSummary && me.user.status === 'active' && me.user.id === offlineSummary.actorId && me.user.role === offlineSummary.role)
    ? offlineSummary : null;
  if (offline) return <View style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: palette.paper }}>
    <Empty icon="cloud-offline-outline" title={c.offline} body={c.offlineDesc} action={<Button title={c.retry} onPress={refresh} />} />
    {!!summary?.orders.length && <OfflineOrders summary={summary} />}
  </View>;
  const role = me?.user.role;
  const profile = me?.accountProfile;
  // Each role only has its own screens; landing on another role's route redirects to the first allowed one.
  // FLOWS D7: Android shares one page under Home, Book and a live order. The Metro wrapper replacement lets empty map
  // space pass through; iOS and web keep their per-screen maps and opaque ground.
  const onMap = mapHostSupported() ? { contentStyle: { backgroundColor: 'transparent', pointerEvents: 'box-none' as const } } : undefined;
  return <NavigationThemed><MapHostProvider><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.paper } }}>
    <Stack.Protected guard={!me && !onboarded}>
      <Stack.Screen name="welcome" options={{ animation: 'fade' }} />
    </Stack.Protected>
    <Stack.Protected guard={!me && onboarded}>
      <Stack.Screen name="auth" options={{ animation: 'fade' }} />
    </Stack.Protected>
    <Stack.Protected guard={role === 'customer' && profile?.mode !== 'shop'}>
      <Stack.Screen name="(customer)" options={onMap} />
      <Stack.Screen name="book" options={onMap} />
      <Stack.Screen name="place-suggest" />
      <Stack.Screen name="places" />
      <Stack.Screen name="wallet" />
    </Stack.Protected>
    <Stack.Protected guard={role === 'customer' && profile?.mode !== 'shop' && !!me?.capabilities?.enabledServices?.includes('shop')}>
      <Stack.Screen name="shop/index" />
      <Stack.Screen name="shop/[id]" />
      <Stack.Screen name="shop/cart" />
    </Stack.Protected>
    <Stack.Protected guard={role === 'customer' && (!profile || profile.mode === 'shop' || (profile.mode === 'personal' && !profile.shop))}>
      <Stack.Screen name="merchant" />
    </Stack.Protected>
    <Stack.Protected guard={role === 'driver'}>
      <Stack.Screen name="driver" />
    </Stack.Protected>
    <Stack.Protected guard={role === 'admin'}>
      <Stack.Screen name="admin" />
    </Stack.Protected>
    <Stack.Protected guard={!!me}>
      <Stack.Screen name="order/[id]" options={onMap} />
      <Stack.Screen name="receipt/[id]" />
      <Stack.Screen name="profile" />
      <Stack.Screen name="roads" />
      <Stack.Screen name="support" />
    </Stack.Protected>
    <Stack.Protected guard={!!profile}>
      <Stack.Screen name="profiles" />
      <Stack.Screen name="captain-apply" />
    </Stack.Protected>
    {/* Reachable signed in or out: store review requires support before sign-in. */}
    <Stack.Screen name="help" />
    <Stack.Screen name="tour" options={{ animation: 'fade' }} />
    {/* A shared trip link opens for anyone, signed in or not. */}
    <Stack.Screen name="track/[token]" />
  </Stack></MapHostProvider></NavigationThemed>;
}

// The navigators paint their own ground (tab scenes, transitions) from the navigation theme: without it a Night screen showed
// the library's light grey behind it.
function NavigationThemed({ children }: { children: React.ReactNode }) {
  const { name, palette } = useTheme();
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.style.backgroundColor = palette.paper;
    document.body.style.backgroundColor = palette.paper;
  }, [palette.paper]);
  // Day keeps the library theme as it was; Night takes the Night palette.
  const value = useMemo(() => name === 'night' ? { ...DarkTheme, dark: true, colors: { ...DarkTheme.colors, primary: palette.forest,
    background: palette.paper, card: palette.card, text: palette.ink, border: palette.hair, notification: palette.warn } } : DefaultTheme, [name, palette]);
  return <NavigationTheme value={value}>{children}</NavigationTheme>;
}
