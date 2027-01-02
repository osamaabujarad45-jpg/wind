// Personal home keeps the current trip and the next booking over the map.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useDeferredComponent } from '../../use-deferred-component';
import { useTextScale } from '../../use-text-scale';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useApi } from '../../api';
import { pickupErrorKey, pickupHintMs, watchPickupHint } from '../../customer-location';
import { MapSheet, SIDE_SHEET, useSideSheet } from '../../map-sheet';
import { activeStatuses, city, currentRank, isolate, isOpen, isServiceStop, ltr, orderCode, servedCity, type Order, type Places, type Point, type Service } from '../../model';
import { openProfiles, profilesLabel, useProfileUpdates } from '../../profile-switch';
import { bookingService, lastShopAddress, personalServices, rememberHomeDestination, type PersonalService } from '../../personal-services';
import { buildHomePlacesCache, loadHomePlacesCache, saveHomePlacesCache, type HomePlacesSnapshot } from '../../home-places-cache';
import { pickupLocation, rememberedHere, rememberHere } from '../../pickup-location';
import { SceneMap } from '../../scene-map';
import { mapHostActive } from '../../map-host-state';
import type { MapPlaceTap } from '../../map-bridge';
import { needsVerifyEmailNudge, statusText, tripTitle, useFormat, VerifyEmailNudge } from '../../parts';
import { placeDetail, placePhone, placeWebsite, spoken, websiteHost, type EnrichedMapHit } from '../../place-detail';
import { useSession } from '../../session';
import { storage } from '../../storage';
import { wrapAbove } from '../../text-scale';
import { BoundedFooter, ErrorText, fill, IconButton, iconSize, Loading, Logo, Press, Row, Section, Txt, useCopy } from '../../ui';
import { Banner, LiveStrip, MapChip, MapControls, ProfileChip, QuickChips, SearchPill, ServiceTiles, SkeletonList } from '../../wind-kit';
import { layers, radius, sizes, space, type as typography } from '../../theme';
import { liveStripForm } from '../../map-sheet-geometry';
import { themedStyles, useTheme } from '../../theme-context';

const CHOICE_KEY = 'wind.homeService';
type PlaceSheetProps = { place: MapPlaceTap; here?: Point | null; service?: Service; topClearance?: number; onClose: () => void; onPeek?: (height: number) => void };
// Attention before live before waiting (P-HomeActive); among equals a live ride leads.
const urgency = (order: Order) => order.shop?.state === 'awaiting_approval' ? 3 : currentRank(order);
const liveRide = (order: Order) => order.service === 'ride' && activeStatuses.includes(order.status) ? 1 : 0;
const book = (service: Service, place?: { saved: string } | { again: string; keep: 'dropoff' }) =>
  router.push({ pathname: '/book', params: { service, pick: 'to', ...place } });
const bookNearby = (service: Service, hit: EnrichedMapHit) => {
  const placeCity = servedCity(hit);
  if (!placeCity) return;
  router.push({ pathname: '/book', params: { service, pick: 'to', to: placeCity, toLat: String(hit.latitude), toLng: String(hit.longitude), toNote: hit.name } });
};

const placeKey = (city: string, note: string) => `${city.length}:${city}:${note}`;

const MORE_LINK = 48;

export default function Home() {
  const { palette, shadow } = useTheme();
  const styles = useStyles();
  const { me } = useSession();
  const { c, row, rtl, language, err, openLink } = useCopy();
  const { height } = useWindowDimensions(), fontScale = useTextScale();
  const insets = useSafeAreaInsets();
  const { data, error, reload } = useApi<Order[]>('/orders', 10_000);
  const orders = data ?? [];
  const active = orders.filter(isOpen).sort((a, b) => urgency(b) - urgency(a) || liveRide(b) - liveRide(a));
  const primary = active[0];
  const firstName = me?.user.name.trim().split(/\s+/)[0] ?? ''; // spoken as is: bidi marks stay out of accessibility labels
  const first = isolate(firstName);
  const updates = useProfileUpdates();

  const enabled = me?.capabilities?.enabledServices ?? ['parcel'];
  const lines = personalServices.filter(line => bookingService(line, enabled));
  const label = { ride: c.personalRide, send: c.personalSend, shop: c.personalShop };
  const [remembered, setRemembered] = useState<PersonalService>();
  useEffect(() => {
    let mounted = true;
    void storage.exclusive(() => storage.get(CHOICE_KEY), CHOICE_KEY).then(value => {
      const restored = personalServices.find(line => line === value);
      if (mounted) setRemembered(current => current ?? restored);
    }).catch(() => undefined);
    return () => { mounted = false; };
  }, []);
  function select(line: PersonalService) {
    setRemembered(line);
    void storage.exclusive(() => storage.set(CHOICE_KEY, line), CHOICE_KEY).catch(() => undefined);
  }
  const choice = remembered && lines.includes(remembered) ? remembered : lines[0];
  const service = choice ? bookingService(choice, enabled) : undefined;
  const { data: places, reload: reloadPlaces } = useApi<Places>(service === 'shop' ? '/me/places?shopDelivery=1' : service ? '/me/places' : null);
  const accountId = me?.user.id ?? null;
  const [cacheState, setCacheState] = useState<{ accountId: number | null; snapshot: HomePlacesSnapshot | null }>({ accountId: null, snapshot: null });
  const cachedPlaces = accountId !== null && cacheState.accountId === accountId ? cacheState.snapshot : null;
  useEffect(() => {
    if (accountId === null) return;
    let active = true;
    void loadHomePlacesCache(accountId).catch(() => null).then(snapshot => {
      if (active) setCacheState({ accountId, snapshot });
    });
    return () => { active = false; };
  }, [accountId]);
  const lastSavedRef = useRef<{ accountId: number; json: string } | null>(null);
  useEffect(() => {
    if (accountId === null || cacheState.accountId !== accountId || (places === undefined && data === undefined)) return;
    const savedForCache = places !== undefined ? places.saved : (cachedPlaces?.saved ?? []);
    const shopDeliveryForCache = places?.shopDelivery !== undefined
      ? places.shopDelivery
      : (data !== undefined ? lastShopAddress(data) : null) ?? cachedPlaces?.shopDelivery ?? null;
    const mergedPlaces: Places = { saved: savedForCache, recent: places?.recent ?? [], shopDelivery: shopDeliveryForCache };
    const built = buildHomePlacesCache(accountId, mergedPlaces, data ?? []);
    const snapshot: HomePlacesSnapshot = data === undefined && cachedPlaces
      ? {
          ...built,
          recent: cachedPlaces.recent.filter(item =>
            !built.saved.some(s => placeKey(s.city, s.note) === placeKey(item.city, item.note))
          ),
        }
      : built;
    const json = JSON.stringify({ saved: snapshot.saved, recent: snapshot.recent, shopDelivery: snapshot.shopDelivery });
    if (lastSavedRef.current?.accountId === accountId && lastSavedRef.current.json === json) return;
    lastSavedRef.current = { accountId, json };
    void saveHomePlacesCache(accountId, snapshot);
  }, [accountId, cacheState.accountId, cachedPlaces, places, data]);

  const latestShopAddress = places?.shopDelivery;
  const cachedShopAddress = cachedPlaces?.shopDelivery && servedCity(cachedPlaces.shopDelivery.point) === cachedPlaces.shopDelivery.city
    ? cachedPlaces.shopDelivery : null;
  const shopAddress = choice !== 'shop' ? null : latestShopAddress === undefined ? (lastShopAddress(orders) ?? cachedShopAddress)
    : latestShopAddress && servedCity(latestShopAddress.point) === latestShopAddress.city ? latestShopAddress : null;
  const destination = choice === 'ride' ? c.whereTo : choice === 'send' ? c.personalSendWhere
    : shopAddress ? fill(c.personalShopWhere, { address: isolate(shopAddress.note) }) : c.personalShopNoAddress;
  const spokenDestination = shopAddress ? fill(c.personalShopWhere, { address: shopAddress.note }) : destination;

  // Keep landmark and pin together. Recent destinations reuse an order ID rather than putting the address in the URL.
  const saved = (places !== undefined ? places.saved : (cachedPlaces?.saved ?? [])).filter(place => isServiceStop(place.city, place.point));
  const seen = new Set(saved.map(place => placeKey(place.city, place.note)));
  const recentPlaces = data !== undefined
    ? orders.flatMap(order => {
        if (isOpen(order) || order.status === 'cancelled' || !order.dropoffNote || !isServiceStop(order.dropoffCity, order.dropoffPoint)) return [];
        const key = placeKey(order.dropoffCity, order.dropoffNote);
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ key: `${order.id}:dropoff`, note: order.dropoffNote, city: order.dropoffCity, point: order.dropoffPoint ?? null,
          title: order.dropoffNote, icon: 'time-outline' as const, params: { again: String(order.id), keep: 'dropoff' as const } }];
      }).slice(0, 3)
    : (cachedPlaces?.recent ?? []).flatMap(item => {
        if (!item.note || !isServiceStop(item.city, item.point)) return [];
        const key = placeKey(item.city, item.note);
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ key: `${item.orderId}:dropoff`, note: item.note, city: item.city, point: item.point,
          title: item.note, icon: 'time-outline' as const, params: { again: String(item.orderId), keep: 'dropoff' as const } }];
      }).slice(0, 3);
  const quickPlaces = [
    ...saved.map(place => ({
      key: `saved:${place.id}`, note: place.note, city: place.city, point: place.point ?? null, title: c[`place_${place.label}`],
      icon: place.label === 'home' ? 'home-outline' as const : place.label === 'work' ? 'briefcase-outline' as const : 'bookmark-outline' as const,
      params: { saved: String(place.id) },
    })),
    ...recentPlaces,
  ];
  const renderPlaces = (start: number, end?: number) => {
    const visible = quickPlaces.slice(start, end);
    if (!visible.length || !service || service === 'shop') return null;
    return <View>{visible.map(place => <Press key={place.key}
      accessibilityLabel={`${place.title}, ${place.note}, ${city(place.city)[language]}`}
      onPress={() => {
        if (me) rememberHomeDestination(me.user.id, place.key, { city: place.city, note: place.note, point: place.point });
        book(service, place.params);
      }} style={[styles.place, { flexDirection: row }]}>
      <Ionicons name={place.icon} size={iconSize.md} color={palette.forest} />
      <View style={{ flex: 1 }}>
        <Txt variant="label" numberOfLines={2}>{isolate(place.title)}</Txt>
        {place.title !== place.note && <Txt variant="caption" numberOfLines={2}>{isolate(place.note)}</Txt>}
      </View>
      <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={iconSize.sm} color={palette.secondary} />
    </Press>)}</View>;
  };

  const [position, setPosition] = useState<{ accountId: number; capturedAt: number; here: Point & { accuracy: number } } | null>(null);
  const here = position?.accountId === accountId ? position.here : null;
  const canLoadNearby = useCallback(() => !!position && position.accountId === accountId && pickupHintMs(position.capturedAt) > 0, [accountId, position]);
  useEffect(() => {
    if (!position) return;
    return watchPickupHint(position.capturedAt, () => setPosition(current => current === position ? null : current),
      check => AppState.addEventListener('change', check));
  }, [position]);
  const locateRequest = useRef<AbortController | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState('');
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState(0);
  const [topBar, setTopBar] = useState(0);
  // The shared map extends behind the tab bar. The sheet is measured inside
  // the tab, so include the remaining height exactly once for the host.
  const [sceneHeight, setSceneHeight] = useState(0);
  const side = useSideSheet();
  const [focused, setFocused] = useState(true);
  const [place, setPlace] = useState<MapPlaceTap | null>(null); // P-Place: a place tapped on the map
  useFocusEffect(useCallback(() => { setFocused(true); return () => { setFocused(false); setPlace(null); }; }, []));
  const lastCity = orders[0]?.pickupCity;
  const camera = here ? { latitude: here.latitude, longitude: here.longitude } : lastCity ? { latitude: city(lastCity).latitude, longitude: city(lastCity).longitude } : { latitude: 31.95, longitude: 35.05 };
  const nearbyAt = here && enabled.includes('ride') && focused ? `${here.latitude.toFixed(3)},${here.longitude.toFixed(3)}` : null;
  const nearby = useApi<{ cars: Point[]; count: number; nearestKm: number | null }>(nearbyAt ? `/drivers/nearby?service=ride&near=${nearbyAt}` : null, 15_000, { canLoad: canLoadNearby });
  const cars = nearbyAt ? nearby.data?.cars ?? null : null;
  const nearbyLabel = cars?.length ? fill(c.nearbyCars, { n: cars.length, km: nearby.data?.nearestKm ?? '' }) : c.nearbyNone;
  // Nearby discovery is user-initiated by expanding the sheet. Do not spend the map-search allowance on background GPS fixes.
  const placeAt = here && focused && open ? `${here.latitude.toFixed(5)},${here.longitude.toFixed(5)}` : null;
  const nearbyPlaces = useApi<{ hits: EnrichedMapHit[] }>(placeAt ? `/places/nearby?near=${placeAt}&lang=${language}` : null, undefined, { canLoad: canLoadNearby });
  // A row must be bookable: a place outside every served town is left out instead of doing nothing when tapped.
  const bookable = nearbyPlaces.data?.hits.filter(hit => servedCity(hit));
  async function locate() {
    if (accountId === null) return;
    locateRequest.current?.abort();
    const request = locateRequest.current = new AbortController();
    setLocating(true); setLocationNote('');
    try {
      const fix = await pickupLocation(request.signal);
      if (request.signal.aborted) return;
      setPosition({ accountId, capturedAt: fix.capturedAt, here: { ...fix.point, accuracy: fix.accuracy } });
      rememberHere(accountId, fix);
    } catch (e) { if (!request.signal.aborted) setLocationNote(c[pickupErrorKey(e)]); }
    finally { if (!request.signal.aborted) setLocating(false); }
  }
  // Reuse consent only while Home is focused. Only the customer's own tap may raise a prompt.
  useFocusEffect(useCallback(() => {
    setLocating(false); setLocationNote('');
    const known = rememberedHere(accountId);
    if (accountId === null) { setPosition(null); return; }
    setPosition(known ? { accountId, capturedAt: known.capturedAt, here: { ...known.point, accuracy: known.accuracy } } : null);
    const request = locateRequest.current = new AbortController();
    pickupLocation(request.signal, false).then(fix => {
      if (request.signal.aborted) return;
      setPosition({ accountId, capturedAt: fix.capturedAt, here: { ...fix.point, accuracy: fix.accuracy } });
      rememberHere(accountId, fix);
    }).catch(() => undefined);
    return () => { locateRequest.current?.abort(); setPosition(null); };
  }, [accountId]));

  // P-HomeActive (G3): up to two live strips at the top of the peek, most urgent first, then a link to the rest in Orders.
  // Window height alone misses the tab bar, safe areas and service footer. Reserve both
  // title lines and the caption so a second card never starts behind the service tabs.
  const [peekSpace, setPeekSpace] = useState<number | null>(null);
  const compact = !open && active.length > 1;
  const stripHeight = Math.max(sizes.rowTall, Math.ceil((2 * typography.title.line + typography.caption.line) * fontScale) + 2 * space[1]);
  const pairHeight = 2 * stripHeight + space[2] + (active.length > 2 ? sizes.touchMin : 0);
  const stripCount = compact && ((peekSpace ?? 0) < pairHeight || fontScale > wrapAbove) ? 1 : 2;
  const strips = active.slice(0, stripCount);
  // A short phone can leave less than a card beside the services: the first order then takes a shorter form, never a cut card.
  const form = liveStripForm(peekSpace, fontScale, space[compact ? 1 : 3]);
  const primaryDriver = strips[0] && !strips[0].driverTrackingEnded && strips[0].driverLocation ? strips[0].driverLocation : null;
  const more = active.length - strips.length;
  const moreLabel = fill(c.personalMoreActive, { n: more });
  // On short browser viewports, start the link below the scroll boundary if its
  // whole tap target cannot fit. The grip also reveals the remaining orders.
  const [stripContent, setStripContent] = useState(0);
  const remaining = (peekSpace ?? 0) - stripContent;
  const linkGap = compact && remaining > 0 && remaining < MORE_LINK ? remaining : 0;
  // P-Home: ServiceTiles (enabled lines only) and the SearchPill whose words follow the service (design system 3, COMPONENTS.md).
  // Tile geometry follows the measured closed room. Tall needs 670 dp, medium needs 605 dp, and larger text adds 65 dp per scale step.
  const sheetRoom = (sceneHeight || height - sizes.tabbar - insets.bottom) - insets.top;
  const scaleRoom = 65 * Math.max(0, fontScale - 1);
  const tileSize = active.length > 0 || fontScale > wrapAbove ? 'flat'
    : sheetRoom >= 670 + scaleRoom ? 'tall' : sheetRoom >= 605 + scaleRoom ? 'medium' : 'flat';
  const quickSaved = new Map(saved.filter(place => place.label === 'home' || place.label === 'work').map(place => [place.label, place]));
  const quickChips = service && service !== 'shop' && !primary && fontScale <= wrapAbove ? <QuickChips items={[
    { key: 'home', label: c.place_home, icon: quickSaved.has('home') ? 'home-outline' : 'add', saved: quickSaved.has('home'), accessibilityLabel: quickSaved.has('home') ? c.place_home : `${c.savePlace}: ${c.place_home}` },
    { key: 'work', label: c.place_work, icon: quickSaved.has('work') ? 'briefcase-outline' : 'add', saved: quickSaved.has('work'), accessibilityLabel: quickSaved.has('work') ? c.place_work : `${c.savePlace}: ${c.place_work}` },
    { key: 'other', label: '+', icon: 'add', saved: false, accessibilityLabel: `${c.savePlace}: ${c.place_other}` },
  ]} onPress={item => {
      const place = quickSaved.get(item.key as 'home' | 'work');
    if (place && me && service) {
      rememberHomeDestination(me.user.id, `saved:${place.id}`, { city: place.city, note: place.note, point: place.point ?? null });
      book(service, { saved: String(place.id) });
    } else router.push({ pathname: '/places', params: { add: item.key } });
  }} /> : null;
  const services = choice && <View style={styles.services}>
    <ServiceTiles size={tileSize} label={c.personalServices} value={choice} onChange={line => select(line as PersonalService)} items={lines.map(line => ({ line, label: label[line] }))} />
  </View>;
  const entry = choice && service ?
    <SearchPill label={destination} accessibilityLabel={spokenDestination} clamp={shopAddress ? 2 : undefined} onPress={() => {
      if (service !== 'shop') return book(service);
      if (!shopAddress || !me) return router.push('/shop');
      rememberHomeDestination(me.user.id, `shop:${shopAddress.id}`, shopAddress);
      router.push({ pathname: '/shop', params: { destinationOrder: String(shopAddress.id) } });
    }} />
    : <Txt variant="label">{c.serviceUnavailable}</Txt>;
  // The limited peek header can cut off a second live order. Expanded, keep
  // all live orders and the rest of Home in one continuous scroll area.
  const liveOrders = <>
    {strips.length > 0 && <View style={[styles.strips, compact && { marginBottom: linkGap }]}
      onLayout={compact ? e => { const h = Math.ceil(e.nativeEvent.layout.height); setStripContent(prev => prev === h ? prev : h); } : undefined}>
      {strips.map(order => <LiveOrderStrip key={order.id} order={order} compact={compact} form={open || form === 'none' ? 'card' : form} />)}
    </View>}
    {more > 0 && <Press accessibilityRole="link" accessibilityLabel={moreLabel} onPress={() => router.push('/orders')} style={styles.more}>
      <Txt variant="label" style={{ textDecorationLine: 'underline' }}>{moreLabel}</Txt>
    </Press>}
  </>;
  const hasHomeBody = active.length > 0 || needsVerifyEmailNudge(me) || !!error || !data || !!cars
    || (!!service && service !== 'shop' && (quickPlaces.length > 0 || !!here));
  const sheetOpen = hasHomeBody && open;
  if (!hasHomeBody && open) setOpen(false);
  return <View onLayout={e => setSceneHeight(prev => prev === e.nativeEvent.layout.height ? prev : e.nativeEvent.layout.height)}
    pointerEvents={mapHostActive() ? 'box-none' : 'auto'} style={{ flex: 1, backgroundColor: mapHostActive() ? 'transparent' : palette.paper }}>
    {focused && <SceneMap fill shared sceneHeight={sceneHeight} onPoi={setPlace} mode="browse" center={camera} zoom={here ? 15 : lastCity ? 12 : 8.6} user={here} driver={primaryDriver} driverVehicle={strips[0]?.driverVehicle} cars={cars} insets={{ top: topBar, bottom: peek, ...(side && (rtl ? { left: SIDE_SHEET } : { right: SIDE_SHEET })) }}
      label={cars ? `${c.home}. ${nearbyLabel}` : c.home} />}
    <SafeAreaView edges={['top']} pointerEvents="box-none" style={[styles.top, side && (rtl ? { left: SIDE_SHEET, right: 0 } : { right: SIDE_SHEET })]} onLayout={e => { const h = Math.ceil(e.nativeEvent.layout.height); setTopBar(prev => prev === h ? prev : h); }}>
      <View style={[styles.topRow, { flexDirection: row }]} pointerEvents="box-none">
        {/* with account profiles the identity chip is the switcher's shortcut (FLOWS §2.2) */}
        {me?.accountProfile ? <View style={styles.identity}><ProfileChip initial={firstName.toUpperCase()} name={first} dot={updates > 0} onPress={openProfiles}
          label={firstName ? `${firstName}. ${profilesLabel(c, updates)}` : profilesLabel(c, updates)} /></View>
          : <View style={styles.identity}><MapChip label={first} leading={<Logo size={30} decorative />} /></View>}
        <MapChip icon="trail-sign-outline" label={c.personalRoads} onPress={() => router.push('/roads')} />
      </View>
    </SafeAreaView>
    {!(sheetOpen && !side) && <MapControls bottom={side ? 0 : peek} sideInset={side ? SIDE_SHEET : 0}>
      <IconButton icon={locating ? 'hourglass-outline' : 'locate'} label={locating ? c.locating : c.useLocation} disabled={locating} onPress={() => { void locate(); }} />
    </MapControls>}
    {!!locationNote && !place && !(sheetOpen && !side) && <View style={[styles.note, shadow, { bottom: (side ? 0 : peek) + 72 }, side && (rtl ? { left: SIDE_SHEET + 12 } : { right: SIDE_SHEET + 12 })]} accessibilityLiveRegion="polite">
      <Txt variant="caption">{locationNote}</Txt>
    </View>}
    {place ? <HomePlaceSheet place={place} here={here} topClearance={topBar} service={service && service !== 'shop' ? service : enabled.includes('ride') ? 'ride' : enabled.includes('parcel') ? 'parcel' : undefined}
      onClose={() => setPlace(null)} onPeek={setPeek} />
      : <MapSheet open={sheetOpen} expandable={hasHomeBody} onOpenChange={setOpen} onPeek={setPeek} onPeekSpace={setPeekSpace} topClearance={Math.max(topBar, 64)} scrollHeader safeBottom={false} onRefresh={() => Promise.all([reload(), reloadPlaces(), nearbyPlaces.reload()])}
      footer={<BoundedFooter>{footerUrgentStrip(sheetOpen, form, strips)}{services}{entry}</BoundedFooter>}
      header={!sheetOpen && <View style={{ paddingBottom: 4 }}>
        {/* An enlarged service footer may leave less than one line. The grip opens the full list. */}
        {form !== 'none' && liveOrders}
        {!!error && <View accessibilityLiveRegion="polite" style={styles.banner}><Banner icon="refresh-outline" text={c.updatesPaused} tone="attention" action={c.retry} onAction={() => { void reload(); }} /></View>}
        {quickChips}
      </View>}>
      {sheetOpen && liveOrders}
      <VerifyEmailNudge />
      <ErrorText>{error && c.updatesPaused}</ErrorText>
      {!data && (error ? <Loading failed onRetry={reload} /> : <SkeletonList rows={2} />)}
      {cars && <Row gap={space[2]} style={{ marginBottom: space[2] }}>
        <Ionicons name="car-outline" size={iconSize.sm} color={palette.forest} />
        <Txt variant="caption" style={{ flex: 1 }}>{nearbyLabel}</Txt>
      </Row>}
      {sheetOpen && service && service !== 'shop' && quickPlaces.length > 0 && <>
        <Section title={c.personalSavedAndRecent} />
        {renderPlaces(0)}
      </>}
      {sheetOpen && service && service !== 'shop' && placeAt && <>
        <Section title={c.personalNearbyPlaces} />
        <ErrorText>{nearbyPlaces.error && err(nearbyPlaces.error)}</ErrorText>
        {!nearbyPlaces.data && (nearbyPlaces.error ? <Loading failed onRetry={nearbyPlaces.reload} /> : <SkeletonList rows={3} />)}
        {bookable?.length === 0 && <Txt variant="caption">{c.personalNoNearbyPlaces}</Txt>}
        {bookable?.map(hit => <View key={`${hit.name}:${hit.latitude},${hit.longitude}`} style={[styles.place, { flexDirection: row }]}>
          <Press containerStyle={{ flex: 1 }} accessibilityLabel={`${hit.name}, ${spoken(placeDetail(hit, language))}`}
            onPress={() => bookNearby(service, hit)} style={{ flexDirection: row, alignItems: 'center', gap: space[3] }}>
            <Ionicons name="location-outline" size={iconSize.md} color={palette.forest} />
            <View style={{ flex: 1 }}>
              <Txt variant="label" numberOfLines={1}>{isolate(hit.name)}</Txt>
              <Txt variant="caption" numberOfLines={2}>{placeDetail(hit, language)}</Txt>
            </View>
            <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={iconSize.sm} color={palette.secondary} />
          </Press>
          {!!placePhone(hit) && <IconButton icon="call-outline" tone="muted" label={`${c.placeSuggestPhone}: ${placePhone(hit)}`} onPress={() => openLink(`tel:${placePhone(hit)}`)} />}
          {!!placeWebsite(hit) && <IconButton icon="globe-outline" tone="muted" label={`${c.placeSuggestWebsite}: ${websiteHost(placeWebsite(hit))}`} onPress={() => openLink(placeWebsite(hit))} />}
        </View>)}
        {!!bookable?.length && <Txt variant="micro">{c.mapCredit}</Txt>}
      </>}
    </MapSheet>}
  </View>;
}

const loadPlace = () => import('../../place-sheet').then(module => module.PlaceSheet);

function HomePlaceSheet(props: PlaceSheetProps) {
  const { Component: PlaceSheet, status } = useDeferredComponent(loadPlace);
  const { c } = useCopy();
  if (PlaceSheet) return <PlaceSheet {...props} />;
  return <MapSheet open={false} onOpenChange={() => undefined} expandable={false} scrollHeader
    topClearance={props.topClearance} onPeek={props.onPeek} safeBottom={false}
    header={<View>
      <Row gap={space[2]}>
        <Txt variant="h1" header clamp={2} style={{ flex: 1 }}>{isolate(props.place.name)}</Txt>
        <IconButton icon="close" label={c.close} tone="muted" onPress={props.onClose} />
      </Row>
      <Loading {...status} />
    </View>} />;
}

/** At large text the services leave no line above them: the most urgent order leads them instead of disappearing. */
function footerUrgentStrip(sheetOpen: boolean, form: 'card' | 'short' | 'line' | 'none', strips: Order[]) {
  if (sheetOpen || form !== 'none' || !strips[0]) return null;
  return <View style={{ marginBottom: space[2] }}><LiveOrderStrip order={strips[0]} compact form="line" /></View>;
}

/** One live order as a strip: the state word, then who · plate · where (or the route before a captain is assigned). */
function LiveOrderStrip({ order, compact, form }: { order: Order; compact: boolean; form: 'card' | 'short' | 'line' }) {
  const { c, language, rtl } = useCopy();
  const { time } = useFormat();
  const route = tripTitle(order, language, rtl);
  const scheduled = order.scheduledFor && ['searching', 'assigned'].includes(order.status) ? fill(c.scheduledFor, { t: time(order.scheduledFor) }) : undefined;
  const who = order.driverName ? [isolate(order.driverName), order.driverPlate && ltr(order.driverPlate), isolate(city(order.dropoffCity)[language])] : [scheduled, route];
  const subtitle = who.filter(Boolean).join(' · ');
  const title = statusText(c, order);
  // The shop asked about a change: the order waits on the customer, so the strip asks for attention, not patience.
  return <LiveStrip compact={compact} form={form} status={order.status} attention={order.shop?.state === 'awaiting_approval'} title={title} subtitle={subtitle}
    accessibilityLabel={[orderCode(order.id), c[order.service], title, subtitle].join(', ')} onPress={() => router.push(`/order/${order.id}`)} />;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: space[3], paddingTop: space[2], zIndex: layers.topBar },
  topRow: { alignItems: 'center', justifyContent: 'space-between', gap: space[2] },
  identity: { flexShrink: 1 },
  note: { position: 'absolute', left: space[3], right: space[3], backgroundColor: palette.card, borderRadius: radius.md, padding: space[3] },
  services: { marginBottom: space[2] },
  place: { minHeight: 48, alignItems: 'center', gap: space[3], paddingVertical: space[2], borderTopWidth: 1, borderTopColor: palette.hair },
  strips: { gap: space[2], marginBottom: space[1] },
  banner: { marginBottom: space[2] },
  more: { minHeight: MORE_LINK, justifyContent: 'center' },
}));
