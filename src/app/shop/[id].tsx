// One shop's catalogue (DLV-01). Weighed items say "estimate" and step by 250 g; counted ones by one. Adding from a second
// shop asks before the cart is cleared (DLV-02).
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { isolate, listSep, type Merchant, type MerchantItem } from '../../model';
import { filterCatalogueItems } from '../../merchant-catalogue';
import { useSession } from '../../session';
import { cartGoods, clearCart, otherShop, qtyOf, setQuantity, setVariantQuantity, useCart } from '../../shop-cart';
import { priceItemWithVariants, type ItemVariantGroup, type VariantSelection } from '../../shop-variants';
import { QtyControl, todayHours } from '../../shop-ui';
import { View } from 'react-native';
import { Badge, Button, confirm, Empty, ErrorText, Field, FilterChips, fill, Header, IconButton, Loading, Row, Screen, Section, Txt, useCopy } from '../../ui';
import { useTheme } from '../../theme-context';
import { face, space } from '../../theme';
import { SkeletonCard, SkeletonList } from '../../wind-kit';

function defaultRequiredVariants(groups?: readonly ItemVariantGroup[]): VariantSelection[] | null {
  if (!groups?.length) return null;
  const selections: VariantSelection[] = [];
  for (const g of groups) {
    if (!g.required) continue;
    const availableOpts = g.options.filter(o => o.available).slice(0, g.minSelect).map(o => o.id);
    if (availableOpts.length < g.minSelect) return null;
    selections.push({ groupId: g.id, optionIds: availableOpts });
  }
  return selections.length ? selections : null;
}

function applyItemQty(shopInfo: Parameters<typeof setQuantity>[0], item: MerchantItem, qty: number) {
  const reqVariants = defaultRequiredVariants(item.variantGroups);
  if (reqVariants) setVariantQuantity(shopInfo, item, reqVariants, qty);
  else if (!item.variantGroups?.some(g => g.required)) setQuantity(shopInfo, item, qty);
}

type CatalogueItemRowProps = {
  item: MerchantItem;
  qty: number;
  merchantOpen: boolean;
  name: string;
  priceText: string;
  addLabel: string;
  unavailableText: string;
  inkColor: string;
  secondaryColor: string;
  warnColor: string;
  lineColor: string;
  onChange: (item: MerchantItem, qty: number) => void;
};

const CatalogueItemRow = memo(function CatalogueItemRow({
  item, qty, merchantOpen, name, priceText, addLabel, unavailableText, inkColor, secondaryColor, warnColor, lineColor, onChange,
}: CatalogueItemRowProps) {
  const onAdd = useCallback(() => onChange(item, 1000), [onChange, item]);
  const onQtyChange = useCallback((q: number) => onChange(item, q), [onChange, item]);
  // The catalogue API currently omits unavailable rows; keep this defensive guard for cached/in-cart rows
  // so sold-out or closed-shop items cannot be added or increased while still allowing decrease and removal.
  const available = item.available !== false;
  return <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between', paddingVertical: space[2], borderTopWidth: 1, borderTopColor: lineColor }}>
    <View style={{ flexGrow: 1, flexBasis: 120, minWidth: 0 }}>
      <Txt style={{ color: available ? inkColor : secondaryColor, fontFamily: face.medium }}>{isolate(name)}</Txt>
      <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{priceText}</Txt>
      {!available && <Txt variant="caption" style={{ color: warnColor }}>{unavailableText}</Txt>}
    </View>
    {qty === 0
      ? <IconButton icon="add" tone="card" edge disabled={!merchantOpen || !available} label={addLabel} onPress={onAdd} />
      : <QtyControl item={item} qtyMilli={qty} name={name} canIncrease={merchantOpen && available} onChange={onQtyChange} />}
  </Row>;
});

export default function ShopStore() {
  const { palette } = useTheme();
  const { id, destinationOrder } = useLocalSearchParams<{ id: string; destinationOrder?: string }>();
  const { c, err, language, money } = useCopy();
  const { me } = useSession();
  const { data, error, reload } = useApi<{ merchant: Merchant; items: MerchantItem[] }>(`/shop/merchants/${Number(id)}`, 60_000);
  const cart = useCart(me?.user.id ?? null);
  // Scope search and section filters to the active store id so navigating between stores always resets cleanly.
  const [filterState, setFilterState] = useState<{ forId: string | undefined; query: string; section: string }>({ forId: id, query: '', section: '' });
  const query = filterState.forId === id ? filterState.query : '';
  const sectionFilter = filterState.forId === id ? filterState.section : '';
  const setQuery = (next: string) => setFilterState(cur => ({ forId: id, query: next, section: cur.forId === id ? cur.section : '' }));
  const setSectionFilter = (next: string) => setFilterState(cur => ({ forId: id, query: cur.forId === id ? cur.query : '', section: next }));

  const allSections = useMemo(() => [...new Set((data?.items ?? []).map(i => i.section))], [data?.items]);
  const activeSection = sectionFilter && allSections.includes(sectionFilter) ? sectionFilter : '';

  const groupedSections = useMemo(() => {
    const items = filterCatalogueItems(data?.items ?? [], query, 'all', activeSection);
    if (!items.length) return [] as { section: string; items: MerchantItem[] }[];
    const bySection = new Map<string, MerchantItem[]>();
    for (const item of items) {
      const list = bySection.get(item.section);
      if (list) list.push(item);
      else bySection.set(item.section, [item]);
    }
    return Array.from(bySection, ([section, sectionItems]) => ({ section, items: sectionItems }));
  }, [data?.items, query, activeSection]);

  const latest = useRef({ merchant: data?.merchant, cart, c });
  useLayoutEffect(() => { latest.current = { merchant: data?.merchant, cart, c }; }, [data?.merchant, cart, c]);

  const change = useCallback((item: MerchantItem, qty: number) => {
    const { merchant: m, cart: currentCart, c: copyNow } = latest.current;
    if (!m) return;
    const shopInfo = {
      merchantId: m.id, merchantName: m.name, city: m.city, open: m.open,
      minOrderAgorot: m.minOrderAgorot, deliveryFeeAgorot: m.deliveryFeeAgorot, serviceFeeAgorot: m.serviceFeeAgorot,
    };
    if (otherShop(m.id)) {
      if (currentCart) {
        confirm(
          fill(copyNow.shopClearCart, { shop: isolate(currentCart.merchantName) }),
          () => { clearCart(); applyItemQty(shopInfo, item, qty); },
          copyNow.shopClearYes,
          copyNow.cancel,
        );
      } else {
        clearCart();
        applyItemQty(shopInfo, item, qty);
      }
    } else {
      applyItemQty(shopInfo, item, qty);
    }
  }, []);
  if (!data) return <Screen><Header title={c.shop} back />{error ? <Loading failed onRetry={reload} error={error} /> : <View style={{ gap: space[4] }}><SkeletonCard /><SkeletonList rows={4} decorative /></View>}</Screen>;
  const m = data.merchant;
  const mine = cart?.merchantId === m.id ? cart : null;
  const total = money(cartGoods(mine) / 100);
  const hours = todayHours(m, c, listSep(language));
  const footer = mine ? <Button title={c.shopCart} trailing={total} label={fill(c.shopViewCart, { shop: m.name, total })} icon="basket-outline"
    onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  return <Screen onRefresh={reload} footer={footer}>
    <Header title={isolate(m.name)} back />
    <View style={{ gap: space[2], marginBottom: space[5] }}>
      <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <Badge label={m.open ? c.shopOpen : c.shopClosed} status={m.open ? 'completed' : 'requested'} icon={m.open ? 'checkmark-circle-outline' : 'time-outline'} />
        {!!hours && <Txt variant="caption" style={{ flexShrink: 1 }}>{hours}</Txt>}
      </Row>
      {!m.open && <Txt>{c.shopClosedBody}</Txt>}
      <Row style={{ flexWrap: 'wrap', columnGap: space[4], rowGap: 2 }}>
        <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{fill(c.shopMinimum, { r: money(m.minOrderAgorot / 100) })}</Txt>
        <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{fill(c.shopDeliveryFee, { r: money(m.deliveryFeeAgorot / 100) })}</Txt>
        <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{fill(c.shopPrepTime, { n: m.prepMinutes })}</Txt>
      </Row>
    </View>
    {error && <ErrorText>{err(error)}</ErrorText>}
    {data.items.length >= 4 && <View style={{ marginBottom: space[2] }}>
      <Field label={c.merchantSearchItems} value={query} onChangeText={setQuery} maxLength={60} />
    </View>}
    {allSections.length >= 2 && <View style={{ marginBottom: space[3] }}>
      <FilterChips label={c.merchantSection} value={activeSection} onChange={setSectionFilter}
        items={[{ key: '', label: c.all }, ...allSections.map(s => ({ key: s, label: s }))]} />
    </View>}
    {!groupedSections.length && <Empty icon={data.items.length ? 'search-outline' : 'basket-outline'} title={c.shopNoItems} />}
    {groupedSections.map(({ section, items }) => <View key={section} style={{ marginBottom: space[5] }}>
      <Section title={isolate(section)} />
      {items.map(item => {
        const reqVariants = defaultRequiredVariants(item.variantGroups);
        const defaultKey = reqVariants
          ? (() => { const priced = priceItemWithVariants(item.priceAgorot, item.variantGroups ?? [], reqVariants); return priced.ok ? priced.selectionKey : ''; })()
          : '';
        const qty = qtyOf(mine, item.id, defaultKey);
        const name = language === 'ar' ? item.nameAr : item.nameEn;
        const priceText = item.byWeight ? `${fill(c.shopPerKg, { r: money(item.priceAgorot / 100) })} ${c.shopEstimateShort}` : money(item.priceAgorot / 100);
        return <CatalogueItemRow
          key={item.id}
          item={item}
          qty={qty}
          merchantOpen={m.open}
          name={name}
          priceText={priceText}
          addLabel={fill(c.shopAddItem, { item: name })}
          unavailableText={c.shopNowUnavailable}
          inkColor={palette.ink}
          secondaryColor={palette.secondary}
          warnColor={palette.warn}
          lineColor={palette.line}
          onChange={change}
        />;
      })}
    </View>)}
  </Screen>;
}
