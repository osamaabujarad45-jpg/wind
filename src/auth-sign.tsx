// The sign over sign-in, sign-up and recovery: Wind's mark and name, the language switch, and what this page is for.
import { View } from 'react-native';
import { radius, sizes, space } from './theme';
import { useTheme } from './theme-context';
import { LogoGust, logoHeadStyle, logoHoleStyle, Press, Row, Txt, useCopy } from './ui';

export function AuthSign({ title, compact, language, onLanguage }: { title: string; compact: boolean; language: 'ar' | 'en'; onLanguage: () => void }) {
  const { colors } = useTheme();
  const { c } = useCopy();
  const mark = compact ? 48 : 84;
  return <View testID="auth-sign" style={{ backgroundColor: colors.sign, borderRadius: radius.xl, paddingHorizontal: space[4], paddingTop: space[3], paddingBottom: compact ? space[2] : space[4], marginBottom: space[5], gap: compact ? 0 : space[6] }}>
    <Row gap={space[2]} style={{ alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <Row gap={compact ? 0 : space[1]}>
        {/* The mark without its tile: the sign is the tile. Its own box has air around it, so it is pulled out to the edge. */}
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: mark, height: mark, marginHorizontal: -mark * 0.14, marginVertical: -mark * 0.12 }}>
          <LogoGust size={mark} />
          <View style={logoHeadStyle(mark)} />
          <View style={[logoHoleStyle(mark), { backgroundColor: colors.sign }]} />
        </View>
        <Txt variant={compact ? 'h2' : 'h1'} style={{ color: colors.onSign }}>{c.brand}</Txt>
      </Row>
      <Press accessibilityLabel={c.languageSwitch} accessibilityLanguage={language === 'ar' ? 'en' : 'ar'} onPress={onLanguage} focusColor={colors.onSign}
        style={{ minHeight: sizes.touchMin, paddingHorizontal: space[3], justifyContent: 'center', borderRadius: radius.md, backgroundColor: colors.signDeep }}>
        <Txt variant="label" style={{ color: colors.onSign }}>{c.language}</Txt>
      </Press>
    </Row>
    <Txt variant={compact ? 'h1' : 'display'} header style={{ color: colors.onSign }}>{title}</Txt>
  </View>;
}
