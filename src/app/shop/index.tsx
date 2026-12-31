// Shop delivery: the shops a customer can order from (SRS DLV-01). Shops are found by looking: a kind by its picture, a shop by its
// cover, an item by its photo. A closed shop stays listed, says "Closed" in words with today's hours, and can still be opened to
// browse; placing an order is refused until it opens (ONE-13 applies to the whole line).
import { useTextScale } from '../../use-text-scale';
import { useDeferredValue, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { aloud, city, distanceKm, isCity, isolate, listSep, readShopFix, type Merchant, type MerchantItem, type Order } from '../../model';
import { filterMerchants, normalizeSearch } from '../../merchant-catalogue';
import { useSession } from '../../session';
import { kindOf } from '../../shop-art';
import { useCart } from '../../shop-cart';
import { shopKinds } from '../../shop-kinds';
import { ItemPicture, KindRail, MediaPhoto, OpenSign, ShopCover } from '../../shop-pictures';
import { ShopCartBar } from '../../shop-cart-bar';
import { ShopSearch } from '../../shop-search';
import { itemPrice, reorderShop, todayHours } from '../../shop-ui';
import { shopEta } from '../../shop-eta';
import { Button, Empty, ErrorText, fill, FilterChips, Header, ListRow, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Section, Txt, useCopy, usePullRefresh } from '../../ui';
import { radius, space } from '../../theme';
import { useTheme } from '../../theme-context';
import { wrapAbove } from '../../text-scale';
import { SkeletonList } from '../../wind-kit';

type FoundItem = MerchantItem & { merchantId: number; merchantName: string };

const kindIcons = {
  restaurant: 'restaurant-outline', grill: 'flame-outline', bakery: 'bag-handle-outline', sweets: 'gift-outline', cafe: 'restaurant-outline',
  grocery: 'basket-outline', produce: 'bag-outline', butcher: 'restaurant-outline', electronics: 'phone-portrait-outline', clothes: 'pricetag-outline',
  home: 'home-outline', flowers: 'gift-outline', books: 'school-outline', 'personal-care': 'medkit-outline', other: 'storefront-outline',
} as const;

/** One shop as its shopfront: the name over the window, then what it costs and takes to have it here. A closed one steps back to a quiet row. */
function ShopCard({ shop, onPress, distance }: { shop: Merchant; onPress: () => void; distance?: number }) {
  const { palette, shadow } = useTheme();
  const { c, language, money } = useCopy();
  const large = useTextScale() > wrapAbove;
  const kind = kindOf(shop), title = language === 'ar' ? kind.nameAr : kind.nameEn;
  const hours = todayHours(shop, c, listSep(language)), town = isCity(shop.city) ? city(shop.city)[language] : '';
  const fee = fill(c.shopDeliveryFee, { r: money(shop.deliveryFeeAgorot / 100) }), least = fill(c.shopMinimum, { r: money(shop.minOrderAgorot / 100) }), eta = shopEta({ prepMinutes: shop.prepMinutes, busyExtraMinutes: shop.busyExtraMinutes });
  const ratingLabel = shop.rating == null ? '' : fill(c.shopRated, { r: shop.rating.toFixed(1), n: shop.ratingCount ?? 0 });
  const rating = shop.rating == null ? '' : `★ ${shop.rating.toFixed(1)}${shop.ratingCount == null ? '' : ` (${shop.ratingCount})`}`;
  const icon = kindIcons[kind.key];
  const km = distance == null ? '' : fill(c.shopKmAway, { n: distance.toFixed(1) });
  const label = [shop.name, title, shop.open ? c.shopOpen : c.shopClosed, town, hours, rating, km, fill(c.shopEta, { a: eta.low, b: eta.high }), fee, least].filter(Boolean).join(listSep(language));
  if (!shop.open) return <Press onPress={onPress} accessibilityLabel={label} style={[styles.card, styles.closed, { borderColor: palette.hair, backgroundColor: palette.card }]}>
    <Row gap={space[3]}>
      <View style={[styles.closedPicture, { backgroundColor: palette.muted }]}>
        {shop.cover ? <MediaPhoto photo={shop.cover} style={{ opacity: 0.6 }} /> : <Ionicons name={icon} size={28} color={palette.secondary} />}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt variant="title" style={{ color: palette.secondary }}>{isolate(shop.name)}</Txt>
        <Row gap={space[3]} style={large ? { flexWrap: 'wrap', rowGap: 0 } : undefined}><OpenSign shop={shop} />{!!hours && hours !== c.shopClosedToday && <Txt variant="caption" style={{ flexShrink: 1, fontVariant: ['tabular-nums'] }}>{hours}</Txt>}</Row>
      <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{[title, fill(c.shopEta, { a: eta.low, b: eta.high }), fee, least].join(' · ')}</Txt>
      </View>
    </Row>
  </Press>;
  return <Press onPress={onPress} accessibilityLabel={label} style={[styles.card, { backgroundColor: palette.card }, shadow]}>
    {shop.cover ? <ShopCover merchant={shop} customer height={132} style={styles.cover} /> : <Row gap={space[3]} style={styles.noPhotoRow}>
      <View style={[styles.neutralCover, { backgroundColor: palette.muted }]}><Ionicons name={icon} size={28} color={palette.ink} /></View>
      <View style={styles.cardFacts}>
        <Txt variant="h1">{isolate(shop.name)}</Txt>
        <Row gap={space[2]} style={{ flexWrap: 'wrap' }}><OpenSign shop={shop} /><Txt variant="caption">{[title, town].filter(Boolean).join(' · ')}</Txt></Row>
        {!!rating && <Txt variant="caption" accessibilityLabel={aloud(ratingLabel)} style={{ fontVariant: ['tabular-nums'] }}>{[rating, km].filter(Boolean).join(' · ')}</Txt>}
        <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{[fill(c.shopEta, { a: eta.low, b: eta.high }), fee, least].join(' · ')}</Txt>
      </View>
    </Row>}
    {!!shop.cover && <View style={styles.facts}>
      <Txt variant="h1">{isolate(shop.name)}</Txt>
      <Row gap={space[2]} style={{ flexWrap: 'wrap' }}><OpenSign shop={shop} /><Txt variant="caption">{[title, town].filter(Boolean).join(' · ')}</Txt></Row>
      {!!rating && <Txt variant="caption" accessibilityLabel={aloud(ratingLabel)} style={{ fontVariant: ['tabular-nums'] }}>{[rating, km].filter(Boolean).join(' · ')}</Txt>}
      <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{[fill(c.shopEta, { a: eta.low, b: eta.high }), fee, least].join(' · ')}</Txt>
    </View>}
  </Press>;
}

export default function ShopList() {
  const { palette, shadow } = useTheme();
  const { c, err, language, money } = useCopy();
  const { me } = useSession();
  const { destinationOrder } = useLocalSearchParams<{ destinationOrder?: string }>();
  const { data, error, reload } = useApi<{ town: string | null; merchants: Merchant[] }>('/shop/merchants', 60_000);
  const { data: orders } = useApi<Order[]>('/orders', 60_000);
  const cart = useCart(me?.user.id ?? null);
  const [kind, setKind] = useState<string | null>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [reorderBusy, setReorderBusy] = useState(false);
  const [reorderError, setReorderError] = useState('');
  const [query, setQuery] = useState('');
  // Shops answer as you type from the list already here; items need the server, one letter is not a question.
  const asked = useDeferredValue(normalizeSearch(query));
  const found = useApi<{ merchants: Merchant[]; items: FoundItem[] }>(asked.length >= 2 ? `/shop/search?q=${encodeURIComponent(asked)}` : null, 60_000);
  const all = data?.merchants;
  const shops = useMemo(() => filterMerchants(all ?? [], 'all', query).filter(shop => !kind || kindOf(shop).key === kind), [all, kind, query]);
  // Shops that can take an order now come first; the server's own order holds inside each half.
  const listed = useMemo(() => [...shops].filter(shop => !openOnly || shop.open).sort((a, b) => Number(b.open) - Number(a.open)), [shops, openOnly]);
  const present = useMemo(() => { const keys = new Set((all ?? []).map(shop => kindOf(shop).key)); return shopKinds.filter(item => keys.has(item.key)); }, [all]);
  const orderAgain = useMemo(() => {
    if (!orders || !all) return null;
    return orders.filter(order => order.service === 'shop' && order.status === 'completed' && order.shop && all.some(shop => shop.id === order.shop!.merchantId && shop.open))
      .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
  }, [all, orders]);
  const fix = me?.user.id == null ? null : readShopFix(me.user.id);
  const items = asked.length >= 2 ? found.data?.items ?? [] : [];
  const narrowed = !!kind || !!query.trim() || openOnly;
  const refreshControl = usePullRefresh(reload);
  if (!data) return <Screen><Header title={c.shop} back />{error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />}</Screen>;
  const town = isCity(data.town) ? city(data.town) : null;
  const open = (id: number, item?: number) => router.push({ pathname: '/shop/[id]', params: { id: String(id), destinationOrder, ...(item && { item: String(item) }) } });
  const footer = cart ? <ShopCartBar cart={cart} title={isolate(cart.merchantName)}
    onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  const header = <View>
    <Header title={c.shop} back subtitle={town ? fill(c.shopPilotTown, { town: town[language] }) : undefined} />
    {error && <ErrorText>{err(error)}</ErrorText>}
    {reorderError && <ErrorText>{reorderError}</ErrorText>}
    {data.merchants.length > 0 && <ShopSearch label={c.shopSearch} value={query} onChangeText={setQuery} />}
    {!query && <Row gap={space[2]} style={{ alignItems: 'center', flexWrap: 'wrap', marginBottom: space[1] }}>
      {(present.length > 1 || kind !== null) && <KindRail kinds={present} value={kind} onChange={setKind} label={c.merchantCategory} />}
      <FilterChips label={c.shopOpenNow} value={openOnly ? 'open' : ''} onChange={() => setOpenOnly(now => !now)} items={[{ key: 'open', label: c.shopOpenNow }]} />
    </Row>}
    {!query && orderAgain && <ListRow icon="refresh-outline" label={c.shopOrderAgain} value={isolate(orderAgain.shop!.merchantName)} loading={reorderBusy} onPress={() => {
      if (reorderBusy) return;
      setReorderBusy(true); setReorderError('');
      void reorderShop(orderAgain, { c, language, money, err }, setReorderError).finally(() => setReorderBusy(false));
    }} />}
    {items.length > 0 && <View style={{ marginBottom: space[5] }}>
      <Section title={c.shopItems} />
      <View style={[styles.found, { backgroundColor: palette.card }, shadow]}>
      {items.slice(0, 12).map((item, i) => <Press key={item.id} onPress={() => open(item.merchantId, item.id)} style={[{ paddingVertical: space[2] }, i > 0 && { borderTopWidth: 1, borderTopColor: palette.hair }]}
        accessibilityLabel={[language === 'ar' ? item.nameAr : item.nameEn, itemPrice(item, c, money), item.merchantName].join(listSep(language))}>
        <Row gap={space[3]}>
          <ItemPicture item={item} kind={foundKind(all, item)} size={56} neutral />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant="title" numberOfLines={2}>{isolate(language === 'ar' ? item.nameAr : item.nameEn)}</Txt>
            <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{`${itemPrice(item, c, money)} · ${isolate(item.merchantName)}`}</Txt>
          </View>
        </Row>
      </Press>)}
      </View>
      {shops.length > 0 && <Section title={c.shopShops} />}
    </View>}
  </View>;
  return <Screen scroll={false} footer={footer}>
    <FlatList
      data={listed}
      extraData={`${language}:${destinationOrder ?? ''}`}
      keyExtractor={shop => String(shop.id)}
      renderItem={({ item: shop }) => <ShopCard shop={shop} distance={fix ? distanceKm(fix.point, shop.point) : undefined} onPress={() => open(shop.id)} />}
      ItemSeparatorComponent={Gap}
      ListHeaderComponent={header}
      ListEmptyComponent={items.length || (asked.length >= 2 && !found.data && !found.error) ? null : <Empty icon="storefront-outline" title={c.shopNone} body={!narrowed ? c.shopNoneBody : undefined}
        action={narrowed ? <Button title={c.seeAll} variant="soft" onPress={() => { setKind(null); setQuery(''); setOpenOnly(false); }} /> : <Button title={c.home} variant="soft" onPress={() => router.navigate('/')} />} />}
      refreshControl={refreshControl}
      style={screenScrollStyle}
      contentContainerStyle={screenContentStyle}
      initialNumToRender={5}
      maxToRenderPerBatch={6}
      windowSize={7}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />
  </Screen>;
}
const Gap = () => <View style={{ height: space[4] }} />;
const foundKind = (shops: Merchant[] | undefined, item: FoundItem) => kindOf(shops?.find(shop => shop.id === item.merchantId) ?? { category: 'goods' });

const styles = StyleSheet.create({
  card: { borderRadius: radius.xl, overflow: 'hidden' },
  cover: { borderRadius: radius.xl },
  neutralCover: { height: 72, width: 72, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', marginHorizontal: space[4], marginTop: space[3] },
  noPhotoRow: { alignItems: 'flex-start' },
  cardFacts: { flex: 1, minWidth: 0, paddingTop: space[3], paddingHorizontal: space[3], paddingBottom: space[3] },
  facts: { paddingHorizontal: space[4], paddingVertical: space[3] },
  found: { borderRadius: radius.lg, paddingHorizontal: space[3], marginBottom: space[5] },
  closed: { borderWidth: 1, padding: space[3] },
  closedPicture: { width: 72, height: 72, borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
