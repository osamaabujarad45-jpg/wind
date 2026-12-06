// The shop's catalogue (DLV-01, MER-02): sections, items, prices in shekels (stored as agorot), sold by weight, and the
// out-of-stock switch, which is the edit a busy shop makes most often.
import { useRef, useState } from 'react';
import { ActivityIndicator, Platform, Switch, View } from 'react-native';
import { api, ApiError, useApi } from '../../api';
import { isolate, minorFromText, type MerchantItem } from '../../model';
import { newRequestId } from '../../command-id';
import { useSession } from '../../session';
import { useOnce } from '../../use-once';
import { Button, Choices, Empty, ErrorText, Field, fill, Header, Loading, Row, Screen, Section, Txt, useCopy } from '../../ui';
import { useTheme } from '../../theme-context';

export default function MerchantCatalogue() {
  const { palette } = useTheme();
  const { c, language, money, err } = useCopy();
  const { me } = useSession();
  const back = me?.accountProfile?.mode !== 'shop';
  const { data, error, reload } = useApi<{ items: MerchantItem[] }>('/merchant/catalogue');
  // Each opening is its own object, so a save that answers late closes only the form that sent it (never a later "new" one).
  const [editing, setEditing] = useState<{ item: MerchantItem | null } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [rowError, setRowError] = useState<{ id: number; message: string } | null>(null);
  const once = useOnce();
  if (!data) return <Screen><Header title={c.merchantCatalogue} back={back} /><Loading failed={!!error} onRetry={reload} /></Screen>;
  function toggle(item: MerchantItem) {
    return once(async () => {
      setBusy(item.id);
      setRowError(prev => prev?.id === item.id ? null : prev);
      try { await api(`/merchant/items/${item.id}`, { available: !item.available }); await reload(); }
      catch (e) { setRowError({ id: item.id, message: err(e) }); }
      finally { setBusy(null); }
    });
  }
  const sections = [...new Set(data.items.map(i => i.section))];
  // The form is its own screen. Each opening is its own object, so a save that answers late closes only the form that sent it.
  if (editing) return <ItemForm item={editing.item} available={data.items.find(i => i.id === editing.item?.id)?.available}
    onRefresh={reload} onCancel={() => setEditing(null)}
    onDone={async () => { setEditing(current => current === editing ? null : current); await reload(); }} />;
  const refresh = () => { setRowError(null); return reload(); };
  return <Screen onRefresh={refresh} footer={<Button title={c.merchantAddItem} icon="add" onPress={() => setEditing({ item: null })} />}>
    <Header title={c.merchantCatalogue} back={back} />
    {!data.items.length && <Empty icon="pricetags-outline" title={c.merchantNoItems} body={c.merchantNoItemsBody} />}
    {!!error && <ErrorText>{err(error)}</ErrorText>}
    {sections.map(section => <View key={section} style={{ marginBottom: 20 }}>
      <Section title={isolate(section)} />
      {data.items.filter(i => i.section === section).map(i => <View key={i.id} style={{ borderTopWidth: 1, borderTopColor: palette.line, paddingVertical: 8 }}>
        <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
          <View style={{ flexGrow: 1, flexBasis: 132, minWidth: 0 }}>
            <Txt variant="title">{isolate(language === 'ar' ? i.nameAr : i.nameEn)}</Txt>
            <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{i.byWeight ? fill(c.shopPerKg, { r: money(i.priceAgorot / 100) }) : money(i.priceAgorot / 100)}</Txt>
          </View>
          <Button size="sm" variant="ghost" title={c.edit} label={`${c.edit} ${language === 'ar' ? i.nameAr : i.nameEn}`} onPress={() => setEditing({ item: i })} />
        </Row>
        {/* The state, as a switch: a button labelled "Out of stock" on an item in stock read as the item's state (design review 17 Nov). */}
        <Row gap={8} style={{ minHeight: 44 }}>
          <Switch value={i.available} onValueChange={() => { void toggle(i); }} disabled={busy !== null} hitSlop={8}
            accessibilityLabel={fill(c.merchantStockOf, { item: language === 'ar' ? i.nameAr : i.nameEn })} accessibilityState={{ busy: busy === i.id, disabled: busy !== null }}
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

function ItemForm({ item, available, onRefresh, onCancel, onDone }: {
  item: MerchantItem | null; available?: boolean; onRefresh: () => Promise<unknown>; onCancel: () => void; onDone: () => void;
}) {
  const { c, err } = useCopy();
  const [section, setSection] = useState(item?.section ?? '');
  const [nameAr, setNameAr] = useState(item?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(item?.nameEn ?? '');
  const [price, setPrice] = useState(item ? String(item.priceAgorot / 100) : '');
  const [byWeight, setByWeight] = useState(item?.byWeight ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef<string | null>(null);
  const once = useOnce();
  const priceAgorot = minorFromText(price);
  const reason = !section.trim() ? c.merchantSectionNeeded : !nameAr.trim() || !nameEn.trim() ? c.merchantNamesNeeded
    : !(Number.isSafeInteger(priceAgorot) && priceAgorot >= 1) ? c.merchantPriceNeeded : '';
  function save() {
    return once(async () => {
      setBusy(true); setError('');
      try {
        if (item && available === undefined) throw new ApiError('not_found');
        if (!item) requestId.current ??= newRequestId();
        await api(item ? `/merchant/items/${item.id}` : '/merchant/items', { section: section.trim(), nameAr: nameAr.trim(), nameEn: nameEn.trim(),
          // Older servers write stock on edits, so echo the current catalogue value for rollback compatibility.
          priceAgorot, byWeight, available: item ? available : true, ...(!item && { requestId: requestId.current }) });
        await onDone();
      } catch (e) { setError(err(e)); }
      finally { setBusy(false); }
    });
  }
  return <Screen onRefresh={onRefresh}>
    <Header title={item ? c.merchantEditItem : c.merchantAddItem} right={<Button title={c.cancel} variant="ghost" onPress={onCancel} />} />
    <Field label={c.merchantSection} value={section} onChangeText={setSection} maxLength={40} />
    <Field label={c.merchantNameAr} value={nameAr} onChangeText={setNameAr} maxLength={80} />
    <Field label={c.merchantNameEn} value={nameEn} onChangeText={setNameEn} maxLength={80} />
    <Choices label={c.merchantSoldBy} value={byWeight ? 'kg' : 'each'} onChange={k => setByWeight(k === 'kg')} items={[{ key: 'each', label: c.merchantSoldEach }, { key: 'kg', label: c.merchantSoldKg }]} />
    <Field label={byWeight ? c.merchantPricePerKg : c.merchantPrice} value={price} onChangeText={setPrice} keyboardType="decimal-pad" />
    <ErrorText>{error}</ErrorText>
    <Button title={c.save} loading={busy} disabled={!!reason} reason={reason || undefined} onPress={save} />
  </Screen>;
}
