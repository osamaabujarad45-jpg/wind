// A Wind object given a place to stand: the tour's pages, first run, and the moment an order is done. Pictures only: the words beside
// them say everything, so the whole scene is hidden from screen readers. With reduced motion it is a still picture.
import { useMemo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Art, hillsSources, type ArtName, type HeroName } from './art';
import Moving, { cubicBezier, useReducedMotion } from './motion';
import { useTheme } from './theme-context';
import { colors, lines } from './theme';

const land = { from: { opacity: 0, transform: [{ translateY: -34 }, { scale: 0.8 }] }, '55%': { opacity: 1, transform: [{ translateY: 5 }, { scale: 1.04 }] }, to: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] } };
const landing = cubicBezier(0.22, 1, 0.36, 1);

/** One entrance, with a still companion at the reading end. */
export function ArtScene({ main, side, size, rtl }: { main: HeroName; side?: ArtName; size: number; rtl: boolean }) {
  const { palette } = useTheme();
  const reduced = useReducedMotion();
  const big = Math.round(size * 0.86), small = Math.round(size * 0.36);
  return <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
    <View style={{ position: 'absolute', left: size * 0.05, top: size * 0.1, width: size * 0.9, height: size * 0.9, borderRadius: size, backgroundColor: palette.muted }} />
    <Moving.View key={main} style={reduced ? undefined : { animationName: land, animationDuration: '620ms', animationTimingFunction: landing }}>
      <Art hero name={main} size={big} rtl={rtl} />
    </Moving.View>
    {side && <View style={[{ position: 'absolute', bottom: 0 }, rtl ? { left: 0 } : { right: 0 }]}>
      <Art name={side} size={small} rtl={rtl} />
    </View>}
  </View>;
}

/** Still, decorative empty-state scene shared by lists and the driver idle sheet. */
export function EmptyScene({ art }: { art: HeroName }) {
  const { name, palette } = useTheme();
  return <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden
    style={{ height: 128, width: '100%', borderRadius: 20, overflow: 'hidden', backgroundColor: palette.muted, alignItems: 'center', justifyContent: 'flex-end' }}>
    <Image source={hillsSources[name]} resizeMode="cover" accessible={false} style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }} />
    <Art hero name={art} size={72} rtl={false} />
  </View>;
}

// Twelve chips of the brand's colours thrown from behind the object, once. Angles are even; reach and turn vary so it does not look like a clock.
const CHIPS = Array.from({ length: 12 }, (_, i) => {
  const angle = (i / 12) * Math.PI * 2 + 0.2, reach = 0.62 + (i % 3) * 0.12, x = Math.cos(angle) * reach, y = Math.sin(angle) * reach;
  return { x, y, turn: (i % 2 ? 1 : -1) * (90 + i * 14), color: [lines.day.ride.color, lines.day.send.color, lines.day.shop.color, colors.day.lineStrong][i % 4], wait: (i % 4) * 25 };
});

/** The object an order was about, at the moment it is done. `fresh` plays the arrival; reopening an old order shows it still. */
export function DoneArt({ name, size, rtl, fresh }: { name: ArtName; size: number; rtl: boolean; fresh: boolean }) {
  const play = !useReducedMotion() && fresh;
  // Kept between renders: the order screen redraws every few seconds, and a new keyframes object could restart the throw.
  const paths = useMemo(() => CHIPS.map(chip => ({ from: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: '0deg' }, { scale: 0.4 }] },
    '60%': { opacity: 1, transform: [{ translateX: chip.x * size * 0.92 }, { translateY: chip.y * size * 0.92 }, { rotate: `${chip.turn * 0.7}deg` }, { scale: 1 }] },
    to: { opacity: 0, transform: [{ translateX: chip.x * size }, { translateY: chip.y * size + size * 0.16 }, { rotate: `${chip.turn}deg` }, { scale: 0.8 }] } })), [size]);
  return <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden pointerEvents="none">
    {play && CHIPS.map((chip, i) => <Moving.View key={i} style={[styles.chip, { left: size / 2 - 4, top: size / 2 - 3, backgroundColor: chip.color, opacity: 0,
      animationName: paths[i],
      animationDuration: '900ms', animationDelay: `${240 + chip.wait}ms`, animationTimingFunction: landing }]} />)}
    <Moving.View style={play ? { animationName: land, animationDuration: '560ms', animationTimingFunction: landing } : undefined}>
      <Art hero={name === 'car' || name === 'parcel' || name === 'bag' || name === 'store'} name={name as HeroName} size={size} rtl={rtl} />
    </Moving.View>
  </View>;
}

const styles = StyleSheet.create({ chip: { position: 'absolute', width: 8, height: 6, borderRadius: 2 } });
