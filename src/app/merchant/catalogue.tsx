// The shop's catalogue (DLV-01, MER-02): every item with its picture, its price and its stock switch, which is the edit a busy
// shop makes most often. A new shop starts from the usual items of its kind instead of a blank page.
import { useMemo, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { ActivityIndicator, Platform, Switch, View } from 'react-native';
import { useAnnouncement } from '../../announcements';
import { api, useApi } from '../../api';
import { aloud, isolate, type Merchant, type MerchantItem } from '../../model';
import { filterCatalogueItems, type StockFilter } from '../../merchant-catalogue';
import { ItemForm } from '../../merchant-item-form';
import { missingStarters, StarterRail, StarterShelf } from '../../merchant-starters';
import { useSession } from '../../session';
import { kindOf } from '../../shop-art';
import { sectionLabel } from '../../shop-sections';
import type { StarterItem } from '../../shop-kinds';
import { ItemPicture } from '../../shop-pictures';
import { itemPrice } from '../../shop-ui';
import { useOnce } from '../../use-once';
import { Button, Choices, Empty, ErrorText, Field, fill, Header, Loading, Press, Row, Screen, Section, Txt, useCopy } from '../../ui';
import { sizes, space } from '../../theme';
import { useTheme } from '../../theme-context';
import { LightFilter } from '../../light-filter';
import { Plate, PlateRow } from '../../order-plates';
import { SkeletonList } from '../../wind-kit';

export default function MerchantCatalogue() {
  const focused = useIsFocused();
  const { palette } = useTheme();
  const { c, language, money, err } = useCopy();
  const { me } = useSession();
  const back = me?.accountProfile?.mode !== 'shop';
  const { data, error, reload } = useApi<{ items: MerchantItem[] }>('/merchant/catalogue');
  const mine = useApi<{ merchant: Merchant | null }>('/merchant');
  // Each opening is its own object, so a save that answers late closes only the form that sent it (never a later "new" one).
  const [editing, setEditing] = useState<{ item: MerchantItem | null; starter?: StarterItem } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [rowError, setRowError] = useState<{ id: number; message: string } | null>(null);
  const [snoozing, setSnoozing] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const once = useOnce();
  const allItems = data?.items;
  const allSections = useMemo(() => [...new Set((allItems ?? []).map(i => i.section))], [allItems]);
  const filtered = useMemo(() => filterCatalogueItems(allItems ?? [], query, stockFilter), [allItems, query, stockFilter]);
  const inStockCount = useMemo(() => (allItems ?? []).filter(i => i.available).length, [allItems]);
  const outOfStockCount = (allItems?.length ?? 0) - inStockCount;
  const noMatches = !!allItems?.length && filtered.length === 0;
  useAnnouncement(focused && !editing && noMatches ? c.merchantNoMatchingItems : '');
  if (!data) return <Screen><Header title={c.merchantCatalogue} back={back} />{error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />}</Screen>;
  function toggle(item: MerchantItem, until?: '2h' | 'today' | null) {
    return once(async () => {
      setBusy(item.id);
      setRowError(prev => prev?.id === item.id ? null : prev);
      try { await api(`/merchant/items/${item.id}`, { available: !item.available, ...(item.available ? { until } : {}) }); setSnoozing(null); await reload(); }
      catch (e) { setRowError({ id: item.id, message: err(e) }); }
      finally { setBusy(null); }
    });
  }
  const sections = [...new Set(filtered.map(i => i.section))];
  // The form is its own screen. Each opening is its own object, so a save that answers late closes only the form that sent it.
  const kind = kindOf(mine.data?.merchant ?? { category: 'goods' });
  if (editing) return <ItemForm item={editing.item} starter={editing.starter} available={data.items.find(i => i.id === editing.item?.id)?.available}
    existingSections={allSections} kind={kind}
    onRefresh={reload} onCancel={() => setEditing(null)}
    onAdded={reload}
    onDone={() => { setEditing(current => current === editing ? null : current); void reload(); }} />;
  const refresh = () => { setRowError(null); return reload(); };
  return <Screen onRefresh={refresh} footer={<Button title={c.merchantAddItem} icon="add" onPress={() => setEditing({ item: null })} />}>
    <Header title={c.merchantCatalogue} back={back} />
    {!data.items.length && (mine.data?.merchant ? <StarterShelf key={kind.key} kind={kind} onAdded={reload} /> : <Empty icon="pricetags-outline" title={c.merchantNoItems} body={c.merchantNoItemsBody} />)}
    {!!error && <ErrorText>{err(error)}</ErrorText>}
    {/* Keep the way to clear a filter if a refresh leaves fewer than four items. */}
    {(data.items.length >= 4 || query !== '' || stockFilter !== 'all') && <View style={{ marginBottom: space[3] }}>
      <Field bare label={c.merchantSearchItems} placeholder={c.merchantSearchItems} value={query} onChangeText={setQuery} maxLength={60} />
      <LightFilter label={c.merchantCatalogue} value={stockFilter} onChange={setStockFilter} items={[
        { key: 'all', label: `${c.all} ${data.items.length}` },
        { key: 'in', label: `${c.merchantInStock} ${inStockCount}` },
        { key: 'out', label: `${c.merchantNotInStock} ${outOfStockCount}` },
      ]} />
    </View>}
    {noMatches && <Empty icon="search-outline" title={c.merchantNoMatchingItems}
      action={<Button title={c.seeAll} variant="soft" onPress={() => { setQuery(''); setStockFilter('all'); }} />} />}
    {sections.map(section => <View key={section} style={{ marginBottom: space[5] }}>
      <Section title={sectionLabel(section, language)} />
      <Plate>{filtered.filter(i => i.section === section).map(i => {
        const name = language === 'ar' ? i.nameAr : i.nameEn, price = itemPrice(i, c, money);
        return <PlateRow key={i.id} style={{ paddingHorizontal: space[3], paddingVertical: space[2] }}>
          <Row gap={space[3]}>
            <Press onPress={() => setEditing({ item: i })} accessibilityLabel={`${c.edit} ${name}, ${price}`} containerStyle={{ flex: 1, minWidth: 0 }} style={{ minHeight: sizes.rowTall, justifyContent: 'center' }}>
              <Row gap={space[3]}>
                <ItemPicture item={i} kind={kind} size={60} faded={!i.available} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt variant="title" numberOfLines={2}>{isolate(name)}</Txt>
                  <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{price}</Txt>
                  {/* The state in words, beside its switch: the switch alone is a colour. */}
                  {!i.available && <Txt variant="label" style={{ color: palette.warn }}>{`${c.merchantNotInStock}${i.unavailableUntil ? ` · ${fill(c.merchantBackAt, { t: new Date(i.unavailableUntil).toLocaleTimeString(language === 'ar' ? 'ar' : 'en', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Hebron' }) })}` : ''}`}</Txt>}
                </View>
              </Row>
            </Press>
            {busy === i.id && <ActivityIndicator size="small" color={palette.forest} />}
            <Switch value={i.available} onValueChange={() => { if (i.available) setSnoozing(i.id); else void toggle(i, null); }} disabled={busy !== null} hitSlop={12}
              accessibilityLabel={aloud(fill(c.merchantStockOf, { item: name }))} accessibilityState={{ busy: busy === i.id, disabled: busy !== null }}
              trackColor={{ true: palette.forest, false: palette.field }} thumbColor={palette.card}
              // react-native-web ignores thumbColor while the switch is on and paints its own teal
              {...(Platform.OS === 'web' && { activeThumbColor: palette.card })} />
          </Row>
          {snoozing === i.id && <Choices label={c.merchantNotInStock} value="" onChange={value => { void toggle(i, value === '2h' ? '2h' : value === 'today' ? 'today' : null); }} items={[{ key: '2h', label: c.merchantOut2h }, { key: 'today', label: c.merchantOutToday }, { key: 'until', label: c.merchantOutUntilOn }]} />}
          {rowError?.id === i.id && <ErrorText>{rowError.message}</ErrorText>}
        </PlateRow>;
      })}</Plate>
    </View>)}
    {data.items.length > 0 && !query && stockFilter === 'all' && <StarterRail items={missingStarters(kind, data.items)} onPick={starter => setEditing({ item: null, starter })} />}
  </Screen>;
}
