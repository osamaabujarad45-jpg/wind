// The cart while a customer is still choosing: how many things, from which shop or to which page, and what they come to.
import { useTextScale } from './use-text-scale';
import { StyleSheet, View } from 'react-native';
import { cartGoods, type Cart } from './shop-cart';
import { radius, sizes, space } from './theme';
import { useTheme } from './theme-context';
import { wrapAbove } from './text-scale';
import { fill, Press, Txt, useCopy } from './ui';

/** Counted things one by one; a weighed one is one thing. */
export const cartCount = (cart: Pick<Cart, 'lines'>) => cart.lines.reduce((n, line) => n + (line.byWeight ? 1 : line.qtyMilli / 1000), 0);

export function ShopCartBar({ cart, title, onPress }: { cart: Cart; title: string; onPress: () => void }) {
  const { palette } = useTheme();
  const { c, money, row } = useCopy();
  const large = useTextScale() > wrapAbove;
  const goods = cartGoods(cart), total = money(goods / 100), short = cart.minOrderAgorot - goods;
  return <View style={{ gap: space[2] }}>
    {short > 0 && <Txt variant="caption">{fill(c.shopBelowMinimum, { r: money(short / 100) })}</Txt>}
    <Press onPress={onPress} accessibilityLabel={fill(c.shopViewCart, { shop: cart.merchantName, total })} style={[styles.bar, { flexDirection: row, backgroundColor: palette.forest }]}>
      <View style={[styles.count, { backgroundColor: palette.onFill }]}><Txt variant="label" center style={{ color: palette.forest, fontVariant: ['tabular-nums'] }}>{cartCount(cart)}</Txt></View>
      <Txt variant="title" numberOfLines={large ? 2 : 1} style={{ flex: 1, color: palette.onFill }}>{title}</Txt>
      <Txt variant="title" style={{ color: palette.onFill, fontVariant: ['tabular-nums'] }}>{total}</Txt>
    </Press>
  </View>;
}

const styles = StyleSheet.create({
  bar: { minHeight: sizes.controlLg, borderRadius: radius.md, alignItems: 'center', gap: space[3], paddingHorizontal: space[3], paddingVertical: space[2] },
  count: { minWidth: 32, minHeight: 32, borderRadius: radius.sm, paddingHorizontal: space[1], alignItems: 'center', justifyContent: 'center' },
});
