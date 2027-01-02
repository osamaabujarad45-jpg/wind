// Draws the vehicles of the live map (public/map.html): seen from above, 36 headings on a 6 x 6 sheet, frame k turned k x 10 degrees
// clockwise from north. The light and the shadow stay where they are while the vehicle turns, so both are set per frame.
//   node scripts/art/turn.mjs      needs what scripts/art/flat.mjs needs
import { fileURLToPath } from 'node:url';
import { draw, packWebp } from './flat.mjs';
import { C, clip, fill, line, oval, poly, rect, resetIds } from './kit.mjs';

/** Two tones, the dark one on the lower right of the picture whatever way the vehicle points. */
const lit = (d, light, dark, angle, reach) => {
  const a = -angle * Math.PI / 180, x = -reach * .8, y = -reach * .6;
  return clip(d, fill(d, dark) + `<g transform="translate(${(x * Math.cos(a) - y * Math.sin(a)).toFixed(2)} ${(x * Math.sin(a) + y * Math.cos(a)).toFixed(2)})">${fill(d, light)}</g>`);
};
const mirrors = (x, y) => rect(-x - 5, y, 9, 6, 3) + rect(x - 4, y, 9, 6, 3);

// Each vehicle points north about 0,0 in a 144 px frame: `edge` is its outline, `draw` its marks.
const tops = {
  car: {
    edge: poly([[-23, -56, 13], [23, -56, 13], [27, -20, 8], [27, 40, 8], [23, 56, 11], [-23, 56, 11], [-27, 40, 8], [-27, -20, 8]]) + mirrors(28, -20),
    draw(a) {
      const body = poly([[-23, -56, 13], [23, -56, 13], [27, -20, 8], [27, 40, 8], [23, 56, 11], [-23, 56, 11], [-27, 40, 8], [-27, -20, 8]]), roof = poly([[-16, -9, 5], [16, -9, 5], [17, 27, 5], [-17, 27, 5]]);
      return fill(mirrors(28, -20), C.yellowD) + lit(body, C.yellow, C.yellowD, a, 9) + fill(rect(-20, -54, 11, 6, 3) + rect(9, -54, 11, 6, 3), C.white) + fill(rect(-20, 50, 12, 5, 2) + rect(8, 50, 12, 5, 2), C.tomato)
        + fill(poly([[-22, -26, 6], [22, -26, 6], [22, 38, 6], [-22, 38, 6]]), C.ink) + lit(roof, C.yellow, C.yellowD, a, 6) + fill(poly([[-22, -26], [-16, -9], [-17, 27], [-22, 38], [-23.5, 6]]) + poly([[22, -26], [16, -9], [17, 27], [22, 38], [23.5, 6]]), C.ink)
        + line('M-22-24L-15-8M22-24L15-8M-22 36L-16 26M22 36L16 26', C.yellow, 3, 'butt') + fill(rect(-10, 2, 20, 9, 3), C.white);
    },
  },
  van: {
    edge: rect(-28, -61, 56, 122, [16, 16, 9, 9]) + mirrors(29, -38),
    draw(a) {
      return fill(mirrors(29, -38), C.yellowD) + lit(rect(-28, -61, 56, 122, [16, 16, 9, 9]), C.yellow, C.yellowD, a, 9) + fill(rect(-23, -59, 12, 6, 3) + rect(11, -59, 12, 6, 3), C.white) + fill(rect(-25, 55, 9, 5, 2) + rect(16, 55, 9, 5, 2), C.tomato)
        + fill(poly([[-21, -46, 7], [21, -46, 7], [24, -30, 4], [-24, -30, 4]]), C.ink) + fill(rect(-26, -24, 4, 70, 2) + rect(22, -24, 4, 70, 2) + rect(-18, 50, 36, 5, 2.5), C.ink) + lit(rect(-20, -26, 40, 72, 6), C.yellow, C.yellowD, a, 7) + fill(rect(-12, -18, 24, 10, 3), C.white);
    },
  },
  truck: {
    edge: rect(-24, -64, 48, 40, [12, 12, 4, 4]) + rect(-28, -26, 56, 90, 6) + mirrors(26, -46),
    draw(a) {
      const box = rect(-28, -26, 56, 90, 6);
      return fill(mirrors(26, -46), C.yellowD) + lit(rect(-24, -64, 48, 42, [12, 12, 4, 4]), C.yellow, C.yellowD, a, 8) + fill(rect(-20, -62, 11, 6, 3) + rect(9, -62, 11, 6, 3), C.white) + fill(poly([[-18, -52, 6], [18, -52, 6], [21, -38, 4], [-21, -38, 4]]), C.ink)
        + lit(box, C.pale, C.paleD, a, 9) + fill(rect(-28, 8, 56, 20), C.cobalt) + fill(rect(-28, -26, 56, 4, 2), C.paleD);
    },
  },
  scooter: {
    edge: rect(-7, -58, 14, 30, 7) + rect(-25, -36, 50, 11, 5.5) + oval(0, 6, 25, 14) + oval(0, 2, 15) + rect(-18, 22, 36, 34, 6) + rect(-13, -30, 26, 60, 10),
    draw(a) {
      return fill(rect(-6, -58, 12, 26, 6), C.slate) + lit(rect(-10, -48, 20, 26, 9), C.yellow, C.yellowD, a, 5) + fill(rect(-25, -36, 50, 8, 4), C.slate) + fill(rect(-5, -50, 10, 6, 3), C.white) + lit(rect(-13, -30, 26, 60, 10), C.yellow, C.yellowD, a, 6)
        + line('M-19 4L-19-28M19 4L19-28', C.cobalt, 9) + lit(oval(0, 6, 25, 14), C.blue, C.cobalt, a, 6) + lit(rect(-18, 22, 36, 34, 6), C.tomato, C.tomatoD, a, 7) + fill(rect(-18, 36, 36, 6), C.cream) + lit(oval(0, 1, 14), C.white, C.paleD, a, 6) + fill(rect(-9, -12, 18, 6, 3), C.ink);
    },
  },
};

/** Small enough that a turned corner and its shadow stay inside the frame. */
const size = { car: .95, van: .9, truck: .87, scooter: .98 };

const sheet = (name, frame) => {
  resetIds();
  const { edge, draw: marks } = tops[name], cells = Array.from({ length: 36 }, (_, k) => {
    const angle = k * 10, at = `translate(${k % 6 * 144 + 72} ${Math.floor(k / 6) * 144 + 72})`, turned = (inner, x = 0, y = 0) => `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${size[name]})">${inner}</g>`;
    const outline = color => `<path d="${edge}" fill="${color}" stroke="${color}" stroke-width="7" stroke-linejoin="round"/>`;
    return `<g transform="${at}">${clip('M-72-72H72V72H-72Z', `<g filter="url(#soft)" opacity=".42">${turned(outline(C.ink), 2, 4)}</g>`)}${turned(outline(C.white) + marks(angle))}</g>`;
  }).join('');
  return draw(`<svg xmlns="http://www.w3.org/2000/svg" width="864" height="864" viewBox="0 0 864 864"><filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.5"/></filter>${cells}</svg>`, frame * 6);
};
const out = name => fileURLToPath(new URL(`../../public/art/turn-${name}.webp`, import.meta.url));
packWebp([...Object.keys(tops).map(name => [sheet(name, 144), out(name)]), [sheet('car', 96), out('car-near')]], 84);
console.log('5 heading sheets');
