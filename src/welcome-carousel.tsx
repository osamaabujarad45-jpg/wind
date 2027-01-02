// The welcome tour: one slide per thing Wind does (rides, parcels between towns, shop delivery, then cash and the live map),
// each a 3D object from the shared set (src/art.tsx). It opens once on first launch and again
// from Help › App tour. Arabic first: a swipe to the right turns the page forward in Arabic, to the left in English.
import { useEffect, useRef, useState } from 'react';
import { PanResponder, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTextScale } from './use-text-scale';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ArtName, HeroName } from './art';
import { ArtScene } from './art-scene';
import type { CopyKey } from './copy';
import type { Service } from './model';
import { InstallLink } from './install-link';
import { useSession } from './session';
import { Button, fill, haptic, Logo, Press, Row, Txt, useCopy } from './ui';
import { themedStyles } from './theme-context';
import { aloud } from './model';

export type TourSlide = 'ride' | 'parcel' | 'shop' | 'cash';
const slideCopy: Record<TourSlide, { title: CopyKey; body: CopyKey }> = {
  ride: { title: 'tourRideTitle', body: 'tourRideBody' },
  parcel: { title: 'tourParcelTitle', body: 'tourParcelBody' },
  shop: { title: 'tourShopTitle', body: 'tourShopBody' },
  cash: { title: 'tourCashTitle', body: 'tourCashBody' },
};

const slideArt: Record<TourSlide, { main: HeroName; side: ArtName }> = {
  ride: { main: 'car', side: 'pin' }, parcel: { main: 'parcel', side: 'shield' }, shop: { main: 'store', side: 'basket' }, cash: { main: 'pin', side: 'cash' },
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
  const { width, height } = useWindowDimensions(), fontScale = useTextScale();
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
        <ArtScene {...slideArt[slide]} size={size} rtl={rtl} />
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

const useStyles = themedStyles(palette => StyleSheet.create({
  safe: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center', backgroundColor: palette.paper },
  top: { paddingVertical: 8, paddingHorizontal: 16, flexWrap: 'wrap' },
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
