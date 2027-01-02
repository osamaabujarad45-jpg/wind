// Whether the captain is working, readable from across the car: white hero sign with the live dot while Wind sends jobs, a plain
// plate when it does not. Anything in between (connecting, blocked, stale) keeps the plain plate and its own colour.
import { View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, space } from './theme';
import { useTheme } from './theme-context';
import { iconSize, Pulse, Row, Txt, type IconName } from './ui';
import { SignPanel } from './wind-kit';

export function AvailabilitySign({ on, title, detail, icon = 'power-outline', tone }: { on: boolean; title: string; detail?: string; icon?: IconName; tone?: string }) {
  const { colors, palette, heroShadow, stateLook } = useTheme();
  if (on) return <SignPanel style={{ paddingVertical: space[3], gap: 0 }}>
    <Row gap={space[3]}>
      <Pulse color={stateLook.live.mark} size={14} />
      <Txt variant="h1" header style={{ flex: 1, color: colors.onSign }}>{title}</Txt>
    </Row>
    {!!detail && <Txt variant="label" style={{ color: colors.onSignSoft }}>{detail}</Txt>}
  </SignPanel>;
  return <View style={[{ backgroundColor: palette.card, borderRadius: radius.xl, paddingHorizontal: space[4], paddingVertical: space[3] }, heroShadow]}>
    <Row gap={space[3]}>
      <Ionicons name={icon} size={iconSize.xl} color={tone ?? palette.secondary} />
      <Txt variant="h1" header style={{ flex: 1, color: tone ?? palette.ink }}>{title}</Txt>
    </Row>
    {!!detail && <Txt variant="label" style={{ color: palette.secondary }}>{detail}</Txt>}
  </View>;
}
