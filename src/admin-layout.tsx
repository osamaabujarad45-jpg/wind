import { Children, useContext, useState, type ReactNode } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View, type LayoutChangeEvent, type LayoutRectangle, type StyleProp, type ViewStyle } from 'react-native';
import { radius, sizes, space } from './theme';
import { useTheme } from './theme-context';
import { useTextScale } from './use-text-scale';
import { focusRing, isKeyboardFocus, Press, Rail, Row, Txt, webNoOutline, WideContext } from './ui';
import { aloud } from './model';

/** Use desktop columns only when there is room for the text as well as the controls. */
export function useAdminColumns() {
  const wide = useContext(WideContext);
  const fontScale = useTextScale();
  return wide && fontScale <= 1.25;
}

export function AdminLine({ children, style, onLayout }: { children: ReactNode; style?: StyleProp<ViewStyle>; onLayout?: (event: LayoutChangeEvent) => void }) {
  const { palette } = useTheme();
  return <View onLayout={onLayout} style={[styles.line, { backgroundColor: palette.card }, style]}>{children}</View>;
}

export function AdminActions({ children }: { children: ReactNode }) {
  return <Row gap={space[2]} style={styles.actions}>
    {Children.map(children, action => action && <View style={styles.action}>{action}</View>)}
  </Row>;
}

export function AdminFields({ children, pairs = false }: { children: ReactNode; pairs?: boolean }) {
  const columns = useAdminColumns();
  if (!columns) return <>{children}</>;
  return <Row gap={space[4]} style={styles.fields}>
    {Children.map(children, field => field && <View style={{ flexBasis: pairs ? '46%' : '30%' }}>{field}</View>)}
  </Row>;
}

export function AdminStatus({ children, tone = 'quiet' }: { children: ReactNode; tone?: 'quiet' | 'good' | 'wait' | 'error' }) {
  const { palette } = useTheme();
  const color = { quiet: palette.secondary, good: palette.olive, wait: palette.warn, error: palette.error }[tone];
  return <Row gap={space[2]} style={{ flexShrink: 1 }}>
    <View style={[styles.dot, { backgroundColor: color }]} />
    <Txt variant="micro" style={{ color, flexShrink: 1 }}>{children}</Txt>
  </Row>;
}

export function AdminDisclosure({ label, open, onPress, accessibilityLabel = label }: {
  label: string; open: boolean; onPress: () => void; accessibilityLabel?: string;
}) {
  const { palette } = useTheme();
  return <Press accessibilityLabel={accessibilityLabel} accessibilityState={{ expanded: open }} onPress={onPress} style={styles.disclosure}>
    <Row gap={space[2]}>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={palette.forest} />
      <Txt variant="label" style={{ color: palette.forest, flexShrink: 1 }}>{label}</Txt>
    </Row>
  </Press>;
}

export function AdminTabs<K extends string>({ items, value, onChange, label }: {
  items: { key: K; label: string }[]; value: K; onChange: (value: K) => void; label: string;
}) {
  const { palette, colors } = useTheme();
  const [box, setBox] = useState<{ key: K; layout: LayoutRectangle }>();
  const [focused, setFocused] = useState<K | null>(null);
  return <View accessibilityRole="radiogroup" accessibilityLabel={aloud(label)}
    style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderColor: palette.hair, marginBottom: space[2] }}>
    <Rail gap={space[2]} reveal={box?.key === value ? box.layout : undefined}>
      {items.map(item => {
        const selected = item.key === value;
        return <Pressable key={item.key} onPress={() => onChange(item.key)} accessibilityRole="radio" accessibilityState={{ checked: selected }}
          accessibilityLabel={aloud(item.label)} aria-checked={selected}
          onFocus={() => setFocused(isKeyboardFocus() ? item.key : null)} onBlur={() => setFocused(cur => cur === item.key ? null : cur)}
          onPressIn={() => { if (!isKeyboardFocus()) setFocused(null); }}
          onLayout={e => { if (selected) setBox({ key: item.key, layout: e.nativeEvent.layout }); }}
          style={[webNoOutline, styles.tab, { borderColor: selected ? palette.forest : 'transparent' }, focused === item.key && focusRing(colors.focus)]}>
          <Txt variant="label" style={{ color: selected ? palette.ink : palette.secondary }}>{item.label}</Txt>
        </Pressable>;
      })}
    </Rail>
  </View>;
}

const styles = StyleSheet.create({
  // A list of plates two points apart: each row is its own surface, so a long queue still reads as one block.
  line: { borderRadius: radius.sm, paddingHorizontal: space[4], paddingVertical: space[3], gap: space[2], marginBottom: 2 },
  actions: { flexWrap: 'wrap', alignItems: 'flex-start' },
  action: { maxWidth: '100%' },
  fields: { flexWrap: 'wrap', alignItems: 'flex-start' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  disclosure: { minHeight: sizes.touchMin, justifyContent: 'center' },
  tab: { minHeight: sizes.touchMin, minWidth: sizes.touchMin, alignItems: 'center', paddingHorizontal: space[1], justifyContent: 'center', borderBottomWidth: 3 },
});
