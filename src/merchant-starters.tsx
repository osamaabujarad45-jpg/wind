// A shop opens with something on its shelves: the usual items of its kind, already named in both languages, waiting only for a price.
import { useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from './api';
import { Art } from './art';
import { newRequestId } from './command-id';
import { normalizeSearch } from './merchant-catalogue';
import { isolate, minorFromText, type MerchantItem } from './model';
import type { ShopKind, StarterItem } from './shop-kinds';
import { radius, space } from './theme';
import { useTheme } from './theme-context';
import { Button, ErrorText, Field, fill, haptic, Press, Rail, Row, Section, Txt, useCopy } from './ui';
import { useOnce } from './use-once';
import { wrapAbove } from './text-scale';
import { useTextScale } from './use-text-scale';

const priceOf = (text: string) => { const agorot = minorFromText(text); return Number.isSafeInteger(agorot) && agorot >= 1 ? agorot : null; };

/** The usual items this shop does not list yet. */
export function missingStarters(kind: ShopKind, items: readonly Pick<MerchantItem, 'nameAr' | 'nameEn'>[]): StarterItem[] {
  const listed = new Set(items.flatMap(item => [normalizeSearch(item.nameAr), normalizeSearch(item.nameEn)]));
  return kind.starterItems.filter(item => !listed.has(normalizeSearch(item.nameAr)) && !listed.has(normalizeSearch(item.nameEn)));
}

/** An empty shelf: tap what you sell, write each price, add them all at once. */
export function StarterShelf({ kind, onAdded }: { kind: ShopKind; onAdded: () => Promise<unknown> }) {
  const { palette, colors, shadow } = useTheme();
  const { c, language, err, rtl } = useCopy();
  // By place in the kind's own list, in the order they were tapped, so each price stays with its item.
  const [picked, setPicked] = useState<{ index: number; price: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef<string | null>(null);
  const once = useOnce();
  const large = useTextScale() > wrapAbove, wide = useWindowDimensions().width < 360 || large; // two a row, so a name is never cut
  const nameOf = (item: StarterItem) => language === 'ar' ? item.nameAr : item.nameEn;
  const edit = (next: typeof picked) => { requestId.current = null; setError(''); setPicked(next); }; // another list is another request
  const ready = picked.length > 0 && picked.every(entry => priceOf(entry.price) !== null);
  const add = () => once(async () => {
    if (!ready) { haptic.error(); setError(c.merchantPriceNeeded); return; }
    setBusy(true); setError('');
    requestId.current ??= newRequestId();
    try {
      await api('/merchant/items/batch', { requestId: requestId.current, items: picked.map(({ index, price }) => {
        const item = kind.starterItems[index]!;
        return { section: language === 'ar' ? item.sectionAr : item.sectionEn, nameAr: item.nameAr, nameEn: item.nameEn, priceAgorot: priceOf(price)!, byWeight: !!item.byWeight, available: true };
      }) });
      haptic.success();
      await onAdded();
    } catch (cause) { setError(err(cause)); }
    finally { setBusy(false); }
  });
  return <View>
    <Section title={c.merchantStarterTitle} />
    <View style={[styles.grid, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
      {kind.starterItems.map((item, index) => {
        const on = picked.some(entry => entry.index === index);
        return <Press key={item.nameEn} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={nameOf(item)} disabled={busy} containerStyle={[styles.cell, wide && { width: '50%' }]}
          onPress={() => { haptic.tap(); edit(on ? picked.filter(entry => entry.index !== index) : [...picked, { index, price: '' }]); }}
          style={[styles.tile, { backgroundColor: on ? colors.actionSoft : palette.card, borderColor: on ? colors.action : 'transparent' }, !on && shadow]}>
          <Art name={item.art} size={62} rtl={rtl} />
          <Txt variant={on ? 'label' : 'caption'} center numberOfLines={2} style={{ color: palette.ink }}>{isolate(nameOf(item))}</Txt>
          {on && <View style={[styles.tick, rtl ? { left: space[2] } : { right: space[2] }]}><Ionicons name="checkmark-circle" size={22} color={colors.action} /></View>}
        </Press>;
      })}
    </View>
    {picked.map(({ index, price }) => {
      const item = kind.starterItems[index]!;
      return <Row key={item.nameEn} gap={space[3]}>
        <Art name={item.art} size={44} rtl={rtl} />
        <View style={{ flex: 1 }}><Field label={`${isolate(nameOf(item))} · ${item.byWeight ? c.merchantPricePerKg : c.merchantPrice}`} value={price} keyboardType="decimal-pad" disabled={busy}
          onChangeText={text => edit(picked.map(entry => entry.index === index ? { index, price: text } : entry))} /></View>
      </Row>;
    })}
    <ErrorText>{error}</ErrorText>
    {picked.length > 0 && <Button title={fill(c.merchantStarterAdd, { n: picked.length })} loading={busy} disabled={busy} onPress={() => { void add(); }} />}
  </View>;
}

/** A shop that already lists items: the usual ones it is missing, one tap from the form. */
export function StarterRail({ items, onPick }: { items: StarterItem[]; onPick: (item: StarterItem) => void }) {
  const { palette, shadow } = useTheme();
  const { c, language, rtl } = useCopy();
  if (!items.length) return null;
  return <View style={{ marginBottom: space[4] }}>
    <Section title={c.merchantStarterMore} />
    <Rail contentStyle={{ paddingVertical: space[1] }}>{items.map(item => {
      const name = language === 'ar' ? item.nameAr : item.nameEn;
      return <Press key={item.nameEn} onPress={() => onPick(item)} accessibilityLabel={`${c.merchantAddItem}: ${name}`} style={[styles.chip, { backgroundColor: palette.card }, shadow]}>
        <Art name={item.art} size={46} rtl={rtl} />
        <Txt variant="caption" center numberOfLines={2} style={{ color: palette.ink }}>{isolate(name)}</Txt>
      </Press>;
    })}</Rail>
  </View>;
}

const styles = StyleSheet.create({
  grid: { flexWrap: 'wrap', marginHorizontal: -space[1], marginBottom: space[3] },
  cell: { width: '33.333%', padding: space[1] },
  tile: { minHeight: 122, borderRadius: radius.lg, borderWidth: 2, alignItems: 'center', justifyContent: 'center', gap: space[1], padding: space[2] },
  tick: { position: 'absolute', top: space[2] },
  chip: { width: 92, minHeight: 100, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', gap: space[1], padding: space[2] },
});
