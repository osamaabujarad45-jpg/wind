// One shop's catalogue (DLV-01). Weighed items say "estimate" and step by 250 g; counted ones by one. Adding from a second
// shop asks before the cart is cleared (DLV-02).
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { isolate, listSep, type Merchant, type MerchantItem } from '../../model';
import { filterCatalogueItems } from '../../merchant-catalogue';
import { useSession } from '../../session';
import { cartGoods, clearCart, otherShop, qtyOf, setQuantity, setVariantQuantity, useCart } from '../../shop-cart';
import { priceItemWithVariants, unitRange, type VariantSelection } from '../../shop-variants';
import { ShopItemSheet } from '../../shop-item-sheet';
import { qtyLabel, QtyControl, todayHours } from '../../shop-ui';
import { View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Badge, Button, confirm, Empty, ErrorText, Field, FilterChips, fill, Header, IconButton, iconSize, Loading, Row, Screen, Section, size, Txt, useCopy, type IconName } from '../../ui';
import { useTheme } from '../../theme-context';
import { face, space } from '../../theme';
import { Awning, SkeletonCard, SkeletonList } from '../../wind-kit';
import { Photo } from '../../photo-input';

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
  /** How many are in the cart, in words, for an item with options (its lines are edited in the cart). */
  inCart: string;
  onChange: (item: MerchantItem, qty: number) => void;
  onChoose: (item: MerchantItem) => void;
};

const SEARCH_FROM = 12; // a short menu is read, not searched

const CatalogueItemRow = memo(function CatalogueItemRow({
  item, qty, merchantOpen, name, priceText, addLabel, unavailableText, inkColor, secondaryColor, warnColor, lineColor, inCart, onChange, onChoose,
}: CatalogueItemRowProps) {
  const choices = !!item.variantGroups?.length;
  const onAdd = useCallback(() => choices ? onChoose(item) : onChange(item, 1000), [choices, onChoose, onChange, item]);
  const onQtyChange = useCallback((q: number) => onChange(item, q), [onChange, item]);
  // The catalogue API currently omits unavailable rows; keep this defensive guard for cached/in-cart rows
  // so sold-out or closed-shop items cannot be added or increased while still allowing decrease and removal.
  // A required choice with nothing left to pick is sold out too.
  const available = item.available !== false && unitRange(item.priceAgorot, item.variantGroups ?? []) !== null;
  return <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between', paddingVertical: space[2], borderTopWidth: 1, borderTopColor: lineColor }}>
    <View style={{ flexGrow: 1, flexBasis: 120, minWidth: 0 }}>
      <Txt style={{ color: available ? inkColor : secondaryColor, fontFamily: face.medium }}>{isolate(name)}</Txt>
      <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{priceText}</Txt>
      {!available && <Txt variant="caption" style={{ color: warnColor }}>{unavailableText}</Txt>}
    </View>
    <Photo uri={item.photo} alt={name} size={56} />
    {!!inCart && <Txt variant="label" style={{ color: inkColor, writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{inCart}</Txt>}
    {choices || qty === 0
      ? <IconButton icon="add" tone="card" edge disabled={!merchantOpen || !available} label={addLabel} onPress={onAdd} />
      : <QtyControl item={item} qtyMilli={qty} name={name} canIncrease={merchantOpen && available} onChange={onQtyChange} />}
  </Row>;
});

/** One fact about the shop: its icon and its words. */
function Fact({ icon, children }: { icon: IconName; children: string }) {
  const { palette } = useTheme();
  return <Row gap={space[1]}>
    <Ionicons name={icon} size={iconSize.sm} color={palette.secondary} />
    <Txt variant="label" style={{ flexShrink: 1, fontVariant: ['tabular-nums'] }}>{children}</Txt>
  </Row>;
}

export default function ShopStore() {
  const { palette } = useTheme();
  const { id, destinationOrder } = useLocalSearchParams<{ id: string; destinationOrder?: string }>();
  const { c, err, language, money } = useCopy();
  const { me } = useSession();
  const { data, error, reload } = useApi<{ merchant: Merchant; items: MerchantItem[] }>(`/shop/merchants/${Number(id)}`, 60_000);
  const cart = useCart(me?.user.id ?? null);
  // Scope search and section filters to the active store id so navigating between stores always resets cleanly.
  // The id, not the item: the open sheet follows a price or stock change from the catalogue poll.
  const [choosingId, setChoosing] = useState<number | null>(null);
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

  // `variants` adds that many more of one combination; without it, `qty` is the plain item's new quantity.
  const change = useCallback((item: MerchantItem, qty: number, variants?: VariantSelection[]) => {
    const { merchant: m, cart: currentCart, c: copyNow } = latest.current;
    if (!m) return;
    const shopInfo = {
      merchantId: m.id, merchantName: m.name, city: m.city, open: m.open,
      minOrderAgorot: m.minOrderAgorot, deliveryFeeAgorot: m.deliveryFeeAgorot, serviceFeeAgorot: m.serviceFeeAgorot,
    };
    const apply = (held: typeof currentCart) => {
      if (!variants) { setQuantity(shopInfo, item, qty); return; }
      const priced = priceItemWithVariants(item.priceAgorot, item.variantGroups ?? [], variants);
      if (priced.ok) setVariantQuantity(shopInfo, item, variants, Math.min(item.byWeight ? 50_000 : 99_000, qtyOf(held, item.id, priced.selectionKey) + qty));
    };
    if (!otherShop(m.id)) apply(currentCart);
    else if (currentCart) {
      confirm(
        fill(copyNow.shopClearCart, { shop: isolate(currentCart.merchantName) }),
        () => { clearCart(); apply(null); },
        copyNow.shopClearYes,
        copyNow.cancel,
      );
    } else {
      clearCart();
      apply(null);
    }
  }, []);
  if (!data) return <Screen><Header title={c.shop} back />{error ? <Loading failed onRetry={reload} error={error} /> : <View style={{ gap: space[4] }}><SkeletonCard /><SkeletonList rows={4} decorative /></View>}</Screen>;
  const m = data.merchant;
  const mine = cart?.merchantId === m.id ? cart : null;
  const choosing = data.items.find(i => i.id === choosingId);
  const total = money(cartGoods(mine) / 100);
  const hours = todayHours(m, c, listSep(language));
  const footer = mine ? <Button title={c.shopCart} trailing={total} label={fill(c.shopViewCart, { shop: m.name, total })} icon="basket-outline"
    onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  return <Screen onRefresh={reload} footer={footer}>
    <Photo uri={m.cover} alt={m.name} size={320} />
    <View style={{ marginTop: -space[2], marginHorizontal: -size.gutter, marginBottom: space[3] }}><Awning open={m.open} stripes={9} drop={28} /></View>
    <Header title={isolate(m.name)} back />
    <View style={{ gap: space[2], marginBottom: space[5] }}>
      <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <Badge label={m.open ? c.shopOpen : c.shopClosed} status={m.open ? 'completed' : 'requested'} icon={m.open ? 'checkmark-circle-outline' : 'time-outline'} />
        {!!hours && <Txt variant="caption" style={{ flexShrink: 1 }}>{hours}</Txt>}
      </Row>
      {!m.open && <Txt>{c.shopClosedBody}</Txt>}
      <Row style={{ flexWrap: 'wrap', columnGap: space[4], rowGap: space[1] }}>
        <Fact icon="time-outline">{fill(c.shopPrepTime, { n: m.prepMinutes })}</Fact>
        <Fact icon="bicycle-outline">{fill(c.shopDeliveryFee, { r: money(m.deliveryFeeAgorot / 100) })}</Fact>
        <Fact icon="basket-outline">{fill(c.shopMinimum, { r: money(m.minOrderAgorot / 100) })}</Fact>
      </Row>
    </View>
    {error && <ErrorText>{err(error)}</ErrorText>}
    {data.items.length >= SEARCH_FROM && <View style={{ marginBottom: space[2] }}>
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
        const choices = !!item.variantGroups?.length;
        const qty = choices ? 0 : qtyOf(mine, item.id, '');
        const chosen = choices ? qtyOf(mine, item.id) : 0;
        const name = language === 'ar' ? item.nameAr : item.nameEn;
        const range = unitRange(item.priceAgorot, item.variantGroups ?? []);
        const lowest = range?.low ?? item.priceAgorot;
        const varies = !!range && range.high > range.low; // "From" only when another price is possible
        const base = item.byWeight ? `${fill(c.shopPerKg, { r: money(lowest / 100) })} ${c.shopEstimateShort}` : money(lowest / 100);
        const priceText = varies ? fill(c.shopFrom, { r: base }) : base;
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
          inCart={chosen ? qtyLabel(chosen, item.byWeight, c) : ''}
          onChange={change}
          onChoose={i => setChoosing(i.id)}
        />;
      })}
    </View>)}
    {choosing && <ShopItemSheet key={choosing.id} item={choosing} canAdd={m.open} onClose={() => setChoosing(null)}
      onAdd={(variants, qty) => { setChoosing(null); change(choosing, qty, variants); }} />}
  </Screen>;
}
