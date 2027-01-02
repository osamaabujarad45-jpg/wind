import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Alert, AppState, Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View,
  type ColorValue, type DimensionValue, type GestureResponderEvent, type LayoutRectangle, type StyleProp, type TextStyle, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Art, type ArtName } from './art';
import Animated, { css, cubicBezier, FadeInDown, useReducedMotion } from './motion';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { BottomTabBarHeightContext, type BottomTabBarProps } from 'expo-router/js-tabs';
import { linesFor, maxScale, tailRoom, wrapAbove } from './text-scale';
import { useTextScale } from './use-text-scale';
import { copy, errorText, fill } from './copy';
import { formatMoney } from './format-money';
import { activeMarket } from './market-pack';
import { resolveMarketPaymentRails } from './payment-rails';
import { ApiError, apiSessionRevision, errorCode } from './api';
import { dockRelease, profileDock, releaseDock } from './profile-dock-state';
import { useSession } from './session';
import { isolate, ltr, type OrderStatus, aloud } from './model';
import { face, journeyState, motion as themeMotion, palettes, radius, sizes, space, type JourneyState, type StateLook } from './theme';
import { themedStyles, themeKits, useTheme } from './theme-context';
// Room for a final ر or ز (tailRoom) is an Android layout fix: web and iOS draw labels exactly as written.
const inkFit = Platform.OS === 'android';
// A choice or chip label on screen: isolated, unless the caller already placed its own marks (a name beside a price), which
// one outer isolate would strip. What a reader hears is aloud(label) either way.
// The words of plain-text children, for a reader, when they carry direction marks: a Txt with no label of its own then speaks
// them through aloud() (an unlabelled native Text reads its marks). Undefined for clean or non-text children, which speak as they are.
const markedWords = (children: React.ReactNode) => {
  const parts = Array.isArray(children) ? children : [children];
  if (!parts.every(p => p == null || p === false || typeof p === 'string' || typeof p === 'number')) return undefined;
  const words = parts.filter(p => typeof p === 'string' || typeof p === 'number').join('');
  return /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(words) ? words : undefined;
};
const ownText = (text: string) => /[\u2066-\u2069]/.test(text) ? text : isolate(text);

// The Day palette. Values live in
// theme.ts (palettes.day / palettes.night). Components read the active theme with useTheme(); this Day alias is for brand marks
// (the logo never changes colour) and for screens not yet moved over.
export const palette = palettes.day;

// Soft lift instead of hairline borders (Day; useTheme().shadow is the active theme's). Small blur: large glows read as cheap on a phone.
export const shadow: ViewStyle = themeKits.day.shadow;
// Bottom sheets over the map cast upward.
export const sheetShadow: ViewStyle = themeKits.day.sheetShadow;

// Compact scale (Material 3 / Apple HIG): 14pt body, 40–48pt controls, every tap target ≥ 48dp in its own box.
// A hitSlop only reaches over the control beside it, and the sibling on top takes the tap, so the box carries the target.
// Read from the theme scale (A17): a list row is 56, a compact icon face 40 (drawn inside the 48 iconButton, which stays the touch area).
export const size = { control: sizes.control, large: sizes.controlLg, small: sizes.controlSm, row: sizes.row, radius: radius.lg, gutter: space[4] };
// On Press, containerStyle sizes the actual hit box. The animated content can be just a word or glyph.
export const touchTarget = { minWidth: sizes.touchMin, minHeight: sizes.touchMin, maxWidth: '100%', justifyContent: 'center' } as const;
// Icon sizes: one scale, so glyphs keep the same rhythm across screens (odd 15/17/19 were snapped to it).
export const iconSize = { xs: 14, sm: 16, md: 18, lg: 20, xl: 22 } as const;

const EASE_OUT = cubicBezier(...themeMotion.ease);
export type IconName = keyof typeof Ionicons.glyphMap;

export function useCopy() {
  const { language, market: sessionMarket, paymentMethods: sessionPaymentMethods } = useSession();
  const market = sessionMarket ?? activeMarket();
  const paymentMethods = useMemo(
    () => sessionPaymentMethods ?? resolveMarketPaymentRails(market),
    [sessionPaymentMethods, market],
  );
  const rtl = language === 'ar';
  const openLink = useCallback((url: string) => launchLink(url, copy[language].err_link_open_failed), [language]);
  const err = useCallback((error: unknown) => {
    const text = errorText(language, typeof error === 'string' ? error : errorCode(error));
    // A failure the server logged carries its id: the first eight characters are enough for support to find it.
    return error instanceof ApiError && error.reference ? `${text} ${copy[language].errorRef} ${ltr(error.reference.slice(0, 8))}` : text;
  }, [language]);
  const money = useCallback(
    (n: number) => formatMoney(n, language, market.currency.symbol[language], { exponent: market.currency.exponent }),
    [language, market],
  );
  return useMemo(() => ({
    c: copy[language], language, rtl, market, paymentMethods, openLink,
    row: rtl ? 'row-reverse' as const : 'row' as const,
    align: rtl ? 'right' as const : 'left' as const,
    err, money,
  }), [language, rtl, market, paymentMethods, openLink, err, money]);
}

export { fill };

// A call or website link that cannot open says so; it never fails silently.
function launchLink(url: string, failure: string) {
  Linking.openURL(url).catch(() => { if (Platform.OS === 'web') window.alert(aloud(failure)); else Alert.alert('', aloud(failure)); });
}
// Preserve line breaks in multi-line confirmations while stripping bidi isolates per line.
const aloudLines = (value: string) => value.split('\n').map(aloud).join('\n');

// Native confirm on iOS/Android; window.confirm on web where Alert buttons don't render.
// The action names the dialog and the message goes in the body: Android cuts alert titles at two lines.
// `destructive` is false for an approval or a save, which iOS would otherwise draw in red.
export function confirm(message: string, onYes: () => void, yes: string, no: string, destructive = true) {
  const body = aloudLines(message);
  if (Platform.OS === 'web') { if (window.confirm(body)) onYes(); return; }
  Alert.alert(aloud(yes), body, [{ text: aloud(no), style: 'cancel' }, { text: aloud(yes), style: destructive ? 'destructive' : 'default', onPress: onYes }]);
}

// One haptic per committed action, always alongside a visual change. No-op on web.
export const haptic = {
  success: () => Platform.OS !== 'web' && Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}),
  error: () => Platform.OS !== 'web' && Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {}),
  tap: () => Platform.OS !== 'web' && Haptics.selectionAsync().catch(() => {}),
};

// ---------- brand ----------

// Never mirrored for RTL: the و reads the same in both languages.
// The Wind mark: the Arabic و (waw, the first letter of ويند) drawn as a gust, a streak of wind that curls up into
// a yellow head. Geometry in a 0..100 box, the same numbers as scripts/brand-mark.mjs (icons, posters);
// tests/brand-mark.test.mjs keeps them equal. Built from views: a bar, a clipped quarter circle and a ring, all one stroke.
export const logoMark = {
  stroke: 10.5,
  head: [63.6, 43.4, 18] as const, // centre x, centre y, radius of the clay ring (filled)
  hole: 6.5, // radius of the ink hole at the head's centre
  turn: [47.6, 43.4, 26] as const, // the quarter circle from the gust up into the head (6 o'clock to 3 o'clock)
  streakX: 23.6, // the gust's round left end
  radius: 0.29, // tile corner, of the tile width
};

const markPart = (s: number, left: number, top: number, width: number, height: number): ViewStyle =>
  ({ position: 'absolute', left: left * s / 100, top: top * s / 100, width: width * s / 100, height: height * s / 100 });

// The gust is white, one tone off pure so a Night screen's check for Day surfaces never reads the logo as one. Equal to BRAND.stone in
// scripts/brand-mark.mjs.
const LOGO_GUST = '#FDFEFF';

/** The head is a solid yellow disc; the hole is drawn over it in the tile colour. */
export const logoHeadStyle = (s: number): ViewStyle => {
  const [cx, cy, r] = logoMark.head;
  return { ...markPart(s, cx - r, cy - r, 2 * r, 2 * r), borderRadius: r * s / 100, backgroundColor: palette.clay };
};

export const logoHoleStyle = (s: number): ViewStyle => {
  const [cx, cy] = logoMark.head, d = logoMark.hole;
  return { ...markPart(s, cx - d, cy - d, 2 * d, 2 * d), borderRadius: d * s / 100, backgroundColor: palette.forest };
};

/** The turn: a full ring clipped to its lower-right quarter. Wrap logoTurnArcStyle in this. */
export const logoTurnClipStyle = (s: number): ViewStyle => {
  const [cx, cy, r] = logoMark.turn, o = r + logoMark.stroke / 2;
  return { ...markPart(s, cx, cy, o, o), overflow: 'hidden' };
};

export const logoTurnArcStyle = (s: number): ViewStyle => {
  const [, , r] = logoMark.turn, o = r + logoMark.stroke / 2;
  return { ...markPart(s, -o, -o, 2 * o, 2 * o), borderRadius: o * s / 100, borderWidth: logoMark.stroke * s / 100, borderColor: LOGO_GUST };
};

export const logoStreakStyle = (s: number): ViewStyle => {
  const [cx, cy, r] = logoMark.turn, h = logoMark.stroke / 2, left = logoMark.streakX - h;
  // Half a unit into the turn, so no hairline shows where the bar meets the clipped arc.
  return { ...markPart(s, left, cy + r - h, cx - left + 0.5, logoMark.stroke), borderTopLeftRadius: h * s / 100,
    borderBottomLeftRadius: h * s / 100, backgroundColor: LOGO_GUST };
};

/** The gust (streak and turn) without the head, for anything that moves the head on its own. */
export function LogoGust({ size: s }: { size: number }) {
  return <>
    <View style={logoStreakStyle(s)} />
    <View style={logoTurnClipStyle(s)}><View style={logoTurnArcStyle(s)} /></View>
  </>;
}

export function Logo({ size: s = 36, decorative }: { size?: number; decorative?: boolean /* the name is written beside it: one stop for screen readers */ }) {
  const { c } = useCopy(); // the name is read in the reader's language: ويند in Arabic
  return <View {...decorative ? { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' as const } : { accessibilityRole: 'image' as const, accessibilityLabel: c.brand }} style={[logoTile, { width: s, height: s, borderRadius: s * logoMark.radius }]}>
    <LogoGust size={s} />
    <View style={logoHeadStyle(s)} />
    <View style={logoHoleStyle(s)} />
  </View>;
}

// The brand tile is obsidian in both themes (the Night action is off-white, but the logo never changes colour).
const logoTile: ViewStyle = { backgroundColor: palette.forest, overflow: 'hidden' };

// ---------- layout ----------

// Design system v2: a desktop layout (Wind Control beside its side rail) lets pages use more than the phone column.
export const WideContext = React.createContext(false);

// Shared scroll container styles so Screen (ScrollView) and FlatList screens match padding, scrolling, and web overflow (V1).
export const screenContentStyle: ViewStyle = { paddingHorizontal: size.gutter, paddingTop: space[2], paddingBottom: space[8] };
export const screenScrollStyle: ViewStyle = { flex: 1, overflow: Platform.OS === 'web' ? 'scroll' : 'hidden' };

export function usePullRefresh(onRefresh?: () => Promise<unknown>) {
  const { palette } = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = onRefresh && (async () => { setRefreshing(true); try { await onRefresh(); } finally { setRefreshing(false); } });
  return refresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.forest} /> : undefined;
}

export function Screen({ children, onRefresh, footer, scrollRef, scroll = true }: {
  children: React.ReactNode; onRefresh?: () => Promise<unknown>; footer?: React.ReactNode;
  scrollRef?: React.RefObject<ScrollView | null>; scroll?: boolean;
}) {
  const styles = useStyles();
  const refreshControl = usePullRefresh(scroll ? onRefresh : undefined);
  // Inside tabs the TabBar already clears the system navigation bar; a second bottom inset left a dead band (A53).
  const inTabs = useContext(BottomTabBarHeightContext) !== undefined;
  const wide = useContext(WideContext);
  // Android is edge-to-edge, so the keyboard no longer resizes the window: pad by the overlap instead. The ScrollView then
  // shrinks and Android scrolls the focused field into view, and the footer rides on the keyboard. iOS screens wrap their own.
  return <View style={styles.screenGround}>
    <SafeAreaView edges={inTabs ? ['top', 'left', 'right'] : ['top', 'bottom', 'left', 'right']} style={[styles.safe, wide && styles.safeWide]}>
      <KeyboardAvoidingView style={{ flex: 1, overflow: Platform.OS === 'web' ? 'visible' : 'hidden' }} behavior={Platform.OS === 'android' ? 'padding' : undefined}>
        {scroll
          ? <ScrollView ref={scrollRef} style={screenScrollStyle} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
              refreshControl={refreshControl}>
              {children}
            </ScrollView>
          : <View style={{ flex: 1 }}>{children}</View>}
        {footer && <View style={styles.footer}>{footer}</View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  </View>;
}

export function Header({ title, back = false, right, subtitle }: { title: string; back?: boolean; right?: React.ReactNode; subtitle?: string }) {
  const styles = useStyles();
  const { row, c } = useCopy();
  return <View style={[styles.header, { flexDirection: row }]}>
    {back && <IconButton icon={row === 'row-reverse' ? 'arrow-forward' : 'arrow-back'} label={c.back}
      onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />}
    <View style={{ flex: 1 }}>
      <Txt variant="h1" header numberOfLines={2}>{title}</Txt>
      {!!subtitle && <Txt variant="caption" numberOfLines={1}>{subtitle}</Txt>}
    </View>
    {/* Capped, so a long status or link can never squeeze the title away (the order number vanished on a shop consent). */}
    {!!right && <View style={styles.headerRight}>{right}</View>}
  </View>;
}

/** True inside a joined strip of controls (wind-kit MapControls, TopPlate): a button there draws no plate of its own, the strip is the plate. */
export const RailContext = createContext(false);

export function IconButton({ icon, label, onPress, tone = 'card', disabled, edge, compact, pressed }: {
  icon: IconName; label: string; onPress: () => void; tone?: 'card' | 'muted' | 'forest'; disabled?: boolean;
  /** A 1px control edge while enabled: a card-tone button sitting on a card has no fill contrast of its own. */
  edge?: boolean;
  /** Floating map controls: keep the full 48dp hit box while drawing a 40dp visual disc (theme sizes.controlSm) so the map breathes. */
  compact?: boolean;
  /** Toggle buttons: exposes pressed/selected state to screen readers and web aria-pressed. */
  pressed?: boolean;
}) {
  const { palette, colors, shadow } = useTheme();
  const styles = useStyles();
  const [ring, setRing] = useState(false);
  const inRail = useContext(RailContext);
  // Disabled looks disabled (muted fill, faint glyph), like Button: a forest "+" on a closed shop read as pressable.
  const bg = disabled ? palette.muted : { card: palette.card, muted: palette.muted, forest: palette.forest }[tone];
  const glyph = <Ionicons name={icon} size={compact ? iconSize.md : iconSize.lg} color={disabled ? palette.faint : tone === 'forest' ? palette.onFill : palette.ink} />;
  const focusProps = {
    onFocus: () => setRing(isKeyboardFocus()),
    onBlur: () => setRing(false),
    onPressIn: () => { if (!isKeyboardFocus()) setRing(false); },
  };
  const toggleProps = pressed !== undefined
    ? { accessibilityState: { disabled: !!disabled, selected: pressed }, ...(Platform.OS === 'web' && { 'aria-pressed': pressed }) } as object
    : undefined;
  if (inRail) return <Pressable accessibilityRole="button" accessibilityLabel={aloud(label)} onPress={onPress} disabled={disabled}
    accessibilityState={{ disabled: !!disabled }} {...toggleProps} {...focusProps}
    style={({ pressed: active }) => [webNoOutline, styles.iconButton, tone === 'forest' && !disabled && { backgroundColor: palette.forest }, ring && focusRing(colors.focus), active && { opacity: 0.6 }]}>
    <Ionicons name={icon} size={iconSize.lg} color={disabled ? palette.dash : tone === 'forest' ? palette.onFill : palette.ink} />
  </Pressable>;
  if (compact) return <Pressable accessibilityRole="button" accessibilityLabel={aloud(label)} onPress={onPress} disabled={disabled}
    accessibilityState={{ disabled: !!disabled }} {...toggleProps} {...focusProps}
    style={({ pressed: active }) => [webNoOutline, styles.iconButton, active && { opacity: 0.7 }]}>
    <View testID="icon-button-face" style={[styles.iconButtonCompactFace, { backgroundColor: bg }, tone === 'card' && !disabled && shadow,
      !disabled && { borderWidth: 1, borderColor: palette.field }, ring && focusRing(colors.focus)]}>
      {glyph}
    </View>
  </Pressable>;
  return <Pressable accessibilityRole="button" accessibilityLabel={aloud(label)} onPress={onPress} disabled={disabled}
    accessibilityState={{ disabled: !!disabled }} {...toggleProps} {...focusProps}
    style={({ pressed: active }) => [webNoOutline, styles.iconButton, { backgroundColor: bg }, tone === 'card' && !disabled && shadow, edge && !disabled && { borderWidth: 1, borderColor: palette.field }, ring && focusRing(colors.focus), active && { opacity: 0.7 }]}>
    {glyph}
  </Pressable>;
}

export function Row({ children, style, gap = 10 }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  const { row } = useCopy();
  return <View style={[{ flexDirection: row, alignItems: 'center', gap }, style]}>{children}</View>;
}

// One family for Arabic and Latin: IBM Plex Sans Arabic. It draws the shekel sign, the arrows and the Arabic letters together, so
// a price or a route never falls back to another font in the middle of a line. Every role names a file (theme.ts `face`).
// Line heights are at least 1.7x the size: the dots under a final ي sit half an em below the baseline, so a tighter line cuts
// them off wherever a label is line-limited. On Android 14+ large text grows on a curve, so themedStyles (theme-context.tsx)
// recomputes each line height to keep this ratio.
export const headingFont = { bold: face.bold, semibold: face.semibold } as const;
const useTextVariants = themedStyles(palette => ({
  // Three clear steps: one figure per screen (display), what a block is (h1, h2, title), and what it says (body). Nothing under 13.
  display: { fontSize: 30, lineHeight: 52, fontFamily: face.bold, color: palette.ink, fontVariant: ['tabular-nums'] }, // ETA, amounts, earnings
  h1: { fontSize: 24, lineHeight: 41, fontFamily: face.bold, color: palette.ink },
  h2: { fontSize: 19, lineHeight: 33, fontFamily: headingFont.bold, color: palette.ink },
  title: { fontSize: 17, lineHeight: 29, fontFamily: face.semibold, color: palette.ink },
  body: { fontSize: 16, lineHeight: 28, fontFamily: face.regular, color: palette.secondary },
  label: { fontSize: 15, lineHeight: 26, fontFamily: face.semibold, color: palette.ink },
  caption: { fontSize: 14, lineHeight: 24, fontFamily: face.regular, color: palette.secondary },
  micro: { fontSize: 13, lineHeight: 23, fontFamily: face.medium, color: palette.secondary },
} satisfies Record<string, TextStyle>));
type TextVariant = 'display' | 'h1' | 'h2' | 'title' | 'body' | 'label' | 'caption' | 'micro';

export { maxScale };
export function useLines(n?: number) { return linesFor(n, useTextScale()); }

/** Use the visible browser viewport for web sheets and footers. */
export function useViewportHeight() {
  const { height: windowHeight } = useWindowDimensions();
  const [height, setHeight] = useState(windowHeight);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const read = () => {
      const layoutHeight = typeof document !== 'undefined' ? document.documentElement.clientHeight : 0;
      const visualHeight = window.visualViewport?.height ?? 0;
      const candidates = [windowHeight, layoutHeight, visualHeight].filter(value => Number.isFinite(value) && value > 0);
      const next = candidates.length ? Math.round(Math.min(...candidates)) : windowHeight;
      setHeight(previous => previous === next ? previous : next);
    };
    read();
    window.addEventListener('resize', read);
    window.visualViewport?.addEventListener('resize', read);
    window.visualViewport?.addEventListener('scroll', read);
    return () => {
      window.removeEventListener('resize', read);
      window.visualViewport?.removeEventListener('resize', read);
      window.visualViewport?.removeEventListener('scroll', read);
    };
  }, [windowHeight]);
  return Platform.OS === 'web' ? height : windowHeight;
}

// Sheet footer (MapSheet renders it outside the scroll body). Capped at 45% of the window and scrollable past that, so at 200%
// text the advance button is reached by scrolling the footer instead of being cut off.
export function BoundedFooter({ children, share = 0.45 }: { children: React.ReactNode; share?: number }) {
  const height = useViewportHeight();
  return <ScrollView style={{ maxHeight: height * share, flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>;
}

export function Txt({ children, variant = 'body', style, center, numberOfLines, clamp, selectable, header, accessibilityLabel }: {
  children: React.ReactNode; variant?: TextVariant; style?: StyleProp<TextStyle>; center?: boolean; numberOfLines?: number; selectable?: boolean;
  /** Line cap kept at every text scale, for chrome that must not swallow the map (the driving banner). */
  clamp?: number;
  header?: boolean; // screen-reader heading (rotor / TalkBack); the visual size still comes from the variant
  accessibilityLabel?: string;
}) {
  const { align, language } = useCopy();
  const textVariants = useTextVariants();
  const scaled = useLines(numberOfLines);
  const lines = clamp ?? scaled;
  // T42/X-01: OS text scaling stays on up to maxScale; line heights scale with it and containers use minHeight.
  // Keyed by language: Android kept the Arabic width after an in-app switch and clipped "Your current order".
  return <Text key={language} textBreakStrategy="simple" maxFontSizeMultiplier={maxScale} numberOfLines={lines} selectable={selectable} accessibilityLabel={aloud(accessibilityLabel ?? markedWords(children))} accessibilityRole={header ? 'header' : undefined} style={[textVariants[variant], { textAlign: center ? 'center' : align }, style]}>{typeof children === 'string' && !selectable ? tailRoom(children, inkFit) : children}</Text>;
}

// Section heading with an optional trailing link ("See all").
export function Section({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const { palette, colors } = useTheme();
  const [focused, setFocused] = useState(false);
  return <Row style={{ justifyContent: 'space-between', marginTop: 6, marginBottom: 10 }}>
    <Txt variant="h2" header>{title}</Txt>
    {action && onAction && <Pressable accessibilityRole="button" accessibilityLabel={aloud(action)} onPress={onAction} hitSlop={13}
      onFocus={() => setFocused(isKeyboardFocus())} onBlur={() => setFocused(false)}
      onPressIn={() => { if (!isKeyboardFocus()) setFocused(false); }}
      style={[webNoOutline, focused && focusRing(colors.focus)]}>
      {/* label variant is ~18px tall; 13px slop each side brings the target to 44pt */}
      <Txt variant="label" style={{ color: palette.forest }}>{action}</Txt>
    </Pressable>}
  </Row>;
}

export function Card({ children, style, tone = 'card' }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; tone?: 'card' | 'muted' | 'olive' | 'forest' | 'warn' }) {
  const { palette, shadow } = useTheme();
  const styles = useStyles();
  // warn: something waiting on a person (attention): a plate with a warn edge, the same edge its row carries in the order list. Clay is not a card tone: it means only the logo pin and the destination.
  const bg = { card: palette.card, muted: palette.muted, olive: palette.olivePale, forest: palette.forest, warn: palette.card }[tone];
  return <View style={[styles.card, { backgroundColor: bg }, tone === 'warn' && { borderWidth: 2, borderColor: palette.warn }, tone === 'card' && shadow, style]}>{children}</View>;
}

// Staggered entrance for content the user is waiting on. Not for virtualized rows.
// No layout transition here: on Fabric it fought the ScrollView's measurement and stretched the
// home search row to the viewport on the A53 until a scroll (reproduced 29 Oct 2026). Entrance only.
export function Appear({ index = 0, children, style }: { index?: number; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const entering = useMemo(() => FadeInDown.duration(themeMotion.appear.ms).delay(Math.min(index, themeMotion.appear.max) * themeMotion.appear.stagger), [index]);
  return <Animated.View entering={reduced ? undefined : entering} style={style}>{children}</Animated.View>;
}

export function Avatar({ name, size: s = 44, tone = 'muted' }: { name: string; size?: number; tone?: 'muted' | 'forest' | 'olive' | 'blue' }) {
  const { palette } = useTheme();
  const t = { muted: [palette.muted, palette.ink], forest: [palette.muted, palette.ink], olive: [palette.olivePale, palette.olive], blue: [palette.muted, palette.ink] }[tone];
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={{ width: s, height: s, borderRadius: s * 0.3, backgroundColor: t[0], alignItems: 'center', justifyContent: 'center' }}>
    {/* A contact known only by phone number gets a person, not its first digit. */}
    {/^[+\d٠-٩]/.test(name.trim()) ? <Ionicons name="person" size={s * 0.45} color={t[1]} />
      : <Text allowFontScaling={false} style={{ color: t[1], fontSize: s * 0.46, fontFamily: face.bold }}>{Array.from(name.trim())[0] || '•'}</Text>}
  </View>;
}

// ---------- controls ----------

// Press feedback: 3% scale over 120ms on the UI thread.
// Web keyboard users see where they are: a ring that shows only after Tab, never after a click or touch.
let keyboardFocus = false;
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  document.addEventListener('keydown', e => { if (e.key === 'Tab') keyboardFocus = true; }, true);
  document.addEventListener('pointerdown', () => { keyboardFocus = false; }, true);
}
export const isKeyboardFocus = () => Platform.OS === 'web' && keyboardFocus;
export const webNoOutline: StyleProp<ViewStyle> = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as ViewStyle) : undefined;
export const focusRing = (color: string): ViewStyle => ({ outlineStyle: 'solid', outlineWidth: 2, outlineOffset: 2, outlineColor: color } as ViewStyle); // colors.focus (SYSTEM.md §8)

export function Press({ children, onPress, style, containerStyle, disabled, accessibilityLabel, accessibilityHint, accessibilityLanguage, accessibilityRole = 'button', accessibilityState, hitSlop, dim = true, tilt, focusColor }: {
  children: React.ReactNode; onPress?: () => void; style?: StyleProp<ViewStyle>; containerStyle?: StyleProp<ViewStyle>; disabled?: boolean;
  accessibilityLabel?: string; accessibilityRole?: 'button' | 'link' | 'radio' | 'checkbox'; accessibilityState?: { checked?: boolean; busy?: boolean; expanded?: boolean; selected?: boolean };
  accessibilityHint?: string; // read after the label on iOS and Android (the web has no equivalent and reads the text beside it)
  /** BCP 47 tag of a label in another language than the screen (the language switch): iOS voices it, the web sets `lang`. */
  accessibilityLanguage?: string;
  hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number }; // for controls drawn smaller than 44pt
  dim?: boolean; // false when the control draws its own disabled colours: a 50% wash turns white labels on forest into grey
  tilt?: boolean; // a tile that leans back in depth as it is pressed, like a key going down (home service tiles)
  /** Override the keyboard focus ring colour on fixed-dark surfaces (e.g. the dusk hero on Welcome). */
  focusColor?: string;
}) {
  const [pressed, setPressed] = useState(false);
  const [ring, setRing] = useState(false);
  const { colors } = useTheme();
  const still = useReducedMotion();
  const resting = tilt ? motion.tiltable : motion.pressable;
  const feedback = still ? motion.stillPressed : tilt ? motion.tilted : motion.pressed;
  const lang = Platform.OS === 'web' && accessibilityLanguage ? { lang: accessibilityLanguage } : {}; // react-native-web forwards `lang`
  return <Pressable style={[Platform.OS === 'web' && ({ outlineStyle: 'none' } as unknown as ViewStyle), containerStyle]} onPress={onPress} disabled={!!disabled} accessibilityRole={accessibilityRole} accessibilityLabel={aloud(accessibilityLabel)} accessibilityState={accessibilityState} hitSlop={hitSlop}
    accessibilityHint={aloud(accessibilityHint)} accessibilityLanguage={accessibilityLanguage} {...lang}
    aria-disabled={!!disabled} aria-busy={!!accessibilityState?.busy} aria-checked={accessibilityState?.checked} aria-expanded={accessibilityState?.expanded} onPressIn={() => { setPressed(true); if (!keyboardFocus) setRing(false); }} onPressOut={() => setPressed(false)} pressRetentionOffset={16}
    onFocus={() => setRing(Platform.OS === 'web' && keyboardFocus)} onBlur={() => setRing(false)}>
    <Animated.View style={[!still && resting, style, pressed && !disabled && feedback, ring && focusRing(focusColor ?? colors.focus), disabled && dim && { opacity: 0.5 }]}>{children}</Animated.View>
  </Pressable>;
}

export function Button({ title, onPress, variant = 'primary', icon, loading, disabled, size: s = 'md', trailing, label, reason, hint }: {
  title: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'soft' | 'danger' | 'ghost' | 'outline'; icon?: IconName; loading?: boolean; disabled?: boolean;
  size?: 'md' | 'sm' | 'lg'; trailing?: string; label?: string;
  reason?: string; // why it waits, shown under it only while disabled and not busy itself (design §10)
  hint?: string; // why it waits, spoken only: for a screen whose reason is already visible elsewhere (the pin's skeleton)
}) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row } = useCopy();
  const fontScale = useTextScale();
  const stackTrailing = !!trailing && fontScale > wrapAbove;
  const tone = {
    // `soft` (the second choice) is an outline: its pale fill read as disabled, and several together looked equal.
    // `secondary` (COMPONENTS.md §3): the soft action-soft fill (7:1) for a clear second choice.
    primary: { bg: palette.forest, fg: palette.onFill }, secondary: { bg: colors.actionSoft, fg: colors.onActionSoft },
    soft: { bg: palette.card, fg: palette.ink },
    danger: { bg: palette.card, fg: palette.error }, ghost: { bg: 'transparent', fg: palette.secondary }, // danger is an error outline: a pale fill vanished on pale cards
    outline: { bg: palette.card, fg: palette.ink },
  }[variant];
  const small = s === 'sm', large = s === 'lg';
  // Disabled keeps its shape and label on a paper fill with secondary text (5.6:1), not a 50% wash of the tone. Its edge is
  // dashed: a solid-bordered paper fill read the same as an enabled outline button (driver jobs, report form), and a flat
  // muted fill vanished on muted cards. A busy button keeps its colours so the spinner reads as work in progress.
  // Callers add a <Reason> under it saying why it waits.
  const off = !!disabled && !loading;
  const look = off ? { bg: palette.muted, fg: palette.secondary } : tone; // solid, never dashed: a dashed edge read as an empty drop zone
  // The reason is also the hint, so focusing the dimmed button says why it waits. The line under it stays readable: VoiceOver and
  // TalkBack users can turn hints off, and it has no live region, so it is heard again only by swiping on to it.
  const press = <Press accessibilityLabel={label ?? (trailing ? `${title} ${trailing}` : title)} accessibilityHint={off ? reason || hint : undefined} onPress={onPress} disabled={disabled || loading} dim={false}
    accessibilityState={{ busy: !!loading }} style={[styles.button, small && styles.buttonSmall, large && styles.buttonLarge, { backgroundColor: look.bg, flexDirection: stackTrailing ? 'column' : row }, stackTrailing && { paddingVertical: 8, gap: 2 }, off ? styles.buttonOff : variant === 'outline' || variant === 'soft' ? styles.outline : variant === 'danger' && styles.dangerEdge,
      trailing && !stackTrailing ? { justifyContent: 'space-between', flexWrap: 'wrap', alignContent: 'center', rowGap: 2, columnGap: 10, paddingVertical: 8 } : null]}>
    <View style={{ flexDirection: row, alignItems: 'center', gap: 7, flexShrink: 1, maxWidth: '100%' }}>
      {loading ? <ActivityIndicator size="small" color={look.fg} /> : icon && <Ionicons name={icon} size={small ? 16 : 18} color={look.fg}
        style={row === 'row-reverse' && /^(arrow-(forward|back)|send)/.test(icon) ? { transform: [{ scaleX: -1 }] } : undefined} /* point the way Arabic reads */ />}
      <Text maxFontSizeMultiplier={maxScale} style={[styles.buttonText, small && styles.buttonTextSmall, large && styles.buttonTextLarge, !trailing && { textAlign: 'center' }, { color: look.fg, flexShrink: 1 }]}>{tailRoom(title, inkFit)}</Text>
    </View>
    {trailing && <Text maxFontSizeMultiplier={maxScale} style={[styles.buttonText, large && styles.buttonTextLarge, { color: look.fg, fontVariant: ['tabular-nums'], flexShrink: 0 }]}>{trailing}</Text>}
  </Press>;
  // The gap under the reason ties it to this button, not to a control stacked below (phone-code screens).
  return off && reason ? <View style={{ marginBottom: 6 }}>{press}<Reason>{reason}</Reason></View> : press;
}

/** A labelled checkbox: the whole row is the target, and a refusal reason sits under it in the error colour. `pill` renders a compact toggle pill. */
export function Check({ checked, onChange, label, accessibilityLabel, disabled, error, pill }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; accessibilityLabel?: string; disabled?: boolean; error?: string; pill?: boolean;
}) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row } = useCopy();
  if (pill) {
    return <Press accessibilityRole="checkbox" accessibilityLabel={aloud(accessibilityLabel ?? label)} accessibilityState={{ checked }} disabled={disabled}
      onPress={() => onChange(!checked)} style={[styles.checkPill, { flexDirection: row }, checked && { backgroundColor: colors.actionSoft, borderColor: palette.forest }]}>
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={18} color={error ? palette.error : checked ? palette.forest : palette.secondary} />
      <Txt variant="micro" numberOfLines={1} style={{ color: palette.ink, flexShrink: 1 }}>{label}</Txt>
    </Press>;
  }
  return <View>
    <Press accessibilityRole="checkbox" accessibilityLabel={aloud(accessibilityLabel ?? label)} accessibilityState={{ checked }} disabled={disabled}
      onPress={() => onChange(!checked)} style={{ minHeight: size.control, justifyContent: 'center' }}>
      <Row gap={8}>
        <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={26} color={error ? palette.error : checked ? palette.forest : palette.secondary} />
        <Txt variant="caption" style={{ flex: 1, color: palette.ink }}>{label}</Txt>
      </Row>
    </Press>
    {!!error && <Txt variant="caption" style={{ color: palette.error }}>{error}</Txt>}
  </View>;
}

// Why a control is waiting, in one plain sentence under it (design §10). Text, not a tooltip, so it reads without a long press.
export function Reason({ children }: { children: string }) {
  return <Txt variant="body" style={{ marginTop: 6 }}>{children}</Txt>;
}

// A row of mutually exclusive options. `label` names the group for a screen reader (pass a translated word,
// never an English literal); without it the group stays unnamed, as it was.
export function Choices<K extends string>({ items, value, onChange, disabled, label, tabs, columns, outlined }: {
  items: { key: K; label: string; disabled?: boolean }[]; value: K; onChange: (key: K) => void; disabled?: boolean; label?: string;
  /** Use an underline for view tabs on the page. Legacy segmented controls keep the recessed track. */
  tabs?: boolean | 'underline'; columns?: 2; /** selected choice keeps an outlined ink treatment beside a filled footer action */ outlined?: boolean;
}) {
  const { palette, colors, shadow } = useTheme();
  const styles = useStyles();
  const { row } = useCopy();
  const choiceMotion = useChoiceMotion();
  const still = useReducedMotion();
  const [focusedKey, setFocusedKey] = useState<K | null>(null);
  const underline = tabs === 'underline';
  // Large text: three answers side by side break their words, so they stand one under the other.
  const large = useTextScale() > wrapAbove, stacks = large && !underline && !columns && items.length === 3;
  const wraps = !!columns || (!underline && items.length > 3) || (underline && large && items.length > 3); // underline tabs stay one row at normal text size
  const choiceLayout = columns ? { flexGrow: 1, flexBasis: (large ? '100%' : '45%') as DimensionValue } : wraps ? { flexGrow: 1, flexBasis: (large ? '45%' : '30%') as DimensionValue } : { flex: 1 };
  return <View style={[styles.choices, { flexDirection: stacks ? 'column' : row }, wraps && { flexWrap: 'wrap' }, underline ? styles.tabUnderline : tabs && styles.tabTrack]}
    accessibilityRole="radiogroup" accessibilityLabel={aloud(label)}>
    {items.map(item => {
      const on = item.key === value, off = !!disabled || !!item.disabled;
      return <Pressable key={item.key} accessibilityRole="radio" accessibilityLabel={aloud(item.label)} accessibilityState={{ checked: on, disabled: off }} disabled={off} aria-checked={on}
        onPress={() => onChange(item.key)} onFocus={() => setFocusedKey(isKeyboardFocus() ? item.key : null)} onBlur={() => setFocusedKey(cur => cur === item.key ? null : cur)}
        onPressIn={() => { if (!isKeyboardFocus()) setFocusedKey(null); }}
        style={[webNoOutline, stacks ? null : choiceLayout]}>
        <Animated.View style={[!still && !underline && choiceMotion.transition, !stacks && { flex: 1 }, outlined && { flexDirection: row, alignItems: 'center', justifyContent: 'center', gap: space[1] },
          underline ? [styles.underlineChoice, on && { borderBottomColor: palette.forest }]
          : tabs ? [choiceMotion.choice, styles.tab, on && [{ backgroundColor: palette.card, borderWidth: 1, borderColor: palette.field }, shadow]]
          : [choiceMotion.choice, on && (outlined ? { backgroundColor: palette.card, borderColor: palette.ink, borderWidth: 2 } : choiceMotion.choiceOn)], focusedKey === item.key && focusRing(colors.focus)]}>
          <Text maxFontSizeMultiplier={maxScale} style={[styles.choiceText, on && { color: tabs || outlined ? palette.ink : palette.onFill }, tabs && !on && { color: palette.secondary }, off && !on && { color: palette.faint }]}>{ownText(tailRoom(item.label, inkFit))}</Text>
          {outlined && on && <Ionicons name="checkmark" size={iconSize.md} color={palette.ink} />}
        </Animated.View>
      </Pressable>;
    })}
  </View>;
}

// Plus/minus counter: passengers, quantities.
export function Stepper({ value, min = 1, max = 99, step = 1, onChange, label, disabled }: {
  value: number; min?: number; max?: number; step?: number; onChange: (n: number) => void; label: string; disabled?: boolean;
}) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row, c } = useCopy();
  const [focusedKey, setFocusedKey] = useState<'dec' | 'inc' | null>(null);
  const previous = React.useRef(value);
  useEffect(() => {
    if (previous.current !== value && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(`${label}: ${value}`));
    previous.current = value;
  }, [value, label]);
  const change = (direction: number) => { haptic.tap(); onChange(Math.min(max, Math.max(min, value + direction * step))); };
  return <View style={[styles.stepper, { flexDirection: row }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={aloud(`${c.stepperDecrease} ${label}`)} onPress={() => change(-1)} disabled={disabled || value <= min}
      accessibilityState={{ disabled: disabled || value <= min }}
      onFocus={() => setFocusedKey(isKeyboardFocus() ? 'dec' : null)} onBlur={() => setFocusedKey(cur => cur === 'dec' ? null : cur)} onPressIn={() => { if (!isKeyboardFocus()) setFocusedKey(null); }}
      style={[webNoOutline, styles.stepperKey, focusedKey === 'dec' && focusRing(colors.focus)]}>
      <Ionicons name="remove" size={18} color={value <= min ? palette.faint : palette.ink} />
    </Pressable>
    <Text maxFontSizeMultiplier={maxScale} accessibilityLabel={aloud(label)} accessibilityValue={{ min, max, now: value, text: String(value) }} style={styles.stepperValue}>{value}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={aloud(`${c.stepperIncrease} ${label}`)} onPress={() => change(1)} disabled={disabled || value >= max}
      accessibilityState={{ disabled: disabled || value >= max }}
      onFocus={() => setFocusedKey(isKeyboardFocus() ? 'inc' : null)} onBlur={() => setFocusedKey(cur => cur === 'inc' ? null : cur)} onPressIn={() => { if (!isKeyboardFocus()) setFocusedKey(null); }}
      style={[webNoOutline, styles.stepperKey, focusedKey === 'inc' && focusRing(colors.focus)]}>
      <Ionicons name="add" size={18} color={value >= max ? palette.faint : palette.ink} />
    </Pressable>
  </View>;
}

// Horizontal scroller that starts at the reading start: in Arabic the first item sits at the right edge. `reveal` (a child's
// layout) scrolls just far enough to show that child when the start would leave it off-screen.
export function Rail({ children, gap = 8, style, contentStyle, reveal, label }: { children: React.ReactNode; gap?: number; style?: StyleProp<ViewStyle>; contentStyle?: StyleProp<ViewStyle>; reveal?: LayoutRectangle; label?: string }) {
  const { row, rtl } = useCopy();
  const ref = React.useRef<ScrollView>(null);
  const size = React.useRef({ view: 0, content: 0 });
  const offset = React.useRef<number | null>(null);
  const place = React.useCallback((preserveVisible = false) => {
    const { view, content } = size.current, end = Math.max(0, content - view), start = rtl ? end : 0;
    if (!view || !content) return;
    if (preserveVisible && reveal && offset.current !== null && reveal.x >= offset.current && reveal.x + reveal.width <= offset.current + view) return;
    const x = !reveal || (reveal.x >= start && reveal.x + reveal.width <= start + view) ? start
      : Math.min(end, Math.max(0, rtl ? reveal.x - 16 : reveal.x + reveal.width + 16 - view));
    offset.current = x;
    ref.current?.scrollTo({ x, animated: false });
  }, [reveal, rtl]);
  // Only a new reveal scrolls, and leaves a scrolled rail alone when the chosen chip is already in view.
  React.useEffect(() => { if (reveal) place(true); }, [place, reveal]);
  return <ScrollView ref={ref} horizontal showsHorizontalScrollIndicator={false} style={[{ flexGrow: 0 }, style]}
    role={label ? 'region' : undefined} accessibilityLabel={aloud(label)}
    contentContainerStyle={[{ flexDirection: row, gap, flexGrow: 1 }, contentStyle]}
    scrollEventThrottle={16}
    onScroll={e => { offset.current = e.nativeEvent.contentOffset.x; }}
    onLayout={e => { size.current.view = e.nativeEvent.layout.width; place(offset.current !== null); }}
    onContentSizeChange={w => { size.current.content = w; place(offset.current !== null); }}>
    {children}
  </ScrollView>;
}

export function FilterChips<K extends string>({ items, value, onChange, disabled, label }: { items: { key: K; label: string }[]; value: K; onChange: (key: K) => void; disabled?: boolean; label?: string }) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  // Every chip's box as laid out, so a rail that opens on a later choice (a driver's far heading, a reschedule slot) shows it —
  // including a choice set programmatically (deep link, restored draft) whose chip was never the selected one while it laid out.
  // Tapping an already-visible chip leaves a scrolled rail where the finger put it (Rail tracks scroll offset).
  const [boxes, setBoxes] = useState<Partial<Record<K, LayoutRectangle>>>({});
  const [focusedKey, setFocusedKey] = useState<K | null>(null);
  const currentReveal = items.some(item => item.key === value) ? boxes[value] : undefined;
  return <View accessibilityRole="radiogroup" accessibilityLabel={aloud(label)}><Rail style={{ marginBottom: 10 }} contentStyle={{ paddingVertical: 4 }} reveal={currentReveal}>
    {items.map(item => <Pressable key={item.key} accessibilityRole="radio" accessibilityState={{ checked: item.key === value, disabled: !!disabled }} accessibilityLabel={aloud(item.label)} aria-checked={item.key === value}
      onFocus={() => setFocusedKey(isKeyboardFocus() ? item.key : null)} onBlur={() => setFocusedKey(cur => cur === item.key ? null : cur)} onPressIn={() => { if (!isKeyboardFocus()) setFocusedKey(null); }}
      onLayout={e => { const layout = e.nativeEvent.layout; setBoxes(cur => {
        const prev = cur[item.key];
        return prev && prev.x === layout.x && prev.y === layout.y && prev.width === layout.width && prev.height === layout.height
          ? cur : { ...cur, [item.key]: layout };
      }); }}
      onPress={() => onChange(item.key)} disabled={disabled} style={[webNoOutline, styles.chip, item.key === value && styles.chipOn, focusedKey === item.key && focusRing(colors.focus), disabled && { opacity: 0.5 }]}>
      <Text maxFontSizeMultiplier={maxScale} style={[styles.chipText, item.key === value && { color: palette.onFill }]}>{ownText(tailRoom(item.label, inkFit))}</Text>
    </Pressable>)}
  </Rail></View>;
}

/**
 * A one-time code as separate cells (design review 17 Nov: six digits in one wide box were hard to check). One real TextInput
 * lies over the cells, so typing, paste, the SMS autofill and screen readers all work on a single field; the cells only draw.
 * Digits always run left to right, in Arabic too.
 */
export function CodeField({ label, value, onChangeText, length = 6, disabled, onSubmitEditing }: {
  label: string; value: string; onChangeText: (text: string) => void; length?: number; disabled?: boolean; onSubmitEditing?: () => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const [focused, setFocused] = useState(false);
  const ref = React.useRef<TextInput>(null);
  return <View style={styles.field}>
    <Txt variant="label" style={{ marginBottom: 6 }}>{label}</Txt>
    <Pressable onPress={() => ref.current?.focus()} disabled={disabled} accessible={false} style={{ alignSelf: 'stretch' }}>
      <View style={{ flexDirection: 'row', gap: 8, direction: 'ltr' }} importantForAccessibility="no-hide-descendants">{/* ltr: a code's digits read left to right in Arabic too */}
        {Array.from({ length }, (_, i) => {
          const active = focused && (i === value.length || (i === length - 1 && value.length === length));
          return <View key={i} style={[styles.codeCell, active && styles.codeCellActive, disabled && { backgroundColor: palette.muted }]}>
            <Text maxFontSizeMultiplier={maxScale} style={styles.codeDigit}>{value[i] ?? ''}</Text>
          </View>;
        })}
      </View>
      <TextInput ref={ref} value={value} onChangeText={onChangeText} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode"
        maxLength={length} editable={!disabled} accessibilityLabel={aloud(label)} maxFontSizeMultiplier={maxScale} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onSubmitEditing={onSubmitEditing} caretHidden style={styles.codeInput} />
    </Pressable>
  </View>;
}

// error: shown under the field it belongs to (SYSTEM.md: error text near fields), with a red edge.
export function Field({ label, value, onChangeText, onBlur, placeholder, hint, multiline, keyboardType, secureTextEntry, revealable, autoComplete, autoCorrect, onSubmitEditing, returnKeyType, inputRef, icon, error, disabled, maxLength, inline, bare }: {
  label: string; value: string; onChangeText: (text: string) => void; placeholder?: string; multiline?: boolean;
  hint?: string; // a rule the value must meet, shown under the field while typing (a placeholder vanishes at the first letter)
  keyboardType?: 'default' | 'phone-pad' | 'decimal-pad' | 'number-pad' | 'email-address'; secureTextEntry?: boolean; revealable?: boolean; autoCorrect?: boolean; autoComplete?: 'tel' | 'password' | 'new-password' | 'name' | 'email' | 'username' | 'one-time-code';
  onSubmitEditing?: () => void; onBlur?: () => void; returnKeyType?: 'go' | 'next'; inputRef?: React.RefObject<TextInput | null>; icon?: IconName; error?: string; disabled?: boolean; maxLength?: number;
  inline?: boolean; // a short number beside its label, for a long form of settings; large text puts the label back on top
  bare?: boolean; // hides the visible label while keeping accessibilityLabel; compact pill composer for chat
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const scale = useTextScale();
  const { align, row, c } = useCopy();
  const [revealed, setRevealed] = useState(false);
  const canReveal = secureTextEntry && revealable;
  const visible = canReveal && revealed && !disabled;
  // A failed submission or returning from Help must never restore a visible password.
  if (revealed && (disabled || !canReveal)) setRevealed(false);
  useEffect(() => {
    if (!revealed) return;
    const listener = AppState.addEventListener('change', state => { if (state !== 'active') setRevealed(false); });
    return () => listener.remove();
  }, [revealed]);
  const inputAlign = keyboardType === 'phone-pad' || keyboardType === 'decimal-pad' || keyboardType === 'number-pad' || keyboardType === 'email-address' || autoComplete === 'username' ? 'left' : align;
  const [focused, setFocused] = useState(false);
  // Android 15 draws a line in the Arabic locale taller than layout measures it, so a multiline field grew short and hid its
  // first line (A53); size the box from the text the field actually drew.
  const [textHeight, setTextHeight] = useState(0);
  const ownRef = React.useRef<TextInput>(null);
  const ref = inputRef ?? ownRef;
  // Android keeps focus when the keyboard is closed with Back; blur so the touch layer below returns and a drag scrolls again.
  React.useEffect(() => {
    if (!focused || Platform.OS !== 'android') return;
    const sub = Keyboard.addListener('keyboardDidHide', () => ref.current?.blur());
    return () => sub.remove();
  }, [focused, ref]);
  const beside = inline && !bare && scale <= wrapAbove;
  const bareMin = Math.max(size.control, Math.ceil(28 * scale) + 20);
  const bareEmpty = bare && scale > wrapAbove ? Math.max(bareMin, Math.ceil(28 * scale * 2) + 20) : bareMin;
  const bareMax = Math.max(112, Math.ceil(28 * scale * 3) + 20);
  return <View style={[styles.field, bare && styles.fieldBare]}>
    <View style={beside && { flexDirection: row, alignItems: 'center', gap: space[3] }}>
    {/* Tapping the label focuses its field, as on the web (A53 walk, 22 Nov). Screen readers already hear the label on the input,
        so the label and its text are hidden from them, and it is no keyboard stop on the web (Haiku PR #105 M1, M2). */}
    {!bare && <Pressable accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden tabIndex={-1} style={beside && { flex: 1 }}
      disabled={disabled} onPress={() => ref.current?.focus()}>
      <Txt variant="label" style={{ marginBottom: beside ? 0 : 6 }}>{label}</Txt>
    </Pressable>}
    <View style={[styles.inputWrap, bare && styles.inputWrapBare, { flexDirection: row }, focused && styles.inputFocused, bare && focused && { paddingHorizontal: space[4] - 1 }, disabled && styles.inputDisabled, !!error && styles.inputError, multiline && !bare && { alignItems: 'flex-start' }, beside && { width: 112 }]}>
      {icon && <Ionicons name={icon} size={iconSize.md} color={error ? palette.error : palette.faint} style={multiline ? { marginTop: 13 } : undefined} />}
      <TextInput ref={ref} maxFontSizeMultiplier={maxScale} accessibilityLabel={aloud(label)} accessibilityHint={aloud(error || hint)} aria-disabled={disabled} aria-invalid={!!error} editable={!disabled} maxLength={maxLength} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={disabled ? palette.secondary : palette.faint}
        multiline={multiline} numberOfLines={bare ? (scale > wrapAbove ? 2 : 1) : undefined} keyboardType={keyboardType} secureTextEntry={secureTextEntry && !visible} autoComplete={autoComplete === 'password' ? 'current-password' : autoComplete} autoCorrect={secureTextEntry ? false : autoCorrect} textAlign={inputAlign}
        onSubmitEditing={onSubmitEditing} returnKeyType={returnKeyType ?? (onSubmitEditing ? 'go' : undefined)} onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); onBlur?.(); }}
        onContentSizeChange={multiline ? e => setTextHeight(Math.ceil(e.nativeEvent.contentSize.height)) : undefined}
        autoCapitalize="none" /* measured: onContentSizeChange re-reads the height on every font change, and maxHeight caps it */ style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object), multiline && { lineHeight: 28 }, { textAlign: inputAlign }, disabled && { color: palette.secondary }, (keyboardType === 'phone-pad' || autoComplete === 'username' || keyboardType === 'email-address') && { writingDirection: 'ltr' }, bare ? [styles.inputBare, { minHeight: bareEmpty, maxHeight: bareMax }] : multiline && { minHeight: 70, maxHeight: 160, textAlignVertical: 'top', paddingTop: 12 }, bare && !value.length ? { height: bareEmpty } : multiline && textHeight > 0 && { height: Math.min(bare ? bareMax : 160, Math.max(bare ? bareMin : 70, textHeight)) }]} />
      {/* Android: a drag that starts on an unfocused field never reaches the page ScrollView, because ReactEditText keeps
          the touch whenever the field reports any scroll range (right-aligned text, or a line taller than the box at a large
          font scale; A53). Until focus this layer takes the touch, so the page scrolls; a tap focuses with the cursor at the end. */}
      {Platform.OS === 'android' && !focused && <Pressable style={StyleSheet.absoluteFill} accessible={false} importantForAccessibility="no" disabled={disabled}
        onPress={() => { ref.current?.focus(); ref.current?.setSelection(value.length, value.length); }} />}
      {canReveal && <Press disabled={disabled} accessibilityLabel={visible ? c.hidePassword : c.showPassword}
        onPress={() => setRevealed(current => !current)} containerStyle={touchTarget}
        style={{ ...touchTarget, alignItems: 'center' }}>
        <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={iconSize.xl} color={palette.secondary} />
      </Press>}
    </View>
    </View>
    {!!error && <Row gap={5} style={{ marginTop: 5 }}>
      <Ionicons name="alert-circle" size={14} color={palette.error} />
      <Text maxFontSizeMultiplier={maxScale} accessibilityLiveRegion="polite" accessibilityLabel={aloud(error)} style={styles.fieldError}>{error}</Text>
    </Row>}
    {/* screen readers hear the hint on the input itself */}
    {!error && !!hint && <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ marginTop: 5 }}><Txt variant="caption">{hint}</Txt></View>}
  </View>;
}

export function ErrorText({ children }: { children?: string }) {
  const { palette } = useTheme();
  const { row, align } = useCopy();
  const styles = useStyles();
  const reduced = useReducedMotion();
  useEffect(() => { if (children && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(children)); }, [children]);
  if (!children) return null;
  return <Animated.View entering={reduced ? undefined : FadeInDown.duration(themeMotion.choice)}>
    <View style={[styles.errorBox, { flexDirection: row }]}>
      <Ionicons name="alert-circle" size={iconSize.md} color={palette.error} style={styles.errorMark} />
      <Text maxFontSizeMultiplier={maxScale} accessibilityRole="alert" accessibilityLabel={aloud(children)} style={[styles.error, { textAlign: align }]}>{children}</Text>
    </View>
  </Animated.View>;
}

// ---------- display ----------

// Design system v2: every status is one of five journey states (wait, live, attention, problem, done), each with a word and an
// icon or pulse, never colour alone. `fg` is the badge text on `bg`; `mark` is the state's colour on a plain card (dots, the ETA).
// Live is the brand pair (lime on forest); waiting is an outline; only a real problem is solid red.
/** Day; components read useTheme().statusTone. */
export const statusTone: Record<OrderStatus, StateLook> = themeKits.day.statusTone;
export const stateIcon: Record<JourneyState, IconName | undefined> = {
  wait: 'hourglass-outline', live: undefined, attention: 'alert-circle-outline', problem: 'close-circle-outline', done: 'checkmark',
};

export function Badge({ label, status, tone, icon }: { label: string; status?: OrderStatus; tone?: { bg: string; fg: string; edge?: string }; icon?: IconName }) {
  const { statusTone } = useTheme();
  const styles = useStyles();
  const t = tone ?? statusTone[status ?? 'completed'] ?? statusTone.completed; // a status newer than this build still renders
  // the state comes from the status even when a caller recolours it; a status newer than this build gets no glyph, never a check
  const state = status ? journeyState[status] : undefined;
  const glyph = icon ?? (state ? stateIcon[state] : undefined);
  const { row } = useCopy(); // the live dot or state icon leads the label in both languages
  // A filled pill is kept for what needs the eye now (live, problem). Waiting, attention and finished are an icon and their
  // word in the state's plain-surface colour (theme.ts `mark`): every state in a pill read as decoration (wind-design §3).
  const quiet = state && state !== 'live' && state !== 'problem' && 'mark' in t ? (t as { mark: string }).mark : undefined;
  const fg = quiet ?? t.fg;
  return <View style={[styles.badge, { flexDirection: row }, quiet ? styles.badgeQuiet : { backgroundColor: t.bg }, !quiet && !!t.edge && { borderWidth: 1, borderColor: t.edge, paddingVertical: 2 }]}>
    {state === 'live' && <Pulse color={fg} size={6} />}
    {glyph && <Ionicons name={glyph} size={iconSize.sm} color={fg} />}
    <Text maxFontSizeMultiplier={maxScale} style={[styles.badgeText, { color: fg }]}>{tailRoom(label, inkFit)}</Text>
  </View>;
}

/** Day; components read useTheme().tones. */
export const tones = themeKits.day.tones;

// Settings list: one card per group, hairline between rows. Destructive rows go in their own group at the end.
export function ListGroup({ children }: { children: React.ReactNode }) {
  const { shadow } = useTheme();
  const styles = useStyles();
  const items = React.Children.toArray(children);
  return <View style={[styles.groupOuter, shadow]}>
    <View style={styles.group}>
      {items.map((child, i) => <View key={i} style={i > 0 && styles.groupDivider}>{child}</View>)}
    </View>
  </View>;
}

export function ListRow({ icon, label, value, onPress, danger, action, below, expanded, multiline, disabled, loading }: {
  icon: IconName; label: string; value?: string; onPress: () => void; tone?: keyof typeof tones; danger?: boolean;
  action?: boolean; // does something here (sign out) instead of opening a page: no chevron
  below?: boolean; // the value is a state line ("Current · Online · Open orders: 3"): it sits under the label
  expanded?: boolean; // the row opens and closes something under the list
  multiline?: boolean;
  disabled?: boolean; // a row whose action is already running (a profile switch in flight): shown dimmed and inert
  loading?: boolean; // shows a busy indicator in place of the leading icon
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { row, rtl, align, language } = useCopy();
  const fontScale = useTextScale();
  const stacked = !!value && (!!below || fontScale > wrapAbove);
  const off = !!disabled || !!loading;
  const a11yState = expanded !== undefined || off || loading ? { ...(expanded !== undefined ? { expanded } : {}), ...(off ? { disabled: true } : {}), ...(loading ? { busy: true } : {}) } : undefined;
  return <Press accessibilityLabel={aloud(value ? `${label}: ${value}` : label)} accessibilityState={a11yState} disabled={off} onPress={onPress} style={[styles.listRow, { flexDirection: row }, off && !loading && { opacity: 0.5 }]}>
    {/* no tile behind the icon: tiles mark a service line only (wind-design §3) */}
    <View style={styles.listIcon}>{loading ? <ActivityIndicator size="small" color={danger ? palette.error : palette.secondary} />
      : <Ionicons name={icon} size={iconSize.lg} color={danger ? palette.error : palette.secondary}
          style={rtl && /^(arrow-(forward|back)|return-up-back|send)/.test(icon) ? { transform: [{ scaleX: -1 }] } : undefined} />}</View>
    <View style={[styles.listCopy, stacked ? { gap: 2 } : { flexDirection: row, alignItems: 'center', gap: 12 }]}>
      <Text key={language} maxFontSizeMultiplier={maxScale} numberOfLines={multiline ? undefined : linesFor(1, fontScale)}
        style={[styles.listLabel, !stacked && { flex: 1 }, { textAlign: align }, danger && { color: palette.error, fontFamily: face.semibold }]}>{ownText(label)}</Text>
      {!!value && <Text maxFontSizeMultiplier={maxScale} style={[styles.listValue, stacked && { textAlign: align }]}>{ownText(value)}</Text>}
    </View>
    {!danger && !action && <Ionicons name={expanded === undefined ? rtl ? 'chevron-back' : 'chevron-forward' : expanded ? 'chevron-up' : 'chevron-down'}
      size={16} color={palette.faint} />}
  </Press>;
}

// Looping "live" dot: state indication for anything in progress.
export function Pulse({ color: given, size: s = 8 }: { color?: string; size?: number }) {
  const { palette } = useTheme();
  const color = given ?? palette.forest;
  const reduced = useReducedMotion();
  return <Animated.View style={[{ width: s, height: s, borderRadius: s, backgroundColor: color },
    !reduced && {
      animationName: { from: { opacity: 1, transform: [{ scale: 1 }] }, to: { opacity: 0.35, transform: [{ scale: 0.7 }] } },
      animationDuration: `${themeMotion.livePulse}ms`, animationIterationCount: 'infinite', animationDirection: 'alternate', animationTimingFunction: 'ease-in-out',
    }]} />;
}

// "Looking for a driver": rings ripple out from the centre while the order is unassigned.
// Reduced motion keeps one static ring so the state still reads without movement.
export function Radar({ color: given, size: s = 120, children }: { color?: string; size?: number; children?: React.ReactNode }) {
  const { palette } = useTheme();
  const color = given ?? palette.forest;
  const reduced = useReducedMotion();
  const ring = (delay: number): StyleProp<ViewStyle> => [
    { position: 'absolute', width: s, height: s, borderRadius: s / 2, borderWidth: 2, borderColor: color, backgroundColor: `${color}22` },
    reduced ? { opacity: 0.35, transform: [{ scale: 0.75 }] } : {
      opacity: 0,
      animationName: { from: { opacity: 0.8, transform: [{ scale: 0.35 }] }, to: { opacity: 0, transform: [{ scale: 1 }] } },
      animationDuration: `${themeMotion.searchRings}ms`, animationDelay: `${delay}ms`, animationIterationCount: 'infinite', animationTimingFunction: 'ease-out',
    },
  ];
  return <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {(reduced ? [0] : [0, themeMotion.searchRings / 3, (themeMotion.searchRings * 2) / 3]).map(delay => <Animated.View key={delay} style={ring(delay)} />)}
    {children}
  </View>;
}

// An empty screen shows the thing it will hold. Glyphs with no object (search, people, chat) stay glyphs, and so do the offline
// screens: a picture that itself needs the network would be missing exactly then.
const emptyArt: Partial<Record<IconName, ArtName>> = {
  'receipt-outline': 'parcel', 'cube-outline': 'parcel', 'file-tray-outline': 'bag', 'basket-outline': 'basket', 'storefront-outline': 'store', 'pricetags-outline': 'produce', 'wallet-outline': 'wallet', 'cash-outline': 'cash',
  'bookmark-outline': 'pin', 'map-outline': 'pin', 'location-outline': 'pin', 'trail-sign-outline': 'car', 'hourglass-outline': 'clock', 'shield-checkmark-outline': 'shield', 'sparkles-outline': 'gift', 'eye-off-outline': 'pin', 'checkmark-done-outline': 'shield',
};
/** The picture of an empty state, for lists that write their own words. */
export function EmptyArt({ icon }: { icon: IconName }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { rtl } = useCopy();
  const art = emptyArt[icon];
  return art ? <Art name={art} size={96} rtl={rtl} /> : <View style={styles.emptyIcon}><Ionicons name={icon} size={32} color={palette.forest} /></View>;
}

export function Empty({ icon, title, body, action, hideArt = false }: { icon: IconName; title: string; body?: string; action?: React.ReactNode; hideArt?: boolean }) {
  const styles = useStyles();
  return <Appear style={styles.empty}>
    {!hideArt && <EmptyArt icon={icon} />}
    <Txt variant="h2" center>{title}</Txt>
    {body && <Txt center style={{ maxWidth: 300 }}>{body}</Txt>}
    {action && <View style={{ alignSelf: 'stretch', marginTop: 8 }}>{action}</View>}
  </Appear>;
}

/** The first load in flight; once it has failed, a retry instead of a spinner that never ends. A failed load says why and offers the way out together: pass the error and the retry. */
export function Loading({ failed, onRetry, error }: { failed?: boolean; onRetry?: () => void; error?: unknown }) {
  const { palette } = useTheme();
  const { c, err } = useCopy();
  if (failed && onRetry) return <View style={{ marginVertical: space[2], padding: space[4], gap: space[3], borderRadius: radius.lg, backgroundColor: palette.card }}>
    {/* Nothing arrived: what happened and the way back, on one plate. A red box is for something the person must correct. */}
    {!!error && <Row gap={space[3]}>
      <Ionicons name={error === 'network' || errorCode(error) === 'network' ? 'cloud-offline-outline' : 'alert-circle-outline'} size={iconSize.xl} color={palette.secondary} />
      <View style={{ flex: 1 }} accessibilityLiveRegion="polite"><Txt variant="title">{err(error)}</Txt></View>
    </Row>}
    <Button title={c.retry} icon="refresh" variant="soft" onPress={onRetry} />
  </View>;
  return <View style={{ padding: 32 }} accessible accessibilityRole="progressbar" accessibilityLabel={c.loadingState}><ActivityIndicator color={palette.forest} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden /></View>;
}

// ---------- tabs ----------

/** A held tab: no text selection, no callout, no browser scroll while the finger slides up to a profile. */
const webHold = Platform.OS === 'web' ? { touchAction: 'none', userSelect: 'none', WebkitTouchCallout: 'none' } as unknown as ViewStyle : undefined;

// Docked bar: a glyph over its word; the current tab is filled with the action colour and carries a bar on the bar's top edge.
// Custom so tab order follows the in-app language (OS RTL flipping is off).
export function TabBar({ state, descriptors, navigation, wrapLabels }: BottomTabBarProps & { wrapLabels?: boolean }) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row, language, rtl, c } = useCopy();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const dockable = !!useSession().me?.accountProfile;
  const accountTab = useRef<View>(null), taken = useRef(false), down = useRef(false), dockMeasure = useRef(0);
  // The hold belongs to the account tab. The row around it takes the finger over from the press at its first move, so one touch
  // can go from the tab up to a profile; `touchAction` keeps the browser from reading the slide as a scroll.
  const slide = {
    onMoveShouldSetResponderCapture: () => profileDock.get().phase === 'held' && (taken.current = true),
    onResponderTerminationRequest: () => false,
    onResponderMove: (event: GestureResponderEvent) => { if (event.nativeEvent.touches.length > 1) { ++dockMeasure.current; profileDock.cancel(); } else profileDock.move(event.nativeEvent.pageY); },
    onResponderRelease: () => { down.current = false; releaseDock(); }, onResponderTerminate: () => { down.current = false; ++dockMeasure.current; profileDock.cancel(); },
  };
  const holdDock = (event: GestureResponderEvent) => {
    const y = event.nativeEvent.pageY, tab = accountTab.current, revision = apiSessionRevision(), measure = ++dockMeasure.current;
    if (!tab || !dockRelease.current) return;
    haptic.success();
    tab.measureInWindow((_x, top) => {
      // A late native measure must never open a closed session's dock or displace a newer gesture.
      if (accountTab.current !== tab || revision !== apiSessionRevision() || measure !== dockMeasure.current || !dockRelease.current) return;
      if (down.current && Number.isFinite(y)) profileDock.hold(top, y); else profileDock.open(top);
    });
  };
  // expo-router gives `href: null` screens (and its internal routes) this style; the default bar hides them, so this one must too.
  const hidden = (key: string) => StyleSheet.flatten(descriptors[key].options.tabBarItemStyle)?.display === 'none';
  // A page reached from More has no tab of its own on a phone: More stays marked as the place you are in.
  const current = state.routes[state.index];
  const marked = hidden(current.key) ? state.routes.find(route => route.name === 'more')?.key : current.key;
  // On the five-tab admin bar, wrap whole tabs at their natural widths, including a growing count.
  return <SafeAreaView edges={['bottom']} style={styles.bar}><View accessibilityRole="tablist" style={[styles.barRow, { flexDirection: row }, wrapLabels && { flexWrap: 'wrap' }]}>
    {state.routes.map((route, index) => {
      const { options } = descriptors[route.key];
      if (hidden(route.key)) return null;
      const focused = state.index === index, here = route.key === marked;
      const color = here ? palette.forest : palette.secondary;
      const label = String(options.title ?? route.name);
      const account = route.name === 'account', holds = account && dockable;
      const tab = <Pressable key={route.key} ref={account ? accountTab : undefined} accessibilityRole="tab" accessibilityLabel={aloud(options.tabBarBadge ? `${label}, ${options.tabBarBadge}` : label)} accessibilityState={{ selected: here }} aria-selected={here}
        accessibilityActions={holds ? [{ name: 'longpress', label: c.profileSwitch }] : undefined}
        onAccessibilityAction={holds ? event => { if (event.nativeEvent.actionName === 'longpress') router.push('/profiles'); } : undefined}
        onFocus={() => setFocusedKey(isKeyboardFocus() ? route.key : null)} onBlur={() => setFocusedKey(cur => cur === route.key ? null : cur)}
        onPressIn={() => { ++dockMeasure.current; taken.current = false; down.current = true; if (!isKeyboardFocus()) setFocusedKey(null); }} delayLongPress={260}
        onLongPress={holds ? holdDock : undefined} onPressOut={() => { if (taken.current) return; down.current = false; if (holds) releaseDock(); }}
        onPress={() => {
          const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) { haptic.tap(); navigation.navigate(route.name, route.params); }
        }} style={[webNoOutline, styles.barItem, wrapLabels ? (holds ? styles.barFitInner : styles.barFit) : { flex: 1 }, holds && webHold, focusedKey === route.key && focusRing(colors.focus)]}>
        {/* remount on focus: Fabric on Android drops borderRadius when only backgroundColor changes on a borderless view (A53, RN 0.86) */}
        {here && <View style={styles.barMark} />}
        <View key={here ? 'on' : 'off'} style={wrapLabels ? [styles.barIcons, { flexDirection: row }] : styles.barPill}>
          {account ? <ProfileMark /> : options.tabBarIcon?.({ focused: here, color, size: 24 })}
          {!!options.tabBarBadge && <View style={[styles.barBadge, !wrapLabels && [styles.barOverlay, rtl ? { left: 6 } : { right: 6 }]]}><Text maxFontSizeMultiplier={maxScale} /* A11Y-03: 200%; the badge's minWidth grows with it */ style={styles.barBadgeText}>{options.tabBarBadge}</Text></View>}
        </View>
        <Text key={language} maxFontSizeMultiplier={maxScale} /* A11Y-03: 200%; two lines in the shared bar, uncapped on wrapping tabs */ style={[styles.barText, { color }, here && { fontFamily: face.semibold }]} numberOfLines={wrapLabels ? undefined : 2}>{tailRoom(label, inkFit)}</Text>
      </Pressable>;
      return holds ? <View key={route.key} style={wrapLabels ? styles.barFit : { flex: 1 }} {...slide}>{tab}</View> : tab;
    })}
  </View></SafeAreaView>;
}

// Design system v2 (Wind Control on a desktop): the same tabs as a rail on the reading-start side. Labels beside icons,
// the current page on action-soft, counts as pills at the end. The navigator places it (tabBarPosition left/right).
export function SideRail({ state, descriptors, navigation, title }: BottomTabBarProps & { title: string }) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row, align, rtl } = useCopy();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const hidden = (key: string) => StyleSheet.flatten(descriptors[key].options.tabBarItemStyle)?.display === 'none';
  // The app does not force RTL, so `end` is the physical right: in Arabic the rail sits right and its edge faces left.
  return <SafeAreaView edges={['top', 'bottom', rtl ? 'right' : 'left']} style={[styles.rail, rtl ? { borderLeftWidth: 1, borderLeftColor: palette.hair } : { borderRightWidth: 1, borderRightColor: palette.hair }]}>
    <View style={[styles.railBrand, { flexDirection: row }]}>
      <Logo size={32} decorative />
      <Text maxFontSizeMultiplier={maxScale} accessibilityRole="header" style={styles.railTitle}>{title}</Text>
    </View>
    {/* A short window scrolls the pages under the brand; the padding keeps the focus ring inside the clip. */}
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: space[1] }}><View accessibilityRole="tablist" style={{ gap: 2 }}>
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        if (hidden(route.key)) return null;
        const focused = state.index === index;
        const color = focused ? colors.onActionSoft : palette.secondary; // 6.8:1 on action-soft by day
        const label = String(options.title ?? route.name);
        return <Pressable key={route.key} accessibilityRole="tab" accessibilityLabel={aloud(options.tabBarBadge ? `${label}, ${options.tabBarBadge}` : label)} accessibilityState={{ selected: focused }} aria-selected={focused}
          onFocus={() => setFocusedKey(isKeyboardFocus() ? route.key : null)} onBlur={() => setFocusedKey(cur => cur === route.key ? null : cur)} onPressIn={() => { if (!isKeyboardFocus()) setFocusedKey(null); }}
          onPress={() => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
          }}
          style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [webNoOutline, styles.railItem, { flexDirection: row },
            focused ? { backgroundColor: colors.actionSoft } : (hovered || pressed) && { backgroundColor: palette.paper },
            focusedKey === route.key && focusRing(colors.focus)]}>
          {options.tabBarIcon?.({ focused, color, size: 20 })}
          <Text maxFontSizeMultiplier={maxScale} numberOfLines={1} style={[styles.railText, { color, textAlign: align }, focused && { fontFamily: face.semibold }]}>{label}</Text>
          {!!options.tabBarBadge && <View style={styles.railCount}><Text maxFontSizeMultiplier={maxScale} style={styles.railCountText}>{options.tabBarBadge}</Text></View>}
        </Pressable>;
      })}
    </View></ScrollView>
  </SafeAreaView>;
}

// Outline icon normally, filled when the tab is current.
export const tabIcon =(name: IconName) => function TabIcon({ color, size: s, focused }: { color: ColorValue; size: number; focused: boolean }) {
  const filled = String(name).replace(/-outline$/, '') as IconName;
  return <Ionicons name={focused && filled in Ionicons.glyphMap ? filled : name} size={s} color={color as string} />;
};

/** The account tab keeps the active profile visible without adding a second tab bar. */
export const profileTabIcon = tabIcon('person-outline');

function ProfileMark() {
  const { me } = useSession();
  const { palette } = useTheme();
  const text = useTextVariants();
  const profile = me?.accountProfile;
  const mode = profile?.mode ?? 'personal';
  const initial = Array.from(me?.user.name?.trim() ?? '')[0] || '•';
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={{ minWidth: 26, minHeight: 26, paddingHorizontal: space[1], borderRadius: 8, backgroundColor: palette.muted, alignItems: 'center', justifyContent: 'center' }}>
    {mode === 'personal' && <Text allowFontScaling={false} style={[text.label, { color: palette.ink, fontFamily: face.bold }]}>{initial}</Text>}
    {mode === 'captain' && <Ionicons name="car-sport" size={16} color={palette.ink} />}
    {mode === 'shop' && <Ionicons name="storefront" size={16} color={palette.ink} />}
  </View>;
}

// Reanimated CSS transitions: run on the UI thread. Press feedback is the same in both themes; choice tiles take the theme's colours.
const motion = css.create({
  pressable: { transform: [{ scale: 1 }], transitionProperty: 'transform', transitionDuration: `${themeMotion.press.ms}ms`, transitionTimingFunction: EASE_OUT },
  pressed: { transform: [{ scale: themeMotion.press.scale }] },
  stillPressed: { opacity: 0.8 },
  // Match the regular press on contact. Give only the return from depth the longer tilt duration.
  tiltable: { transform: [{ perspective: 600 }, { rotateX: '0deg' }, { scale: 1 }], transitionProperty: 'transform', transitionDuration: `${themeMotion.tilt.ms}ms`, transitionTimingFunction: EASE_OUT },
  tilted: { transform: [{ perspective: 600 }, { rotateX: `${themeMotion.tilt.deg}deg` }, { scale: themeMotion.press.scale }], transitionDuration: `${themeMotion.press.ms}ms` },
});
const useChoiceMotion = themedStyles(palette => css.create({
  choice: {
    minHeight: sizes.control, borderRadius: radius.md, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[2], paddingVertical: space[2],
    borderWidth: 1.5, borderColor: palette.field,
  },
  transition: {
    transitionProperty: ['backgroundColor', 'borderColor'], transitionDuration: `${themeMotion.choice}ms`, transitionTimingFunction: EASE_OUT,
  },
  choiceOn: { backgroundColor: palette.forest, borderColor: palette.forest }, // selected is filled: a white tile with a hairline read as unselected
}));

const useStyles = themedStyles(palette => StyleSheet.create({
  screenGround: { flex: 1, backgroundColor: palette.paper },
  safe: { flex: 1, width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center', backgroundColor: palette.paper },
  safeWide: { maxWidth: 1120, paddingHorizontal: space[2] },
  content: { paddingHorizontal: size.gutter, paddingTop: space[2], paddingBottom: space[8] },
  footer: { paddingHorizontal: size.gutter, paddingTop: space[3], paddingBottom: space[3], backgroundColor: palette.card, borderTopWidth: 1, borderTopColor: palette.line },
  header: { alignItems: 'center', gap: space[3], marginBottom: space[4], minHeight: sizes.controlLg },
  headerRight: { flexShrink: 1, maxWidth: '55%' },
  // Keep the Android 48dp target while tightening the surrounding chrome.
  iconButton: { width: size.control, height: size.control, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  iconButtonCompactFace: { width: size.small, height: size.small, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: palette.card, borderRadius: size.radius, padding: space[4], marginBottom: space[3] },
  button: { minHeight: size.control, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[4], gap: space[2] },
  buttonSmall: { minHeight: size.control, borderRadius: radius.md, paddingHorizontal: space[3] },
  buttonLarge: { minHeight: size.large, borderRadius: radius.lg, paddingHorizontal: space[5] },
  outline: { borderWidth: 1.5, borderColor: palette.field },
  dangerEdge: { borderWidth: 1, borderColor: palette.error },
  buttonOff: { borderWidth: 1, borderColor: palette.muted },
  buttonText: { fontSize: 16, lineHeight: 28, fontFamily: face.semibold },
  buttonTextSmall: { fontSize: 15, lineHeight: 26 }, // size and line together, so large text keeps this ratio too (theme-context)
  buttonTextLarge: { fontSize: 18, lineHeight: 31, fontFamily: face.bold },
  choices: { gap: space[2], marginBottom: space[2], alignItems: 'stretch' },
  tabTrack: { backgroundColor: palette.muted, borderRadius: radius.lg, padding: space[1], gap: space[1] }, // Choices tabs: the sunken track
  tab: { borderWidth: 0, backgroundColor: 'transparent', minHeight: sizes.touchMin },
  tabUnderline: { gap: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.line },
  underlineChoice: { minHeight: sizes.control, flex: 1, justifyContent: 'center', paddingVertical: space[2], paddingHorizontal: space[2], borderBottomWidth: 3, borderBottomColor: 'transparent' },
  choiceText: { color: palette.ink, fontSize: 15, lineHeight: 26, fontFamily: face.semibold, textAlign: 'center' },
  stepper: { alignItems: 'center', gap: space[1], backgroundColor: palette.muted, borderRadius: radius.md, padding: space[1], alignSelf: 'flex-start' }, // hugs its keys instead of a full-width bar
  stepperKey: { width: size.control, height: size.control, borderRadius: radius.md, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  stepperValue: { minWidth: 36, textAlign: 'center', fontSize: 18, fontFamily: face.bold, color: palette.ink },
  chip: { paddingHorizontal: space[4], minHeight: sizes.touchMin, borderRadius: radius.md, backgroundColor: palette.card, justifyContent: 'center', borderWidth: 1, borderColor: palette.field },
  chipOn: { backgroundColor: palette.forest, borderColor: palette.forest },
  chipText: { fontSize: 15, lineHeight: 26, fontFamily: face.semibold, color: palette.ink },
  field: { marginBottom: space[3], minWidth: 0 },
  fieldBare: { marginBottom: 0 },
  checkPill: { minHeight: size.control, borderRadius: radius.pill, borderWidth: 1, borderColor: palette.line, backgroundColor: palette.card, alignItems: 'center', gap: space[1], paddingHorizontal: space[3], paddingVertical: space[1] },
  codeCell: { flex: 1, minHeight: sizes.controlLg, maxWidth: sizes.controlLg, borderRadius: radius.md, borderWidth: 1, borderColor: palette.field, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  codeCellActive: { borderColor: palette.forest, borderWidth: 2 },
  codeDigit: { fontSize: 26, fontFamily: headingFont.bold, color: palette.ink, fontVariant: ['tabular-nums'] },
  codeInput: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0.02, color: 'transparent' },
  inputWrap: { alignItems: 'center', gap: space[2], borderWidth: 1, borderColor: palette.field, borderRadius: radius.md, paddingHorizontal: space[3], paddingVertical: 1, backgroundColor: palette.card, minWidth: 0 },
  inputWrapBare: { borderRadius: 24, paddingHorizontal: space[4] },
  inputFocused: { borderColor: palette.forest, borderWidth: 2, paddingHorizontal: space[3] - 1, paddingVertical: 0 }, // 2px focus ring; the padding keeps the text and the height still
  inputError: { borderColor: palette.error, backgroundColor: palette.errorPale },
  inputDisabled: { borderColor: palette.dash, backgroundColor: palette.muted }, // a locked field must not look typeable (A53 walk, 18 Nov)
  fieldError: { flex: 1, color: palette.error, fontSize: 14, lineHeight: 24, fontFamily: face.semibold },
  input: { fontFamily: face.regular, flex: 1, minWidth: 0, width: '100%', minHeight: size.control, paddingVertical: space[3], color: palette.ink, fontSize: 16 },
  inputBare: { minHeight: size.control, maxHeight: 112, paddingVertical: 10, textAlignVertical: 'center' },
  errorBox: { gap: space[2], alignItems: 'flex-start', backgroundColor: palette.errorPale, padding: space[3], borderRadius: radius.md, marginBottom: space[3] },
  errorMark: { marginTop: 3 },
  error: { flex: 1, color: palette.error, fontSize: 14, lineHeight: 24, fontFamily: face.semibold },
  badge: { alignItems: 'center', gap: 6, paddingVertical: 2, paddingHorizontal: space[2], borderRadius: radius.sm, alignSelf: 'flex-start', maxWidth: '100%' },
  badgeQuiet: { paddingHorizontal: 0 },
  badgeText: { fontSize: 13, lineHeight: 23, fontFamily: face.semibold, flexShrink: 1 }, // a long English status wraps inside its card instead of running past it
  groupOuter: { borderRadius: size.radius, overflow: 'visible', marginBottom: space[4] },
  group: { backgroundColor: palette.card, borderRadius: size.radius, overflow: 'hidden' },
  groupDivider: { borderTopWidth: 1, borderTopColor: palette.hair },
  listRow: { alignItems: 'center', gap: space[3], minHeight: size.row, paddingHorizontal: space[4], paddingVertical: space[2] },
  listIcon: { width: space[8], height: space[8], borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  listCopy: { flex: 1, minWidth: 0 },
  listLabel: { fontSize: 16, lineHeight: 28, fontFamily: face.medium, color: palette.ink },
  listValue: { fontFamily: face.regular, fontSize: 14, lineHeight: 24, color: palette.secondary, fontVariant: ['tabular-nums'] },
  empty: { alignItems: 'center', gap: space[2], paddingVertical: space[8], paddingHorizontal: space[3] },
  emptyIcon: { width: 72, height: 72, borderRadius: radius.xl, backgroundColor: palette.muted, justifyContent: 'center', alignItems: 'center', marginBottom: space[1] },
  rail: { width: sizes.adminRail, backgroundColor: palette.card, paddingHorizontal: space[2], paddingVertical: space[4] },
  railBrand: { alignItems: 'center', gap: space[3], paddingHorizontal: space[3], paddingBottom: space[5] },
  railTitle: { fontSize: 18, lineHeight: 31, fontFamily: face.bold, color: palette.ink, flexShrink: 1 },
  railItem: { alignItems: 'center', gap: space[3], minHeight: sizes.touchMin, paddingHorizontal: space[3], borderRadius: radius.sm },
  railText: { flex: 1, fontSize: 15, lineHeight: 26, fontFamily: face.medium },
  railCount: { minWidth: 22, minHeight: 22, borderRadius: radius.pill, backgroundColor: palette.error, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[2] },
  railCountText: { color: palette.onFill, fontSize: 13, lineHeight: 23, fontFamily: face.semibold },
  bar: { backgroundColor: palette.card, borderTopWidth: 1, borderTopColor: palette.line, width: '100%' },
  barRow: { maxWidth: sizes.contentMax, width: '100%', alignSelf: 'center', paddingHorizontal: space[2], paddingBottom: space[1] },
  barItem: { alignItems: 'center', justifyContent: 'center', minHeight: sizes.row, paddingTop: space[2], gap: 0 },
  barFit: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto', paddingHorizontal: space[1] },
  barFitInner: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto' },
  barMark: { position: 'absolute', top: 0, width: 40, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: palette.forest },
  barPill: { width: 54, minHeight: 28, alignItems: 'center', justifyContent: 'center' },
  barIcons: { minWidth: sizes.touchMin, minHeight: 28, alignItems: 'center', justifyContent: 'center', gap: space[1] },
  barText: { fontSize: 13, lineHeight: 23, fontFamily: face.regular, textAlign: 'center' },
  barOverlay: { position: 'absolute', top: -2 },
  barBadge: { minWidth: 23, minHeight: 23, borderRadius: radius.pill, backgroundColor: palette.error, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[1] },
  barBadgeText: { color: palette.onFill, fontSize: 13, lineHeight: 23, fontFamily: face.semibold },
}));
