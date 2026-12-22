// Shop delivery: the shops a customer can order from (SRS DLV-01). Shops are found by looking: a kind by its picture, a shop by its
// cover, an item by its photo. A closed shop stays listed, says "Closed" in words with today's hours, and can still be opened to
// browse; placing an order is refused until it opens (ONE-13 applies to the whole line).
import { useDeferredValue, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { city, isCity, isolate, listSep, type Merchant, type MerchantItem } from '../../model';
import { filterMerchants, normalizeSearch } from '../../merchant-catalogue';
import { useSession } from '../../session';
import { kindOf } from '../../shop-art';
import { useCart, cartGoods } from '../../shop-cart';
import { shopKinds } from '../../shop-kinds';
import { ItemPicture, KindRail, ShopCover } from '../../shop-pictures';
import { itemPrice, todayHours } from '../../shop-ui';
import { Badge, Button, Empty, ErrorText, Field, fill, Header, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Section, Txt, useCopy, usePullRefresh } from '../../ui';
import { radius, space } from '../../theme';
import { useTheme } from '../../theme-context';
import { SkeletonList } from '../../wind-kit';

type FoundItem = MerchantItem & { merchantId: number; merchantName: string };

/** One shop: its cover, its name, and what it costs and takes to have it here. */
function ShopCard({ shop, onPress }: { shop: Merchant; onPress: () => void }) {
  const { palette, shadow } = useTheme();
  const { c, language, money } = useCopy();
  const kind = kindOf(shop), title = language === 'ar' ? kind.nameAr : kind.nameEn;
  const hours = todayHours(shop, c, listSep(language)), town = isCity(shop.city) ? city(shop.city)[language] : '';
  const fee = fill(c.shopDeliveryFee, { r: money(shop.deliveryFeeAgorot / 100) }), least = fill(c.shopMinimum, { r: money(shop.minOrderAgorot / 100) }), prep = fill(c.shopPrepTime, { n: shop.prepMinutes });
  return <Press onPress={onPress} style={[styles.card, { backgroundColor: palette.card }, shadow]}
    accessibilityLabel={[shop.name, title, shop.open ? c.shopOpen : c.shopClosed, town, hours, least, fee, prep].filter(Boolean).join(listSep(language))}>
    <ShopCover merchant={shop} height={132} style={styles.cover} />
    <View style={{ padding: space[4], gap: space[1] }}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Txt variant="h2" style={{ flexShrink: 1 }}>{isolate(shop.name)}</Txt>
        <Badge label={shop.open ? c.shopOpen : c.shopClosed} status={shop.open ? 'completed' : 'requested'} icon={shop.open ? 'checkmark-circle-outline' : 'time-outline'} />
      </Row>
      <Txt variant="caption">{[title, town, hours].filter(Boolean).join(' · ')}</Txt>
      <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{[prep, ...[fee, least].map(part => part.replaceAll(' ', '\u00a0'))].join(' · ')}</Txt>
    </View>
  </Press>;
}

export default function ShopList() {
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
  const present = useMemo(() => { const keys = new Set((all ?? []).map(shop => kindOf(shop).key)); return shopKinds.filter(item => keys.has(item.key)); }, [all]);
  const items = asked.length >= 2 ? found.data?.items ?? [] : [];
  const refreshControl = usePullRefresh(reload);
  if (!data) return <Screen><Header title={c.shop} back />{error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />}</Screen>;
  const town = isCity(data.town) ? city(data.town) : null;
  const goods = money(cartGoods(cart) / 100);
  const open = (id: number, item?: number) => router.push({ pathname: '/shop/[id]', params: { id: String(id), destinationOrder, ...(item && { item: String(item) }) } });
  const footer = cart ? <Button title={isolate(cart.merchantName)} trailing={goods} label={fill(c.shopViewCart, { shop: cart.merchantName, total: goods })} icon="basket-outline"
    onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  const header = <View>
    <Header title={c.shop} back subtitle={town ? fill(c.shopPilotTown, { town: town[language] }) : undefined} />
    {error && <ErrorText>{err(error)}</ErrorText>}
    {data.merchants.length > 0 && <Field label={c.shopSearch} value={query} onChangeText={setQuery} maxLength={60} icon="search-outline" />}
    {!query && (present.length > 1 || kind !== null) && <KindRail kinds={present} value={kind} onChange={setKind} label={c.merchantCategory} />}
    {items.length > 0 && <View style={{ marginBottom: space[5] }}>
      <Section title={c.shopItems} />
      {items.slice(0, 12).map(item => <Press key={item.id} onPress={() => open(item.merchantId, item.id)} style={{ paddingVertical: space[2] }}
        accessibilityLabel={[language === 'ar' ? item.nameAr : item.nameEn, itemPrice(item, c, money), item.merchantName].join(listSep(language))}>
        <Row gap={space[3]}>
          <ItemPicture item={item} kind={foundKind(all, item)} size={56} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant="title" numberOfLines={2}>{isolate(language === 'ar' ? item.nameAr : item.nameEn)}</Txt>
            <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{`${itemPrice(item, c, money)} · ${isolate(item.merchantName)}`}</Txt>
          </View>
        </Row>
      </Press>)}
      {shops.length > 0 && <Section title={c.shopShops} />}
    </View>}
  </View>;
  return <Screen scroll={false} footer={footer}>
    <FlatList
      data={shops}
      extraData={`${language}:${destinationOrder ?? ''}`}
      keyExtractor={shop => String(shop.id)}
      renderItem={({ item: shop }) => <ShopCard shop={shop} onPress={() => open(shop.id)} />}
      ItemSeparatorComponent={Gap}
      ListHeaderComponent={header}
      ListEmptyComponent={items.length || (asked.length >= 2 && !found.data && !found.error) ? null : <Empty icon="storefront-outline" title={c.shopNone} body={!kind && !query.trim() ? c.shopNoneBody : undefined} />}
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

const styles = StyleSheet.create({ card: { borderRadius: radius.xl, overflow: 'hidden' }, cover: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl } });
