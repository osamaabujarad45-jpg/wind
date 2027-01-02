import { C, clip, duo, fill, line, move, oval, poly, rect, vol } from './kit.mjs';

const wheel = (x, y, r) => fill(oval(x, y, r), C.slate) + clip(oval(x, y, r), fill(`M${x - 60} ${y + r * .3}H${x + 60}V${y + 60}H${x - 60}Z`, C.slateD)) + fill(oval(x, y, r * .54), C.pale) + clip(oval(x, y, r * .54), fill(`M${x} ${y - 40}H${x + 60}V${y + 40}H${x - r * .3}Z`, C.paleD)) + fill(oval(x, y, r * .17), C.slate);
/** The body with its wheel arches cut in, and the crease below which the sides turn away from the light. */
const body = (d, crease, arches, y, r, over = '') => fill(d, C.yellow) + clip(d, fill(`M-20 ${crease}H300V300H-20Z`, C.yellowD) + over + arches.map(x => fill(oval(x, y, r), C.ink)).join(''));

/** Side views facing right, yellow like the shared taxis. */
export const vehicles = {
  car: () => {
    const d = 'M8 100V72Q8 56 24 53L48 49L74 22Q82 14 94 14H142Q154 14 162 21L192 49L224 55Q246 60 248 80V100Q248 108 240 108H16Q8 108 8 100Z';
    return duo(rect(98, -4, 42, 22, [7, 7, 0, 0]), C.paleM, C.paleD, 'M122-6H144V20H122Z')
      + body(d, 82, [62, 192], 106, 29, fill('M240 62H260V76H232Q230 62 240 62Z', C.white) + fill('M0 62H20Q22 74 14 76H0Z', C.tomato) + fill(rect(118, 58, 3.500, 50), C.yellowD))
      + fill(poly([[82, 28, 4], [114, 28, 3], [114, 51, 3], [62, 51, 4]]), C.ink) + fill(poly([[125, 28, 3], [147, 28, 4], [174, 51, 4], [125, 51, 3]]), C.ink) + fill(rect(98, 63, 15, 5, 2.500), C.yellowD) + fill(rect(156, 63, 15, 5, 2.500), C.yellowD)
      + wheel(62, 106, 23) + wheel(192, 106, 23);
  },
  van: () => { // the shared taxi between towns
    const d = 'M8 128V30Q8 12 28 12H168Q182 12 190 22L216 62L236 70Q248 76 248 92V128Q248 136 240 136H16Q8 136 8 128Z';
    return duo(rect(118, -6, 42, 22, [7, 7, 0, 0]), C.paleM, C.paleD, 'M142-8H164V20H142Z')
      + body(d, 104, [62, 194], 134, 30, fill('M236 80H260V96H230Q228 80 236 80Z', C.white) + fill('M0 76H16V100H0Z', C.tomato) + fill(rect(98, 20, 3.500, 116), C.yellowD) + fill(rect(152, 20, 3.500, 116), C.yellowD))
      + fill(rect(22, 28, 32, 36, 5), C.ink) + fill(rect(60, 28, 33, 36, 5), C.ink) + fill(rect(107, 28, 39, 36, 5), C.ink) + fill(poly([[161, 28, 5], [176, 28, 6], [200, 64, 6], [161, 64, 5]]), C.ink) + fill(rect(108, 78, 16, 5, 2.500), C.yellowD) + fill(rect(161, 78, 16, 5, 2.500), C.yellowD)
      + wheel(62, 134, 24) + wheel(194, 134, 24);
  },
  truck: () => {
    const cab = 'M166 128V40Q166 30 176 30H210Q220 30 224 40L236 74Q248 78 248 92V128Q248 136 240 136H166Z';
    return fill(rect(10, 116, 176, 18), C.slateD) + duo(rect(4, 4, 156, 116, 8), C.paleM, C.paleD, 'M4 88H170V130H4Z') + [44, 82, 120].map(x => fill(rect(x - 2, 14, 4, 96), C.paleD)).join('') + fill(rect(4, 52, 156, 18), C.cobalt)
      + body(cab, 104, [206], 134, 30, fill('M238 82H260V98H234Q230 82 238 82Z', C.white)) + fill(poly([[178, 42, 5], [207, 42, 5], [219, 74, 5], [178, 74, 5]]), C.ink) + fill(rect(178, 84, 15, 5, 2.500), C.yellowD)
      + wheel(46, 134, 24) + wheel(98, 134, 24) + wheel(206, 134, 24);
  },
  scooter: () => {
    const back = 'M22 150C22 112 52 96 84 96H128L138 150H160L182 58L204 62L186 152Q180 178 160 178H94Q88 150 62 150Q42 150 34 164Q22 164 22 150Z';
    return line('M196 74L176 40', C.slate, 12) + line('M160 34L190 40', C.slate, 14) + line('M190 98L214 182', C.steelD, 13, 'butt')
      + wheel(62, 184, 34) + wheel(214, 184, 34)
      + fill(back, C.yellow) + clip(back, fill('M0 142H140L146 160H190L204 62L230 60V200H0Z', C.yellowD))
      + duo('M178 172Q184 138 216 138Q244 138 250 164Q232 154 214 156Q194 158 190 176Z', C.yellow, C.yellowD, 'M214 130H260V180H214Z') + vol(oval(200, 70, 15), C.white, C.paleD, 6, 4)
      + fill(rect(68, 82, 74, 18, 9), C.slate) + fill(rect(20, 84, 60, 10, 4), C.slateD) + duo(rect(8, 10, 84, 76, 9), C.blue, C.cobalt, 'M62 0H100V100H62Z') + fill(rect(8, 26, 84, 10), C.cobaltD) + fill(rect(22, 48, 30, 20, 4), C.white);
  },
};
