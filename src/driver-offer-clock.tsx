import { useEffect } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { fill, Txt, useCopy } from './ui';
import { aloud } from './model';
import { space } from './theme';
import { useTheme } from './theme-context';

// `spoken` is true for the one job the captain is looking at: a list of offers must not read out every clock every 10 seconds.
export function OfferClock({ seconds, total = 15, focused, spoken = true }: { seconds: number; total?: number; focused: boolean; spoken?: boolean }) {
  const { c } = useCopy();
  const { palette, stateLook } = useTheme();
  const clock = seconds === 0 ? c.dispatchExpired : fill(c.dispatchOfferClock, { n: seconds });
  const announcement = seconds > 5 ? fill(c.dispatchOfferTimeAtMost, { n: Math.ceil(seconds / 10) * 10 })
    : seconds > 0 ? fill(c.dispatchOfferTimeAtMost, { n: 5 }) : clock; // one warning before expiry, not five
  useEffect(() => {
    if (focused && spoken && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(announcement));
  }, [announcement, focused, spoken]);
  const meterColor = seconds <= 5 ? palette.error : stateLook.attention.mark;
  const pct = `${Math.round(Math.max(0, Math.min(1, total > 0 ? seconds / total : 0)) * 100)}%` as const;
  return <View style={{ marginTop: space[2], gap: space[1] }}>
    <Txt variant="label" style={{ color: meterColor, fontVariant: ['tabular-nums'] }}>{clock}</Txt>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ height: 6, borderRadius: 3, backgroundColor: palette.muted, overflow: 'hidden' }}>
      <View style={{ width: pct, height: '100%', borderRadius: 3, backgroundColor: meterColor }} />
    </View>
    {Platform.OS === 'web' && spoken && <View accessibilityLiveRegion="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>
      {focused && <Txt>{announcement}</Txt>}
    </View>}
  </View>;
}
