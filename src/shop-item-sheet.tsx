// One item, its choices and how many: the sheet a customer meets before an item with options enters the cart (DLV-01/02).
// Nothing the customer could pick differently is picked for them, and the button carries the exact price it adds.
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { aloud, isolate, lineAgorot, ltr, type MerchantItem } from './model';
import { missingGroup, openingSelections, priceItemWithVariants, toggleOption, type ItemVariantGroup, type VariantSelection } from './shop-variants';
import { QtyControl } from './shop-ui';
import { useReducedMotion } from './motion';
import { radius, sizes, space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { Button, fill, IconButton, iconSize, Press, Row, Txt, useCopy, useViewportHeight } from './ui';

export function ShopItemSheet({ item, canAdd, onAdd, onClose }: {
  item: MerchantItem; canAdd: boolean; onAdd: (variants: VariantSelection[], qtyMilli: number) => void; onClose: () => void;
}) {
  const { c, language, money } = useCopy();
  const styles = useStyles();
  const still = useReducedMotion();
  const height = useViewportHeight();
  const groups = item.variantGroups ?? [];
  const [picked, setPicked] = useState<VariantSelection[]>(() => openingSelections(groups));
  const [qty, setQty] = useState(1000);
  const nameOf = (x: { nameAr: string; nameEn: string }) => language === 'ar' ? x.nameAr : x.nameEn;
  const missing = missingGroup(groups, picked);
  const priced = priceItemWithVariants(item.priceAgorot, groups, picked);
  const each = priced.ok ? priced.unitAgorot : item.priceAgorot;
  const total = money(lineAgorot(each, qty) / 100);
  const name = nameOf(item);
  return <Modal visible transparent animationType={still ? 'none' : 'slide'} onRequestClose={onClose}>
    <View style={styles.frame} accessibilityViewIsModal>
      <Pressable style={styles.shade} onPress={onClose} accessible={false} importantForAccessibility="no" tabIndex={-1} />
      <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.sheet, { maxHeight: height * 0.92 }]}>
        <Row style={styles.head}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant="h1" header>{isolate(name)}</Txt>
            <Txt variant="label" style={styles.price}>{item.byWeight ? fill(c.shopPerKg, { r: money(item.priceAgorot / 100) }) : money(item.priceAgorot / 100)}</Txt>
          </View>
          <IconButton icon="close" tone="muted" label={c.close} onPress={onClose} />
        </Row>
        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {groups.map(group => <OptionGroup key={group.id} group={group} name={nameOf(group)} nameOf={nameOf}
            picked={picked.find(s => s.groupId === group.id)?.optionIds ?? []}
            onPick={id => setPicked(now => toggleOption(groups, now, group.id, id))} />)}
        </ScrollView>
        <View style={styles.foot}>
          <Row style={{ justifyContent: 'center' }}>
            <QtyControl item={item} qtyMilli={qty} name={name} canIncrease={canAdd} removable={false} onChange={setQty} />
          </Row>
          <Button size="lg" title={missing ? fill(c.shopChoose, { group: isolate(nameOf(missing)) }) : c.shopAdd} trailing={missing ? undefined : total}
            label={missing ? fill(c.shopChoose, { group: nameOf(missing) }) : `${fill(c.shopAddItem, { item: name })}, ${total}`}
            disabled={!canAdd || !priced.ok} onPress={() => { if (priced.ok) onAdd(picked, qty); }} />
        </View>
      </SafeAreaView>
    </View>
  </Modal>;
}

function OptionGroup({ group, name, nameOf, picked, onPick }: {
  group: ItemVariantGroup; name: string; nameOf: (x: { nameAr: string; nameEn: string }) => string; picked: string[]; onPick: (optionId: string) => void;
}) {
  const { c, money } = useCopy();
  const { palette } = useTheme();
  const styles = useStyles();
  const one = group.maxSelect === 1;
  const full = !one && picked.length >= group.maxSelect;
  const rule = [group.required && c.optionRequired, !one && fill(c.shopChooseUpTo, { n: group.maxSelect })].filter(Boolean).join(' · ');
  return <View accessibilityRole={one ? 'radiogroup' : undefined} accessibilityLabel={aloud(name)} style={{ marginBottom: space[5] }}>
    <Row style={{ justifyContent: 'space-between', marginBottom: space[1] }}>
      <Txt variant="title" header style={{ flexShrink: 1 }}>{isolate(name)}</Txt>
      {!!rule && <Txt variant="caption">{rule}</Txt>}
    </Row>
    {group.options.map(option => {
      const on = picked.includes(option.id);
      const label = nameOf(option);
      const extra = option.deltaAgorot ? fill(c.shopExtra, { r: money(option.deltaAgorot / 100) }) : '';
      const icon = one ? (on ? 'radio-button-on' : 'radio-button-off') : on ? 'checkbox' : 'square-outline';
      return <Press key={option.id} accessibilityRole={one ? 'radio' : 'checkbox'} accessibilityState={{ checked: on }} disabled={!option.available || (full && !on)}
        accessibilityLabel={aloud([label, extra, !option.available && c.shopNowUnavailable].filter(Boolean).join(', '))} onPress={() => onPick(option.id)} style={styles.option}>
        <Row gap={space[3]}>
          <Ionicons name={icon} size={iconSize.xl} color={on ? palette.ink : palette.field} />
          <Txt variant={on ? 'title' : 'body'} style={{ flex: 1, color: palette.ink }}>{isolate(label)}</Txt>
          <Txt variant="label" style={{ fontVariant: ['tabular-nums'], color: palette.secondary }}>{option.available ? extra && ltr(extra) : c.shopNowUnavailable}</Txt>
        </Row>
      </Press>;
    })}
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  frame: { flex: 1, justifyContent: 'flex-end' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: palette.shade },
  sheet: { width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center', backgroundColor: palette.paper, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, overflow: 'hidden' },
  head: { alignItems: 'flex-start', paddingHorizontal: space[4], paddingTop: space[5], paddingBottom: space[3] },
  price: { fontVariant: ['tabular-nums'], color: palette.secondary },
  body: { paddingHorizontal: space[4], paddingTop: space[2] },
  option: { minHeight: sizes.control, justifyContent: 'center', borderTopWidth: 1, borderTopColor: palette.line, paddingVertical: space[2] },
  foot: { gap: space[3], paddingHorizontal: space[4], paddingTop: space[3], paddingBottom: space[4], borderTopWidth: 1, borderTopColor: palette.line },
}));
