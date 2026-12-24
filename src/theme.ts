// Wind 5, "the sign" (23 December 2026). The tokens of the design system, as code.
// One app, three service lines (ride, send, shop), one journey with five states, Day and Night themes.
// Screens read the active theme through useTheme() (./theme-context); `palette` in ./ui is the Day palette, kept for code
// outside React (the logo, icons).
// The colours come from the road here: the deep cobalt of Hebron glass is the action and the route, the yellow of the shared
// taxis is the vehicle and whatever is moving now, on a cool white ground with blue-black ink. Yellow is only ever a fill under
// ink, or a mark on cobalt; it is never text on white.
// The v1 key names stay (`forest` is the cobalt action, `lime` the yellow on it, `clay` the yellow of the mark and the vehicle)
// so screens keep their meaning.

import type { OrderStatus, Service } from './model';

export type ThemeName = 'day' | 'night';

export const brand = { forest: '#143FC4' /* cobalt */, lime: '#FFC72C' /* taxi yellow on cobalt */, clay: '#FFC72C' } as const;
export const brandInk = '#0D1730'; // what is written or drawn on taxi yellow, by day and by night

export const colors = {
  day: {
    ...brand,
    ground: '#F3F5FA', surface: '#FFFFFF', surfaceSunken: '#E6EAF3', surfaceHover: '#F8F9FC',
    inverse: '#0D1730', onInverse: '#FFFFFF',
    ink: '#0D1730', inkSecondary: '#46526C', inkFaint: '#56617B',
    line: '#D5DBE8', hairline: '#E6EAF3', lineStrong: '#737E96', cardEdge: 'rgba(13,23,48,0)', focus: '#0A5F9E',
    action: brand.forest, onAction: '#FFFFFF', actionAccent: brand.lime, actionPressed: '#0D2E96',
    actionSoft: '#E1E8FC', onActionSoft: '#143FC4', accent: brand.lime, onAccent: '#0D1730',
    danger: '#BE1E2D', dangerTint: '#FCE4E5',
    route: brand.forest, routeCasing: '#FFFFFF', routeAlt: '#737E96', markerMe: '#0A5F9E',
    sign: '#143FC4', signDeep: '#0D2E96', onSign: '#FFFFFF', onSignSoft: '#D5DFFB', // the sign panel: the one fact of a journey, white on cobalt
  },
  night: {
    ...brand,
    ground: '#0A1022', surface: '#141C33', surfaceSunken: '#1F2944', surfaceHover: '#1A233D',
    inverse: '#EEF2FC', onInverse: '#0A1022',
    ink: '#EEF2FC', inkSecondary: '#AEB9D2', inkFaint: '#97A3BF',
    line: '#2B3654', hairline: '#232D49', lineStrong: '#75829F', cardEdge: '#232D49', focus: '#7CC4F5',
    action: '#8FB0FF', onAction: '#0A1022', actionAccent: '#0A1022', actionPressed: '#6F97F7',
    actionSoft: '#1C2C5C', onActionSoft: '#B7CBFF', accent: brand.lime, onAccent: '#0A1022',
    danger: '#FF8E8E', dangerTint: '#401A20',
    route: '#8FB0FF', routeCasing: '#0A1022', routeAlt: '#75829F', markerMe: '#7CC4F5',
    sign: '#1B3694', signDeep: '#132A78', onSign: '#FFFFFF', onSignSoft: '#CBD8FF',
  },
} as const;
export type Colors = { [K in keyof typeof colors.day]: string };

// ---------- service lines (SRS ONE-12: an accent on the icon and badge only, never on primary actions) ----------
export type Line = 'ride' | 'send' | 'shop';
export const lineOf: Record<Service, Line> = { ride: 'ride', parcel: 'send', freight: 'send', shop: 'shop' };
export const lines: Record<ThemeName, Record<Line, { color: string; tint: string }>> = {
  day: { ride: { color: '#0A5F9E', tint: '#DDEEFA' }, send: { color: '#17703F', tint: '#DDF2E5' }, shop: { color: '#94286A', tint: '#FAE4F0' } },
  night: { ride: { color: '#7CC4F5', tint: '#0E2C44' }, send: { color: '#7FD6A2', tint: '#10301F' }, shop: { color: '#F0A3CF', tint: '#3A1530' } },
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
    wait: { bg: '#FFFFFF', fg: '#46526C', edge: '#737E96', mark: '#46526C' },
    live: { bg: brand.lime, fg: '#0D1730', mark: brand.forest },
    attention: { bg: '#FFE8CC', fg: '#8A4600', mark: '#8A4600' },
    problem: { bg: '#BE1E2D', fg: '#FFFFFF', mark: '#BE1E2D' },
    done: { bg: '#E6EAF3', fg: '#46526C', mark: '#46526C' },
  },
  night: {
    wait: { bg: '#141C33', fg: '#AEB9D2', edge: '#75829F', mark: '#AEB9D2' },
    live: { bg: brand.lime, fg: '#0A1022', mark: brand.lime },
    attention: { bg: '#3B2608', fg: '#FFB866', mark: '#FFB866' },
    problem: { bg: '#A81C2A', fg: '#FFFFFF', mark: '#FF8E8E' },
    done: { bg: '#1F2944', fg: '#AEB9D2', mark: '#AEB9D2' },
  },
};

// ---------- the v1 palette, in Day and Night ----------
// Screens name colours by these v1 keys (`palette.olive`); useTheme() hands them the active theme's values. Night keeps every
// key's job: `forest` is the action (lime at night, like `colors.night.action`), `lime` is what sits on it, the accents
// (olive, blue, warn, error, shop, clayInk) turn light so they read as text on the dark surfaces, and `onFill`, the text on
// those accents used as fills, turns dark. Every text pair here is checked for WCAG AA in tests/design-theme.test.mjs.
export const palettes = {
  day: {
    paper: '#F3F5FA', // cool white ground
    card: '#FFFFFF',
    ink: '#0D1730',
    secondary: '#46526C',
    faint: '#56617B', // the lightest grey allowed for text: 5.1:1 on muted, 5.7:1 on paper
    olive: '#17703F', // success, money earned, the send line
    olivePale: '#DDF2E5',
    forest: '#143FC4', // cobalt: primary button, selected choice, route (the key keeps its v1 name)
    lime: '#FFC72C', // taxi yellow: only ever on cobalt (5.3:1) or under ink
    clay: '#FFC72C', // the mark's head and the vehicle; never text
    clayInk: '#8A4600',
    clayPale: '#FFF1CF',
    blue: '#0A5F9E', // ride line and the safety moments
    bluePale: '#DDEEFA',
    shop: '#94286A', // Shop line accent: icon and badge only, never a state or an action
    shopPale: '#FAE4F0',
    line: '#D5DBE8', // dividers only: too faint to mark a control's edge
    field: '#737E96', // control edges (inputs, outline buttons, unselected choices): 3:1 or more on paper, white and muted
    hair: '#E6EAF3',
    mapWash: '#E3E8F1', // map placeholder and failure ground, before tiles draw
    dash: '#B6BFD1', // non-text marks: disabled button edge
    muted: '#E6EAF3',
    error: '#BE1E2D',
    onFill: '#FFFFFF', // text and icons on cobalt, olive, blue, error and clayInk fills
    errorPale: '#FCE4E5',
    warn: '#8A4600', // waiting on a person: burnt orange, apart from the yellow of the vehicle and from error red
    warnPale: '#FFE8CC',
    shade: '#0D173080', // modal scrim over full-screen sheets
  },
  night: {
    paper: colors.night.ground,
    card: colors.night.surface,
    ink: colors.night.ink,
    secondary: colors.night.inkSecondary,
    faint: colors.night.inkFaint,
    olive: lines.night.send.color,
    olivePale: lines.night.send.tint,
    forest: colors.night.action, // light cobalt: the Night action colour
    lime: colors.night.actionAccent, // ink, on the light action
    clay: brand.clay,
    clayInk: '#FFB866',
    clayPale: '#3A2E08',
    blue: lines.night.ride.color,
    bluePale: lines.night.ride.tint,
    shop: lines.night.shop.color,
    shopPale: lines.night.shop.tint,
    line: colors.night.line,
    field: colors.night.lineStrong,
    hair: colors.night.hairline,
    mapWash: '#111930',
    dash: '#3D4967',
    muted: colors.night.surfaceSunken,
    error: '#FF8E8E',
    onFill: colors.night.onAction,
    errorPale: colors.night.dangerTint,
    warn: stateLook.night.attention.mark,
    warnPale: stateLook.night.attention.bg,
    shade: '#000000B3',
  },
} as const;
export type Palette = { [K in keyof typeof palettes.day]: string };

// Cards lift with a soft shadow by day; a shadow is invisible on the Night ground, so there a 1 px edge (a spread shadow, which
// takes no layout room) carries the card instead.
// `float` lifts what floats over the map (44 px controls, coach pills): a tighter contact shadow under a wide soft one by day,
// and at night the same 1 px edge as a card plus a deep shadow that still reads on the dark map.
export const shadows = {
  day: { card: '0px 1px 2px rgba(13,23,48,0.06)', sheet: '0px -1px 0px rgba(13,23,48,0.06), 0px -6px 24px rgba(13,23,48,0.14)',
    float: '0px 0px 0px 1px rgba(13,23,48,0.08), 0px 3px 10px rgba(13,23,48,0.16)' },
  night: { card: `0px 0px 0px 1px ${colors.night.cardEdge}`, sheet: `0px -1px 0px 0px ${colors.night.line}, 0px -2px 16px rgba(0,0,0,0.5)`,
    float: `0px 0px 0px 1px ${colors.night.line}, 0px 8px 24px rgba(0,0,0,0.55)` },
} as const;

// An open map sheet sits a layer above the map: a 1 px rim catches the light on its top edge, and the map behind it dims a
// little (design system 3, COMPONENTS §4: tapping the dim collapses the sheet). The dim is the same blue-black wash in both themes.
export const sheetDepth = {
  dim: 'rgba(13,23,48,0.24)',
  rim: { day: 'rgba(255,255,255,0.9)', night: colors.night.line },
} as const;

// ---------- scales ----------
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 12: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 } as const;
export const sizes = { touchMin: 48, control: 48, controlLg: 56, controlSm: 40, row: 56, rowTall: 64, tabbar: 64, sheetPeek: 176, pinPanel: 196, adminRail: 248, contentMax: 640 } as const;

/** The type roles `Txt variant=…` draws (src/ui.tsx `useTextVariants`; tests/design-tokens.test.mjs keeps the two equal).
 *  Line height is at least 1.7x the size (the dots under a final ي sit half an em below the baseline). */
export const type = {
  display: { size: 30, line: 52, face: 'bold' }, h1: { size: 24, line: 41, face: 'bold' }, h2: { size: 19, line: 33, face: 'bold' },
  title: { size: 17, line: 29, face: 'semibold' }, body: { size: 16, line: 28, face: 'regular' }, label: { size: 15, line: 26, face: 'semibold' },
  caption: { size: 14, line: 24, face: 'regular' }, micro: { size: 13, line: 23, face: 'medium' },
} as const;

/** Map sheet detents and chrome as src/map-sheet.tsx draws them (tests/design-tokens.test.mjs keeps them equal).
 *  `full` and `peekMax` are shares of the available window height (MAP.md §1 / COMPONENTS.md §4). */
export const sheet = { full: 0.92, peekMax: 0.45, radius: 24, grip: { width: 40, height: 5, area: 28, touch: 48 /* the button's own height: it reaches down behind the first line of the header */ }, side: 340 } as const;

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
export const mapColors = { land: { day: '#E6EAF1', night: '#0E1529' }, user: '#0A84E0' } as const;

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

/** IBM Plex Sans Arabic, one file per weight, for Arabic, Latin, digits, the arrows and ₪. Text picks a weight by naming a file; no style sets a numeric font weight:
 *  Android would fake-bold the file, and any Text without a family falls back to the system font (a book Naskh in Arabic). */
export const face = { regular: 'IBMPlexSansArabic-Regular', medium: 'IBMPlexSansArabic-Medium', semibold: 'IBMPlexSansArabic-SemiBold', bold: 'IBMPlexSansArabic-Bold' } as const;
