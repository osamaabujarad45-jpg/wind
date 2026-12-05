// X-01: OS text scale stays on up to Android's largest step (2.0). Layouts use minHeight/wrap so they grow with it.
// Only fixed-size chrome (tab labels, badge counts, map labels) keeps a lower cap, set where it is used.
export const maxScale = 2;
// Past this scale numberOfLines would clip important text, so it is dropped and the text wraps (rows are minHeight/flexShrink).
export const wrapAbove = 1.35;
export const linesFor = (n: number | undefined, fontScale: number) => fontScale > wrapAbove ? undefined : n;
// Android 15+ fits each line to the glyphs' ink, but React Native sizes a text box by advance widths. A final ر or ز inks
// about 0.09 em past its advance, so a label sized to its word ("مشوار") pushed that letter onto a hidden second line at
// 200% text. A trailing no-break space has advance but no ink: it holds room for the tail at every size.
export const tailRoom = (text: string) => /[رزژڑ]$/.test(text) ? `${text} ` : text;

// Android 14+ grows sp sizes on a curve (AOSP FontScaleConverterFactory): big sizes grow less than small ones. React Native
// converts fontSize and lineHeight separately, so at 200% a 14/24 label became 26/36 dp, a 1.38 ratio, and the dots under a
// final ي fell outside the line ("حسابي" read "حسابى" on the A53). lineHeightFor() returns the sp line height that Android
// turns into the designed ratio of the font size it actually draws. The tables are AOSP's; between them it interpolates.
const curveSp = [8, 10, 12, 14, 18, 20, 24, 30, 100];
const curves: [number, number[]][] = [
  [1, curveSp],
  [1.15, [9.2, 11.5, 13.8, 16.4, 19.8, 21.8, 25.2, 30, 100]],
  [1.3, [10.4, 13, 15.6, 18.8, 21.6, 23.6, 26.4, 30, 100]],
  [1.5, [12, 15, 18, 22, 24, 26, 28, 30, 100]],
  [1.8, [14.4, 18, 21.6, 24.4, 27.6, 30.8, 32.8, 34.8, 100]],
  [2, [16, 20, 24, 26, 30, 34, 36, 38, 100]],
];
const curveFor = (scale: number) => {
  const hi = curves.findIndex(([s]) => s >= scale);
  const [s1, d1] = curves[hi], [s0, d0] = curves[Math.max(hi - 1, 0)];
  const t = s1 === s0 ? 1 : (scale - s0) / (s1 - s0);
  return d1.map((d, i) => d0[i] + (d - d0[i]) * t);
};
const lookup = (x: number, from: number[], to: number[]) => {
  const n = from.length - 1;
  if (x >= from[n]) return x * to[n] / from[n];
  const i = from.findIndex(v => v > x);
  const [a, b, c, d] = i === 0 ? [0, from[0], 0, to[0]] : [from[i - 1], from[i], to[i - 1], to[i]];
  return c + (d - c) * (x - a) / (b - a);
};
/** Android 14+ draws these scales on the curve; past maxScale React Native caps every size to a straight maxScale×. */
export const curvedScale = (scale: number) => scale >= 1.13 && scale <= maxScale;
/** The dp size Android 14+ draws for an sp size at this text scale. */
export const spToDp = (sp: number, scale: number) => curvedScale(scale) ? lookup(sp, curveSp, curveFor(scale)) : sp * Math.min(scale, maxScale);
export function lineHeightFor(fontSize: number, lineHeight: number, scale: number) {
  if (!curvedScale(scale)) return lineHeight;
  const dp = curveFor(scale);
  return Math.round(lookup(lookup(fontSize, curveSp, dp) * lineHeight / fontSize, dp, curveSp) * 100) / 100;
}
