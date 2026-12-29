import { C, clip, duo, fill, line, move, oval, poly, rect, turn, vol } from './kit.mjs';
import { greens } from './objects-food.mjs';

const { leaf } = greens;
const carrot = () => vol('M-16 0Q0-14 16 0L4 84Q0 92-4 84Z', C.orange, C.orangeD, 9, 0) + leaf(0, -4, .5, -90) + leaf(-4, -4, .46, -128) + leaf(4, -4, .46, -52, C.leafD, C.leafD);
const shekel = (x, y, s, color) => move(x, y, line('M-17 16V-16H-4Q7-16 7-5V6M-7-6V16H6Q17 16 17 5V-16', color, 7.5, 'butt'), 0, s);
const pinShape = (cx, tip, r) => { const cy = tip - r * 2.05; return `M${cx - r} ${cy}A${r} ${r} 0 0 1 ${cx + r} ${cy}C${cx + r} ${cy + r * .92} ${cx + r * .34} ${tip - r * .42} ${cx + r * .1} ${tip - r * .06}Q${cx} ${tip + r * .06} ${cx - r * .1} ${tip - r * .06}C${cx - r * .34} ${tip - r * .42} ${cx - r} ${cy + r * .92} ${cx - r} ${cy}Z`; };

export const things = {
  parcel: () => { // a taped box: top, front and side
    return fill(poly([[128, 18, 6], [236, 70, 6], [128, 122, 2], [20, 70, 6]]), C.kraftL) + fill('M20 72Q20 70 22 71L128 122V238Q124 238 120 236L26 190Q20 187 20 180Z', C.kraft) + fill('M236 72Q236 70 234 71L128 122V238Q132 238 136 236L230 190Q236 187 236 180Z', C.kraftD)
      + fill('M60 89.3L168 37.3L196 50.7L88 102.7Z', C.blue) + fill('M60 89.3L88 102.7V150L74 136L60 137Z', C.cobalt)
      + fill('M154 176L212 148V178L154 206Z', C.white) + fill('M162 183L188 170.5V177L162 189.5Z', C.kraftD);
  },
  bag: () => { // a shop's bag with the bread and the greens standing out of it
    const front = 'M34 92H178V238H48Q40 238 39 230Z';
    return turn(12, 150, 70, vol(rect(128, 14, 40, 120, 20), C.crust, C.crustD, 12, 0, [34, 58].map(y => fill(`M126 ${y + 12}L170 ${y}V${y + 10}L126 ${y + 22}Z`, C.cream)).join('')))
      + leaf(84, 100, 1.05, -112) + leaf(78, 100, 1, -64, '#6DB35F', C.leaf) + leaf(66, 100, .8, -140, C.leafD, C.leafD)
      + fill('M178 92L214 80V220Q214 226 209 228L178 238Z', C.tomatoD) + fill('M34 92L70 80H214L178 92Z', '#8A2115') + fill(front, C.tomato)
      + fill('M36.7 170H178V200H38.7Z', C.white) + fill('M178 170L214 158V188L178 200Z', C.paleD) + line('M76 112C76 146 136 146 136 112', C.tomatoD, 9);
  },
  basket: () => { // the grocer's basket
    const body = 'M22 124H234L214 226Q212 238 200 238H56Q44 238 42 226Z';
    return `<path fill="none" stroke="${C.steelD}" stroke-width="13" d="M52 124C52 44 88 22 128 22S204 44 204 124"/>`
      + turn(14, 176, 100, vol(rect(158, 44, 34, 110, 17), C.crust, C.crustD, 10, 0, [62, 84].map(y => fill(`M156 ${y + 10}L194 ${y}V${y + 9}L156 ${y + 19}Z`, C.cream)).join('')))
      + leaf(76, 128, .95, -108) + leaf(74, 128, .85, -60, '#6DB35F', C.leaf) + vol(rect(110, 64, 44, 80, 6), C.pale, C.paleD, 14, 0) + fill('M110 82H154V102H110Z', C.cobalt) + vol(oval(94, 118, 27), C.tomato, C.tomatoD, 9, 6) + vol(oval(148, 122, 24), C.yellow, C.yellowD, 8, 6)
      + duo(body, C.blue, C.cobalt, 'M176 110H240V244H168Z') + fill(rect(14, 118, 228, 26, 9), C.blue) + fill('M178 118H233Q242 118 242 127V135Q242 144 233 144H176Z', C.cobalt)
      + clip(body, [70, 101, 132, 163, 194].map(x => fill(rect(x - 6, 160, 12, 56, 6), x > 165 ? C.cobaltD : C.cobalt)).join(''));
  },
  produce: () => { // a wooden crate from the hisbeh
    const plank = (y, h) => fill(rect(16, y, 224, h, 5), C.kraft) + fill(rect(176, y, 64, h, [0, 5, 5, 0]), C.kraftD);
    return turn(-16, 60, 90, move(62, 56, carrot(), 0, 1.15)) + turn(-2, 92, 90, move(96, 50, carrot(), 0, 1.15)) + turn(24, 190, 100, vol(rect(166, 26, 44, 130, 22), C.leaf, C.leafD, 14, 0)) + turn(9, 150, 90, vol('M132 60C132 34 176 34 176 60L186 120C190 160 118 160 122 120Z', '#6B3A78', '#4B2458', 16, 2) + fill('M130 58Q154 74 178 58L166 40L158 38L156 18H148V38L140 40Z', C.leafD))
      + vol(oval(72, 138, 36, 33), C.tomato, C.tomatoD, 11, 7) + vol(oval(136, 140, 34, 32), C.tomato, C.tomatoD, 11, 7) + vol(oval(198, 140, 32, 30), C.yellow, C.yellowD, 10, 7) + fill(poly([[72, 104], [80, 112], [92, 110], [84, 120], [72, 118], [60, 120], [52, 110], [64, 112]], 2), C.leafD) + fill(poly([[136, 107], [144, 115], [156, 113], [148, 123], [136, 121], [124, 123], [116, 113], [128, 115]], 2), C.leafD)
      + fill(rect(26, 150, 204, 80), C.brownD) + plank(148, 40) + plank(196, 42) + fill(rect(24, 148, 20, 90, 4), C.kraftL) + fill(rect(212, 148, 20, 90, 4), C.brown);
  },
  phone: () => turn(8, 128, 128, (() => {
    const pad = (x, y, w, h, l, d) => duo(rect(x, y, w, h, 8), l, d, `M${x + w * .62} ${y}H${x + w + 4}V${y + h}H${x + w * .62}Z`);
    return vol(rect(66, 14, 124, 228, 24), C.slate, C.ink, 10, 6) + fill(rect(76, 26, 98, 200, 13), C.pale) + pad(86, 60, 78, 64, C.blue, C.cobalt) + pad(86, 134, 34, 34, C.yellow, C.yellowD) + pad(130, 134, 34, 34, C.tomato, C.tomatoD) + pad(86, 178, 78, 32, C.leaf, C.leafD) + fill(rect(108, 36, 34, 9, 4.5), C.ink);
  })()),
  shirt: () => {
    const d = 'M92 30Q128 62 164 30L186 36Q196 39 203 48L240 92Q244 98 238 103L210 126Q204 130 200 124L192 114V222Q192 232 182 232H74Q64 232 64 222V114L56 124Q52 130 46 126L18 103Q12 98 16 92L53 48Q60 39 70 36Z';
    return vol(d, C.leaf, C.leafD, 22, 6) + clip(d, fill(rect(64, 120, 128, 26), C.white) + fill(rect(170, 120, 22, 26), C.paleD)) + line('M88 28Q128 70 168 28', C.white, 12, 'butt') + line('M192 114V100M64 114V100', C.leafD, 5);
  },
  lamp: () => {
    const shade = 'M84 22H172Q178 22 180 28L218 116Q222 126 212 126H44Q34 126 38 116L76 28Q78 22 84 22Z', base = 'M116 126H140V140C168 156 172 206 146 222H110C84 206 88 156 116 140Z';
    return duo(base, C.tomato, C.tomatoD, 'M130 120H190V230H126Q146 170 130 120Z') + duo(rect(78, 218, 100, 20, 7), C.brown, C.brownD, 'M134 210H190V250H134Z') + duo(shade, C.yellow, C.yellowD, 'M146 10H240V140H170Z');
  },
  flowers: () => { // tulips and a daisy in brown paper
    const tulip = (x, y, a, l, d) => move(x, y, vol('M-34-30L-15-16L0-40L15-16L34-30V6C34 32 18 44 0 44S-34 32-34 6Z', l, d, 18, 2), a);
    const daisy = (x, y, r) => move(x, y, [0, 45, 90, 135, 180, 225, 270, 315].map(a => turn(a, 0, 0, fill(oval(0, -r * .68, r * .24, r * .36), a > 60 && a < 240 ? C.paleD : C.pale))).join('') + vol(oval(0, 0, r * .4), C.yellow, C.yellowD, 5, 4));
    const wrap = 'M36 126Q128 170 220 126L166 230Q162 238 152 238H104Q94 238 90 230Z';
    return fill('M36 126L78 84H178L220 126L128 180Z', C.brown) + leaf(62, 116, 1.05, -158) + leaf(194, 116, 1.05, -22, C.leafD, C.leafD) + leaf(94, 62, .8, -118) + leaf(166, 66, .8, -58, C.leafD, C.leafD) + tulip(72, 90, -26, C.tomato, C.tomatoD) + tulip(186, 90, 26, C.yellow, C.yellowD) + tulip(128, 62, 0, C.tomato, C.tomatoD) + daisy(128, 122, 44)
      + duo(wrap, C.kraftL, C.kraft, 'M128 100H230V240H128Z') + fill('M36 126L128 176L98 236L90 230Z', C.kraft) + fill('M220 126L128 176L158 236L166 230Z', C.kraftD) + duo('M84 190Q128 204 172 190L166 210Q128 222 92 210Z', C.cobalt, C.cobaltD, 'M138 180H180V220H138Z');
  },
  books: () => { // three spines
    const book = (x, y, w, h, l, d, a, b) => duo(rect(x, y, w, h, 9), l, d, `M${x - 4} ${y + h * .66}H${x + w + 4}V${y + h + 4}H${x - 4}Z`) + fill(rect(x + a, y, 13, h), C.cream) + fill(rect(x + w - a - 13, y, 13, h), C.cream) + fill(rect(x + w / 2 - b / 2, y + h / 2 - 7, b, 14, 7), C.cream);
    return book(18, 184, 220, 54, C.tomato, C.tomatoD, 22, 82) + book(38, 130, 186, 54, C.blue, C.cobalt, 18, 60) + turn(-8, 60, 130, book(36, 74, 190, 54, C.leaf, C.leafD, 20, 70));
  },
  bottle: () => { // a pump bottle
    const body = 'M84 92H164Q192 92 192 120V216Q192 238 170 238H78Q56 238 56 216V120Q56 92 84 92Z';
    return fill('M74 34Q74 20 88 20H150Q160 20 160 30V44H136V66H112V44H88Q74 44 74 34Z', C.steel) + fill('M136 20H150Q160 20 160 30V44H136V66H126V44Q136 40 136 20Z', C.steelD) + duo(rect(92, 62, 64, 32, 7), C.steel, C.steelD, 'M130 50H170V100H130Z')
      + vol(body, C.blue, C.cobalt, 28, 0) + clip(body, fill(rect(50, 130, 150, 70), C.white) + fill(rect(164, 130, 40, 70), C.paleD) + leaf(92, 176, .5, -58) + leaf(102, 182, .62, -28, '#6DB35F', C.leaf));
  },
  headphones: () => `<path fill="none" stroke="${C.steel}" stroke-width="24" d="M40 164V126a88 88 0 0 1 176 0V164"/><path fill="none" stroke="${C.steelD}" stroke-width="24" d="M186 60a88 88 0 0 1 30 66V164"/>`
    + vol(rect(56, 134, 34, 98, 14), C.slateD, C.ink, 8, 4) + vol(rect(166, 134, 34, 98, 14), C.slateD, C.ink, 8, 4) + vol('M66 128V238H56C28 238 18 212 18 183S28 128 56 128Z', C.blue, C.cobalt, 12, 14) + vol('M190 128V238H200C228 238 238 212 238 183S228 128 200 128Z', C.blue, C.cobalt, 16, 14),
  shoes: () => { // a trainer
    const upper = 'M28 88Q24 76 36 74L78 70Q86 70 90 78Q100 96 118 92L132 86Q140 84 146 92Q172 124 212 130Q240 136 240 164V178H22V128Q34 108 28 88Z';
    return vol(upper, C.tomato, C.tomatoD, 10, 18) + fill('M22 128Q34 108 28 88Q26 80 30 77L62 128V178H22Z', C.tomatoD) + fill('M240 178V164Q240 146 226 136Q194 142 188 178Z', C.cream) + clip('M240 178V164Q240 146 226 136Q194 142 188 178Z', fill('M180 164H250V190H180Z', C.creamD))
      + fill('M84 150Q124 164 172 120L182 126Q136 184 78 166Z', C.white) + line('M116 104L140 84M132 118L156 98M150 130L172 110', C.cream, 9) + fill('M18 172H242V184Q242 208 218 208H46Q18 208 18 188Z', C.pale) + fill('M18 192H241Q236 208 218 208H46Q22 208 18 192Z', C.paleD);
  },
  store: () => { // a stone shop front with its awning down
    const n = 7, w = 232 / n, top = 184 / n;
    const awn = Array.from({ length: n }, (_, i) => { const x = 12 + i * w, t = 36 + i * top, a = w / 2, on = i % 2; return fill(`M${t} 58H${t + top}L${x + w} 112V122a${a} ${a} 0 0 1 ${-w} 0V112Z`, on ? C.white : C.tomato) + fill(`M${x} 112H${x + w}V122a${a} ${a} 0 0 1 ${-w} 0Z`, on ? C.paleM : C.tomatoD); }).join('');
    return duo(rect(28, 60, 200, 178, 6), C.cream, C.creamD, 'M196 50H240V250H196Z') + fill('M28 226H196V238H34Q28 238 28 232Z', C.breadD) + fill('M196 226H228V232Q228 238 222 238H196Z', C.crust)
      + fill(rect(46, 138, 88, 66, 5), C.cobalt) + clip(rect(46, 138, 88, 66, 5), fill(rect(46, 138, 88, 18), C.cobaltD) + [[64, C.tomato], [90, C.yellow], [116, C.leaf]].map(([x, c]) => fill(oval(x, 200, 15), c)).join('')) + fill(rect(40, 200, 100, 12, 4), C.kraftD)
      + fill(rect(152, 138, 48, 100, [5, 5, 0, 0]), C.cobaltD) + fill(rect(158, 146, 36, 44, 3), C.blue) + fill(oval(162, 204, 4.5), C.yellow)
      + duo(rect(56, 16, 144, 48, 8), C.cobalt, C.cobaltD, 'M166 10H210V70H166Z') + fill(rect(80, 31, 66, 12, 6), C.white) + awn;
  },
  pin: () => { // the sign of a place: an obsidian plate with the pale rim of a road sign
    const outer = pinShape(128, 238, 78), inner = pinShape(128, 220, 66);
    return vol(outer, C.pale, C.paleD, 16, 4) + vol(inner, C.slateD, C.ink, 26, 4) + vol(oval(128, 80, 27), C.yellow, C.yellowD, 10, 6);
  },
  shield: () => {
    const s = (w, t, b) => `M128 ${t}Q${128 + w * .5} ${t + 26} ${128 + w} ${t + 28}V${t + (b - t) * .5}C${128 + w} ${t + (b - t) * .78} ${128 + w * .4} ${b - 14} 128 ${b}C${128 - w * .4} ${b - 14} ${128 - w} ${t + (b - t) * .78} ${128 - w} ${t + (b - t) * .5}V${t + 28}Q${128 - w * .5} ${t + 26} 128 ${t}Z`;
    return duo(s(98, 14, 242), C.pale, C.paleD, 'M128 0H240V256H128Z') + duo(s(84, 30, 226), C.cobalt, C.cobaltD, 'M128 0H240V256H128Z') + line('M88 126L118 156L170 98', C.white, 20, 'butt');
  },
  wallet: () => duo(rect(46, 38, 150, 80, 8), C.leaf, C.leafD, 'M150 20H210V130H150Z') + fill(rect(60, 52, 122, 80, 4), '#6DB35F') + duo(rect(18, 74, 212, 160, 20), C.brown, C.brownD, 'M186 60H240V240H186Z') + fill('M18 94Q18 74 38 74H210Q230 74 230 94V100H18Z', C.brownD) + line('M40 212H176', C.kraft, 5, 'butt') + duo(rect(166, 130, 74, 52, 14), C.kraft, C.kraftD, 'M160 160H250V190H160Z') + fill(oval(192, 156, 11), C.yellow),
  cash: () => { // shekels: notes and coins
    const note = (y, l, d) => duo(rect(14, y, 200, 100, 9), l, d, 'M164 0H230V256H164Z');
    const coin = (x, y, r, l, d) => fill(oval(x, y + 11, r), d) + fill(rect(x - r, y, 2 * r, 11), d) + fill(oval(x, y, r), l);
    return turn(-8, 114, 120, note(42, C.leafD, '#24552D') + note(62, C.leaf, C.leafD) + fill(rect(30, 78, 168, 68, 5), '#8CC27C') + fill('M164 78H193Q198 78 198 83V141Q198 146 193 146H164Z', '#6DA95F') + fill(oval(98, 112, 27), C.leafD)) + coin(184, 206, 46, C.steel, C.steelD) + coin(184, 192, 46, C.steel, C.steelD) + coin(184, 172, 46, C.yellow, C.yellowD) + shekel(184, 172, 1.3, C.brown);
  },
  clock: () => line('M76 208L58 232M180 208L198 232', C.slate, 15) + vol(oval(62, 54, 32), C.yellow, C.yellowD, 10, 8) + vol(oval(194, 54, 32), C.yellow, C.yellowD, 12, 8) + line('M128 40V22M112 20H144', C.slate, 12) + vol(oval(128, 134, 96), C.cobalt, C.cobaltD, 14, 14) + fill(oval(128, 134, 73), C.white) + clip(oval(128, 134, 73), fill(oval(128, 134, 73), C.paleM) + fill(oval(122, 128, 73), C.white)) + line('M128 134V90M128 134L160 152', C.ink, 13) + fill(oval(128, 134, 11), C.tomato),
  gift: () => {
    return fill('M128 78C100 20 40 22 42 54C44 82 90 86 128 78Z', C.yellow) + fill('M128 78C156 20 216 22 214 54C212 82 166 86 128 78Z', C.yellowD) + fill('M116 70C100 44 66 40 66 54C66 68 92 72 116 70Z', C.cobaltD) + fill('M140 70C156 44 190 40 190 54C190 68 164 72 140 70Z', C.cobaltD)
      + duo(rect(34, 118, 188, 120, 8), C.blue, C.cobalt, 'M174 100H230V250H174Z') + fill(rect(34, 118, 188, 14), C.cobaltD) + duo(rect(20, 76, 216, 48, 8), C.blue, C.cobalt, 'M180 60H240V130H180Z') + fill(rect(110, 76, 36, 162), C.yellow) + fill(rect(134, 76, 12, 162), C.yellowD) + fill(rect(110, 124, 36, 8), C.yellowD) + duo(rect(108, 60, 40, 28, 9), C.yellow, C.yellowD, 'M132 50H160V100H132Z');
  },
  key: () => turn(-42, 128, 128, vol(`${rect(98, 108, 152, 34, 6)}`, C.yellow, C.yellowD, 0, 14) + duo('M176 136H200V166Q200 172 194 172H182Q176 172 176 166ZM214 136H238V158Q238 164 232 164H220Q214 164 214 158Z', C.yellowD, C.yellowD, 'M0 0Z') + vol(`${oval(62, 125, 62)}${oval(46, 125, 18)}`, C.yellow, C.yellowD, 12, 16)),
};
