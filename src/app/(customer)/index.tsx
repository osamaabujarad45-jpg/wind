// Personal home keeps the current trip and the next booking over the map.
import { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useApi } from '../../api';
import { pickupErrorKey } from '../../customer-location';
import { MapSheet, SIDE_SHEET, useSideSheet } from '../../map-sheet';
import { activeStatuses, city, currentRank, isolate, isOpen, isServiceStop, ltr, orderCode, servedCity, type Order, type Places, type Point, type Service } from '../../model';
import { openProfiles, ProfileDot, profilesLabel, useProfileUpdates } from '../../profile-switch';
import { bookingService, lastShopAddress, personalServices, rememberHomeDestination, type PersonalService } from '../../personal-services';
import { pickupLocation, rememberedHere, rememberHere } from '../../pickup-location';
import { SceneMap } from '../../scene-map';
import { OrderRow, ServiceIcon, statusText, tripTitle, useFormat, VerifyEmailNudge } from '../../parts';
import { placeDetail, placePhone, placeWebsite, spoken, websiteHost, type EnrichedMapHit } from '../../place-detail';
import { useSession } from '../../session';
import { storage } from '../../storage';
import { wrapAbove } from '../../text-scale';
import { BoundedFooter, ErrorText, fill, IconButton, iconSize, ListRow, Loading, Logo, Press, Row, Section, Txt, useCopy } from '../../ui';
import { themedStyles, useTheme } from '../../theme-context';

const CHOICE_KEY = 'wind.homeService';
const urgency = (order: Order) => order.shop?.state === 'awaiting_approval' ? 3 : currentRank(order);
const book = (service: Service, place?: { saved: string } | { again: string; keep: 'dropoff' }) =>
  router.push({ pathname: '/book', params: { service, pick: 'to', ...place } });
const bookNearby = (service: Service, hit: EnrichedMapHit) => {
  const placeCity = servedCity(hit);
  if (!placeCity) return;
  router.push({ pathname: '/book', params: { service, pick: 'to', to: placeCity, toLat: String(hit.latitude), toLng: String(hit.longitude), toNote: hit.name } });
};

export default function Home() {
  const { palette, shadow } = useTheme();
  const styles = useStyles();
  const { me } = useSession();
  const { c, row, rtl, language, err } = useCopy();
  const { height, fontScale } = useWindowDimensions();
  const { data, error, reload } = useApi<Order[]>('/orders', 10_000);
  const orders = data ?? [];
  const active = orders.filter(isOpen).sort((a, b) => urgency(b) - urgency(a));
  const primary = active.find(o => o.service === 'ride' && activeStatuses.includes(o.status)) ?? active[0];
  const otherActive = active.filter(o => o !== primary);
  const first = isolate(me?.user.name.split(' ')[0] ?? '');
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
  const latestShopAddress = places?.shopDelivery;
  const shopAddress = choice !== 'shop' ? null : latestShopAddress === undefined ? lastShopAddress(orders)
    : latestShopAddress && servedCity(latestShopAddress.point) === latestShopAddress.city ? latestShopAddress : null;
  const destination = choice === 'ride' ? c.whereTo : choice === 'send' ? c.personalSendWhere
    : shopAddress ? fill(c.personalShopWhere, { address: isolate(shopAddress.note) }) : c.personalShopNoAddress;

  // Keep landmark and pin together. Recent destinations reuse an order ID rather than putting the address in the URL.
  const saved = places?.saved.filter(place => isServiceStop(place.city, place.point)) ?? [];
  const seen = new Set(saved.map(place => JSON.stringify([place.city, place.note])));
  const quickPlaces = [
    ...saved.map(place => ({
      key: `saved:${place.id}`, note: place.note, city: place.city, point: place.point ?? null, title: c[`place_${place.label}`],
      icon: place.label === 'home' ? 'home-outline' as const : place.label === 'work' ? 'briefcase-outline' as const : 'bookmark-outline' as const,
      params: { saved: String(place.id) },
    })),
    ...orders.flatMap(order => {
      if (isOpen(order) || order.status === 'cancelled' || !order.dropoffNote || !isServiceStop(order.dropoffCity, order.dropoffPoint)) return [];
      const key = JSON.stringify([order.dropoffCity, order.dropoffNote]);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ key: `${order.id}:dropoff`, note: order.dropoffNote, city: order.dropoffCity, point: order.dropoffPoint ?? null,
        title: order.dropoffNote, icon: 'time-outline' as const, params: { again: String(order.id), keep: 'dropoff' as const } }];
    }).slice(0, 3),
  ];
  const peekPlaces = primary || fontScale > wrapAbove || height < 740 ? 0 : 1;
  const renderPlaces = (start: number, end?: number) => {
    const visible = quickPlaces.slice(start, end);
    if (!visible.length || !service || service === 'shop') return null;
    return <View>{visible.map(place => <Press key={place.key}
      accessibilityLabel={`${place.title}, ${place.note}, ${city(place.city)[language]}`}
      onPress={() => {
        if (me) rememberHomeDestination(me.user.id, place.key, { city: place.city, note: place.note, point: place.point });
        book(service, place.params);
      }} style={[styles.place, { flexDirection: row }]}>
      <Ionicons name={place.icon} size={iconSize.md} color={palette.olive} />
      <View style={{ flex: 1 }}>
        <Txt variant="label" numberOfLines={2}>{isolate(place.title)}</Txt>
        {place.title !== place.note && <Txt variant="caption" numberOfLines={2}>{isolate(place.note)}</Txt>}
      </View>
      <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={iconSize.sm} color={palette.secondary} />
    </Press>)}</View>;
  };

  const [here, setHere] = useState<(Point & { accuracy?: number | null }) | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState('');
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState(0);
  const [topBar, setTopBar] = useState(0);
  const side = useSideSheet();
  const [focused, setFocused] = useState(true);
  useFocusEffect(useCallback(() => { setFocused(true); return () => setFocused(false); }, []));
  const lastCity = orders[0]?.pickupCity;
  const camera = here ? { latitude: here.latitude, longitude: here.longitude } : lastCity ? { latitude: city(lastCity).latitude, longitude: city(lastCity).longitude } : { latitude: 31.95, longitude: 35.05 };
  const nearbyAt = here && enabled.includes('ride') && focused ? `${here.latitude.toFixed(3)},${here.longitude.toFixed(3)}` : null;
  const nearby = useApi<{ cars: Point[]; count: number; nearestKm: number | null }>(nearbyAt ? `/drivers/nearby?service=ride&near=${nearbyAt}` : null, 15_000);
  const cars = nearbyAt ? nearby.data?.cars ?? null : null;
  const nearbyLabel = cars?.length ? fill(c.nearbyCars, { n: cars.length, km: nearby.data?.nearestKm ?? '' }) : c.nearbyNone;
  // Nearby discovery is user-initiated by expanding the sheet. Do not spend the map-search allowance on background GPS fixes.
  const placeAt = here && focused && open ? `${here.latitude.toFixed(5)},${here.longitude.toFixed(5)}` : null;
  const nearbyPlaces = useApi<{ hits: EnrichedMapHit[] }>(placeAt ? `/places/nearby?near=${placeAt}&lang=${language}` : null);
  async function locate() {
    setLocating(true); setLocationNote('');
    try {
      const fix = await pickupLocation(new AbortController().signal);
      setHere({ ...fix.point, accuracy: fix.accuracy }); void rememberHere(fix.point);
    } catch (e) { setLocationNote(c[pickupErrorKey(e)]); } finally { setLocating(false); }
  }
  // Only the customer's own tap on Locate may raise the system prompt.
  useEffect(() => {
    const request = new AbortController();
    void rememberedHere().then(known => { if (known && !request.signal.aborted) setHere(current => current ?? { latitude: known.latitude, longitude: known.longitude }); });
    pickupLocation(request.signal, false).then(fix => {
      if (!request.signal.aborted) { setHere({ ...fix.point, accuracy: fix.accuracy }); void rememberHere(fix.point); }
    }).catch(() => undefined);
    return () => request.abort();
  }, []);

  const primaryInSheet = height < 660 || fontScale > wrapAbove;
  const primaryCard = primary && <OrderRow order={primary} />;
  const moreLabel = fill(c.personalMoreActive, { n: otherActive.length });
  const services = choice && <View accessibilityRole="radiogroup" accessibilityLabel={c.personalServices} style={styles.services}>
    <Row gap={8} style={{ flexWrap: 'wrap' }}>{lines.map(line => <Press key={line} accessibilityRole="radio" accessibilityState={{ checked: line === choice }}
      accessibilityLabel={label[line]} onPress={() => select(line)} style={[styles.service, { flexDirection: row }, line === choice && styles.serviceOn]}>
      <ServiceIcon service={bookingService(line, enabled)!} size={24} />
      {/* The final ر of مشوار has a tail past its advance width; Android clips text to its box, so the label keeps a little room. */}
      <Txt variant="label" style={{ paddingHorizontal: 3 }}>{label[line]}</Txt>
    </Press>)}</Row>
  </View>;
  const entry = choice && service ?
    <Press accessibilityLabel={destination} onPress={() => {
      if (service !== 'shop') return book(service);
      if (!shopAddress || !me) return router.push('/shop');
      rememberHomeDestination(me.user.id, `shop:${shopAddress.id}`, shopAddress);
      router.push({ pathname: '/shop', params: { destinationOrder: String(shopAddress.id) } });
    }}
      style={[styles.search, { flexDirection: row }]}>
      <Txt variant={service === 'shop' && shopAddress ? 'h2' : 'display'} clamp={service === 'shop' && shopAddress ? 2 : undefined}
        style={{ flex: 1, color: palette.onFill }}>{destination}</Txt>
      <Ionicons name={rtl ? 'arrow-back' : 'arrow-forward'} size={iconSize.lg} color={palette.lime} />
    </Press>
    : <Txt variant="label">{c.serviceUnavailable}</Txt>;
  return <View style={{ flex: 1, backgroundColor: palette.paper }}>
    {focused && <SceneMap fill mode="browse" center={camera} zoom={here ? 15 : lastCity ? 12 : 8.6} user={here} cars={cars} insets={{ top: topBar, bottom: peek, ...(side && (rtl ? { left: SIDE_SHEET } : { right: SIDE_SHEET })) }}
      label={cars ? `${c.home}. ${nearbyLabel}` : c.home} />}
    <SafeAreaView edges={['top']} pointerEvents="box-none" style={[styles.top, side && (rtl ? { left: SIDE_SHEET, right: 0 } : { right: SIDE_SHEET })]} onLayout={e => setTopBar(Math.ceil(e.nativeEvent.layout.height))}>
      <View style={[styles.topRow, { flexDirection: row }]} pointerEvents="box-none">
        {/* with account profiles the identity chip is the switcher's shortcut (FLOWS §2.2) */}
        {me?.accountProfile ? <Press accessibilityLabel={`${first}. ${profilesLabel(c, updates)}`} onPress={openProfiles}
          style={[styles.hello, shadow, { flexDirection: row }]}>
          <View><Logo size={30} decorative />{updates > 0 && <ProfileDot />}</View>
          <Txt variant="label" clamp={1} style={{ flexShrink: 1 }}>{first}</Txt>
          <Ionicons name="chevron-down" size={14} color={palette.secondary} />
        </Press> : <View style={[styles.hello, shadow, { flexDirection: row }]}>
          <Logo size={30} decorative />
          <Txt variant="label" clamp={1} style={{ flexShrink: 1 }}>{first}</Txt>
        </View>}
        <Press accessibilityLabel={c.personalRoads} onPress={() => router.push('/roads')}
          style={[styles.roads, shadow, { flexDirection: row }]}>
          <Ionicons name="trail-sign-outline" size={iconSize.md} color={palette.olive} />
          <Txt variant="label">{c.personalRoads}</Txt>
        </Press>
        <IconButton icon="help-circle-outline" label={c.help} onPress={() => router.push('/help')} />
      </View>
    </SafeAreaView>
    <View pointerEvents="box-none" style={[styles.locate, rtl ? { left: 12 + (side ? SIDE_SHEET : 0) } : { right: 12 + (side ? SIDE_SHEET : 0) }, { bottom: (side ? 0 : peek) + (rtl ? 12 : 44) }]}>
      <IconButton icon={locating ? 'hourglass-outline' : 'locate'} label={locating ? c.locating : c.useLocation} disabled={locating} onPress={() => { void locate(); }} />
    </View>
    {!!locationNote && <View style={[styles.note, shadow, { bottom: (side ? 0 : peek) + (rtl ? 66 : 98) }, side && (rtl ? { left: SIDE_SHEET + 12 } : { right: SIDE_SHEET + 12 })]} accessibilityLiveRegion="polite">
      <Txt variant="caption">{locationNote}</Txt>
    </View>}
    <MapSheet open={open} onOpenChange={setOpen} onPeek={setPeek} scrollHeader safeBottom={false} onRefresh={() => Promise.all([reload(), reloadPlaces(), nearbyPlaces.reload()])}
      footer={<BoundedFooter>{services}{entry}</BoundedFooter>}
      header={<View style={{ paddingBottom: 4 }}>
        {!primaryInSheet && primaryCard}
        {!open && <>
          {primaryInSheet && primary && <ActiveRow order={primary} compact
            moreCount={otherActive.length} moreLabel={moreLabel} onMore={otherActive.length > 0 ? () => setOpen(true) : undefined} />}
          {!primaryInSheet && otherActive.length > 0 && <ListRow icon="layers-outline" label={moreLabel} onPress={() => setOpen(true)} expanded={false} />}
          {renderPlaces(0, peekPlaces)}
        </>}
      </View>}>
      {primaryInSheet && primaryCard}
      {otherActive.length > 0 && <>
        <Section title={moreLabel} />
        {otherActive.map(order => <ActiveRow key={order.id} order={order} />)}
      </>}
      <VerifyEmailNudge />
      <ErrorText>{error && c.updatesPaused}</ErrorText>
      {!data && <Loading failed={!!error} onRetry={reload} />}
      {cars && <Row gap={6} style={{ marginBottom: 8 }}>
        <Ionicons name="car-outline" size={iconSize.sm} color={palette.olive} />
        <Txt variant="caption" style={{ flex: 1 }}>{nearbyLabel}</Txt>
      </Row>}
      {open && service && service !== 'shop' && quickPlaces.length > 0 && <>
        <Section title={c.personalSavedAndRecent} />
        {renderPlaces(0)}
      </>}
      {open && service && service !== 'shop' && placeAt && <>
        <Section title={c.personalNearbyPlaces} />
        <ErrorText>{nearbyPlaces.error && err(nearbyPlaces.error)}</ErrorText>
        {!nearbyPlaces.data && <Loading failed={!!nearbyPlaces.error} onRetry={nearbyPlaces.reload} />}
        {nearbyPlaces.data?.hits.length === 0 && <Txt variant="caption">{c.personalNoNearbyPlaces}</Txt>}
        {nearbyPlaces.data?.hits?.map(hit => <View key={`${hit.name}:${hit.latitude},${hit.longitude}`} style={[styles.place, { flexDirection: row }]}>
          <Press containerStyle={{ flex: 1 }} accessibilityLabel={`${hit.name}, ${spoken(placeDetail(hit, language))}`}
            onPress={() => bookNearby(service, hit)} style={{ flexDirection: row, alignItems: 'center', gap: 10 }}>
            <Ionicons name="location-outline" size={iconSize.md} color={palette.olive} />
            <View style={{ flex: 1 }}>
              <Txt variant="label" numberOfLines={1}>{isolate(hit.name)}</Txt>
              <Txt variant="caption" numberOfLines={2}>{placeDetail(hit, language)}</Txt>
            </View>
            <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={iconSize.sm} color={palette.secondary} />
          </Press>
          {!!placePhone(hit) && <IconButton icon="call-outline" tone="muted" label={`${c.placeSuggestPhone}: ${placePhone(hit)}`} onPress={() => { void Linking.openURL(`tel:${placePhone(hit)}`); }} />}
          {!!placeWebsite(hit) && <IconButton icon="globe-outline" tone="muted" label={`${c.placeSuggestWebsite}: ${websiteHost(placeWebsite(hit))}`} onPress={() => { void Linking.openURL(placeWebsite(hit)); }} />}
        </View>)}
        {(nearbyPlaces.data?.hits.length ?? 0) > 0 && <Txt variant="micro">{c.mapCredit}</Txt>}
      </>}
    </MapSheet>
  </View>;
}

function ActiveRow({ order, compact = false, moreCount = 0, moreLabel, onMore }: { order: Order; compact?: boolean; moreCount?: number; moreLabel?: string; onMore?: () => void }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, language, rtl, money } = useCopy();
  const { time } = useFormat();
  const route = tripTitle(order, language, rtl);
  const state = statusText(c, order);
  const total = money(order.shop ? order.shop.cashAgorot / 100 : order.price);
  const scheduled = order.scheduledFor && ['searching', 'assigned'].includes(order.status)
    ? fill(c.scheduledFor, { t: time(order.scheduledFor) }) : undefined;
  const hasMore = moreCount > 0 && !!onMore && !!moreLabel;
  const rowPress = <Press accessibilityLabel={[orderCode(order.id), c[order.service], route, total, state, scheduled].filter(Boolean).join(', ')}
    onPress={() => router.push(`/order/${order.id}`)} containerStyle={hasMore ? { flex: 1, minWidth: 0 } : undefined}>
    <Row gap={hasMore ? 8 : 12} style={hasMore ? styles.placeInner : compact ? styles.placeCompact : styles.place}>
      <ServiceIcon service={order.service} size={compact ? 24 : 28} />
      <View style={{ flex: 1, minWidth: 0 }}>
        {compact ? <Txt variant="label" clamp={1}>{`${state} · ${route}`}</Txt> : <>
          <Txt variant="label" numberOfLines={2}>{route}</Txt>
          <Txt variant="caption">{`${state} · ${total}`}</Txt>
          {scheduled && <Txt variant="caption">{scheduled}</Txt>}
        </>}
      </View>
      {!hasMore && <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={iconSize.sm} color={palette.secondary} />}
    </Row>
  </Press>;
  if (!hasMore) return rowPress;
  return <Row gap={8} style={styles.placeCompact}>
    {rowPress}
    <Press accessibilityLabel={moreLabel} accessibilityState={{ expanded: false }} onPress={onMore} style={styles.moreBadge}>
      <Txt variant="label" clamp={1} style={{ color: palette.olive }}>{ltr(`+${moreCount}`)}</Txt>
    </Press>
  </Row>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 8 },
  topRow: { alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  hello: { alignItems: 'center', gap: 8, flexShrink: 1, backgroundColor: palette.card, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6 },
  roads: { minHeight: 44, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 22, backgroundColor: palette.card },
  locate: { position: 'absolute', maxWidth: '85%' },
  note: { position: 'absolute', left: 12, right: 12, backgroundColor: palette.card, borderRadius: 12, padding: 10 },
  search: { alignItems: 'center', gap: 12, minHeight: 56, borderRadius: 28, backgroundColor: palette.forest, paddingHorizontal: 20, paddingVertical: 10 },
  services: { marginBottom: 8 },
  service: { alignItems: 'center', gap: 6, minHeight: 48, paddingHorizontal: 4, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  serviceOn: { borderBottomColor: palette.ink },
  place: { minHeight: 48, alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: palette.hair },
  placeCompact: { minHeight: 48, alignItems: 'center', paddingVertical: 4, borderTopWidth: 1, borderTopColor: palette.hair },
  placeInner: { minHeight: 44, alignItems: 'center' },
  moreBadge: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, paddingHorizontal: 10, backgroundColor: palette.paper, borderWidth: 1, borderColor: palette.hair },
}));
