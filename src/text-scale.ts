// X-01: OS text scale stays on up to Android's largest step (2.0). Layouts use minHeight/wrap so they grow with it.
// Only fixed-size chrome (tab labels, badge counts, map labels) keeps a lower cap, set where it is used.
export const maxScale = 2;
// Past this scale numberOfLines would clip important text, so it is dropped and the text wraps (rows are minHeight/flexShrink).
export const wrapAbove = 1.35;
export const linesFor = (n: number | undefined, fontScale: number) => fontScale > wrapAbove ? undefined : n;
// Android 15+ fits each line to the glyphs' ink, but React Native sizes a text box by advance widths. A final ر or ز inks
// about 0.09 em past its advance, so a label sized to its word ("مشوار") pushed that letter onto a hidden second line at
// 200% text. A trailing no-break space has advance but no ink: it holds room for the tail at every size. Only Android gets
// it (inkFit), and never selectable text, so web and iOS layout and copied text stay exactly as written.
export const tailRoom = (text: string, inkFit: boolean) => inkFit && /[رزژڑ]$/.test(text) ? `${text}\u00A0` : text;

// Android 14+ grows sp sizes on a curve: big sizes grow less than small ones. React Native converts fontSize and lineHeight
// separately, so at 200% a 14/24 label became 26/36 dp, a 1.38 ratio, and the dots under a final ي fell outside the line
// ("حسابي" read "حسابى" on the A53). lineHeightFor() returns the sp line height that Android turns into the designed ratio
// of the font size it actually draws. The tables and the rules for using them are AOSP's FontScaleConverterFactory:
// Android 14 (API 34) has five tables from 1.15; Android 15 and 16 add 1.05, 1.1 and 1.2 (all three run the same code).
const curveSp = [8, 10, 12, 14, 18, 20, 24, 30, 100];
const android14: [number, number[]][] = [
  [1.15, [9.2, 11.5, 13.8, 16.4, 19.8, 21.8, 25.2, 30, 100]],
  [1.3, [10.4, 13, 15.6, 18.8, 21.6, 23.6, 26.4, 30, 100]],
  [1.5, [12, 15, 18, 22, 24, 26, 28, 30, 100]],
  [1.8, [14.4, 18, 21.6, 24.4, 27.6, 30.8, 32.8, 34.8, 100]],
  [2, [16, 20, 24, 26, 30, 34, 36, 38, 100]],
];
const android15: [number, number[]][] = [
  [1.05, [8.4, 10.5, 12.6, 14.8, 18.6, 20.6, 24.4, 30, 100]],
  [1.1, [8.8, 11, 13.2, 15.6, 19.2, 21.2, 24.8, 30, 100]],
  android14[0],
  [1.2, [9.6, 12, 14.4, 17.2, 20.4, 22.4, 25.6, 30, 100]],
  ...android14.slice(1),
];
// AOSP keys a table by (int)(scale × 100f) and reads a key back as key / 100f, both in float. React Native hands over the
// same float scale (as a double), so this repeats the float steps: 1.05f × 100f is 104.99999, so Android 15+ files its
// first table under 104, its curve starts at 1.04, and its threshold is 1.03.
const f = Math.fround;
const keyOf = (scale: number) => Math.trunc(f(f(scale) * 100));
const scaleOf = (key: number) => f(key / 100);
/**
 * The dp each curveSp size draws at, or null where Android scales sizes straight (forScale): below the first table's
 * scale less 0.02 (Android 14) or 0.01 (15+), between that threshold and the first table, and past the last one. A scale
 * with a table's key uses that table; any other interpolates between the two tables around it, from their key scales.
 */
function curveFor(scale: number, api: number): number[] | null {
  const tables = api >= 35 ? android15 : api === 34 ? android14 : null;
  if (!tables) return null;
  const s = f(scale), keys = tables.map(([t]) => keyOf(t));
  if (s < f(scaleOf(keys[0]) - f(api >= 35 ? 0.01 : 0.02))) return null;
  const key = keyOf(s), exact = keys.indexOf(key);
  if (exact >= 0) return tables[exact][1];
  const hi = keys.findIndex(k => k > key);
  if (hi <= 0) return null;
  const s0 = scaleOf(keys[hi - 1]), s1 = scaleOf(keys[hi]), d0 = tables[hi - 1][1];
  const t = Math.min(1, Math.max(0, (s - s0) / (s1 - s0)));
  return tables[hi][1].map((d, i) => d0[i] + (d - d0[i]) * t);
}
const lookup = (x: number, from: number[], to: number[]) => {
  const n = from.length - 1;
  if (x >= from[n]) return x * to[n] / from[n];
  const i = from.findIndex(v => v > x);
  const [a, b, c, d] = i === 0 ? [0, from[0], 0, to[0]] : [from[i - 1], from[i], to[i - 1], to[i]];
  return c + (d - c) * (x - a) / (b - a);
};
/** Whether Android at this API level draws this text scale on a curve (only then do line heights need adjusting). */
export const curvedScale = (scale: number, api: number) => curveFor(scale, api) !== null;
/**
 * The dp size Android draws for a font size: the curve where it applies, otherwise straight. maxFontSizeMultiplier caps a
 * font size at maxScale× (React Native leaves line heights uncapped, so past it their ratio only grows).
 */
export function spToDp(sp: number, scale: number, api: number) {
  const dp = curveFor(scale, api);
  return Math.min(dp ? lookup(sp, curveSp, dp) : sp * scale, sp * maxScale);
}
export function lineHeightFor(fontSize: number, lineHeight: number, scale: number, api: number) {
  const dp = curveFor(scale, api);
  if (!dp) return lineHeight; // straight scaling keeps the ratio by itself
  return Math.round(lookup(lookup(fontSize, curveSp, dp) * lineHeight / fontSize, dp, curveSp) * 100) / 100;
}
