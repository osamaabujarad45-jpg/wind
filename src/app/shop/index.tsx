// Shop delivery: the shops a customer can order from (SRS DLV-01). A closed shop stays listed, says "Closed" in words with
// today's hours, and can still be opened to browse; placing an order is refused until it opens (ONE-13 applies to the whole line).
import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { city, isCity, isolate, listSep, shopCategories, type Merchant, type ShopCategory } from '../../model';
import { filterMerchants } from '../../merchant-catalogue';
import { useSession } from '../../session';
import { useCart, cartGoods } from '../../shop-cart';
import { todayHours } from '../../shop-ui';
import { Badge, Button, Choices, Empty, ErrorText, Field, fill, Header, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Txt, useCopy, usePullRefresh } from '../../ui';
import { space } from '../../theme';
import { useTheme } from '../../theme-context';
import { ShopFront, SkeletonList } from '../../wind-kit';
import { Photo } from '../../photo-input';

export default function ShopList() {
  const { palette } = useTheme();
  const { c, err, language, money } = useCopy();
  const { me } = useSession();
  const { destinationOrder } = useLocalSearchParams<{ destinationOrder?: string }>();
  const { data, error, reload } = useApi<{ town: string | null; merchants: Merchant[] }>('/shop/merchants', 60_000);
  const cart = useCart(me?.user.id ?? null);
  const [category, setCategory] = useState<ShopCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const search = useApi<{ merchants: Merchant[]; items: Array<{ merchantId: number }> }>(query.trim() ? `/shop/search?q=${encodeURIComponent(query.trim())}` : null, 60_000);
  const allMerchants = data?.merchants;
  const merchants = useMemo(() => query.trim() ? filterMerchants(search.data?.merchants ?? [], category, '') : filterMerchants(allMerchants ?? [], category, query), [allMerchants, category, query, search.data?.merchants]);
  const refreshControl = usePullRefresh(reload);
  if (!data) return <Screen><Header title={c.shop} back />{error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />}</Screen>;
  const today = (m: Merchant) => todayHours(m, c, listSep(language));
  const categories = shopCategories.filter(value => category === value || data.merchants.some(merchant => merchant.category === value));
  const town = isCity(data.town) ? city(data.town) : null;
  const footer = cart ? <Button title={fill(c.shopViewCart, { shop: isolate(cart.merchantName), total: money(cartGoods(cart) / 100) })} label={fill(c.shopViewCart, { shop: cart.merchantName, total: money(cartGoods(cart) / 100) })} icon="basket-outline"
    onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  const header = <View>
    <Header title={c.shop} back subtitle={town ? fill(c.shopPilotTown, { town: town[language] }) : undefined} />
    {error && <ErrorText>{err(error)}</ErrorText>}
    {data.merchants.length >= 4 && <View style={{ marginBottom: space[2] }}>
      <Field label={c.shopSearch} value={query} onChangeText={setQuery} maxLength={60} />
    </View>}
    {(categories.length > 1 || category !== 'all') && <View style={{ marginBottom: space[3] }}>
      <Choices tabs="underline" label={c.merchantCategory} items={(['all', ...categories] as const).map(value => ({ key: value, label: value === 'all' ? c.all : c[`shopCat_${value}`] }))} value={category} onChange={setCategory} />
    </View>}
  </View>;
  return <Screen scroll={false} footer={footer}>
    <FlatList
      data={merchants}
      extraData={`${language}:${destinationOrder ?? ''}`}
      keyExtractor={m => String(m.id)}
      renderItem={({ item: m }) => <Press onPress={() => router.push({ pathname: '/shop/[id]', params: { id: String(m.id), destinationOrder } })}
        style={{ paddingVertical: space[4], borderTopWidth: 1, borderTopColor: palette.line }}
        accessibilityLabel={[m.name, c[`shopCat_${m.category}`], m.open ? c.shopOpen : c.shopClosed, isCity(m.city) && city(m.city)[language], today(m),
          fill(c.shopMinimum, { r: money(m.minOrderAgorot / 100) }), fill(c.shopDeliveryFee, { r: money(m.deliveryFeeAgorot / 100) }),
          fill(c.shopPrepTime, { n: m.prepMinutes })].filter(Boolean).join(listSep(language))}>
        <Row gap={space[4]} style={{ alignItems: 'flex-start' }}>
          {m.cover ? <Photo uri={m.cover} alt={m.name} size={72} /> : <ShopFront category={m.category} kind={m.kind} open={m.open} />}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <Txt variant="h2" style={{ flexShrink: 1 }}>{isolate(m.name)}</Txt>
              <Badge label={m.open ? c.shopOpen : c.shopClosed} status={m.open ? 'completed' : 'requested'} icon={m.open ? 'checkmark-circle-outline' : 'time-outline'} />
            </Row>
            <Txt variant="caption">{[c[`shopCat_${m.category}`], isCity(m.city) && city(m.city)[language]].filter(Boolean).join(' · ')}</Txt>
            <Txt variant="label" style={{ marginTop: space[1], fontVariant: ['tabular-nums'] }}>{[fill(c.shopDeliveryFee, { r: money(m.deliveryFeeAgorot / 100) }), fill(c.shopMinimum, { r: money(m.minOrderAgorot / 100) })].join(' · ')}</Txt>
            <Txt variant="caption">{[fill(c.shopPrepTime, { n: m.prepMinutes }), today(m)].filter(Boolean).join(' · ')}</Txt>
          </View>
        </Row>
      </Press>}
      ListHeaderComponent={header}
      ListEmptyComponent={<Empty icon="storefront-outline" title={c.shopNone} body={category === 'all' && !query.trim() ? c.shopNoneBody : undefined} />}
      refreshControl={refreshControl}
      style={screenScrollStyle}
      contentContainerStyle={screenContentStyle}
      initialNumToRender={12}
      maxToRenderPerBatch={10}
      windowSize={7}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />
  </Screen>;
}
