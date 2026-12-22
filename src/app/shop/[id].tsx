// One shop's catalogue (DLV-01): its cover, its facts, its sections kept in reach, and every item with a picture. Weighed items say
// "estimate" and step by 250 g; counted ones by one. Adding from a second shop asks before the cart is cleared (DLV-02).
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { isolate, listSep, type Merchant, type MerchantItem } from '../../model';
import { filterCatalogueItems } from '../../merchant-catalogue';
import { useSession } from '../../session';
import { cartGoods, clearCart, otherShop, qtyOf, setQuantity, setVariantQuantity, useCart } from '../../shop-cart';
import { priceItemWithVariants, unitRange, type VariantSelection } from '../../shop-variants';
import { ShopItemSheet } from '../../shop-item-sheet';
import { ItemPicture, ShopCover } from '../../shop-pictures';
import { kindOf } from '../../shop-art';
import type { ShopKind } from '../../shop-kinds';
import { qtyLabel, QtyControl, todayHours } from '../../shop-ui';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Badge, Button, confirm, Empty, ErrorText, Field, FilterChips, fill, Header, IconButton, iconSize, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Section, size, Txt, useCopy, usePullRefresh, type IconName } from '../../ui';
import { useTheme } from '../../theme-context';
import { space } from '../../theme';
import { SkeletonCard, SkeletonList } from '../../wind-kit';

type CatalogueItemRowProps = {
  item: MerchantItem;
  kind: ShopKind;
  qty: number;
  merchantOpen: boolean;
  name: string;
  priceText: string;
  addLabel: string;
  unavailableText: string;
  /** How many are in the cart, in words, for an item with options (its lines are edited in the cart). */
  inCart: string;
  onChange: (item: MerchantItem, qty: number) => void;
  onOpen: (item: MerchantItem) => void;
};

const SEARCH_FROM = 12; // a short menu is read, not searched

/** An item: tap it to see it large and choose; the plus on its picture adds a plain one straight away. */
const CatalogueItemRow = memo(function CatalogueItemRow({
  item, kind, qty, merchantOpen, name, priceText, addLabel, unavailableText, inCart, onChange, onOpen,
}: CatalogueItemRowProps) {
  const { palette } = useTheme();
  const { rtl } = useCopy();
  const choices = !!item.variantGroups?.length;
  const onAdd = useCallback(() => choices ? onOpen(item) : onChange(item, 1000), [choices, onOpen, onChange, item]);
  const onQtyChange = useCallback((q: number) => onChange(item, q), [onChange, item]);
  // The catalogue API currently omits unavailable rows; keep this defensive guard for cached/in-cart rows
  // so sold-out or closed-shop items cannot be added or increased while still allowing decrease and removal.
  // A required choice with nothing left to pick is sold out too.
  const available = item.available !== false && unitRange(item.priceAgorot, item.variantGroups ?? []) !== null;
  return <View style={{ paddingVertical: space[3], borderTopWidth: 1, borderTopColor: palette.line }}>
    <Row gap={space[3]} style={{ alignItems: 'flex-start' }}>
      <Press onPress={() => onOpen(item)} containerStyle={{ flex: 1, minWidth: 0 }} style={{ minHeight: 92, justifyContent: 'center', gap: space[1] }}
        accessibilityLabel={[name, priceText, available ? '' : unavailableText, inCart].filter(Boolean).join(', ')}>
        <Txt variant="title" style={{ color: available ? palette.ink : palette.secondary }}>{isolate(name)}</Txt>
        <Txt variant="label" style={{ fontVariant: ['tabular-nums'], color: palette.secondary }}>{priceText}</Txt>
        {!available && <Txt variant="caption" style={{ color: palette.warn }}>{unavailableText}</Txt>}
        {!!inCart && <Txt variant="label" style={{ color: palette.ink, writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{inCart}</Txt>}
      </Press>
      <View>
        <ItemPicture item={item} kind={kind} size={92} faded={!available} />
        {(choices || qty === 0) && <View style={[styles.add, rtl ? { left: -space[1] } : { right: -space[1] }]}>
          <IconButton icon="add" tone="card" edge disabled={!merchantOpen || !available} label={addLabel} onPress={onAdd} />
        </View>}
      </View>
    </Row>
    {!choices && qty > 0 && <View style={{ alignItems: rtl ? 'flex-start' : 'flex-end', marginTop: space[2] }}>
      <QtyControl item={item} qtyMilli={qty} name={name} canIncrease={merchantOpen && available} onChange={onQtyChange} />
    </View>}
  </View>;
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
  const { id, destinationOrder, item: opened } = useLocalSearchParams<{ id: string; destinationOrder?: string; item?: string }>();
  const { c, err, language, money } = useCopy();
  const { me } = useSession();
  const { data, error, reload } = useApi<{ merchant: Merchant; items: MerchantItem[] }>(`/shop/merchants/${Number(id)}`, 60_000);
  const cart = useCart(me?.user.id ?? null);
  // Scope search and section filters to the active store id so navigating between stores always resets cleanly.
  // The id, not the item: the open sheet follows a price or stock change from the catalogue poll.
  const [choosingId, setChoosing] = useState<number | null>(() => Number(opened) || null); // an item found by search opens on arrival
  const [seen, setSeen] = useState<MerchantItem | null>(null);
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
  const openItem = useCallback((item: MerchantItem) => setChoosing(item.id), []);
  const refreshControl = usePullRefresh(reload);
  const rows = useMemo(() => {
    const list: StoreRow[] = allSections.length >= 2 ? [{ type: 'sections', key: 'sections' }] : [];
    for (const { section, items } of groupedSections) {
      list.push({ type: 'section', key: `s:${section}`, section });
      for (const item of items) list.push({ type: 'item', key: String(item.id), item });
    }
    return list;
  }, [allSections.length, groupedSections]);
  if (!data) return <Screen><Header title={c.shop} back />{error ? <Loading failed onRetry={reload} error={error} /> : <View style={{ gap: space[4] }}><SkeletonCard /><SkeletonList rows={4} decorative /></View>}</Screen>;
  const m = data.merchant, kind = kindOf(m);
  const mine = cart?.merchantId === m.id ? cart : null;
  // An item that sells out leaves the catalogue. Its open sheet stays, says so, and keeps what was chosen in view.
  const listed = data.items.find(i => i.id === choosingId);
  if (listed && listed !== seen) setSeen(listed);
  const choosing = choosingId === null ? undefined : listed ?? (seen?.id === choosingId ? { ...seen, available: false } : undefined);
  const total = money(cartGoods(mine) / 100);
  const hours = todayHours(m, c, listSep(language));
  const footer = mine ? <Button title={c.shopCart} trailing={total} label={fill(c.shopViewCart, { shop: m.name, total })} icon="basket-outline"
    onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  const header = <View>
    <ShopCover merchant={m} height={m.cover ? 196 : 164} style={{ marginTop: -space[2], marginHorizontal: -size.gutter, marginBottom: space[4] }} />
    <Header title={isolate(m.name)} back subtitle={language === 'ar' ? kind.nameAr : kind.nameEn} />
    <View style={{ gap: space[2], marginBottom: space[4] }}>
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
    {data.items.length >= SEARCH_FROM && <Field label={c.merchantSearchItems} value={query} onChangeText={setQuery} maxLength={60} icon="search-outline" />}
  </View>;
  const renderRow = ({ item: entry }: { item: StoreRow }) => {
    // The sections stay under the finger while the list moves; choosing one shows only it.
    if (entry.type === 'sections') return <View style={{ backgroundColor: palette.paper, paddingTop: space[1] }}>
      <FilterChips label={c.merchantSection} value={activeSection} onChange={setSectionFilter} items={[{ key: '', label: c.all }, ...allSections.map(s => ({ key: s, label: s }))]} />
    </View>;
    if (entry.type === 'section') return <View style={{ marginTop: space[3] }}><Section title={isolate(entry.section)} /></View>;
    const { item } = entry, choices = !!item.variantGroups?.length;
    const chosen = choices ? qtyOf(mine, item.id) : 0;
    const name = language === 'ar' ? item.nameAr : item.nameEn;
    const range = unitRange(item.priceAgorot, item.variantGroups ?? []);
    const lowest = range?.low ?? item.priceAgorot;
    const varies = !!range && range.high > range.low; // "From" only when another price is possible
    const base = item.byWeight ? `${fill(c.shopPerKg, { r: money(lowest / 100) })} ${c.shopEstimateShort}` : money(lowest / 100);
    return <CatalogueItemRow item={item} kind={kind} qty={choices ? 0 : qtyOf(mine, item.id, '')} merchantOpen={m.open} name={name}
      priceText={varies ? fill(c.shopFrom, { r: base }) : base} addLabel={fill(c.shopAddItem, { item: name })} unavailableText={c.shopNowUnavailable}
      inCart={chosen ? qtyLabel(chosen, item.byWeight, c) : ''} onChange={change} onOpen={openItem} />;
  };
  return <Screen scroll={false} footer={footer}>
    <FlatList data={rows} keyExtractor={entry => entry.key} renderItem={renderRow} extraData={`${language}:${activeSection}:${m.open}:${total}:${JSON.stringify(mine?.lines.map(line => [line.itemId, line.qtyMilli]) ?? [])}`}
      stickyHeaderIndices={allSections.length >= 2 ? stickySections : undefined}
      ListHeaderComponent={header} ListFooterComponent={groupedSections.length ? null : <Empty icon={data.items.length ? 'search-outline' : 'basket-outline'} title={c.shopNoItems} />}
      refreshControl={refreshControl} style={screenScrollStyle} contentContainerStyle={screenContentStyle}
      initialNumToRender={10} maxToRenderPerBatch={12} windowSize={9} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} />
    {choosing && <ShopItemSheet key={choosing.id} item={choosing} kind={kind} canAdd={m.open} onClose={() => setChoosing(null)}
      onAdd={(variants, qty) => {
        setChoosing(null);
        if (choosing.variantGroups?.length) change(choosing, qty, variants);
        else change(choosing, Math.min(choosing.byWeight ? 50_000 : 99_000, qtyOf(mine, choosing.id, '') + qty));
      }} />}
  </Screen>;
}

type StoreRow = { type: 'sections'; key: string } | { type: 'section'; key: string; section: string } | { type: 'item'; key: string; item: MerchantItem };
/** The sections row is the first after the list's header; the header counts as 0. */
const stickySections = [1];

const styles = StyleSheet.create({ add: { position: 'absolute', bottom: -space[1] } });
