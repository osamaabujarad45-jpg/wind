// Design system v2: Day and Night for the whole app. Day by default; captains go Night after sunset (afterDark), and a Day,
// Night or Automatic choice is saved on this device (Account, every role; Automatic is Night only for captains).
// The swap is instant, with no animated transition, so reduced motion has nothing to stop and the new theme reads at once.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Appearance, AppState, Platform, useWindowDimensions, type TextStyle, type ViewStyle } from 'react-native';
import { curvedScale, lineHeightFor } from './text-scale';
import { storage } from './storage';
import { useSession } from './session';
import { afterDark, colors, journeyState, resolveTheme, themeChoices, type ThemeChoice, lines, palettes, shadows, stateLook, type Colors, type JourneyState, type Palette, type StateLook, type ThemeName } from './theme';
import type { OrderStatus } from './model';

export { themeChoices, type ThemeChoice } from './theme';
const THEME_KEY = 'theme', THEME_READ_MS = 1500;

/** Everything a screen colours itself with, for one theme. */
export interface ThemeKit {
  name: ThemeName;
  palette: Palette;
  colors: Colors;
  lines: (typeof lines)[ThemeName];
  /** The look of each journey state; statusTone maps every order status onto it. */
  stateLook: Record<JourneyState, StateLook>;
  statusTone: Record<OrderStatus, StateLook>;
  /** Badge pairs that are not journey states (roles, promos, shop open). */
  tones: ReturnType<typeof tonesFor>;
  shadow: ViewStyle;
  heroShadow: ViewStyle;
  sheetShadow: ViewStyle;
  /** What floats over the map or a scene: map controls, coach pills (design system 3, `shadow-float`). */
  floatShadow: ViewStyle;
}
export interface Theme extends ThemeKit {
  choice: ThemeChoice;
  setChoice: (choice: ThemeChoice) => void;
  /** The saved choice has been read: the launch intro stays up until then, so a saved Night never opens on a Day frame. */
  ready: boolean;
}

const tonesFor = (p: Palette) => ({
  olive: { bg: p.olivePale, fg: p.olive },
  blue: { bg: p.bluePale, fg: p.blue }, muted: { bg: p.muted, fg: p.secondary },
  error: { bg: p.errorPale, fg: p.error }, warn: { bg: p.warnPale, fg: p.warn },
  shop: { bg: p.shopPale, fg: p.shop },
});

const kit = (name: ThemeName): ThemeKit => ({
  name, palette: palettes[name], colors: colors[name], lines: lines[name], stateLook: stateLook[name],
  statusTone: Object.fromEntries((Object.entries(journeyState) as [OrderStatus, JourneyState][])
    .map(([status, state]) => [status, stateLook[name][state]])) as Record<OrderStatus, StateLook>,
  tones: tonesFor(palettes[name]),
  shadow: { boxShadow: shadows[name].card }, heroShadow: { boxShadow: shadows[name].hero }, sheetShadow: { boxShadow: shadows[name].sheet }, floatShadow: { boxShadow: shadows[name].float },
});
export const themeKits: Record<ThemeName, ThemeKit> = { day: kit('day'), night: kit('night') };

const ThemeContext = createContext<Theme>({ ...themeKits.day, choice: 'auto', setChoice: () => {}, ready: true });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { me } = useSession();
  const captain = me?.user.role === 'driver';
  const [choice, setChoiceState] = useState<ThemeChoice>('auto');
  const [ready, setReady] = useState(false);
  const chosen = useRef(false); // a choice made on this launch wins over a saved one that arrives late
  useEffect(() => {
    let live = true;
    // Storage that never answers must not hold the launch intro: after a moment the app opens on the default.
    const timeout = setTimeout(() => { if (live) setReady(true); }, THEME_READ_MS);
    storage.get(THEME_KEY).then(saved => { if (live && !chosen.current && themeChoices.includes(saved as ThemeChoice)) setChoiceState(saved as ThemeChoice); })
      .catch(() => {}).finally(() => { if (live) { clearTimeout(timeout); setReady(true); } });
    return () => { live = false; clearTimeout(timeout); };
  }, []);
  // Whether the sun is down, kept current all the time (a minute timer, and the return to the app, since timers sleep in the
  // background): turning Automatic on or a captain signing in then uses the time now, not the time of launch. An unchanged
  // value is no re-render.
  const [dark, setDark] = useState(() => afterDark(Date.now()));
  useEffect(() => {
    const check = () => setDark(afterDark(Date.now()));
    const timer = setInterval(check, 60_000);
    const sub = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, []);
  const setChoice = useCallback((next: ThemeChoice) => {
    chosen.current = true;
    setChoiceState(next);
    void storage.set(THEME_KEY, next).catch(() => {});
  }, []);
  const name = resolveTheme(choice, captain, dark);
  // Keep Android's native controls in the same appearance as the resolved Wind theme.
  useEffect(() => {
    if (Platform.OS === 'android' && ready) {
      const night = name === 'night';
      Appearance.setColorScheme(night ? 'dark' : 'light');
      // The native activity plugin is authoritative for the navigation bar. Expo
      // navigation-bar's style names describe content color, so calling it here
      // would reverse Wind's Night/Day mapping after the native sync.
    }
  }, [name, ready]);
  const value = useMemo<Theme>(() => ({ ...themeKits[name], choice, setChoice, ready }), [name, choice, setChoice, ready]);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const bg = value.palette.paper;
    document.documentElement.style.backgroundColor = bg;
    if (document.body) document.body.style.backgroundColor = bg;
    const metas = document.querySelectorAll('meta[name="theme-color"]');
    if (metas.length > 0) {
      metas.forEach(meta => meta.setAttribute('content', bg));
    } else {
      const meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      meta.setAttribute('content', bg);
      document.head?.appendChild(meta);
    }
  }, [value.palette.paper]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
export const usePalette = () => useContext(ThemeContext).palette;

// Android 14 (API 34) and later draw sp sizes on a curve; each text style keeps its designed line ratio (text-scale.ts).
// The curve differs by release, so the API level picks it; elsewhere sizes scale straight (0: no curve).
const textApi = Platform.OS === 'android' ? Number(Platform.Version) : 0;
function keepLineRatios<T>(sheet: T, scale: number): T {
  if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) return sheet;
  return Object.fromEntries(Object.entries(sheet).map(([key, style]: [string, TextStyle]) =>
    [key, typeof style?.fontSize === 'number' && typeof style.lineHeight === 'number'
      ? { ...style, lineHeight: lineHeightFor(style.fontSize, style.lineHeight, scale, textApi) } : style])) as T;
}

/**
 * A module-level style sheet per theme: `const useStyles = themedStyles(palette => StyleSheet.create({...}))`, then
 * `const styles = useStyles()` in the component. Each theme's sheet is built once per text scale, the first time it is used.
 */
export function themedStyles<T>(make: (palette: Palette, theme: ThemeKit) => T): () => T {
  const cache: Record<string, T> = {};
  return function useThemedStyles() {
    const theme = useContext(ThemeContext);
    const { fontScale } = useWindowDimensions();
    const scale = curvedScale(fontScale, textApi) ? fontScale : 1;
    return cache[`${theme.name} ${scale}`] ??= scale === 1 ? make(theme.palette, themeKits[theme.name]) : keepLineRatios(make(theme.palette, themeKits[theme.name]), scale);
  };
}
