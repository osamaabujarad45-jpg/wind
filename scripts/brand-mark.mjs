// The Wind mark, as data and as SVG. One source for the app icons (make_icon.mjs) and the posters (make_promo.mjs);
// <Logo /> in src/ui.tsx draws the same numbers with views, and tests/brand-mark.test.mjs keeps the two equal.
//
// Wind 6 Monochrome (29 December 2026): the mark is the Arabic letter و (waw), the first letter of ويند, written as a gust on an
// obsidian tile. Its head is a taxi-yellow ring, the place you are going, with an ink hole; its tail is an off-white gust that drops
// out of the head, turns and runs out as a road. It reads as و, as a pin at the end of a road and as a sun over a road. Geometry
// lives in a 0..100 box; the turn starts inside the head, so the line leaves the ring unbroken.

export const BRAND = { paper: '#F5F6F8', tile: '#111318' /* obsidian */, tileDeep: '#2B2F38', stone: '#FDFEFF' /* the gust: one tone off white, see src/ui.tsx LOGO_GUST */,
  head: '#FFC72C' /* taxi yellow */, ink: '#111318', white: '#FFFFFF' };

export const MARK = {
  stroke: 10.5, // the gust
  head: { cx: 63.6, cy: 43.4, r: 18 }, // the yellow ring, filled
  hole: 6.5, // radius of the obsidian hole at the head's centre
  turn: { cx: 47.6, cy: 43.4, r: 26 }, // a quarter of this circle, from 6 o'clock up to 3 o'clock, which is inside the head
  streakX: 23.6, // the gust runs left from the bottom of the turn to here (round end)
  radius: 0.29, // tile corner, of the tile width
};

/** The mark's shapes in the 0..100 box. `monochrome` paints one white silhouette with a real hole (Android themed icon). */
export function markShapes({ monochrome = false, hole = BRAND.tile, gust = BRAND.stone } = {}) {
  const { stroke: w, head, turn, streakX } = MARK;
  const y = turn.cy + turn.r;
  if (monochrome) {
    // One colour: the hole must be empty, so the gust starts 22° into the turn, where its tip is inside the head but clear of the hole.
    const a = 22 * Math.PI / 180, sx = turn.cx + turn.r * Math.cos(a), sy = turn.cy + turn.r * Math.sin(a), { cx, cy, r } = head, h = MARK.hole;
    return [
      `<path d="M ${streakX} ${y} H ${turn.cx} A ${turn.r} ${turn.r} 0 0 0 ${sx.toFixed(2)} ${sy.toFixed(2)}" fill="none" stroke="${BRAND.white}" stroke-width="${w}" stroke-linecap="round"/>`,
      `<path fill-rule="evenodd" fill="${BRAND.white}" d="M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z M ${cx - h} ${cy} a ${h} ${h} 0 1 0 ${2 * h} 0 a ${h} ${h} 0 1 0 ${-2 * h} 0 Z"/>`,
    ].join('');
  }
  return [
    `<path d="M ${streakX} ${y} H ${turn.cx} A ${turn.r} ${turn.r} 0 0 0 ${turn.cx + turn.r} ${turn.cy}" fill="none" stroke="${gust}" stroke-width="${w}" stroke-linecap="round"/>`,
    `<circle cx="${head.cx}" cy="${head.cy}" r="${head.r}" fill="${BRAND.head}"/>`,
    `<circle cx="${head.cx}" cy="${head.cy}" r="${MARK.hole}" fill="${hole}"/>`,
  ].join('');
}

/** A square SVG of the mark. tile: the obsidian rounded tile behind it. inset: margin as a share of the size. */
export function markSvg(size, { tile = true, monochrome = false, background = null, inset = 0 } = {}) {
  const pad = size * inset, box = size - 2 * pad;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`
    + (background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : '')
    + (tile ? `<rect x="${pad}" y="${pad}" width="${box}" height="${box}" rx="${box * MARK.radius}" fill="${BRAND.tile}"/>` : '')
    + `<g transform="translate(${pad} ${pad}) scale(${box / 100})">${markShapes({ monochrome, hole: tile ? BRAND.tile : (background ?? BRAND.tile) })}</g></svg>`;
}

