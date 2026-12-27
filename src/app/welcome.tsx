// First run: one screen, no carousel. The brand over the hills, one sentence of what Wind does, the active
// lines, one button. Permissions are asked later, at the moment each is needed (location when a pickup is set, notifications
// after the first booking), so nothing here asks for anything.
import { Image, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useSession } from '../session';
import { InstallLink } from '../install-link';
import { Art } from '../art';
import Animated, { FadeInDown, useReducedMotion } from '../motion';
import { Button, Logo, Press, Row, Txt, useCopy } from '../ui';
import { lineArt } from '../wind-kit';
import { themedStyles, useTheme } from '../theme-context';
import { colors, radius, type Line } from '../theme';

const HERO = require('../../assets/welcome-hills.jpg');
const SHEET_OVERLAP = 36;
const HERO_RATIO = 460 / 390; // the illustration's artboard; the image is sized explicitly (on web an absoluteFill image kept its 1170 px pixel size)
const NIGHT_INK = colors.day.inverse, INK = colors.day.ink; // the hero is the same pale morning sky in Day and Night, so what lies on it is ink in both

export default function Welcome() {
  const { palette } = useTheme();
  const styles = useStyles();
  const { width, height } = useWindowDimensions();
  const { finishOnboarding, language, setLanguage, me, publicEnabledServices } = useSession();
  const { c, rtl } = useCopy();
  const reduced = useReducedMotion();
  const column = Math.min(width, 640);
  // Keep the sky at the top when cropping. The header and its safe inset can grow above the sheet.
  const sideways = width > height && height < 520;
  const artHeight = Math.round(column * HERO_RATIO);
  const hero = sideways ? 116 : Math.min(artHeight, Math.round(height * 0.52));
  const known = me?.capabilities?.enabledServices ?? publicEnabledServices;
  const lines: { line: Line; label: string }[] = !known ? [] : [
    ...(known.includes('ride') ? [{ line: 'ride' as const, label: c.personalRide }] : []),
    ...(known.includes('parcel') || known.includes('freight') ? [{ line: 'send' as const, label: c.personalSend }] : []),
    ...(known.includes('shop') ? [{ line: 'shop' as const, label: c.personalShop }] : []),
  ];
  const body = !known?.length ? c.welcomeBodyNeutral
    : known.every(s => s === 'parcel' || s === 'freight') ? c.welcomeBodyParcel
    : known.includes('ride') && (known.includes('parcel') || known.includes('freight')) && known.includes('shop') ? c.welcomeBody
    : c.welcomeBodyNeutral;

  return <View style={styles.root}>
    {/* The hero's sky is always pale at the top edge, even in Night theme. */}
    <StatusBar style="dark" />
    <ScrollView bounces={false} contentContainerStyle={{ flexGrow: 1 }}>
      <View style={{ minHeight: hero, width: column, paddingBottom: SHEET_OVERLAP, alignSelf: 'center', overflow: 'hidden', backgroundColor: colors.day.ground }}>
        <Image source={HERO} style={{ position: 'absolute', top: 0, left: 0, width: column, height: artHeight }} resizeMode="cover" accessibilityIgnoresInvertColors
          accessible={false} importantForAccessibility="no" />
        <SafeAreaView edges={['top', 'left', 'right']}>
          <Row gap={10} style={styles.top}>
            <Logo size={36} decorative />
            <Txt variant="title" style={{ flex: 1, color: INK }}>{c.brand}</Txt>
            {/* Written and spoken in the language it switches to, so a reader of that language finds it. */}
            <Press accessibilityLabel={c.languageSwitch} accessibilityLanguage={language === 'ar' ? 'en' : 'ar'}
              focusColor={colors.day.focus}
              onPress={() => setLanguage(language === 'ar' ? 'en' : 'ar')} style={styles.language}>
              <Txt variant="label" style={{ color: INK }}>{c.language}</Txt>
            </Press>
          </Row>
        </SafeAreaView>
      </View>
      <SafeAreaView edges={['bottom']} style={[styles.sheet, { width: column }]}>
        <Txt variant="h1" header>{c.welcomeTitle}</Txt>
        <Txt style={{ color: palette.secondary }}>{body}</Txt>
        {lines.length > 0 && <Row gap={8} style={{ flexWrap: 'wrap', alignItems: 'stretch' }}>
          {lines.map(({ line, label }, i) => <Animated.View key={line} entering={reduced ? undefined : FadeInDown.duration(360).delay(120 + i * 90)} style={[styles.line, sideways && { flexDirection: rtl ? 'row-reverse' : 'row', justifyContent: 'center', gap: 4 }]}>
            <Art name={lineArt[line]} service={!sideways} size={sideways ? 34 : height < 700 ? 56 : 76} rtl={rtl} />
            <Txt variant="label" center style={{ flexShrink: 1 }}>{label}</Txt>
          </Animated.View>)}
        </Row>}
        <View style={{ gap: 8, marginTop: 4 }}>
          <Button title={c.welcomeStart} onPress={finishOnboarding} />
          <InstallLink />
        </View>
      </SafeAreaView>
    </ScrollView>
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  root: { flex: 1, backgroundColor: NIGHT_INK },
  top: { paddingVertical: 10, paddingHorizontal: 20 },
  language: { paddingHorizontal: 14, minHeight: 48, minWidth: 48, borderRadius: 24, justifyContent: 'center', borderWidth: 1, borderColor: colors.day.ink },
  sheet: { flexGrow: 1, alignSelf: 'center', marginTop: -SHEET_OVERLAP, backgroundColor: palette.paper, borderTopLeftRadius: 28, borderTopRightRadius: 28,
    paddingHorizontal: 24, paddingTop: 28, paddingBottom: 20, gap: 14 },
  line: { flexGrow: 1, flexBasis: 84, alignItems: 'center', paddingHorizontal: 4, paddingTop: 8, paddingBottom: 8, borderRadius: radius.xl, backgroundColor: palette.card },
}));
