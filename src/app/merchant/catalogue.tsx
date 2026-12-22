// The shop's catalogue (DLV-01, MER-02): sections, items, prices in shekels (stored as agorot), sold by weight, and the
// out-of-stock switch, which is the edit a busy shop makes most often.
import { useMemo, useRef, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { ActivityIndicator, Platform, Switch, View } from 'react-native';
import { useAnnouncement } from '../../announcements';
import { api, ApiError, useApi } from '../../api';
import { isolate, minorFromText, type Merchant, type MerchantItem, type ShopCategory, aloud } from '../../model';
import { newRequestId } from '../../command-id';
import { filterCatalogueItems, resolveItemNames, sectionSuggestions, type StockFilter } from '../../merchant-catalogue';
import { groupsFromDrafts, optionDrafts } from '../../merchant-input';
import { OptionGroupsEditor } from '../../merchant-options';
import { useSession } from '../../session';
import { useOnce } from '../../use-once';
import { Button, Choices, Empty, ErrorText, Field, FilterChips, fill, Header, Loading, Row, Screen, Section, Txt, useCopy } from '../../ui';
import { sizes, space } from '../../theme';
import { useTheme } from '../../theme-context';
import { SkeletonList } from '../../wind-kit';
import { PhotoInput } from '../../photo-input';
import { Art } from '../../art';
import { shopKindByKey } from '../../shop-kinds';

export default function MerchantCatalogue() {
  const focused = useIsFocused();
  const { palette } = useTheme();
  const { c, language, money, err } = useCopy();
  const { me } = useSession();
  const back = me?.accountProfile?.mode !== 'shop';
  const { data, error, reload } = useApi<{ items: MerchantItem[] }>('/merchant/catalogue');
  const mine = useApi<{ merchant: Merchant | null }>('/merchant');
  // Each opening is its own object, so a save that answers late closes only the form that sent it (never a later "new" one).
  const [editing, setEditing] = useState<{ item: MerchantItem | null } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [rowError, setRowError] = useState<{ id: number; message: string } | null>(null);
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
  if (!data) return <Screen><Header title={c.merchantCatalogue} back={back} />{error ? <Loading failed onRetry={reload} /> : <SkeletonList rows={4} />}</Screen>;
  function toggle(item: MerchantItem) {
    return once(async () => {
      setBusy(item.id);
      setRowError(prev => prev?.id === item.id ? null : prev);
      try { await api(`/merchant/items/${item.id}`, { available: !item.available }); await reload(); }
      catch (e) { setRowError({ id: item.id, message: err(e) }); }
      finally { setBusy(null); }
    });
  }
  const sections = [...new Set(filtered.map(i => i.section))];
  // The form is its own screen. Each opening is its own object, so a save that answers late closes only the form that sent it.
  if (editing) return <ItemForm item={editing.item} available={data.items.find(i => i.id === editing.item?.id)?.available}
    existingSections={allSections} category={mine.data?.merchant?.category}
    onRefresh={reload} onCancel={() => setEditing(null)}
    onAdded={reload}
    onDone={async () => { setEditing(current => current === editing ? null : current); await reload(); }} />;
  const refresh = () => { setRowError(null); return reload(); };
  return <Screen onRefresh={refresh} footer={<Button title={c.merchantAddItem} icon="add" onPress={() => setEditing({ item: null })} />}>
    <Header title={c.merchantCatalogue} back={back} />
    {!data.items.length && <><Empty icon="pricetags-outline" title={c.merchantNoItems} body={c.merchantNoItemsBody} />
      {mine.data?.merchant && <StarterList kind={shopKindByKey(mine.data.merchant.kind)} onAdded={reload} />}</>}
    {!!error && <ErrorText>{err(error)}</ErrorText>}
    {/* Keep the way to clear a filter if a refresh leaves fewer than four items. */}
    {(data.items.length >= 4 || query !== '' || stockFilter !== 'all') && <View style={{ marginBottom: space[3] }}>
      <Field label={c.merchantSearchItems} value={query} onChangeText={setQuery} maxLength={60} />
      <FilterChips label={c.merchantCatalogue} value={stockFilter} onChange={setStockFilter} items={[
        { key: 'all', label: `${c.all} ${data.items.length}` },
        { key: 'in', label: `${c.merchantInStock} ${inStockCount}` },
        { key: 'out', label: `${c.merchantNotInStock} ${outOfStockCount}` },
      ]} />
    </View>}
    {noMatches && <Empty icon="search-outline" title={c.merchantNoMatchingItems} />}
    {sections.map(section => <View key={section} style={{ marginBottom: space[5] }}>
      <Section title={isolate(section)} />
      {filtered.filter(i => i.section === section).map(i => <View key={i.id} style={{ borderTopWidth: 1, borderTopColor: palette.line, paddingVertical: space[2] }}>
        <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
          <View style={{ flexGrow: 1, flexBasis: 132, minWidth: 0 }}>
            <Txt variant="title">{isolate(language === 'ar' ? i.nameAr : i.nameEn)}</Txt>
            <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{i.byWeight ? fill(c.shopPerKg, { r: money(i.priceAgorot / 100) }) : money(i.priceAgorot / 100)}</Txt>
          </View>
          <Button size="sm" variant="ghost" title={c.edit} label={`${c.edit} ${language === 'ar' ? i.nameAr : i.nameEn}`} onPress={() => setEditing({ item: i })} />
        </Row>
        {/* The state, as a switch: a button labelled "Out of stock" on an item in stock read as the item's state (design review 17 Nov). */}
        <Row gap={space[2]} style={{ minHeight: sizes.touchMin }}>
          <Switch value={i.available} onValueChange={() => { void toggle(i); }} disabled={busy !== null} hitSlop={8}
            accessibilityLabel={aloud(fill(c.merchantStockOf, { item: language === 'ar' ? i.nameAr : i.nameEn }))} accessibilityState={{ busy: busy === i.id, disabled: busy !== null }}
            trackColor={{ true: palette.olive, false: palette.field }} thumbColor={palette.card}
            // react-native-web ignores thumbColor while the switch is on and paints its own teal
            {...(Platform.OS === 'web' && { activeThumbColor: palette.card })} />
          {busy === i.id && <ActivityIndicator size="small" color={palette.olive} />}
          <Txt variant="label" style={{ flexShrink: 1, color: i.available ? palette.olive : palette.secondary }}>{i.available ? c.merchantInStock : c.merchantNotInStock}</Txt>
        </Row>
        {!i.available && <Txt variant="caption">{c.merchantOutOfStock}</Txt>}
        {rowError?.id === i.id && <ErrorText>{rowError.message}</ErrorText>}
      </View>)}
    </View>)}
  </Screen>;
}

function StarterList({ kind, onAdded }: { kind?: ReturnType<typeof shopKindByKey>; onAdded: () => Promise<unknown> }) {
  const { c, language, err } = useCopy(); const { palette } = useTheme(); const [selected, setSelected] = useState<Record<number, string>>({}); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  if (!kind) return null;
  const add = async () => {
    setBusy(true); setError('');
    try {
      const items = kind.starterItems.filter((_, index) => selected[index] !== undefined).map((item, index) => ({ section: language === 'ar' ? item.sectionAr : item.sectionEn, nameAr: item.nameAr, nameEn: item.nameEn, priceAgorot: Number(selected[index]), byWeight: !!item.byWeight }));
      if (!items.length || items.some(item => !Number.isSafeInteger(item.priceAgorot) || item.priceAgorot < 1)) throw new Error('invalid_input');
      await api('/merchant/items/batch', { requestId: newRequestId(), items }); await onAdded();
    } catch (cause) { setError(err(cause)); } finally { setBusy(false); }
  };
  return <Section title={c.merchantStarterTitle}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>
      {kind.starterItems.map((item, index) => { const chosen = selected[index] !== undefined; return <Press key={`${item.nameEn}-${index}`} onPress={() => setSelected(current => { const next = { ...current }; if (chosen) delete next[index]; else next[index] = ''; return next; })} accessibilityRole="checkbox" accessibilityState={{ checked: chosen }} style={{ width: '47%', minHeight: 92, padding: space[2], borderWidth: 1, borderRadius: 12, borderColor: chosen ? palette.clay : palette.line }}>
        <Row><Art name={item.art} size={42} /><Txt style={{ flex: 1 }}>{language === 'ar' ? item.nameAr : item.nameEn}</Txt></Row>
        {chosen && <Field label={c.merchantPrice} value={selected[index]} onChangeText={value => setSelected(current => ({ ...current, [index]: value }))} keyboardType="decimal-pad" />}
      </Press>; })}
    </View>
    {!!error && <ErrorText>{error}</ErrorText>}
    <Button title={c.merchantStarterAdd} loading={busy} disabled={busy || !Object.keys(selected).length} onPress={() => { void add(); }} />
  </Section>;
}

function ItemForm({ item, available, existingSections, category, onRefresh, onCancel, onAdded, onDone }: {
  item: MerchantItem | null; available?: boolean; existingSections: string[]; category?: ShopCategory;
  onRefresh: () => Promise<unknown>; onCancel: () => void; onAdded: () => Promise<unknown>; onDone: () => void;
}) {
  const { c, language, err } = useCopy();
  const [section, setSection] = useState(item?.section ?? existingSections[0] ?? '');
  const [nameAr, setNameAr] = useState(item?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(item?.nameEn ?? '');
  const [price, setPrice] = useState(item ? String(item.priceAgorot / 100) : '');
  const [photo, setPhoto] = useState<string | null>(item?.photo ?? null);
  const [byWeight, setByWeight] = useState(item?.byWeight ?? false);
  const [options, setOptions] = useState(() => optionDrafts(item?.variantGroups));
  const [busy, setBusy] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef<string | null>(null);
  const once = useOnce();
  const suggestions = useMemo(() => sectionSuggestions(existingSections, category, language), [existingSections, category, language]);
  const names = resolveItemNames(nameAr, nameEn);
  const priceAgorot = minorFromText(price);
  const built = groupsFromDrafts(options);
  const reason = !section.trim() ? c.merchantSectionNeeded : !names ? c.merchantNamesNeeded
    : !(Number.isSafeInteger(priceAgorot) && priceAgorot >= 1) ? c.merchantPriceNeeded
    : 'missing' in built ? (built.missing === 'price' ? c.merchantPriceNeeded : built.missing === 'name' ? c.merchantOptionNamesNeeded : c.err_invalid_input) : '';
  function submit(keepOpen: boolean) {
    return once(async () => {
      if (!names || 'missing' in built) return;
      setBusy(true); setError(''); setSavedToast(false);
      try {
        if (item && available === undefined) throw new ApiError('not_found');
        if (!item) requestId.current ??= newRequestId();
        await api(item ? `/merchant/items/${item.id}` : '/merchant/items', { section: section.trim(), nameAr: names.nameAr, nameEn: names.nameEn, photo,
          // Older servers write stock on edits, so echo the current catalogue value for rollback compatibility.
          priceAgorot, byWeight, available: item ? available : true,
          // Only a shop that uses options sends them: an edit without the field leaves the saved ones as they are.
          ...((built.groups.length > 0 || !!item?.variantGroups?.length) && { variantGroups: built.groups }), ...(!item && { requestId: requestId.current }) });
        if (keepOpen && !item) {
          requestId.current = null;
          setNameAr(''); setNameEn(''); setPrice(''); setOptions([]); setSavedToast(true);
          void onAdded();
        } else {
          await onDone();
        }
      } catch (e) { setError(err(e)); }
      finally { setBusy(false); }
    });
  }
  return <Screen onRefresh={onRefresh}>
    <Header title={item ? c.merchantEditItem : c.merchantAddItem} right={<Button title={c.cancel} variant="ghost" disabled={busy} onPress={onCancel} />} />
    <PhotoInput value={photo} onChange={setPhoto} disabled={busy} label={c.merchantPhoto} />
    <Field label={c.merchantSection} value={section} onChangeText={v => { setSection(v); setSavedToast(false); }} maxLength={40} disabled={busy} />
    {suggestions.length > 0 && <View style={{ marginBottom: 8 }}>
      <FilterChips label={c.merchantSection} value={section} onChange={v => { setSection(v); setSavedToast(false); }} disabled={busy}
        items={suggestions.map(s => ({ key: s, label: s }))} />
    </View>}
    <Field label={c.merchantNameAr} value={nameAr} onChangeText={v => { setNameAr(v); setSavedToast(false); }} maxLength={80} disabled={busy} />
    <Field label={c.merchantNameEn} value={nameEn} onChangeText={v => { setNameEn(v); setSavedToast(false); }} maxLength={80} disabled={busy} />
    <Choices label={c.merchantSoldBy} value={byWeight ? 'kg' : 'each'} onChange={k => setByWeight(k === 'kg')} disabled={busy} items={[{ key: 'each', label: c.merchantSoldEach }, { key: 'kg', label: c.merchantSoldKg }]} />
    <Field label={byWeight ? c.merchantPricePerKg : c.merchantPrice} value={price} onChangeText={v => { setPrice(v); setSavedToast(false); }} keyboardType="decimal-pad" disabled={busy} />
    <OptionGroupsEditor value={options} onChange={v => { setOptions(v); setSavedToast(false); }} disabled={busy} />
    {savedToast && <View accessibilityLiveRegion="polite"><Txt variant="caption" style={{ marginBottom: 6 }}>{c.saved}</Txt></View>}
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 8 }}>
      <Button title={c.save} loading={busy} disabled={!!reason || busy} reason={reason || undefined} onPress={() => submit(false)} />
      {!item && <Button title={c.merchantSaveAndAdd} icon="add" variant="outline" disabled={!!reason || busy} onPress={() => submit(true)} />}
    </View>
  </Screen>;
}
