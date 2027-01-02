// A quiet filter over a list: words that take an action colour when chosen, so the list under it stays the loudest thing on the
// screen. Same contract as FilterChips (radio group, one choice), without the boxes.
import { useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutRectangle } from 'react-native';
import { aloud } from './model';
import { radius, sizes, space } from './theme';
import { useTheme } from './theme-context';
import { focusRing, isKeyboardFocus, Rail, Txt, webNoOutline } from './ui';

export function LightFilter<K extends string>({ items, value, onChange, disabled, label }: {
  items: { key: K; label: string }[]; value: K; onChange: (key: K) => void; disabled?: boolean; label?: string;
}) {
  const { colors, palette } = useTheme();
  const [boxes, setBoxes] = useState<Partial<Record<K, LayoutRectangle>>>({});
  const [focused, setFocused] = useState<K | null>(null);
  return <View accessibilityRole="radiogroup" accessibilityLabel={aloud(label)}>
    <Rail gap={space[1]} contentStyle={{ paddingVertical: space[1] }} reveal={boxes[value]}>
      {items.map(({ key, label: text }) => {
        const on = key === value;
        return <Pressable key={key} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: !!disabled }} accessibilityLabel={aloud(text)} aria-checked={on} disabled={disabled}
          onPress={() => onChange(key)} onFocus={() => setFocused(isKeyboardFocus() ? key : null)} onBlur={() => setFocused(cur => cur === key ? null : cur)}
          onPressIn={() => { if (!isKeyboardFocus()) setFocused(null); }}
          onLayout={({ nativeEvent: { layout } }) => setBoxes(cur => {
            const old = cur[key];
            return old && old.x === layout.x && old.width === layout.width ? cur : { ...cur, [key]: layout };
          })}
          style={[webNoOutline, styles.item, on && { backgroundColor: colors.actionSoft }, focused === key && focusRing(colors.focus), disabled && { opacity: 0.5 }]}>
          <Txt variant="label" style={{ color: on ? colors.onActionSoft : palette.secondary }}>{text}</Txt>
        </Pressable>;
      })}
    </Rail>
  </View>;
}

const styles = StyleSheet.create({
  item: { minHeight: sizes.touchMin, minWidth: sizes.control, paddingHorizontal: space[3], borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
