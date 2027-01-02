// One item, photo first: a picture, a name, a price, a section, saved. Everything a shop needs less often waits under "More options".
import { useMemo, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { api, ApiError } from './api';
import { Art } from './art';
import { newRequestId } from './command-id';
import { resolveItemNames, sectionSuggestions } from './merchant-catalogue';
import { knownShopSections, sectionLabel } from './shop-sections';
import { groupsFromDrafts, optionDrafts } from './merchant-input';
import { OptionGroupsEditor } from './merchant-options';
import { minorFromText, type MerchantItem } from './model';
import { PhotoField, photoName } from './photo-field';
import { itemArt } from './shop-art';
import type { ShopKind, StarterItem } from './shop-kinds';
import { space } from './theme';
import { Button, Choices, ErrorText, Field, FilterChips, fill, haptic, Header, ListRow, Screen, Txt, useCopy } from './ui';
import { useOnce } from './use-once';

export function ItemForm({ item, starter, available, existingSections, kind, onRefresh, onCancel, onAdded, onDone }: {
  item: MerchantItem | null; /** a usual item to start from */ starter?: StarterItem; available?: boolean; existingSections: string[]; kind: ShopKind;
  onRefresh: () => Promise<unknown>; onCancel: () => void; onAdded: () => Promise<unknown>; onDone: () => void;
}) {
  const { c, language, err, rtl } = useCopy();
  const { height } = useWindowDimensions();
  const [section, setSection] = useState(item?.section ?? (starter ? language === 'ar' ? starter.sectionAr : starter.sectionEn : existingSections[0] ?? ''));
  const [nameAr, setNameAr] = useState(item?.nameAr ?? starter?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(item?.nameEn ?? starter?.nameEn ?? '');
  const [price, setPrice] = useState(item ? String(item.priceAgorot / 100) : '');
  const [photo, setPhoto] = useState<string | null>(item?.photo ?? null);
  const [descriptionAr, setDescriptionAr] = useState(item?.descriptionAr ?? '');
  const [descriptionEn, setDescriptionEn] = useState(item?.descriptionEn ?? '');
  const [uploading, setUploading] = useState(false);
  const [byWeight, setByWeight] = useState(item?.byWeight ?? !!starter?.byWeight);
  const [options, setOptions] = useState(() => optionDrafts(item?.variantGroups));
  const [more, setMore] = useState(!!item?.variantGroups?.length);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const requestId = useRef<string | null>(null);
  const once = useOnce();
  const suggestions = useMemo(() => sectionSuggestions(existingSections, kind.category, language), [existingSections, kind.category, language]);
  const sectionItems = useMemo(() => {
    const seen = new Set<string>();
    return [...suggestions.map(value => sectionLabel(value, language)), ...knownShopSections.map(value => value[language])]
      .filter(label => { const key = label.trim().toLocaleLowerCase(); if (!key || seen.has(key)) return false; seen.add(key); return true; })
      .map(label => ({ key: label, label }));
  }, [language, suggestions]);
  const names = resolveItemNames(nameAr, nameEn);
  const priceAgorot = minorFromText(price);
  const built = groupsFromDrafts(options);
  const reason = !names ? c.merchantNamesNeeded : !(Number.isSafeInteger(priceAgorot) && priceAgorot >= 1) ? c.merchantPriceNeeded : !section.trim() ? c.merchantSectionNeeded
    : 'missing' in built ? (built.missing === 'price' ? c.merchantPriceNeeded : built.missing === 'name' ? c.merchantOptionNamesNeeded : c.err_invalid_input) : uploading ? c.merchantUploading : '';
  function submit(keepOpen: boolean) {
    return once(async () => {
      if (!names || 'missing' in built) return;
      setBusy(true); setError(''); setSaved(false);
      try {
        if (item && available === undefined) throw new ApiError('not_found');
        if (!item) requestId.current ??= newRequestId();
        await api(item ? `/merchant/items/${item.id}` : '/merchant/items', { section: section.trim(), nameAr: names.nameAr, nameEn: names.nameEn,
          // Older servers write stock on edits, so echo the current catalogue value for rollback compatibility.
          priceAgorot, byWeight, available: item ? available : true,
          // An edit that leaves the photo alone does not name it.
          ...(photoName(photo) !== photoName(item?.photo) && { photo: photoName(photo) }),
          // Only a shop that uses options sends them: an edit without the field leaves the saved ones as they are.
          ...((built.groups.length > 0 || !!item?.variantGroups?.length) && { variantGroups: built.groups }), descriptionAr: descriptionAr.trim() || null, descriptionEn: descriptionEn.trim() || null, ...(!item && { requestId: requestId.current }) });
        haptic.success();
        if (keepOpen && !item) {
          requestId.current = null;
          setNameAr(''); setNameEn(''); setPrice(''); setPhoto(null); setOptions([]); setMore(false); setSaved(true);
          setByWeight(false); setDescriptionAr(''); setDescriptionEn('');
          void onAdded();
        } else onDone();
      } catch (e) { setError(e instanceof ApiError && e.message === 'item_in_open_order' ? c.merchantItemBusy : err(e)); }
      finally { setBusy(false); }
    });
  }
  const touched = <T,>(set: (value: T) => void) => (value: T) => { set(value); setSaved(false); };
  // The shop writes in its own language; the other name is optional and copies this one until it is written.
  const nameFields = [
    <Field key="ar" label={c.merchantNameAr} value={nameAr} onChangeText={touched(setNameAr)} maxLength={80} disabled={busy} />,
    <Field key="en" label={c.merchantNameEn} value={nameEn} onChangeText={touched(setNameEn)} maxLength={80} disabled={busy} />,
  ];
  if (language === 'en') nameFields.reverse();
  const well = Math.round(Math.min(220, height * 0.26));
  return <Screen onRefresh={onRefresh} footer={<View style={{ gap: space[2] }}>
    <ErrorText>{error}</ErrorText>
    <Button title={c.save} loading={busy} disabled={!!reason || busy} reason={reason || undefined} onPress={() => submit(false)} />
    {!item && <Button title={c.merchantSaveAndAdd} icon="add" variant="outline" disabled={!!reason || busy} onPress={() => submit(true)} />}
  </View>}>
    <Header title={item ? c.merchantEditItem : c.merchantAddItem} right={<Button title={c.cancel} variant="ghost" disabled={busy} onPress={onCancel} />} />
    {saved && <View accessibilityLiveRegion="polite"><Txt variant="label" style={{ marginBottom: space[2] }}>{c.saved}</Txt></View>}
    <PhotoField photo={photo} onChange={touched(setPhoto)} onBusy={setUploading} label={c.merchantPhoto} height={well} disabled={busy}>
      <Art name={itemArt({ nameAr, nameEn }, kind)} size={Math.round(well * 0.62)} rtl={rtl} />
    </PhotoField>
    {nameFields[0]}
    <Field label={byWeight ? c.merchantPricePerKg : c.merchantPrice} value={price} onChangeText={touched(setPrice)} keyboardType="decimal-pad" disabled={busy} />
    <Field label={c.merchantSection} value={section} onChangeText={touched(setSection)} maxLength={40} disabled={busy} />
    <FilterChips label={c.merchantSection} value={section} onChange={touched(setSection)} disabled={busy} items={sectionItems} />
    <ListRow icon="options-outline" label={c.merchantMoreOptions} expanded={more} onPress={() => setMore(!more)} />
    {more && <View style={{ marginTop: space[2] }}>
      {nameFields[1]}
      <Choices label={c.merchantSoldBy} value={byWeight ? 'kg' : 'each'} onChange={k => { setByWeight(k === 'kg'); setSaved(false); }} disabled={busy} items={[{ key: 'each', label: c.merchantSoldEach }, { key: 'kg', label: c.merchantSoldKg }]} />
      <OptionGroupsEditor value={options} onChange={touched(setOptions)} disabled={busy} />
       <Field label={c.merchantDescription} value={language === 'ar' ? descriptionAr : descriptionEn} onChangeText={touched(language === 'ar' ? setDescriptionAr : setDescriptionEn)} maxLength={160} multiline disabled={busy}
         hint={((language === 'ar' ? descriptionAr : descriptionEn).length >= 120) ? `${(language === 'ar' ? descriptionAr : descriptionEn).length}/160` : undefined} />
      {item && <View style={{ marginTop: space[3], gap: space[2] }}>
        <Button title={c.merchantDeleteItem} variant="danger" disabled={busy} onPress={() => setDeleteOpen(value => !value)} />
        {deleteOpen && <View style={{ gap: space[2] }}>
          <Txt variant="label">{fill(c.merchantDeleteAsk, { item: language === 'ar' ? item.nameAr : item.nameEn })}</Txt>
          <Button title={c.merchantDeleteItem} variant="danger" loading={busy} onPress={async () => {
            setBusy(true); setError('');
            try { await api(`/merchant/items/${item.id}/delete`, {}); onDone(); }
            catch (e) { setError(e instanceof ApiError && e.message === 'item_in_open_order' ? c.merchantItemBusy : err(e)); }
            finally { setBusy(false); }
          }} />
        </View>}
      </View>}
    </View>}
  </Screen>;
}
