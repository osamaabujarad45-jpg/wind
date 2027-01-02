// The options a shop gives an item (a size, an extra topping): one name per option in the shop's own language, and what it
// adds to the price. The customer meets them in src/shop-item-sheet.tsx.
import { useTextScale } from './use-text-scale';
import { View } from 'react-native';
import { optionExtra, renameDraft, type GroupDraft, type OptionDraft } from './merchant-input';
import { MAX_VARIANT_GROUPS, MAX_VARIANT_OPTIONS } from './shop-variants';
import { space } from './theme';
import { useTheme } from './theme-context';
import { Button, Check, Field, fill, IconButton, Row, Section, useCopy } from './ui';
import { wrapAbove } from './text-scale';

const newId = () => `o${Math.random().toString(36).slice(2, 12)}`;
const newOption = (): OptionDraft => ({ id: newId(), nameAr: '', nameEn: '', extra: '', available: true });

export function OptionGroupsEditor({ value, onChange, disabled }: { value: GroupDraft[]; onChange: (next: GroupDraft[]) => void; disabled: boolean }) {
  const { palette } = useTheme();
  const { c, language, row } = useCopy();
  const stacked = useTextScale() > wrapAbove; // side by side, the price field is too narrow for large text
  const nameOf = (x: { nameAr: string; nameEn: string }) => language === 'ar' ? x.nameAr : x.nameEn;
  const setGroup = (id: string, change: (g: GroupDraft) => GroupDraft) => onChange(value.map(g => g.id === id ? change(g) : g));
  const setOption = (groupId: string, id: string, change: (o: OptionDraft) => OptionDraft) =>
    setGroup(groupId, g => ({ ...g, options: g.options.map(o => o.id === id ? change(o) : o) }));
  return <View style={{ marginTop: space[4], marginBottom: space[5] }}>
    <Section title={c.merchantOptions} />
    {value.map(group => <View key={group.id} style={{ borderTopWidth: 1, borderTopColor: palette.line, paddingTop: space[3], marginBottom: space[4] }}>
      <Row gap={space[2]} style={{ alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}><Field label={c.merchantOptionGroup} placeholder={c.merchantOptionGroupHint} value={nameOf(group)} maxLength={60} disabled={disabled}
          onChangeText={v => setGroup(group.id, g => renameDraft(g, v, language))} /></View>
        <View style={{ marginBottom: space[3] }}><IconButton icon="trash-outline" tone="muted" disabled={disabled} label={`${c.shopRemove} ${nameOf(group) || c.merchantOptionGroup}`}
          onPress={() => onChange(value.filter(g => g.id !== group.id))} /></View>
      </Row>
      <Row style={{ flexWrap: 'wrap', columnGap: space[5] }}>
        <Check checked={group.required} label={c.optionRequired} disabled={disabled} onChange={required => setGroup(group.id, g => ({ ...g, required }))} />
        <Check checked={group.many} label={c.merchantOptionMany} disabled={disabled} onChange={many => setGroup(group.id, g => ({ ...g, many }))} />
      </Row>
      {group.options.map((option, i) => {
        const place = fill(c.merchantOption, { n: i + 1 });
        return <View key={option.id}>
          <Row gap={space[2]} style={{ alignItems: 'flex-end' }}>
            <View style={{ flex: 1, flexDirection: stacked ? 'column' : row, columnGap: space[2] }}>
              <View style={stacked ? undefined : { flex: 2 }}><Field label={place} value={nameOf(option)} maxLength={60} disabled={disabled}
              onChangeText={v => setOption(group.id, option.id, o => renameDraft(o, v, language))} /></View>
              <View style={stacked ? undefined : { flex: 1 }}><Field label={c.merchantOptionExtra} value={option.extra} error={optionExtra(option.extra) === null ? c.merchantPriceNeeded : undefined} placeholder="0" keyboardType="decimal-pad" disabled={disabled}
              onChangeText={extra => setOption(group.id, option.id, o => ({ ...o, extra }))} /></View>
            </View>
            <View style={{ marginBottom: space[3] }}><IconButton icon="close" tone="muted" disabled={disabled || group.options.length === 1} label={`${c.shopRemove} ${nameOf(option) || place}`}
              onPress={() => setGroup(group.id, g => ({ ...g, options: g.options.filter(o => o.id !== option.id) }))} /></View>
          </Row>
          {(!!nameOf(option) || !option.available) && <Check checked={option.available} label={fill(c.merchantStockOf, { item: nameOf(option) || place })} disabled={disabled}
            onChange={available => setOption(group.id, option.id, o => ({ ...o, available }))} />}
        </View>;
      })}
      {group.options.length < MAX_VARIANT_OPTIONS && <Button size="sm" variant="ghost" icon="add" title={c.merchantAddOption} disabled={disabled}
        onPress={() => setGroup(group.id, g => ({ ...g, options: [...g.options, newOption()] }))} />}
    </View>)}
    {value.length < MAX_VARIANT_GROUPS && <Button variant="outline" icon="options-outline" title={c.merchantAddGroup} disabled={disabled}
      onPress={() => onChange([...value, { id: newId(), nameAr: '', nameEn: '', required: true, many: false, min: 1, cap: null, options: [newOption(), newOption()] }])} />}
  </View>;
}
