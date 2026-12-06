import { useEffect } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { fill, Txt, useCopy } from './ui';
import { aloud } from './model';

// `spoken` is true for the one job the captain is looking at: a list of offers must not read out every clock every 10 seconds.
export function OfferClock({ seconds, focused, spoken = true }: { seconds: number; focused: boolean; spoken?: boolean }) {
  const { c } = useCopy();
  const clock = seconds === 0 ? c.dispatchExpired : fill(c.dispatchOfferClock, { n: seconds });
  const announcement = seconds > 5 ? fill(c.dispatchOfferTimeAtMost, { n: Math.ceil(seconds / 10) * 10 })
    : seconds > 0 ? fill(c.dispatchOfferTimeAtMost, { n: 5 }) : clock; // one warning before expiry, not five
  useEffect(() => {
    if (focused && spoken && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(announcement));
  }, [announcement, focused, spoken]);
  return <View style={{ marginTop: 8 }}>
    <Txt variant="label">{clock}</Txt>
    {Platform.OS === 'web' && spoken && <View accessibilityLiveRegion="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>
      {focused && <Txt>{announcement}</Txt>}
    </View>}
  </View>;
}
