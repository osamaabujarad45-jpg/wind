// One shop's catalogue (DLV-01): its cover, its facts, its sections kept in reach, and every item with a picture. Weighed items say
// "estimate" and step by 250 g; counted ones by one. Adding from a second shop asks before the cart is cleared (DLV-02).
import { useTextScale } from '../../use-text-scale';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { aloud, isolate, type Merchant, type MerchantItem } from '../../model';
import { filterCatalogueItems } from '../../merchant-catalogue';
import { useSession } from '../../session';
import { cartGoods, clearCart, otherShop, qtyOf, setLineQuantity, setQuantity, setVariantQuantity, useCart } from '../../shop-cart';
import { priceItemWithVariants, unitRange, type VariantSelection } from '../../shop-variants';
import { ShopItemSheet } from '../../shop-item-sheet';
import { ShopCartBar } from '../../shop-cart-bar';
import { ShopSearch } from '../../shop-search';
import { ItemPicture, OpenSign, ShopCover } from '../../shop-pictures';
import { kindOf } from '../../shop-art';
import type { ShopKind } from '../../shop-kinds';
import { qtyLabel, QtyControl } from '../../shop-ui';
import { shopSectionLabel } from '../../shop-sections';
import { shopEta } from '../../shop-eta';
import { Button, confirm, Empty, ErrorText, FilterChips, fill, Header, iconSize, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Section, size, Txt, useCopy, usePullRefresh } from '../../ui';
import { useTheme } from '../../theme-context';
import { radius, sizes, space } from '../../theme';
import { wrapAbove } from '../../text-scale';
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
  language: 'ar' | 'en';
  /** How many are in the cart, in words, for an item with options (its lines are edited in the cart). */
  inCart: string;
  /** The rows of a section share one plate: the ends round it. */
  first: boolean;
  last: boolean;
  showPicture: boolean;
  onChange: (item: MerchantItem, qty: number) => void;
  onOpen: (item: MerchantItem) => void;
};

const SEARCH_FROM = 12; // a short menu is read, not searched

/** An item: tap it to see it large and choose; the plus beside its price adds a plain one straight away. */
const CatalogueItemRow = memo(function CatalogueItemRow({
  item, kind, qty, merchantOpen, name, priceText, addLabel, unavailableText, language, inCart, first, last, showPicture, onChange, onOpen,
}: CatalogueItemRowProps) {
  const { palette, colors } = useTheme();
  const { rtl } = useCopy();
  const large = useTextScale() > wrapAbove;
  const choices = !!item.variantGroups?.length;
  const onAdd = useCallback(() => choices ? onOpen(item) : onChange(item, 1000), [choices, onOpen, onChange, item]);
  const onQtyChange = useCallback((q: number) => {
    if (choices && q > qty) { onOpen(item); return; }
    onChange(item, q);
  }, [choices, onChange, onOpen, item, qty]);
  // The catalogue API currently omits unavailable rows; keep this defensive guard for cached/in-cart rows
  // so sold-out or closed-shop items cannot be added or increased while still allowing decrease and removal.
  // A required choice with nothing left to pick is sold out too.
  const available = item.available !== false && unitRange(item.priceAgorot, item.variantGroups ?? []) !== null;
  return <View style={[styles.item, { backgroundColor: palette.card }, first ? styles.itemFirst : { borderTopWidth: 1, borderTopColor: palette.hair }, last && styles.itemLast]}>
    <Row gap={space[3]} style={{ alignItems: 'stretch' }}>
      {/* The picture opens the item for a finger; the name beside it is the one stop for a reader and a keyboard. */}
      {showPicture && <Pressable accessible={false} importantForAccessibility="no" aria-hidden tabIndex={-1} onPress={() => onOpen(item)}>
        <ItemPicture item={item} kind={kind} size={72} faded={!available} neutral />
      </Pressable>}
      <View style={{ flex: 1, minWidth: 0, justifyContent: 'space-between' }}>
        <Press onPress={() => onOpen(item)} accessibilityLabel={[name, priceText, available ? '' : unavailableText, inCart].filter(Boolean).join(', ')} style={{ minHeight: sizes.touchMin, justifyContent: 'center' }}>
          <Txt variant="title" style={{ color: available ? palette.ink : palette.secondary }}>{isolate(name)}</Txt>
          {!!(item.descriptionAr || item.descriptionEn) && <Txt variant="caption" numberOfLines={2} style={{ color: palette.secondary }}>{isolate(language === 'ar' ? item.descriptionAr || item.descriptionEn || '' : item.descriptionEn || item.descriptionAr || '')}</Txt>}
          {!available && <Txt variant="caption" style={{ color: palette.warn }}>{unavailableText}</Txt>}
        </Press>
        {/* The price and the control share a line, so prices make a column and adding never moves the row. */}
        <Row style={{ justifyContent: 'space-between', flexWrap: large ? 'wrap' : 'nowrap', rowGap: space[1] }}>
          <Txt variant="label" style={{ flexShrink: 1, fontVariant: ['tabular-nums'], color: available ? palette.ink : palette.secondary }}>{priceText}</Txt>
          <Row gap={space[3]} style={{ marginLeft: rtl ? undefined : 'auto', marginRight: rtl ? 'auto' : undefined }}>
            {!!inCart && <Txt variant="label" style={{ color: palette.forest, writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{inCart}</Txt>}
            {qty > 0
              ? <QtyControl item={item} qtyMilli={qty} name={name} canIncrease={merchantOpen && available} onChange={onQtyChange} />
              : available && merchantOpen && (choices || qty === 0)
              ? <Press accessibilityLabel={addLabel} disabled={!merchantOpen || !available} dim={false} onPress={onAdd}
                style={[styles.add, { backgroundColor: merchantOpen && available ? colors.action : palette.muted }]}>
                <Ionicons name="add" size={iconSize.xl} color={merchantOpen && available ? colors.onAction : palette.faint} />
              </Press>
              : null}
          </Row>
        </Row>
      </View>
    </Row>
  </View>;
});

export default function ShopStore() {
  const { palette } = useTheme();
  const { id, destinationOrder, item: opened } = useLocalSearchParams<{ id: string; destinationOrder?: string; item?: string }>();
  const { c, err, language, money } = useCopy();
  const { me } = useSession();
  const { data, error, reload } = useApi<{ merchant: Merchant; items: MerchantItem[]; popularItemIds?: number[] }>(`/shop/merchants/${Number(id)}`, 60_000);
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
    for (const [section, sectionItems] of bySection) bySection.set(section, [...sectionItems].sort((a, b) => Number(b.available) - Number(a.available)));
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
      prepMinutes: m.prepMinutes, ...(m.busyExtraMinutes !== undefined && { busyExtraMinutes: m.busyExtraMinutes }),
    };
    const apply = (held: typeof currentCart) => {
      if (!variants && item.variantGroups?.length && qty <= 0 && held) {
        for (const line of held.lines.filter(line => line.itemId === item.id)) setLineQuantity(shopInfo, item.id, line.selectionKey ?? '', 0);
        return;
      }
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
    const popular = (data?.popularItemIds ?? []).map(id => data?.items.find(item => item.id === id)).filter((item): item is MerchantItem => !!item);
    if (!query && !activeSection && popular.length >= 2) {
      list.push({ type: 'section', key: 's:popular', section: c.shopPopular });
      popular.forEach((item, i) => list.push({ type: 'item', key: `popular:${item.id}`, item, first: i === 0, last: i === popular.length - 1,
        showPicture: popular.some(value => !!value.photo) }));
    }
    for (const { section, items } of groupedSections) {
      list.push({ type: 'section', key: `s:${section}`, section });
      const showPicture = items.some(item => !!item.photo);
      items.forEach((item, i) => list.push({ type: 'item', key: String(item.id), item, first: i === 0, last: i === items.length - 1, showPicture }));
    }
    return list;
  }, [allSections.length, c.shopPopular, data?.items, data?.popularItemIds, groupedSections, query, activeSection]);
  if (!data) return <Screen><Header title={c.shop} back />{error ? <Loading failed onRetry={reload} error={error} /> : <View style={{ gap: space[4] }}><SkeletonCard /><SkeletonList rows={4} decorative /></View>}</Screen>;
  const m = data.merchant, kind = kindOf(m);
  const mine = cart?.merchantId === m.id ? cart : null;
  // An item that sells out leaves the catalogue. Its open sheet stays, says so, and keeps what was chosen in view.
  const listed = data.items.find(i => i.id === choosingId);
  if (listed && listed !== seen) setSeen(listed);
  const choosing = choosingId === null ? undefined : listed ?? (seen?.id === choosingId ? { ...seen, available: false } : undefined);
  const total = money(cartGoods(mine) / 100);
  // Open round the clock is the sign's own sentence; it is not said twice.
  const eta = shopEta({ prepMinutes: m.prepMinutes, busyExtraMinutes: m.busyExtraMinutes });
  const footer = mine ? <ShopCartBar cart={mine} title={c.shopCart} onPress={() => router.push({ pathname: '/shop/cart', params: { destinationOrder } })} /> : undefined;
  const header = <View>
    <Header title={isolate(m.name)} back subtitle={language === 'ar' ? kind.nameAr : kind.nameEn} />
    <ShopCover merchant={m} customer height={m.cover ? 120 : 124} style={{ marginHorizontal: -size.gutter }} />
    <View style={[styles.facts, { backgroundColor: palette.card }]}>
      <Row style={{ flexWrap: 'wrap', gap: space[2] }}>
        <OpenSign shop={m} />
        <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{fill(c.shopEta, { a: eta.low, b: eta.high })}</Txt>
        <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{fill(c.shopDeliveryFee, { r: money(m.deliveryFeeAgorot / 100) })}</Txt>
        <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{fill(c.shopMinimum, { r: money(m.minOrderAgorot / 100) })}</Txt>
      </Row>
      {m.rating != null && <Txt variant="caption" accessibilityLabel={aloud(fill(c.shopRated, { r: m.rating.toFixed(1), n: m.ratingCount ?? 0 }))} style={{ fontVariant: ['tabular-nums'] }}>{`★ ${m.rating.toFixed(1)}${m.ratingCount == null ? '' : ` (${m.ratingCount})`}`}</Txt>}
      {!m.open && <Txt variant="label">{c.shopClosedBody}</Txt>}
    </View>
    {error && <ErrorText>{err(error)}</ErrorText>}
    {data.items.length >= SEARCH_FROM && <ShopSearch label={c.merchantSearchItems} value={query} onChangeText={setQuery} />}
  </View>;
  const renderRow = ({ item: entry }: { item: StoreRow }) => {
    // The sections stay under the finger while the list moves; choosing one shows only it.
    if (entry.type === 'sections') return <View style={{ backgroundColor: palette.paper, paddingTop: space[1] }}>
      <FilterChips label={c.merchantSection} value={activeSection} onChange={setSectionFilter} items={[{ key: '', label: c.all }, ...allSections.map(s => ({ key: s, label: shopSectionLabel(s, language) }))]} />
    </View>;
    if (entry.type === 'section') return <View style={{ marginTop: space[3] }}><Section title={isolate(entry.section === c.shopPopular ? c.shopPopular : shopSectionLabel(entry.section, language))} /></View>;
    const { item } = entry, choices = !!item.variantGroups?.length;
    const chosen = choices ? qtyOf(mine, item.id) : 0;
    const name = language === 'ar' ? item.nameAr : item.nameEn;
    const range = unitRange(item.priceAgorot, item.variantGroups ?? []);
    const lowest = range?.low ?? item.priceAgorot;
    const varies = !!range && range.high > range.low; // "From" only when another price is possible
    const base = item.byWeight ? `${fill(c.shopPerKg, { r: money(lowest / 100) })} ${c.shopEstimateShort}` : money(lowest / 100);
    return <CatalogueItemRow item={item} kind={kind} qty={choices ? 0 : qtyOf(mine, item.id, '')} merchantOpen={m.open} name={name} language={language}
      priceText={varies ? fill(c.shopFrom, { r: base }) : base} addLabel={fill(c.shopAddItem, { item: name })} unavailableText={item.available === false ? c.shopSoldOut : c.shopNowUnavailable}
      inCart={chosen ? qtyLabel(chosen, item.byWeight, c) : ''} first={entry.first} last={entry.last} showPicture={entry.showPicture} onChange={change} onOpen={openItem} />;
  };
  return <Screen scroll={false} footer={footer}>
    <FlatList data={rows} keyExtractor={entry => entry.key} renderItem={renderRow} extraData={`${language}:${activeSection}:${m.open}:${total}:${JSON.stringify(mine?.lines.map(line => [line.itemId, line.qtyMilli]) ?? [])}`}
      stickyHeaderIndices={allSections.length >= 2 ? stickySections : undefined}
      ListHeaderComponent={header} ListFooterComponent={groupedSections.length ? null : <Empty icon={data.items.length ? 'search-outline' : 'basket-outline'} title={c.shopNoItems} action={data.items.length
        ? <Button title={c.seeAll} variant="soft" onPress={() => setFilterState({ forId: id, query: '', section: '' })} />
        : <Button title={c.shopBrowse} variant="soft" onPress={() => router.navigate('/shop')} />} />}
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

type StoreRow = { type: 'sections'; key: string } | { type: 'section'; key: string; section: string } | { type: 'item'; key: string; item: MerchantItem; first: boolean; last: boolean; showPicture: boolean };
/** The sections row is the first after the list's header; the header counts as 0. */
const stickySections = [1];

const styles = StyleSheet.create({
  facts: { marginHorizontal: -size.gutter, paddingHorizontal: size.gutter, paddingVertical: space[3], gap: space[2], marginBottom: space[4] },
  item: { padding: space[3] },
  itemFirst: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  itemLast: { borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  add: { width: sizes.control, height: sizes.touchMin, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
