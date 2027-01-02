// One item, its choices and how many: the sheet a customer meets before an item with options enters the cart (DLV-01/02).
// Nothing the customer could pick differently is picked for them, and the button carries the exact price it adds.
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTextScale } from './use-text-scale';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { aloud, isolate, lineAgorot, ltr, type MerchantItem } from './model';
import type { ShopKind } from './shop-kinds';
import { MediaPhoto } from './shop-pictures';
import { missingGroup, openingSelections, openSelections, priceItemWithVariants, toggleOption, unitRange, type ItemVariantGroup, type VariantSelection } from './shop-variants';
import { QtyControl } from './shop-ui';
import { useReducedMotion } from './motion';
import { useModalA11y } from './use-modal-a11y';
import { radius, sizes, space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { Button, fill, IconButton, iconSize, Press, Row, Txt, useCopy, useViewportHeight } from './ui';
import { wrapAbove } from './text-scale';

export function ShopItemSheet({ item, kind, canAdd, initialQtyMilli = 1000, action, onAdd, onClose }: {
  item: MerchantItem; /** the shop's kind: whose object stands in for an item with no photo */ kind?: ShopKind; canAdd: boolean; initialQtyMilli?: number; /** the button's verb when the item is not going to a cart */ action?: string; onAdd: (variants: VariantSelection[], qtyMilli: number) => void; onClose: () => void;
}) {
  const { c, language, money, row } = useCopy();
  const { colors, palette } = useTheme();
  const styles = useStyles();
  const still = useReducedMotion();
  useModalA11y(true, onClose);
  const height = useViewportHeight();
  const groups = item.variantGroups ?? [];
  const [chosen, setPicked] = useState<VariantSelection[]>(() => openingSelections(groups));
  const [qty, setQty] = useState(initialQtyMilli);
  const picked = openSelections(groups, chosen);
  // Large text or a short window: the name and the quantity scroll with the options, so the options always have room.
  const compact = useTextScale() > wrapAbove || height < 560;
  const nameOf = (x: { nameAr: string; nameEn: string }) => language === 'ar' ? x.nameAr : x.nameEn;
  const missing = missingGroup(groups, picked);
  const priced = priceItemWithVariants(item.priceAgorot, groups, picked);
  const each = priced.ok ? priced.unitAgorot : item.priceAgorot;
  const total = money(lineAgorot(each, qty) / 100);
  const name = nameOf(item);
  const base = item.byWeight ? `${fill(c.shopPerKg, { r: money(item.priceAgorot / 100) })} ${c.shopEstimateShort}` : money(item.priceAgorot / 100);
  // A shop that closes, or a choice that sells out, while the sheet is open: the button says so instead of naming a price.
  const stop = !canAdd ? c.shopClosed : item.available === false || !unitRange(item.priceAgorot, groups) ? c.shopNowUnavailable : missing ? fill(c.shopChoose, { group: isolate(nameOf(missing)) }) : priced.ok ? '' : c.shopNowUnavailable;
  // The item photo is optional. Never enlarge the catalogue illustration into a hero.
  const picture = !!item.photo;
  const hero = picture && <View style={{ height: compact ? 120 : Math.min(190, height * 0.24), alignItems: 'center', justifyContent: 'center', backgroundColor: colors.actionSoft }}>
    {!!item.photo && <MediaPhoto photo={item.photo} />}
  </View>;
  const head = <Row style={styles.head}>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Txt variant="h1" header>{isolate(name)}</Txt>
      <Txt variant="label" style={styles.price}>{base}</Txt>
      {!!(item.descriptionAr || item.descriptionEn) && <Txt variant="caption" numberOfLines={3} style={{ color: palette.secondary }}>
        {isolate(language === 'ar' ? item.descriptionAr || item.descriptionEn || '' : item.descriptionEn || item.descriptionAr || '')}
      </Txt>}
    </View>
    <IconButton icon="close" tone="muted" label={c.close} onPress={onClose} />
  </Row>;
  const amount = <QtyControl item={item} qtyMilli={qty} name={name} canIncrease={canAdd} removable={false} onChange={setQty} />;
  return <Modal visible transparent animationType={still ? 'none' : 'slide'} onRequestClose={onClose}>
    <View style={styles.frame} accessibilityViewIsModal aria-modal>
      <Pressable style={styles.shade} onPress={onClose} accessible={false} importantForAccessibility="no" tabIndex={-1} />
      <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.sheet, { maxHeight: height * 0.92 }]}>
        {!compact && <>{hero}{head}</>}
        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled">
          {compact && <>{hero}{head}</>}
          <View style={styles.body}>
          {groups.map(group => <OptionGroup key={group.id} group={group} byWeight={item.byWeight} name={nameOf(group)} nameOf={nameOf}
            picked={picked.find(s => s.groupId === group.id)?.optionIds ?? []}
            onPick={id => setPicked(now => toggleOption(groups, now, group.id, id))} />)}
          {compact && <Row style={{ paddingBottom: space[4] }}>{amount}</Row>}
          </View>
        </ScrollView>
        <View style={[styles.foot, !compact && { flexDirection: row, flexWrap: 'wrap', alignItems: 'center' }]}>
          {!compact && amount}
          <View style={compact ? undefined : { flex: 1, minWidth: 176 }}><Button size="lg" title={stop || action || c.shopAdd} trailing={stop ? undefined : total}
            label={stop || `${action ? `${action} ${name}` : fill(c.shopAddItem, { item: name })}, ${total}`}
            disabled={!!stop} onPress={() => { if (priced.ok) onAdd(picked, qty); }} /></View>
        </View>
      </SafeAreaView>
    </View>
  </Modal>;
}

function OptionGroup({ group, byWeight, name, nameOf, picked, onPick }: {
  group: ItemVariantGroup; byWeight: boolean; name: string; nameOf: (x: { nameAr: string; nameEn: string }) => string; picked: string[]; onPick: (optionId: string) => void;
}) {
  const { c, money } = useCopy();
  const { palette } = useTheme();
  const styles = useStyles();
  const one = group.maxSelect === 1;
  const full = !one && picked.length >= group.maxSelect;
  const count = one ? '' : group.minSelect === group.maxSelect ? fill(c.shopChoose, { group: ltr(String(group.maxSelect)) })
    : group.minSelect > 1 ? fill(c.shopChooseRange, { a: group.minSelect, b: group.maxSelect }) : fill(c.shopChooseUpTo, { n: group.maxSelect });
  const rule = [group.required && c.optionRequired, count].filter(Boolean).join(' · ');
  return <View accessibilityRole={one ? 'radiogroup' : undefined} accessibilityLabel={aloud(one ? [name, rule].filter(Boolean).join(', ') : undefined)} style={{ marginBottom: space[5] }}>
    <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: space[2] }}>
      <Txt variant="title" header style={{ flexShrink: 1 }}>{isolate(name)}</Txt>
      {!!rule && <Txt variant={group.required && picked.length < Math.max(1, group.minSelect) ? 'label' : 'caption'}>{rule}</Txt>}
    </Row>
    <View style={styles.options}>{group.options.map((option, i) => {
      const on = picked.includes(option.id);
      const label = nameOf(option);
      const added = money(option.deltaAgorot / 100);
      const extra = option.deltaAgorot ? fill(c.shopExtra, { r: byWeight ? fill(c.shopPerKg, { r: added }) : added }) : '';
      const icon = one ? (on ? 'radio-button-on' : 'radio-button-off') : on ? 'checkbox' : 'square-outline';
      return <Press key={option.id} accessibilityRole={one ? 'radio' : 'checkbox'} accessibilityState={{ checked: on }} disabled={!option.available || (full && !on)}
        accessibilityLabel={aloud([label, extra, !option.available && c.shopNowUnavailable].filter(Boolean).join(', '))} onPress={() => onPick(option.id)} style={[styles.option, i > 0 && styles.optionNext, on && styles.optionOn]}>
        <Row gap={space[3]}>
          <Ionicons name={icon} size={iconSize.xl} color={on ? palette.forest : palette.field} />
          <Txt variant={on ? 'title' : 'body'} style={{ flex: 1, color: palette.ink }}>{isolate(label)}</Txt>
          <Txt variant="label" style={{ fontVariant: ['tabular-nums'], color: palette.secondary }}>{option.available ? extra && (byWeight ? extra : ltr(extra)) : c.shopNowUnavailable}</Txt>
        </Row>
      </Press>;
    })}</View>
  </View>;
}

const useStyles = themedStyles((palette, { colors }) => StyleSheet.create({
  frame: { flex: 1, justifyContent: 'flex-end' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: palette.shade },
  sheet: { width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center', backgroundColor: palette.paper, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, overflow: 'hidden' },
  head: { alignItems: 'flex-start', paddingHorizontal: space[4], paddingTop: space[5], paddingBottom: space[3] },
  price: { fontVariant: ['tabular-nums'], color: palette.secondary },
  body: { paddingHorizontal: space[4], paddingTop: space[2] },
  options: { borderRadius: radius.lg, overflow: 'hidden', backgroundColor: palette.card },
  option: { minHeight: sizes.row, justifyContent: 'center', paddingHorizontal: space[4], paddingVertical: space[2] },
  optionNext: { borderTopWidth: 1, borderTopColor: palette.hair },
  optionOn: { backgroundColor: colors.actionSoft },
  foot: { gap: space[3], paddingHorizontal: space[4], paddingTop: space[3], paddingBottom: space[4], borderTopWidth: 1, borderTopColor: palette.line, backgroundColor: palette.card },
}));
