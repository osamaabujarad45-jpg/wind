import { View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { sizes, space } from './theme';
import { useTheme } from './theme-context';
import { iconSize, type IconName, Press, Row, Txt, useCopy } from './ui';

/** A captain sheet row. With `expanded` it opens something under itself; without, it leads to another screen. */
export function CaptainDisclosure({ icon, label, value, expanded, onPress }: {
  icon: IconName; label: string; value?: string; expanded?: boolean; onPress: () => void;
}) {
  const { palette } = useTheme();
  const { rtl } = useCopy();
  return <Press accessibilityLabel={value ? `${label}, ${value}` : label} accessibilityState={expanded === undefined ? undefined : { expanded }} onPress={onPress}
    style={{ minHeight: sizes.row, justifyContent: 'center', paddingVertical: space[2] }}>
    <Row gap={space[3]}>
      <Ionicons name={icon} size={iconSize.lg} color={palette.secondary} />
      <View style={{ flex: 1 }}>
        <Txt variant="label">{label}</Txt>
        {!!value && <Txt variant="caption">{value}</Txt>}
      </View>
      <Ionicons name={expanded === undefined ? rtl ? 'chevron-back' : 'chevron-forward' : expanded ? 'chevron-up' : 'chevron-down'} size={iconSize.md} color={palette.secondary} />
    </Row>
  </Press>;
}
