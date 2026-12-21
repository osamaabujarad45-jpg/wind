// The welcome tour: one slide per thing Wind does (rides, parcels between towns, shop delivery, then cash and the live map),
// each a small 2.5D scene drawn from plain Views and icons in the theme's colours. It opens once on first launch and again
// from Help › App tour. Arabic first: a swipe to the right turns the page forward in Arabic, to the left in English.
import { useEffect, useRef, useState } from 'react';
import { PanResponder, ScrollView, StyleSheet, useWindowDimensions, View, type ColorValue, type DimensionValue } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { CopyKey } from './copy';
import type { Service } from './model';
import { InstallLink } from './install-link';
import { useSession } from './session';
import { Button, fill, haptic, Logo, Press, Row, Txt, useCopy, type IconName } from './ui';
import { themedStyles, useTheme } from './theme-context';
import { aloud } from './model';

export type TourSlide = 'ride' | 'parcel' | 'shop' | 'cash';
const slideCopy: Record<TourSlide, { title: CopyKey; body: CopyKey }> = {
  ride: { title: 'tourRideTitle', body: 'tourRideBody' },
  parcel: { title: 'tourParcelTitle', body: 'tourParcelBody' },
  shop: { title: 'tourShopTitle', body: 'tourShopBody' },
  cash: { title: 'tourCashTitle', body: 'tourCashBody' },
};

/** The slides for the lines this account can use (SRS ONE-13: a switched-off line is not shown). When capabilities are
 *  unknown, fail closed to the universal cash & live-map slide instead of advertising unconfirmed lines. */
export function tourSlides(enabled?: readonly Service[] | null): TourSlide[] {
  if (!enabled) return ['cash'];
  const slides: TourSlide[] = [];
  if (enabled.includes('ride')) slides.push('ride');
  if (enabled.includes('parcel') || enabled.includes('freight')) slides.push('parcel');
  if (enabled.includes('shop')) slides.push('shop');
  return [...slides, 'cash'];
}

const SWIPE_MIN = 24, SWIPE_FAR = 56, SWIPE_FAST = 0.5;
/** 1 forward, -1 back, 0 not a swipe. Forward is the reading direction: right to left in English, left to right in Arabic. */
export function swipeStep(dx: number, vx: number, rtl: boolean): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_MIN || (Math.abs(dx) < SWIPE_FAR && Math.abs(vx) < SWIPE_FAST)) return 0;
  return (rtl ? dx > 0 : dx < 0) ? 1 : -1;
}

/** Large text or a short window: the scene shrinks so the words and the buttons stay on screen. */
export const STAGE = 200, STAGE_COMPACT = 128;
export const stageSize = (fontScale: number, height: number) => fontScale > 1.5 || height < 640 ? STAGE_COMPACT : STAGE;

export function WelcomeCarousel({ mode, onDone }: { mode: 'onboarding' | 'replay'; onDone: () => void }) {
  const styles = useStyles();
  const { me, publicEnabledServices, language, setLanguage } = useSession();
  const { c, rtl } = useCopy();
  const { width, fontScale, height } = useWindowDimensions();
  const tight = (width <= 360 && fontScale > 1.3) || (width < 390 && fontScale > 1.5); // the name would be cut beside the two pills: the logo carries it alone
  const slides = tourSlides(me?.capabilities?.enabledServices ?? publicEnabledServices);
  const [at, setAt] = useState(0);
  const index = Math.min(at, slides.length - 1); // an account change (its lines) can shorten the list under the reader
  const slide = slides[index];
  const last = index === slides.length - 1;
  const size = stageSize(fontScale, height);
  const go = (next: number) => {
    const to = Math.max(0, Math.min(slides.length - 1, next));
    if (to === index) return;
    haptic.tap();
    setAt(to);
  };
  const latest = useRef({ go, index, rtl });
  useEffect(() => { latest.current = { go, index, rtl }; });
  // eslint-disable-next-line react-hooks/refs -- the handlers read the ref only when a gesture arrives, never during render
  const [pan] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderRelease: (_, g) => {
      const step = swipeStep(g.dx, g.vx, latest.current.rtl);
      if (step) latest.current.go(latest.current.index + step);
    },
  }));

  return <SafeAreaView edges={['top', 'bottom']} style={styles.safe}>
    <Row gap={8} style={styles.top}>
      <Logo size={32} decorative={!tight} />
      {tight ? <View style={styles.brand} /> : <Txt variant="h2" numberOfLines={1} style={styles.brand}>{c.brand}</Txt>}
      {/* Written and spoken in the language it switches to, so a reader of that language finds it. */}
      <Press accessibilityLabel={c.languageSwitch} accessibilityLanguage={language === 'ar' ? 'en' : 'ar'} onPress={() => setLanguage(language === 'ar' ? 'en' : 'ar')} style={styles.language}>
        <Txt variant="label">{c.language}</Txt>
      </Press>
      {!last && <Press accessibilityLabel={c.skip} onPress={onDone} style={styles.skip}>
        <Txt variant="label" style={styles.skipText}>{c.skip}</Txt>
      </Press>}
    </Row>
    <View style={styles.swipe} {...pan.panHandlers}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
          <TourScene slide={slide} size={size} rtl={rtl} />
        </View>
        {/* The words of the slide are the announcement: a new slide is read once, politely. */}
        <View accessibilityLiveRegion="polite" aria-live="polite" style={styles.words}>
          <Txt variant="h1" header center>{c[slideCopy[slide].title]}</Txt>
          <Txt center>{c[slideCopy[slide].body]}</Txt>
        </View>
      </ScrollView>
    </View>
    <View style={styles.footer}>
      <View accessible accessibilityRole="text" accessibilityLabel={aloud(fill(c.tourSlideOf, { n: index + 1, total: slides.length }))} style={[styles.dots, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
        {slides.map((key, i) => <View key={key} style={[styles.dot, i === index && styles.dotOn]} />)}
      </View>
      <Row gap={8}>
        {index > 0 && <View style={styles.half}><Button title={c.back} variant="outline" onPress={() => go(index - 1)} /></View>}
        <View style={styles.half}>
          {last ? <Button title={mode === 'onboarding' ? c.start : c.tourDone} onPress={onDone} />
            : <Button title={c.next} icon="arrow-forward" onPress={() => go(index + 1)} />}
        </View>
      </Row>
      {mode === 'onboarding' && last && <InstallLink />}
    </View>
  </SafeAreaView>;
}

// ---------- the scenes ----------
// An isometric block: a square turned 45° and squashed to half its height is the top face; two parallelograms (a rectangle
// skewed by atan(1/2) ≈ 26.565°) drop from its lower edges as the sides. Children sit on the top face and turn with it;
// `mirror` turns the face the other way, so a road drawn on it runs the way Arabic reads.
const SKEW = '26.565deg';
function IsoBlock({ side: a, depth: d, top, wall, shade, left, y, mirror, children }: {
  side: number; depth: number; top: ColorValue; wall: ColorValue; shade: ColorValue; left: number; y: number; mirror?: boolean; children?: React.ReactNode;
}) {
  const w = a * Math.SQRT2, h = w / 2;
  return <View style={{ position: 'absolute', left, top: y, width: w, height: h + d }}>
    {d > 0 && <>
      <View style={{ position: 'absolute', left: 0, top: (3 * h) / 4, width: w / 2, height: d, backgroundColor: wall, transform: [{ skewY: SKEW }] }} />
      <View style={{ position: 'absolute', left: w / 2, top: (3 * h) / 4, width: w / 2, height: d, backgroundColor: wall, transform: [{ skewY: `-${SKEW}` }] }}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: shade, opacity: 0.22 }]} />
      </View>
    </>}
    <View style={{ position: 'absolute', left: (w - a) / 2, top: (h - a) / 2, width: a, height: a, overflow: 'hidden', backgroundColor: top,
      transform: [{ scaleY: 0.5 }, { rotate: mirror ? '-45deg' : '45deg' }] }}>{children}</View>
  </View>;
}
/** Where a block of side `a` and depth `d` goes so the centre of its base sits on (cx, baseY). */
const blockAt = (a: number, d: number, cx: number, baseY: number) => {
  const w = a * Math.SQRT2;
  return { left: cx - w / 2, y: baseY - w / 4 - d };
};
const band = (from: number, span: number, across: boolean, color: ColorValue) => ({
  position: 'absolute' as const, backgroundColor: color,
  ...(across ? { left: 0, right: 0, top: `${from}%` as DimensionValue, height: `${span}%` as DimensionValue }
    : { top: 0, bottom: 0, left: `${from}%` as DimensionValue, width: `${span}%` as DimensionValue }),
});

// Coordinates are in a 200-unit square scaled to the stage. The plinth's top face is centred on (100, 130).
function TourScene({ slide, size, rtl }: { slide: TourSlide; size: number; rtl: boolean }) {
  const { name, palette, lines, floatShadow } = useTheme();
  const k = size / STAGE;
  const n = (v: number) => Math.round(v * k);
  /** A left offset in the scene, mirrored in Arabic so the route runs the way the page reads. */
  const x = (left: number, width: number) => n(rtl ? STAGE - left - width : left);
  const shade = name === 'night' ? palette.paper : palette.ink;
  // The plinth every scene stands on: white with sunken sides by day, a raised line tone at night.
  const plinth = { side: n(118), depth: n(14), top: name === 'night' ? palette.line : palette.card, wall: palette.muted, shade, mirror: rtl,
    ...blockAt(n(118), n(14), n(100), n(144)) };
  const badge = (icon: IconName, left: number, top: number, bg: ColorValue, fg: ColorValue) =>
    <View style={[{ position: 'absolute', left: x(left, 46), top: n(top), width: n(46), height: n(46), borderRadius: n(23), backgroundColor: bg,
      alignItems: 'center', justifyContent: 'center' }, floatShadow]}>
      <Ionicons name={icon} size={n(24)} color={fg} />
    </View>;
  const groundShadow = (cx: number, cy: number, w: number) =>
    <View style={{ position: 'absolute', left: x(cx - w / 2, w), top: n(cy - w / 8), width: n(w), height: n(w / 4), borderRadius: n(w / 2), backgroundColor: palette.field, opacity: 0.3 }} />;

  return <View style={{ width: size, height: size }}>
    <View style={{ position: 'absolute', left: n(18), top: n(36), width: n(164), height: n(164), borderRadius: n(82), backgroundColor: palette.muted, opacity: name === 'night' ? 0.7 : 1 }} />
    {slide === 'ride' && <>
      <IsoBlock {...plinth}>
        <View style={band(38, 24, true, lines.ride.tint)} />
        {[10, 44, 78].map(at => <View key={at} style={{ position: 'absolute', top: '48.5%', height: Math.max(2, n(3)), left: `${at}%`, width: '12%', backgroundColor: lines.ride.color }} />)}
      </IsoBlock>
      <View style={{ position: 'absolute', left: x(49, 18), top: n(100), width: n(18), height: n(18), borderRadius: n(9), borderWidth: Math.max(3, n(4)), borderColor: palette.forest, backgroundColor: palette.card }} />
      {groundShadow(100, 140, 64)}
      <Ionicons name="car-sport" size={n(62)} color={lines.ride.color} style={{ position: 'absolute', left: x(69, 62), top: n(87), transform: [{ scaleX: rtl ? -1 : 1 }] }} />
      {groundShadow(142, 151, 20)}
      <Ionicons name="location" size={n(40)} color={palette.clay} style={{ position: 'absolute', left: x(122, 40), top: n(114) }} />
    </>}
    {slide === 'parcel' && <>
      <IsoBlock {...plinth}>
        <View style={band(44, 12, false, lines.send.tint)} />
      </IsoBlock>
      {groundShadow(100, 136, 84)}
      <IsoBlock side={n(58)} depth={n(40)} top={lines.send.tint} wall={lines.send.color} shade={shade} mirror={rtl} {...blockAt(n(58), n(40), n(100), n(134))}>
        <View style={band(42, 16, false, lines.send.color)} />
      </IsoBlock>
      {badge('shield-checkmark', 140, 40, palette.card, palette.forest)}
    </>}
    {slide === 'shop' && <>
      <IsoBlock {...plinth} />
      <IsoBlock side={n(72)} depth={n(46)} top={lines.shop.tint} wall={lines.shop.color} shade={shade} {...blockAt(n(72), n(46), n(100), n(136))} />
      {/* On the unshaded front face, the same in both languages: the block's light does not mirror. */}
      <Ionicons name="storefront" size={n(28)} color={palette.onFill} style={{ position: 'absolute', left: n(61), top: n(112) }} />
      {badge('basket', 142, 36, palette.card, lines.shop.color)}
    </>}
    {slide === 'cash' && <>
      <IsoBlock {...plinth} top={palette.mapWash}>
        <View style={band(30, 12, true, palette.card)} />
        <View style={band(58, 12, false, palette.card)} />
      </IsoBlock>
      <View style={{ position: 'absolute', left: x(70, 60), top: n(123), width: n(60), height: n(22), borderRadius: n(30), borderWidth: Math.max(2, n(2)), borderColor: palette.forest }} />
      {groundShadow(100, 134, 28)}
      <Ionicons name="location" size={n(58)} color={palette.clay} style={{ position: 'absolute', left: x(71, 58), top: n(81) }} />
      {badge('cash-outline', 22, 44, palette.forest, palette.lime)}
    </>}
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  safe: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center', backgroundColor: palette.paper },
  top: { paddingVertical: 8, paddingHorizontal: 16 },
  brand: { flex: 1, flexShrink: 1 },
  language: { paddingHorizontal: 14, minHeight: 44, minWidth: 44, borderRadius: 22, justifyContent: 'center', backgroundColor: palette.card },
  skip: { paddingHorizontal: 12, minHeight: 44, minWidth: 44, justifyContent: 'center' },
  skipText: { color: palette.secondary },
  swipe: { flex: 1 },
  body: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 16, gap: 20 },
  words: { alignSelf: 'stretch', gap: 6 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, gap: 12 },
  dots: { alignSelf: 'center', gap: 8, minHeight: 12, alignItems: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: palette.dash },
  dotOn: { width: 24, backgroundColor: palette.forest },
  half: { flex: 1 },
}));
