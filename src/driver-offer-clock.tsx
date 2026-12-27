import { useEffect } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { fill, Txt, useCopy } from './ui';
import { aloud, ltr } from './model';
import { space } from './theme';
import { Countdown } from './wind-kit';

// `spoken` is true for the one job the captain is looking at: a list of offers must not read out every clock every 10 seconds.
export function OfferClock({ seconds, total = 15, focused, spoken = true }: { seconds: number; total?: number; focused: boolean; spoken?: boolean }) {
  const { c } = useCopy();
  const announcement = seconds > 5 ? fill(c.dispatchOfferTimeAtMost, { n: Math.ceil(seconds / 10) * 10 })
    : seconds > 0 ? fill(c.dispatchOfferTimeAtMost, { n: 5 }) : c.dispatchExpired; // one warning before expiry, not five
  useEffect(() => {
    if (focused && spoken && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(announcement));
  }, [announcement, focused, spoken]);
  return <View style={{ marginTop: space[2] }}>
    <Countdown
      label={seconds === 0 ? c.dispatchExpired : c.dispatchOfferSettings}
      left={seconds === 0 ? ltr('0:00') : fill(c.dispatchOfferSeconds, { n: seconds })}
      total={total > 0 ? seconds / total : 0}
      tone={seconds <= 5 ? 'problem' : 'attention'}
      outcome={seconds === 0 ? '' : c.err_dispatch_offer_closed}
    />
    {Platform.OS === 'web' && spoken && <View accessibilityLiveRegion="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>
      {focused && <Txt>{announcement}</Txt>}
    </View>}
  </View>;
}
