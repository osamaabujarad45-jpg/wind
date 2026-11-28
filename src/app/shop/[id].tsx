// One shop's catalogue (DLV-01). Weighed items say "estimate" and step by 250 g; counted ones by one. Adding from a second
// shop asks before the cart is cleared (DLV-02).
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { isolate, type Merchant, type MerchantItem } from '../../model';
import { cartGoods, clearCart, otherShop, qtyOf, setQuantity, useCart } from '../../shop-cart';
import { QtyControl, todayHours } from '../../shop-ui';
import { View } from 'react-native';
import { Badge, Button, confirm, Empty, ErrorText, fill, Header, IconButton, Loading, Row, Screen, Section, Txt, useCopy } from '../../ui';
import { useTheme } from '../../theme-context';
import { face } from '../../theme';

export default function ShopStore() {
  const { palette } = useTheme();
  const { id, destinationOrder } = useLocalSearchParams<{ id: string; destinationOrder?: string }>();
  const { c, err, language, money } = useCopy();
  const { data, error, reload } = useApi<{ merchant: Merchant; items: MerchantItem[] }>(`/shop/merchants/${Number(id)}`, 60_000);
  const cart = useCart();
  if (!data) return <Screen><Header title={c.shop} back /><Loading failed={!!error} onRetry={reload} /></Screen>;
  const m = data.merchant;
  const shopInfo = { merchantId: m.id, merchantName: m.name, city: m.city, minOrderAgorot: m.minOrderAgorot, deliveryFeeAgorot: m.deliveryFeeAgorot, serviceFeeAgorot: m.serviceFeeAgorot };
  const change = (item: MerchantItem, qty: number) => {
    if (otherShop(m.id)) confirm(fill(c.shopClearCart, { shop: isolate(cart!.merchantName) }), () => { clearCart(); setQuantity(shopInfo, item, qty); }, c.shopClearYes, c.cancel);
    else setQuantity(shopInfo, item, qty);
  };
  const sections = [...new Set(data.items.map(i => i.section))];
  const mine = cart?.merchantId === m.id ? cart : null;
  const total = money(cartGoods(mine) / 100);
  const hours = todayHours(m, c);
  const footer = mine ? <Button title={c.shopCart} trailing={total} label={fill(c.shopViewCart, { shop: m.name, total })} icon="basket-outline"
    onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  return <Screen onRefresh={reload} footer={footer}>
    <Header title={isolate(m.name)} back />
    <View style={{ gap: 6, marginBottom: 20 }}>
      <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <Badge label={m.open ? c.shopOpen : c.shopClosed} status={m.open ? 'completed' : 'requested'} icon={m.open ? 'checkmark-circle-outline' : 'time-outline'} />
        {!m.open && hours && <Txt variant="caption" style={{ flexShrink: 1 }}>{hours}</Txt>}
      </Row>
      {!m.open && <Txt>{c.shopClosedBody}</Txt>}
      <Row style={{ flexWrap: 'wrap', columnGap: 16, rowGap: 2 }}>
        <Txt variant="label">{fill(c.shopMinimum, { r: money(m.minOrderAgorot / 100) })}</Txt>
        <Txt variant="label">{fill(c.shopDeliveryFee, { r: money(m.deliveryFeeAgorot / 100) })}</Txt>
      </Row>
    </View>
    {error && <ErrorText>{err(error)}</ErrorText>}
    {!data.items.length && <Empty icon="basket-outline" title={c.shopNoItems} />}
    {sections.map(section => <View key={section} style={{ marginBottom: 20 }}>
      <Section title={isolate(section)} />
      {data.items.filter(i => i.section === section).map(item => {
        const qty = qtyOf(mine, item.id);
        const name = language === 'ar' ? item.nameAr : item.nameEn;
        return <Row key={item.id} style={{ flexWrap: 'wrap', justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: 1, borderTopColor: palette.line }}>
          <View style={{ flexGrow: 1, flexBasis: 120, minWidth: 0 }}>
            <Txt style={{ color: palette.ink, fontFamily: face.medium }}>{isolate(name)}</Txt>
            <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
              {item.byWeight ? `${fill(c.shopPerKg, { r: money(item.priceAgorot / 100) })} ${c.shopEstimateShort}` : money(item.priceAgorot / 100)}
            </Txt>
          </View>
          {qty === 0
            ? <IconButton icon="add" tone="card" edge disabled={!m.open} label={fill(c.shopAddItem, { item: name })} onPress={() => change(item, 1000)} />
            : <QtyControl item={item} qtyMilli={qty} name={name} onChange={q => change(item, q)} />}
        </Row>;
      })}
    </View>)}
  </Screen>;
}
