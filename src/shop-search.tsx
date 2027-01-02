// The search box of a shop screen: the words inside it name it, for the eye and for a screen reader.
import { useState } from 'react';
import { Platform, StyleSheet, TextInput, View, type TextStyle } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { aloud } from './model';
import { face, radius, sizes, space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { iconSize, maxScale, useCopy } from './ui';

export function ShopSearch({ label, value, onChangeText, maxLength = 60 }: { label: string; value: string; onChangeText: (text: string) => void; maxLength?: number }) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row, align } = useCopy();
  const [focused, setFocused] = useState(false);
  return <View style={[styles.box, { flexDirection: row }, focused && { borderColor: colors.action, borderWidth: 2, paddingHorizontal: space[4] - 1 }]}>
    <Ionicons name="search" size={iconSize.lg} color={focused ? colors.action : palette.secondary} />
    <TextInput value={value} onChangeText={onChangeText} placeholder={label} placeholderTextColor={palette.faint} accessibilityLabel={aloud(label)} maxLength={maxLength}
      maxFontSizeMultiplier={maxScale} returnKeyType="search" onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={[styles.input, { textAlign: align }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as unknown as TextStyle)]} />
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  box: { minHeight: sizes.controlLg, borderRadius: radius.lg, borderWidth: 1, borderColor: palette.field, backgroundColor: palette.card, alignItems: 'center', gap: space[3], paddingHorizontal: space[4], marginBottom: space[4] },
  input: { flex: 1, minWidth: 0, minHeight: sizes.control, paddingVertical: space[2], color: palette.ink, fontFamily: face.regular, fontSize: 16 },
}));
