// Shop delivery: the shops a customer can order from (SRS DLV-01). Shops are found by looking: a kind by its picture, a shop by its
// cover, an item by its photo. A closed shop stays listed, says "Closed" in words with today's hours, and can still be opened to
// browse; placing an order is refused until it opens (ONE-13 applies to the whole line).
import { useTextScale } from '../../use-text-scale';
import { useDeferredValue, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { Art } from '../../art';
import { city, isCity, isolate, listSep, type Merchant, type MerchantItem } from '../../model';
import { filterMerchants, normalizeSearch } from '../../merchant-catalogue';
import { useSession } from '../../session';
import { kindOf } from '../../shop-art';
import { useCart } from '../../shop-cart';
import { shopKinds } from '../../shop-kinds';
import { ItemPicture, KindRail, MediaPhoto, OpenSign, ShopCover, ShopFacts } from '../../shop-pictures';
import { ShopCartBar } from '../../shop-cart-bar';
import { ShopSearch } from '../../shop-search';
import { itemPrice, todayHours } from '../../shop-ui';
import { Button, Empty, ErrorText, fill, Header, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Section, Txt, useCopy, usePullRefresh } from '../../ui';
import { radius, space } from '../../theme';
import { useTheme } from '../../theme-context';
import { wrapAbove } from '../../text-scale';
import { SkeletonList } from '../../wind-kit';

type FoundItem = MerchantItem & { merchantId: number; merchantName: string };

/** One shop as its shopfront: the name over the window, then what it costs and takes to have it here. A closed one steps back to a quiet row. */
function ShopCard({ shop, onPress }: { shop: Merchant; onPress: () => void }) {
  const { palette, shadow } = useTheme();
  const { c, language, money } = useCopy();
  const large = useTextScale() > wrapAbove;
  const kind = kindOf(shop), title = language === 'ar' ? kind.nameAr : kind.nameEn;
  const hours = todayHours(shop, c, listSep(language)), town = isCity(shop.city) ? city(shop.city)[language] : '';
  const fee = fill(c.shopDeliveryFee, { r: money(shop.deliveryFeeAgorot / 100) }), least = fill(c.shopMinimum, { r: money(shop.minOrderAgorot / 100) }), prep = fill(c.shopPrepTime, { n: shop.prepMinutes });
  const label = [shop.name, title, shop.open ? c.shopOpen : c.shopClosed, town, hours, least, fee, prep].filter(Boolean).join(listSep(language));
  if (!shop.open) return <Press onPress={onPress} accessibilityLabel={label} style={[styles.card, styles.closed, { borderColor: palette.field }]}>
    <Row gap={space[3]}>
      <View style={[styles.closedPicture, { backgroundColor: palette.muted }]}>
        <View style={{ opacity: 0.6 }}><Art name={kind.art} size={52} /></View>
        {!!shop.cover && <MediaPhoto photo={shop.cover} style={{ opacity: 0.6 }} />}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt variant="title" style={{ color: palette.secondary }}>{isolate(shop.name)}</Txt>
        <Row gap={space[3]} style={large ? { flexWrap: 'wrap', rowGap: 0 } : undefined}><OpenSign shop={shop} />{!!hours && hours !== c.shopClosedToday && <Txt variant="caption" style={{ flexShrink: 1, fontVariant: ['tabular-nums'] }}>{hours}</Txt>}</Row>
        <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{[title, fee, least].join(' · ')}</Txt>
      </View>
    </Row>
  </Press>;
  return <Press onPress={onPress} accessibilityLabel={label} style={[styles.card, { backgroundColor: palette.card }, shadow]}>
    <Row gap={space[3]} style={[styles.sign, large && { flexWrap: 'wrap' }]}>
      <View style={{ flex: 1, minWidth: 140 }}>
        <Txt variant="h1">{isolate(shop.name)}</Txt>
        <Txt variant="caption">{[title, town].filter(Boolean).join(' · ')}</Txt>
      </View>
      <View style={{ paddingTop: large ? 0 : space[2], flexShrink: 1 }}><OpenSign shop={shop} /></View>
    </Row>
    <ShopCover merchant={shop} height={112} />
    <View style={styles.facts}><ShopFacts shop={shop} /></View>
  </Press>;
}

export default function ShopList() {
  const { palette, shadow } = useTheme();
  const { c, err, language, money } = useCopy();
  const { me } = useSession();
  const { destinationOrder } = useLocalSearchParams<{ destinationOrder?: string }>();
  const { data, error, reload } = useApi<{ town: string | null; merchants: Merchant[] }>('/shop/merchants', 60_000);
  const cart = useCart(me?.user.id ?? null);
  const [kind, setKind] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Shops answer as you type from the list already here; items need the server, one letter is not a question.
  const asked = useDeferredValue(normalizeSearch(query));
  const found = useApi<{ merchants: Merchant[]; items: FoundItem[] }>(asked.length >= 2 ? `/shop/search?q=${encodeURIComponent(asked)}` : null, 60_000);
  const all = data?.merchants;
  const shops = useMemo(() => filterMerchants(all ?? [], 'all', query).filter(shop => !kind || kindOf(shop).key === kind), [all, kind, query]);
  // Shops that can take an order now come first; the server's own order holds inside each half.
  const listed = useMemo(() => [...shops].sort((a, b) => Number(b.open) - Number(a.open)), [shops]);
  const present = useMemo(() => { const keys = new Set((all ?? []).map(shop => kindOf(shop).key)); return shopKinds.filter(item => keys.has(item.key)); }, [all]);
  const items = asked.length >= 2 ? found.data?.items ?? [] : [];
  const narrowed = !!kind || !!query.trim();
  const refreshControl = usePullRefresh(reload);
  if (!data) return <Screen><Header title={c.shop} back />{error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />}</Screen>;
  const town = isCity(data.town) ? city(data.town) : null;
  const open = (id: number, item?: number) => router.push({ pathname: '/shop/[id]', params: { id: String(id), destinationOrder, ...(item && { item: String(item) }) } });
  const footer = cart ? <ShopCartBar cart={cart} title={isolate(cart.merchantName)}
    onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  const header = <View>
    <Header title={c.shop} back subtitle={town ? fill(c.shopPilotTown, { town: town[language] }) : undefined} />
    {error && <ErrorText>{err(error)}</ErrorText>}
    {data.merchants.length > 0 && <ShopSearch label={c.shopSearch} value={query} onChangeText={setQuery} />}
    {!query && (present.length > 1 || kind !== null) && <KindRail kinds={present} value={kind} onChange={setKind} label={c.merchantCategory} />}
    {items.length > 0 && <View style={{ marginBottom: space[5] }}>
      <Section title={c.shopItems} />
      <View style={[styles.found, { backgroundColor: palette.card }, shadow]}>
      {items.slice(0, 12).map((item, i) => <Press key={item.id} onPress={() => open(item.merchantId, item.id)} style={[{ paddingVertical: space[2] }, i > 0 && { borderTopWidth: 1, borderTopColor: palette.hair }]}
        accessibilityLabel={[language === 'ar' ? item.nameAr : item.nameEn, itemPrice(item, c, money), item.merchantName].join(listSep(language))}>
        <Row gap={space[3]}>
          <ItemPicture item={item} kind={foundKind(all, item)} size={56} />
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
      renderItem={({ item: shop }) => <ShopCard shop={shop} onPress={() => open(shop.id)} />}
      ItemSeparatorComponent={Gap}
      ListHeaderComponent={header}
      ListEmptyComponent={items.length || (asked.length >= 2 && !found.data && !found.error) ? null : <Empty icon="storefront-outline" title={c.shopNone} body={!narrowed ? c.shopNoneBody : undefined}
        action={narrowed ? <Button title={c.seeAll} variant="soft" onPress={() => { setKind(null); setQuery(''); }} /> : <Button title={c.home} variant="soft" onPress={() => router.navigate('/')} />} />}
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
  sign: { alignItems: 'flex-start', justifyContent: 'space-between', paddingHorizontal: space[4], paddingTop: space[3], paddingBottom: space[3], rowGap: 0 },
  facts: { paddingHorizontal: space[4], paddingVertical: space[3] },
  found: { borderRadius: radius.lg, paddingHorizontal: space[3], marginBottom: space[5] },
  closed: { borderWidth: 1, padding: space[3] },
  closedPicture: { width: 72, height: 72, borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
