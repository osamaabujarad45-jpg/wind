// Wind 4 — "The road between us" (brand 4, 3 December 2026). The tokens of the Wind 4 design system, as code.
// One app, three service lines (ride, send, shop), one journey with five states, Day and Night themes.
// Screens read the active theme through useTheme() (./theme-context); `palette` in ./ui is the Day palette, kept for code
// outside React (the logo, icons) and as the Day alias while screens move over.
// Wind 4 is limestone, ink and clay: the ground is the colour of Palestinian limestone, the action is warm ink (17:1 with its
// white label), clay is the brand (logo, destination, "you are here" moments) and ember is clay's light, used only on ink.
// The v1 key names stay (`forest` is now the ink action, `lime` the ember on it) so screens keep their meaning.
// Values are exact copies of docs/design/brand-4/tokens.json; change both together.

import type { OrderStatus, Service } from './model';

export type ThemeName = 'day' | 'night';

const brand = { forest: '#1A1612' /* ink */, lime: '#FF9C6B' /* ember, only ever on ink */, clay: '#E05A2B' } as const;

export const colors = {
  day: {
    ...brand,
    ground: '#F5EFE5', surface: '#FFFFFF', surfaceSunken: '#ECE4D6', surfaceHover: '#F8F4EC',
    inverse: '#1A1612', onInverse: '#F5EFE5',
    ink: '#1A1612', inkSecondary: '#5E554B', inkFaint: '#675E53',
    line: '#E4DBCC', hairline: '#EFE8DC', lineStrong: '#8C8174', cardEdge: 'rgba(26,22,18,0)', focus: '#2A5FBF',
    action: brand.forest, onAction: '#FFFFFF', actionAccent: brand.lime, actionPressed: '#000000',
    actionSoft: '#FBE3D6', onActionSoft: '#B0431D', accent: brand.lime, onAccent: brand.forest,
    danger: '#B3261E', dangerTint: '#F9E2DE', // error text, 3:1 apart from ink in lightness; palette.error stays for v1 screens
    route: brand.forest, routeCasing: '#FFFFFF', routeAlt: '#8C8174', markerMe: '#2A5FBF',
  },
  night: {
    ...brand,
    ground: '#12100D', surface: '#1C1814', surfaceSunken: '#27221C', surfaceHover: '#221D18',
    inverse: '#F3ECE1', onInverse: '#1A1612',
    ink: '#F3ECE1', inkSecondary: '#B9AD9D', inkFaint: '#A39684',
    line: '#352F27', hairline: '#2B261F', lineStrong: '#7E7366', cardEdge: '#2B261F', focus: '#93B6F2',
    action: '#FF9466', onAction: '#1A1612', actionAccent: brand.forest, actionPressed: '#F07A48',
    actionSoft: '#2E1B12', onActionSoft: '#F2A07D', accent: '#FF9466', onAccent: brand.forest,
    danger: '#F27C69', dangerTint: '#34160F',
    route: '#FF9466', routeCasing: '#12100D', routeAlt: '#7E7366', markerMe: '#93B6F2',
  },
} as const;
export type Colors = { [K in keyof typeof colors.day]: string };

// ---------- service lines (SRS ONE-12: an accent on the icon and badge only, never on primary actions) ----------
export type Line = 'ride' | 'send' | 'shop';
export const lineOf: Record<Service, Line> = { ride: 'ride', parcel: 'send', freight: 'send', shop: 'shop' };
export const lines: Record<ThemeName, Record<Line, { color: string; tint: string }>> = {
  day: { ride: { color: '#2A5FBF', tint: '#E1E9F8' }, send: { color: '#436B2A', tint: '#E4EDD8' }, shop: { color: '#8B3A62', tint: '#F4E3EC' } },
  night: { ride: { color: '#93B6F2', tint: '#172236' }, send: { color: '#9CCB7A', tint: '#1E2A16' }, shop: { color: '#E7A6CA', tint: '#2E1A25' } },
};

// ---------- journey states: every order status is one of five, told apart by a word and an icon, never colour alone ----------
export type JourneyState = 'wait' | 'live' | 'attention' | 'problem' | 'done';
export const journeyState: Record<OrderStatus, JourneyState> = {
  requested: 'wait', searching: 'wait',
  assigned: 'live', at_pickup: 'live', in_transit: 'live',
  on_hold: 'attention', returning: 'attention',
  cancelled: 'problem',
  completed: 'done', returned: 'done',
};
/** bg/fg: the badge. edge: an outline when the fill is the surface. mark: the state's colour on a plain surface (dots, the ETA figure). */
export interface StateLook { bg: string; fg: string; edge?: string; mark: string }
export const stateLook: Record<ThemeName, Record<JourneyState, StateLook>> = {
  day: {
    wait: { bg: '#FFFFFF', fg: '#5E554B', edge: '#8C8174', mark: '#5E554B' },
    live: { bg: brand.forest, fg: brand.lime, mark: brand.forest },
    attention: { bg: '#FAEED0', fg: '#82570A', mark: '#82570A' },
    problem: { bg: '#B3261E', fg: '#FFFFFF', mark: '#B3261E' },
    done: { bg: '#ECE4D6', fg: '#5E554B', mark: '#5E554B' },
  },
  night: {
    wait: { bg: '#1C1814', fg: '#B9AD9D', edge: '#7E7366', mark: '#B9AD9D' },
    live: { bg: '#FF9466', fg: '#1A1612', mark: '#FF9466' },
    attention: { bg: '#33280E', fg: '#F2C766', mark: '#F2C766' },
    problem: { bg: '#A3261C', fg: '#FFFFFF', mark: '#F27C69' },
    done: { bg: '#27221C', fg: '#B9AD9D', mark: '#B9AD9D' },
  },
};

// ---------- the v1 palette, in Day and Night ----------
// Screens name colours by these v1 keys (`palette.olive`); useTheme() hands them the active theme's values. Night keeps every
// key's job: `forest` is the action (lime at night, like `colors.night.action`), `lime` is what sits on it, the accents
// (olive, blue, warn, error, shop, clayInk) turn light so they read as text on the dark surfaces, and `onFill`, the text on
// those accents used as fills, turns dark. Every text pair here is checked for WCAG AA in tests/design-theme.test.mjs.
export const palettes = {
  day: {
    paper: '#F5EFE5', // limestone
    card: '#FFFFFF',
    ink: '#1A1612',
    secondary: '#5E554B',
    faint: '#675E53', // the lightest warm grey allowed for text: 4.5:1 on muted, 5.1:1 on paper, 5.8:1 on white
    olive: '#436B2A',
    olivePale: '#E4EDD8',
    forest: '#1A1612', // Wind 4 ink: primary button, search pill, selected chip (the key keeps its v1 name)
    lime: '#FF9C6B', // Wind 4 ember: only ever on ink (8.8:1)
    clay: '#E05A2B', // the brand: logo, destination, markers; 3.2:1 on paper, so never body text
    clayInk: '#B0431D',
    clayPale: '#FBE3D6',
    blue: '#2A5FBF', // ride line and the safety moments (Uber keeps its blue for the same job)
    bluePale: '#E1E9F8',
    shop: '#8B3A62', // Shop line accent: icon and badge only, never a state or an action
    shopPale: '#F4E3EC',
    line: '#E4DBCC', // dividers only: too faint to mark a control's edge
    field: '#8C8174', // control edges (inputs, outline buttons, chips, unselected choices): 3:1 or more on paper, white and muted
    hair: '#EFE8DC',
    mapWash: '#EDE5D6', // map placeholder and failure ground, before tiles draw
    dash: '#C9BFAF', // non-text marks: disabled button edge (the sheet grip uses field)
    muted: '#ECE4D6',
    error: '#B3261E',
    onFill: '#FFFFFF', // text and icons on ink, olive, blue, error and clayInk fills
    errorPale: '#F9E2DE',
    warn: '#82570A', // waiting/pending text: ochre, apart from brand clay and from error red
    warnPale: '#FAEED0',
    shade: '#1A161266', // modal scrim over full-screen sheets
  },
  night: {
    paper: colors.night.ground,
    card: colors.night.surface,
    ink: colors.night.ink,
    secondary: colors.night.inkSecondary,
    faint: colors.night.inkFaint,
    olive: lines.night.send.color,
    olivePale: lines.night.send.tint,
    forest: colors.night.action, // ember: the Night action colour
    lime: colors.night.actionAccent, // ink, on the ember action
    clay: brand.clay,
    clayInk: '#F2A07D',
    clayPale: '#2E1B12',
    blue: lines.night.ride.color,
    bluePale: lines.night.ride.tint,
    shop: lines.night.shop.color,
    shopPale: lines.night.shop.tint,
    line: colors.night.line,
    field: colors.night.lineStrong,
    hair: colors.night.hairline,
    mapWash: '#1A1713',
    dash: '#4A4239',
    muted: colors.night.surfaceSunken,
    error: '#F27C69',
    onFill: colors.night.onAction,
    errorPale: colors.night.dangerTint,
    warn: stateLook.night.attention.mark,
    warnPale: stateLook.night.attention.bg,
    shade: '#000000A6',
  },
} as const;
export type Palette = { [K in keyof typeof palettes.day]: string };

// Cards lift with a soft shadow by day; a shadow is invisible on the Night ground, so there a 1 px edge (a spread shadow, which
// takes no layout room) carries the card instead.
// `float` lifts what floats over the map (44 px controls, coach pills): a tighter contact shadow under a wide soft one by day,
// and at night the same 1 px edge as a card plus a deep shadow that still reads on the dark map.
export const shadows = {
  day: { card: '0px 1px 2px rgba(26,22,18,0.06), 0px 4px 14px rgba(26,22,18,0.07)', sheet: '0px -2px 16px rgba(26,22,18,0.16)',
    float: '0px 1px 3px rgba(26,22,18,0.12), 0px 8px 24px rgba(26,22,18,0.14)' },
  night: { card: `0px 0px 0px 1px ${colors.night.cardEdge}`, sheet: `0px -1px 0px 0px ${colors.night.line}, 0px -2px 16px rgba(0,0,0,0.5)`,
    float: `0px 0px 0px 1px ${colors.night.line}, 0px 8px 24px rgba(0,0,0,0.55)` },
} as const;

// An open map sheet sits a layer above the map: a 1 px rim catches the light on its top edge, and the map behind it dims a
// little (design system 3, COMPONENTS §4: tapping the dim collapses the sheet). The dim is the same ink wash in both themes.
export const sheetDepth = {
  dim: 'rgba(26,22,18,0.18)',
  rim: { day: 'rgba(255,255,255,0.72)', night: colors.night.line },
} as const;

// ---------- scales ----------
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 12: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 } as const;
export const sizes = { touchMin: 44, control: 48, controlLg: 56, controlSm: 40, row: 56, rowTall: 64, tabbar: 64, sheetPeek: 176, pinPanel: 196, adminRail: 248, contentMax: 640 } as const;

/** The type roles `Txt variant=…` draws (src/ui.tsx `useTextVariants`; tests/design-tokens.test.mjs keeps the two equal).
 *  Line height is at least 1.7x the size (Readex draws the dots under a final ي half an em below the baseline). */
export const type = {
  display: { size: 28, line: 48, face: 'semibold' }, h1: { size: 22, line: 38, face: 'semibold' }, h2: { size: 18, line: 31, face: 'semibold' },
  title: { size: 16, line: 28, face: 'semibold' }, body: { size: 15, line: 26, face: 'regular' }, label: { size: 14, line: 24, face: 'medium' },
  caption: { size: 13, line: 23, face: 'regular' }, micro: { size: 12, line: 22, face: 'medium' },
} as const;

/** Map sheet detents and chrome as src/map-sheet.tsx draws them today (tests/design-tokens.test.mjs keeps them equal).
 *  `full` is a share of the window height. The map-contract slice (docs/design/system-2026-12/MAP.md §4) moves these
 *  to peekMax .45, full .92, radius 24, grip 36 and a 26/240 spring; change code and token together. */
export const sheet = { full: 0.86, radius: 20, grip: { width: 40, height: 4, area: 48 }, side: 340 } as const;

/** Motion: a change of state is explained, never performed. Durations in ms; every use respects reduced motion. */
export const motion = {
  press: { scale: 0.97, ms: 120 }, tilt: { deg: 10, ms: 140 }, choice: 160, appear: { ms: 240, stagger: 40, max: 8 },
  sheetSpring: { damping: 26, stiffness: 240, mass: 0.9 },
  padding: 240, pinLift: { px: 14, ms: 160 }, cameraFit: 600, livePulse: 900, searchRings: 2400,
  ease: [0.23, 1, 0.32, 1] as const,
} as const;

/** Paint order over the map. Anything floating is pointerEvents="box-none" outside its own hit area. */
export const layers = { map: 0, mapOverlay: 1, pin: 2, controls: 3, topBar: 4, sheet: 5, dock: 6, modal: 7, toast: 8 } as const;

/** Colours public/map.html paints itself (its inline script is CSP-hashed, so it keeps literals): the land before tiles and the
 *  "you are here" dot, a conventional location blue kept apart from the brand blue. tests/map-ground-parity.test.mjs holds the
 *  page, src/map-page.tsx and src/map-page.native.tsx to these values. */
export const mapColors = { land: { day: '#F1EADD', night: '#15120E' }, user: '#2F6FED' } as const;

// ---------- Night for captains: after sunset, before sunrise (design system v2) ----------
// The standard sunrise equation; Ramallah by default. Accurate to a few minutes, which is all a map colour needs.
const J2000 = 2451545, DAY_MS = 86_400_000, UNIX_JD = 2440587.5;
/** Sunrise and sunset for the solar day whose noon is nearest `ms` (not always the local calendar day near midnight;
 *  afterDark() is right either way, since both sides of midnight are night). */
export function sunTimes(ms: number, latitude = 31.9, longitude = 35.2): { sunrise: number; sunset: number } {
  const rad = Math.PI / 180;
  const n = Math.round(ms / DAY_MS + UNIX_JD - J2000 - 0.0009 + longitude / 360); // the solar day containing ms (east longitude positive)
  const jStar = n + 0.0009 - longitude / 360;
  const M = (357.5291 + 0.98560028 * jStar) % 360;
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const lambda = (M + C + 180 + 102.9372) % 360;
  const transit = J2000 + jStar + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * lambda * rad);
  const sinDecl = Math.sin(lambda * rad) * Math.sin(23.4397 * rad), cosDecl = Math.cos(Math.asin(sinDecl));
  const cosHour = (Math.sin(-0.833 * rad) - Math.sin(latitude * rad) * sinDecl) / (Math.cos(latitude * rad) * cosDecl);
  const half = Math.acos(Math.max(-1, Math.min(1, cosHour))) / rad / 360;
  const toMs = (jd: number) => Math.round((jd - UNIX_JD) * DAY_MS);
  return { sunrise: toMs(transit - half), sunset: toMs(transit + half) };
}
export const afterDark = (ms: number, latitude?: number, longitude?: number) => {
  const { sunrise, sunset } = sunTimes(ms, latitude, longitude);
  return ms < sunrise || ms > sunset;
};

// ---------- which theme: Day by default, a saved choice per device, Night after sunset for captains on Automatic ----------
export type ThemeChoice = 'auto' | 'day' | 'night';
export const themeChoices: readonly ThemeChoice[] = ['auto', 'day', 'night'];
/** The theme a choice resolves to: Automatic is Night only for a captain after sunset. */
export const resolveTheme = (choice: ThemeChoice, captain: boolean, dark: boolean): ThemeName =>
  choice === 'auto' ? (captain && dark ? 'night' : 'day') : choice;

/** Readex Pro, one file per weight, for Arabic and Latin. Text picks a weight by naming a file; no style sets a numeric font weight:
 *  Android would fake-bold the file, and any Text without a family falls back to the system font (a book Naskh in Arabic). */
export const face = { regular: 'ReadexPro-Regular', medium: 'ReadexPro-Medium', semibold: 'ReadexPro-SemiBold', bold: 'ReadexPro-Bold' } as const;
