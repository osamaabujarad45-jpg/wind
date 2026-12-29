// The sign over sign-in, sign-up and recovery: Wind's mark and name, the language switch, and what this page is for.
import { useState } from 'react';
import { Image, View } from 'react-native';
import { useTextScale } from './use-text-scale';
import { wrapAbove } from './text-scale';
import { radius, sizes, space } from './theme';
import { useTheme } from './theme-context';
import { Logo, Press, Row, Txt, useCopy } from './ui';

export function AuthSign({ title, compact, language, onLanguage }: { title: string; compact: boolean; language: 'ar' | 'en'; onLanguage: () => void }) {
  const { colors, shadow } = useTheme();
  const { c } = useCopy();
  const [artworkFailed, setArtworkFailed] = useState(false);
  const large = useTextScale() > wrapAbove;
  const mark = compact || large ? 40 : 48;
  return <View testID="auth-sign" style={[{ backgroundColor: colors.sign, borderRadius: radius.lg, paddingHorizontal: space[4], paddingTop: space[3], paddingBottom: compact ? space[2] : space[4], marginBottom: space[5], gap: compact ? 0 : space[2] }, shadow]}>
    <Row gap={space[2]} style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <Row gap={space[2]}>
        <Logo size={mark} decorative />
        <Txt variant={compact ? 'h2' : 'h1'} style={{ color: colors.onSign }}>{c.brand}</Txt>
      </Row>
      <Press accessibilityLabel={c.languageSwitch} accessibilityLanguage={language === 'ar' ? 'en' : 'ar'} onPress={onLanguage}
        style={{ minHeight: sizes.touchMin, paddingHorizontal: space[3], justifyContent: 'center', borderRadius: radius.md, backgroundColor: colors.signDeep }}>
        <Txt variant="label" style={{ color: colors.onSign }}>{c.language}</Txt>
      </Press>
    </Row>
    {/* Frame the town and the whole pin above the centre of the portrait artwork. */}
    {!compact && !large && !artworkFailed && <View testID="auth-hills" style={{ height: 124, overflow: 'hidden', borderRadius: radius.md }}>
      <Image source={require('../assets/welcome-hills.jpg')} resizeMode="cover"
        style={{ width: '100%', height: 208, flexShrink: 0 }} onError={() => setArtworkFailed(true)}
        accessible={false} aria-hidden alt="" accessibilityIgnoresInvertColors importantForAccessibility="no" />
    </View>}
    <Txt variant={compact || large ? 'h1' : 'display'} header style={{ color: colors.onSign }}>{title}</Txt>
  </View>;
}
