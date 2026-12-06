// Shop delivery: the shops a customer can order from (SRS DLV-01). A closed shop stays listed, says "Closed" in words with
// today's hours, and can still be opened to browse; placing an order is refused until it opens (ONE-13 applies to the whole line).
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { city, isCity, isolate, listSep, shopCategories, type Merchant, type ShopCategory } from '../../model';
import { filterMerchants } from '../../merchant-catalogue';
import { useSession } from '../../session';
import { useCart, cartGoods } from '../../shop-cart';
import { todayHours } from '../../shop-ui';
import { Badge, Button, Empty, ErrorText, Field, fill, Header, Loading, Press, Row, Screen, Txt, useCopy } from '../../ui';
import { useTheme } from '../../theme-context';

export default function ShopList() {
  const { palette } = useTheme();
  const { c, err, language, money } = useCopy();
  const { me } = useSession();
  const { destinationOrder } = useLocalSearchParams<{ destinationOrder?: string }>();
  const { data, error, reload } = useApi<{ town: string | null; merchants: Merchant[] }>('/shop/merchants', 60_000);
  const cart = useCart(me?.user.id ?? null);
  const [category, setCategory] = useState<ShopCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const allMerchants = data?.merchants;
  const merchants = useMemo(() => filterMerchants(allMerchants ?? [], category, query), [allMerchants, category, query]);
  if (!data) return <Screen><Header title={c.shop} back /><Loading failed={!!error} onRetry={reload} /></Screen>;
  const today = (m: Merchant, spoken = false) => todayHours(m, c, listSep(language), spoken);
  const categories = shopCategories.filter(value => category === value || data.merchants.some(merchant => merchant.category === value));
  const town = isCity(data.town) ? city(data.town) : null;
  const footer = cart ? <Button title={fill(c.shopViewCart, { shop: isolate(cart.merchantName), total: money(cartGoods(cart) / 100) })} label={fill(c.shopViewCart, { shop: cart.merchantName, total: money(cartGoods(cart) / 100) })} icon="basket-outline"
    onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  return <Screen onRefresh={reload} footer={footer}>
    <Header title={c.shop} back subtitle={town ? fill(c.shopPilotTown, { town: town[language] }) : undefined} />
    {error && <ErrorText>{err(error)}</ErrorText>}
    {data.merchants.length >= 4 && <View style={{ marginBottom: 8 }}>
      <Field label={c.shopSearch} value={query} onChangeText={setQuery} maxLength={60} />
    </View>}
    {(categories.length > 1 || category !== 'all') && <View accessibilityRole="radiogroup" accessibilityLabel={c.merchantCategory}>
      <Row style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        {(['all', ...categories] as const).map(value => {
          const label = value === 'all' ? c.all : c[`shopCat_${value}`];
          return <Press key={value} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: category === value }}
            onPress={() => setCategory(value)}
            style={{ minHeight: 44, borderBottomWidth: 2, borderBottomColor: category === value ? palette.olive : 'transparent', justifyContent: 'center', paddingHorizontal: 8 }}>
            <Txt variant="label">{label}</Txt>
          </Press>;
        })}
      </Row>
    </View>}
    {!merchants.length && <Empty icon="storefront-outline" title={c.shopNone} body={category === 'all' && !query.trim() ? c.shopNoneBody : undefined} />}
    {merchants.map(m => <Press key={m.id} onPress={() => router.push({ pathname: '/shop/[id]', params: { id: String(m.id), destinationOrder } })}
      style={{ paddingVertical: 16, borderTopWidth: 1, borderTopColor: palette.line, gap: 6 }}
      accessibilityLabel={[m.name, c[`shopCat_${m.category}`], m.open ? c.shopOpen : c.shopClosed, isCity(m.city) && city(m.city)[language], today(m, true),
        fill(c.shopMinimum, { r: money(m.minOrderAgorot / 100) }), fill(c.shopDeliveryFee, { r: money(m.deliveryFeeAgorot / 100) }),
        fill(c.shopPrepTime, { n: m.prepMinutes })].filter(Boolean).join(listSep(language))}>
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <Txt variant="h2" style={{ flexShrink: 1 }}>{isolate(m.name)}</Txt>
          <Badge label={m.open ? c.shopOpen : c.shopClosed} status={m.open ? 'completed' : 'requested'} icon={m.open ? 'checkmark-circle-outline' : 'time-outline'} />
        </Row>
        <Txt variant="caption">{[c[`shopCat_${m.category}`], isCity(m.city) && city(m.city)[language]].filter(Boolean).join(' · ')}</Txt>
        <View style={{ gap: 2 }}>
          <Row style={{ flexWrap: 'wrap', columnGap: 16, rowGap: 2 }}>
            <Txt variant="label">{fill(c.shopMinimum, { r: money(m.minOrderAgorot / 100) })}</Txt>
            <Txt variant="label">{fill(c.shopDeliveryFee, { r: money(m.deliveryFeeAgorot / 100) })}</Txt>
          </Row>
          <Txt variant="caption">{[fill(c.shopPrepTime, { n: m.prepMinutes }), today(m)].filter(Boolean).join(' · ')}</Txt>
        </View>
    </Press>)}
  </Screen>;
}
