// One profile of the account on the switcher (/profiles): the one in use is on the sign, the others are plates to move to.
import { View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { aloud, isolate, listSep } from './model';
import { radius, sizes, space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { iconSize, Press, Row, Txt, useCopy, type IconName } from './ui';

export function ProfileRow({ icon, label, name, value, current, expanded, disabled, onPress }: {
  icon: IconName; label: string; name?: string /* whose profile it is, under the label */; value?: string; current: boolean; expanded?: boolean; disabled?: boolean; onPress: () => void;
}) {
  const { colors, name: themeName, palette, shadow } = useTheme();
  const styles = useStyles();
  const { language, rtl } = useCopy();
  const detail = [name, value].filter(Boolean).join(listSep(language));
  const ink = current ? colors.onSign : palette.ink, soft = current ? colors.onSignSoft : palette.secondary;
  const tileBg = current ? (themeName === 'night' ? colors.onSignSoft : colors.onSign) : palette.muted;
  return <Press accessibilityLabel={aloud(detail ? `${label}: ${detail}` : label)} accessibilityState={expanded === undefined ? undefined : { expanded }} disabled={disabled} onPress={onPress} focusColor={current ? colors.onSign : undefined}
    containerStyle={{ marginBottom: space[3] }} style={[styles.plate, current ? { backgroundColor: colors.sign, minHeight: 104 } : shadow, disabled && !current && { opacity: 0.6 }]}>
    <Row gap={space[4]}>
      <View style={[styles.tile, { backgroundColor: tileBg }]}><Ionicons name={icon} size={24} color={current ? colors.signDeep : palette.ink} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt variant={current ? 'h2' : 'title'} style={{ color: ink }}>{isolate(label)}</Txt>
        {!!name && <Txt variant="caption" style={{ color: soft }}>{isolate(name)}</Txt>}
        {!!value && <Txt variant="label" style={{ color: soft }}>{value}</Txt>}
      </View>
      <Ionicons name={expanded !== undefined ? expanded ? 'chevron-up' : 'chevron-down' : current ? 'checkmark-circle' : rtl ? 'chevron-back' : 'chevron-forward'}
        size={current ? 26 : iconSize.md} color={current ? colors.onSign : palette.secondary} />
    </Row>
  </Press>;
}

const useStyles = themedStyles(palette => ({
  plate: { backgroundColor: palette.card, borderRadius: radius.xl, minHeight: 80, paddingHorizontal: space[4], paddingVertical: space[3], justifyContent: 'center' as const },
  tile: { width: sizes.control, height: sizes.control, borderRadius: radius.md, alignItems: 'center' as const, justifyContent: 'center' as const },
}));
