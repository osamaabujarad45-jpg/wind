import { C, clip, duo, fill, line, move, oval, poly, rect, seeded, turn, vol } from './kit.mjs';

const leaf = (x, y, size, angle, lit = C.leaf, dark = C.leafD) => move(x, y, fill('M0 0C16-26 52-30 78-6C54 16 20 20 0 0Z', lit) + fill('M0 0C24 0 52-2 78-6C54 16 20 20 0 0Z', dark), angle, size);
/** Seeds spread by hand-like chance, never touching: `inside` says where one may lie. */
const scatter = (count, seed, box, inside, gap) => {
  const next = seeded(seed), kept = [];
  for (let i = 0; i < count * 60 && kept.length < count; i++) {
    const x = box[0] + next() * box[2], y = box[1] + next() * box[3], turnBy = Math.round(next() * 180);
    if (inside(x, y) && kept.every(k => Math.hypot(k[0] - x, k[1] - y) > gap)) kept.push([x, y, turnBy]);
  }
  return kept;
};
const seeds = (list, color, rx, ry) => list.map(([x, y, a]) => move(x, y, fill(oval(0, 0, rx, ry), color), a)).join('');

const ringAt = (cx, cy, rx, ry, x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;

export const food = {
  burger: () => {
    const bun = 'M22 104C22 52 66 20 128 20S234 52 234 104Q234 114 224 114H32Q22 114 22 104Z', base = rect(28, 180, 200, 48, [6, 6, 28, 28]);
    const patty = rect(20, 144, 216, 40, 18);
    return vol(base, C.crust, C.crustD, 22, 14) + vol(patty, C.brown, C.brownD, 20, 12)
      + fill('M52 136H214L176 172Q168 179 160 172L128 146H64Z', C.yellow) + fill('M168 136H214L176 172Q172 176 168 176Z', C.yellowD)
      + vol('M14 124C14 112 24 108 36 108H220C232 108 242 112 242 124C242 138 226 140 218 132C208 144 192 146 182 134C172 146 154 146 146 134C136 146 118 146 110 134C100 146 84 146 74 134C64 146 48 144 38 132C30 140 14 138 14 124Z', C.leaf, C.leafD, 26, 10)
      + fill(rect(34, 104, 188, 12, 5), C.tomato) + fill('M176 104H217Q222 104 222 110T217 116H176Z', C.tomatoD)
      + vol(bun, C.crust, C.crustD, 26, 16)
      + seeds([[78, 60, 20], [112, 42, -20], [150, 46, 30], [58, 86, -30], [98, 80, 60], [136, 74, 0], [174, 72, -40], [186, 94, 20]], C.cream, 7.5, 4.6);
  },
  shawarma: () => turn(22, 128, 128, (() => { // rolled in shrak, toasted on the plate, the lower half in paper
    const wrap = 'M66 74C66 58 90 50 128 50S190 58 190 74L184 200H72Z', paper = 'M58 128L82 142L106 128L130 142L154 128L178 142L198 126L184 224Q182 238 168 238H88Q74 238 72 224Z';
    const strip = (x, y, w, h, a) => turn(a, x + w / 2, y + h / 2, vol(rect(x, y, w, h, 9), C.brown, C.brownD, 8, 5));
    return vol('M60 66C44 50 58 34 72 40C72 22 94 18 102 30C112 14 134 18 138 32C150 18 172 26 170 42C190 36 206 52 194 68Z', C.leaf, C.leafD, 14, 6)
      + strip(76, 34, 30, 44, -12) + strip(150, 32, 30, 46, 12) + vol(oval(128, 48, 25, 23), C.tomato, C.tomatoD, 9, 6) + strip(100, 44, 26, 34, 8) + strip(142, 48, 22, 30, -6)
      + vol(wrap, C.bread, C.breadD, 26, 0, line('M60 100Q120 118 196 82', C.toast, 9) + line('M60 126Q124 144 196 108', C.toast, 9)) + fill('M66 74C66 60 90 58 128 58S190 60 190 74C180 84 156 88 128 88S76 84 66 74Z', C.cream) + fill('M78 72C84 66 104 64 128 64S172 66 178 72C168 78 150 81 128 81S88 78 78 72Z', C.brown)
      + duo(paper, C.tomato, C.tomatoD, 'M148 100H220V250H142Z') + clip(paper, fill('M40 186L210 170V200L40 216Z', C.cream) + fill('M146 176L210 170V200L144 206Z', C.creamD));
  })()),
  bread: () => { // taboon: a wide loaf pressed on hot stones, so it is all hollows and browned rims, and a sesame loaf leaning on it
    const loaf = 'M96 24C138 10 194 26 218 66C244 110 236 164 200 194C160 226 98 226 58 196C16 164 6 110 30 70C44 46 66 32 96 24Z';
    const hollows = [[82, 60, 23, 15, -20], [140, 50, 22, 13, 8], [190, 82, 20, 15, 40], [50, 104, 17, 20, 10], [108, 98, 24, 16, -8], [164, 114, 22, 16, 14], [78, 146, 22, 16, 18], [212, 130, 13, 17, 0], [132, 148, 20, 14, 0]];
    return vol(loaf, C.bread, C.toast, 9, 13, hollows.map(([x, y, a, b, r]) => move(x, y, vol(oval(0, 0, a, b), C.breadD, C.breadD) + clip(oval(0, 0, a, b), fill(`${oval(0, 0, a + 9, b + 9)}${oval(5, 5, a, b)}`, C.toast)), r)).join(''))
      + move(48, 200, vol(rect(0, 0, 204, 60, 30), C.crust, C.crustD, 8, 18, [34, 72, 110, 148].map(x => fill(`M${x} 14L${x + 26} 8L${x + 16} 38L${x - 8} 42Z`, C.cream)).join('')), -14);
  },
  pita: () => { // khubz: a round loaf, and half of one opened at its pocket
    const spot = (x, y, a, b, r) => move(x, y, fill(`M${-a} 0C${-a} ${-b} ${-a * .3} ${-b * 1.1} ${a * .2} ${-b * .8}S${a} ${-b * .4} ${a} ${b * .2}S${a * .1} ${b} ${-a * .3} ${b * .8}S${-a} ${b * .7} ${-a} 0Z`, C.toast), r);
    return vol(oval(106, 98, 92), C.bread, C.breadD, 12, 14, spot(70, 62, 19, 13, -20) + spot(120, 40, 15, 9, 10) + spot(150, 76, 16, 12, 40) + spot(46, 104, 11, 14, 0) + spot(98, 96, 14, 10, 0))
      + turn(-16, 150, 170, vol('M48 136H252C258 196 210 240 150 240S42 196 48 136Z', C.bread, C.breadD, 12, 14, spot(104, 190, 18, 12, 10) + spot(164, 206, 17, 11, -14) + spot(196, 176, 16, 11, 0) + spot(140, 172, 10, 7, 0))
        + fill('M48 136C60 112 104 104 150 104S240 112 252 136C240 156 196 164 150 164S60 156 48 136Z', C.cream) + fill('M62 137C76 122 112 116 150 116S224 122 238 137C224 150 188 154 150 154S76 150 62 137Z', C.crustD));
  },
  kaak: () => turn(-24, 128, 128, (() => { // Jerusalem ka'ak: a long ring, thick, crowded with sesame
    const ring = `${oval(128, 128, 120, 78)}${oval(128, 128, 62, 26)}`;
    const on = (x, y) => ringAt(128, 128, 108, 67, x, y) < 1 && ringAt(128, 128, 73, 36, x, y) > 1;
    return vol(ring, C.crust, C.crustD, 6, 16) + seeds(scatter(54, 11, [8, 50, 240, 156], on, 14), C.cream, 6.4, 3.9);
  })()),
  manakish: () => { // za'atar and oil on a round flatbread, cut in four, one quarter pulled out
    const at = (cx, cy, r, from) => { const a = from * Math.PI / 180, b = (from + 90) * Math.PI / 180; return `M${cx} ${cy}L${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}A${r} ${r} 0 0 1 ${cx + r * Math.cos(b)} ${cy + r * Math.sin(b)}Z`; };
    const quarter = (from, ox, oy, seed) => {
      const cx = 122 + ox, cy = 122 + oy, polar = (x, y) => [Math.hypot(x - cx, y - cy), (Math.atan2(y - cy, x - cx) * 180 / Math.PI - from + 720) % 360];
      const inside = near => (x, y) => { const [r, a] = polar(x, y), edge = Math.sin(Math.min(a, 90 - a) * Math.PI / 180) * r; return a < 90 && r < 84 && edge > near; };
      return move(3, 10, fill(at(cx, cy, 104, from), C.crustD)) + fill(at(cx, cy, 104, from), C.crust) + clip(at(cx, cy, 104, from), fill(oval(cx, cy, 91), C.herb)
        + scatter(7, seed + 1, [cx - 90, cy - 90, 180, 180], inside(2), 22).map(([x, y, a]) => move(x, y, fill(oval(0, 0, 10, 6), C.herbD), a)).join('')
        + seeds(scatter(13, seed, [cx - 90, cy - 90, 180, 180], inside(7), 14), C.cream, 5, 3.2));
    };
    return quarter(180, 0, 0, 5) + quarter(270, 7, 0, 9) + quarter(90, 0, 7, 21) + quarter(0, 20, 20, 33);
  },
  pizza: () => {
    const slice = 'M30 74L222 64Q230 64 226 74L142 226Q134 240 124 228L24 84Q20 76 30 74Z', top = 'M36 86Q128 60 220 78L142 214Q134 224 126 214Z';
    const crust = 'M16 74C14 50 34 40 52 38C96 26 160 22 206 32C226 34 244 46 240 68C238 84 222 88 208 84C160 72 98 76 48 90C30 96 18 90 16 74Z';
    return fill(slice, C.crustD) + clip(top, fill(top, C.yellow) + fill('M170 50H260V180L120 240Z', C.yellowD) + vol(oval(92, 112, 23), C.tomato, C.tomatoD, 7, 5) + vol(oval(160, 112, 24), C.tomato, C.tomatoD, 7, 5) + vol(oval(132, 168, 21), C.tomato, C.tomatoD, 7, 5) + fill(oval(126, 122, 8), C.oliveD) + fill(oval(126, 122, 3.6), C.yellow)) + vol(crust, C.crust, C.crustD, 10, 12);
  },
  fries: () => {
    const stick = (x, y, h, a, l = C.butter, d = C.yellowD) => turn(a, x + 11, y + h, duo(rect(x, y, 23, h, 4), l, d, rect(x + 15, y, 10, h)));
    const box = 'M40 112Q128 156 216 112L198 226Q196 238 184 238H72Q60 238 58 226Z';
    return stick(70, 38, 130, -6) + stick(98, 18, 140, -2) + stick(128, 30, 140, 3) + stick(158, 22, 140, 7) + stick(54, 66, 110, -11) + stick(180, 52, 110, 10) + stick(84, 60, 120, -3, C.yellow) + stick(114, 54, 120, 1, C.yellow) + stick(146, 62, 120, 4, C.yellow)
      + duo(box, C.tomato, C.tomatoD, 'M158 90H230V250H150Z') + clip(box, fill(oval(116, 190, 21), C.white));
  },
  juice: () => { // orange juice in a glass, half an orange on the rim
    const glass = 'M54 78H190L178 226Q177 238 164 238H80Q67 238 66 226Z', drink = 'M62 104H182L172.5 220Q171.5 230 162 230H82Q72.5 230 71.5 220Z';
    return line('M128 90L150 24L186 16', C.tomato, 12) + duo(glass, C.pale, C.paleD, 'M150 70H200V244H142Z') + duo(drink, C.orange, C.orangeD, 'M148 90H200V244H140Z')
      + move(190, 74, vol(oval(0, 0, 44), C.orange, C.orangeD, 8, 8) + fill(oval(0, 0, 35), C.cream) + [0, 60, 120, 180, 240, 300].map(a => turn(a + 8, 0, 0, fill('M4-5L26-14A29 29 0 0 1 26 14L4 5Q1 0 4-5Z', C.orange))).join(''));
  },
  water: () => {
    const body = 'M96 62H160C160 82 188 88 188 116V214Q188 238 164 238H92Q68 238 68 214V116C68 88 96 82 96 62Z';
    return vol(rect(94, 18, 68, 36, 8), C.cobalt, C.cobaltD, 18, 0) + duo(body, C.paleM, C.steelD, 'M148 50H200V250H148Z', '') + clip(body, fill(rect(60, 128, 140, 58), C.white) + fill(rect(148, 128, 60, 58), C.paleM) + fill('M112 136Q130 158 130 166A18 18 0 0 1 94 166Q94 158 112 136Z', C.cobalt));
  },
  milk: () => { // a gable carton: front and side
    const front = 'M50 96L70 52H150L162 96V230Q162 238 154 238H58Q50 238 50 230Z';
    return fill('M150 52L192 52L210 88V222Q210 228 204 230L160 238V96Z', C.cobaltD) + fill(front, C.pale) + fill(rect(66, 24, 90, 32, [6, 0, 0, 0]), C.blue) + fill('M156 24H190V56H156Z', C.cobalt)
      + clip(front, fill('M50 96L70 52H150L162 96Z', C.blue) + fill(rect(40, 176, 130, 70), C.blue)) + fill('M162 176L210 168V222Q210 228 204 230L162 238Z', C.cobaltD) + fill('M162 96L210 88V168L162 176Z', C.paleD)
      + fill('M106 112Q128 138 128 148A22 22 0 0 1 84 148Q84 138 106 112Z', C.cobalt);
  },
  cheese: () => {
    const top = poly([[20, 112, 6], [196, 44, 12], [238, 102, 6]]), side = poly([[20, 112, 4], [238, 102, 4], [238, 206, 8], [20, 214, 8]]);
    return fill(top, C.butter) + fill(side, C.yellow) + clip(side, fill('M20 196L238 188V220H20Z', C.yellowD)) + clip(side, vol(oval(76, 156, 20), C.yellowD, '#C68B00', -6, -5) + vol(oval(152, 140, 15), C.yellowD, '#C68B00', -5, -4) + vol(oval(200, 172, 21), C.yellowD, '#C68B00', -6, -5) + fill(oval(120, 186, 9), C.yellowD)) + vol(oval(172, 78, 15, 9), C.yellowD, '#C68B00', -4, -3);
  },
  eggs: () => {
    const egg = (x, y, l, d) => vol(`M${x - 31} ${y + 12}C${x - 31} ${y - 20} ${x - 15} ${y - 50} ${x} ${y - 50}S${x + 31} ${y - 20} ${x + 31} ${y + 12}A31 34 0 0 1 ${x - 31} ${y + 12}Z`, l, d, 11, 6);
    const tray = 'M14 146Q14 142 18 142Q30 172 56 172T92 150Q102 172 128 172T164 150Q174 172 200 172T238 142Q242 142 242 146L228 206Q226 214 218 214H38Q30 214 28 206Z';
    return egg(92, 96, C.bread, C.breadD) + egg(164, 96, C.cream, C.creamD) + egg(56, 126, C.kraft, C.kraftD) + egg(128, 126, C.bread, C.breadD) + egg(200, 126, C.kraft, C.kraftD)
      + duo(tray, C.steel, C.steelD, 'M20 190H240V220H20Z');
  },
  tomato: () => vol('M128 62C150 40 236 48 236 134C236 200 184 236 128 236S20 200 20 134C20 48 106 40 128 62Z', C.tomato, C.tomatoD, 26, 14) + fill('M128 70C112 92 92 92 74 88C86 78 92 70 96 60C82 60 70 54 62 44C82 42 100 44 114 50C116 38 122 26 134 18C142 22 146 28 140 34C136 40 136 46 138 50C154 42 176 42 194 50C184 58 172 62 160 62C164 74 172 82 184 88C164 94 142 90 128 70Z', C.leaf) + fill('M128 70C142 90 164 94 184 88C172 82 164 74 160 62C172 62 184 58 194 50C176 48 150 52 128 70Z', C.leafD),
  banana: () => { // two of a hand
    const back = 'M52 44C40 100 58 178 132 212C168 228 208 222 234 202C240 196 238 186 230 184C170 180 112 120 84 42Z', front = 'M50 40C16 92 18 168 72 212C104 236 146 240 178 230C186 226 186 216 178 212C122 190 86 120 84 40Z';
    return vol(back, C.yellow, C.yellowD, -4, 20) + vol(front, C.yellow, C.yellowD, 16, 0) + fill('M46 44L52 18Q54 12 62 12H76Q82 12 82 18L86 46Q66 54 46 44Z', C.brownD) + fill('M178 212Q186 216 186 222T178 230Q168 232 168 222T178 212Z', C.brownD) + fill('M230 184Q240 186 238 194T228 206Q220 204 222 194T230 184Z', C.brownD);
  },
  apple: () => line('M128 74Q126 44 146 22', C.brownD, 11) + leaf(136, 56, 1.05, -18) + vol('M128 78C146 58 178 56 200 70C244 100 232 176 194 220C176 240 150 240 128 230C106 240 80 240 62 220C24 176 12 100 56 70C78 56 110 58 128 78Z', C.tomato, C.tomatoD, 28, 6) + fill('M100 78Q128 98 156 78Q142 88 128 78T100 78Z', C.tomatoD),
  potato: () => {
    const p = (d, eyes) => vol(d, C.kraft, C.kraftD, 14, 12, eyes.map(([x, y, a]) => move(x, y, fill(oval(0, 0, 8, 3.6), C.kraftD), a)).join(''));
    return p('M78 58C104 24 164 22 186 54C206 86 186 128 150 134C104 142 54 98 78 58Z', [[112, 66, -20], [148, 84, 24], [120, 100, 10]]) + p('M150 124C182 100 236 112 240 156C244 200 200 224 162 212C122 200 116 150 150 124Z', [[170, 150, -14], [200, 172, 30]]) + p('M20 154C24 116 74 104 110 124C150 146 154 198 116 218C74 238 12 210 20 154Z', [[60, 146, -10], [94, 166, 24], [62, 184, 8]]);
  },
  rice: () => { // an open sack
    const sack = 'M44 92Q30 130 26 172Q22 236 64 238H192Q234 236 230 172Q226 130 212 92Z';
    return fill('M46 96C50 44 90 18 128 18S206 44 210 96Z', C.cream) + clip('M46 96C50 44 90 18 128 18S206 44 210 96Z', fill('M160 0H220V110H168Z', C.creamD) + seeds(scatter(17, 7, [60, 26, 136, 56], (x, y) => ringAt(128, 86, 68, 58, x, y) < 1, 14), C.breadD, 7, 3))
      + duo(sack, C.kraft, C.kraftD, 'M172 80H240V250H164Z') + vol('M36 72Q128 104 220 72Q232 72 230 86Q228 100 214 104Q128 126 42 104Q28 100 26 86Q24 72 36 72Z', C.kraftL, C.kraft, 30, 8)
      + fill(rect(82, 142, 84, 64, 8), C.cobalt) + move(124, 174, [-34, 0, 34].map(a => move(0, 18, fill(oval(0, -26, 8, 17), C.white), a)).join(''));
  },
  oil: () => { // olive oil and a sprig
    const glass = 'M100 66H140V84C140 100 170 104 170 136V218Q170 238 150 238H90Q70 238 70 218V136C70 104 100 100 100 84Z';
    return vol(rect(96, 18, 48, 44, 7), C.brown, C.brownD, 12, 0) + duo(glass, C.olive, C.oliveD, 'M138 60H180V250H138Z') + clip(glass, fill(rect(60, 142, 120, 62), C.cream) + fill(rect(138, 142, 50, 62), C.creamD) + vol(oval(112, 173, 13, 18), C.leaf, C.leafD, 6, 4))
      + line('M172 232Q196 214 214 178', C.brown, 6) + leaf(206, 194, 0.52, -112) + leaf(200, 204, 0.55, -24) + leaf(188, 216, 0.5, -170) + vol(oval(200, 226, 15, 12), C.olive, C.oliveD, 5, 4) + vol(oval(226, 206, 12, 14), C.herbD, '#33401A', 4, 4);
  },
  chicken: () => turn(40, 128, 128, (() => { // a roast drumstick
    const meat = 'M128 12C182 12 206 60 200 104C194 146 160 170 150 184H106C96 170 62 146 56 104C50 60 74 12 128 12Z';
    return fill('M112 176H144V212C158 208 170 222 160 234C152 244 138 242 128 232C118 242 104 244 96 234C86 222 98 208 112 212Z', C.cream) + clip('M112 176H144V212C158 208 170 222 160 234C152 244 138 242 128 232C118 242 104 244 96 234C86 222 98 208 112 212Z', fill('M134 170H180V250H130Z', C.creamD))
      + vol(meat, C.crust, C.brown, 30, -8, line('M84 70Q100 54 122 56', C.brown, 9) + line('M78 98Q100 80 130 82', C.brown, 9) + line('M84 126Q106 108 132 110', C.brown, 9));
  })()),
  knafeh: () => { // Nablus knafeh: a piece from the tray, white cheese under orange, pistachio on top
    const top = poly([[128, 44], [226, 96], [128, 148], [30, 96]], 7);
    return vol(oval(128, 168, 118, 62), C.pale, C.paleD, 6, 14) + fill(oval(128, 164, 96, 46), C.paleM)
      + fill('M30 96L128 148V198Q124 198 118 195L36 151Q30 148 30 141Z', C.cream) + fill('M226 96L128 148V198Q132 198 138 195L220 151Q226 148 226 141Z', C.creamD)
      + fill('M30 96L128 148V170L100 156Q92 166 84 148L30 120Z', C.orange) + fill('M226 96L128 148V170L160 154Q168 162 176 145L226 120Z', C.orangeD) + fill(top, C.orange)
      + clip(top, [[60, 92, 96, 74], [84, 108, 118, 90], [140, 128, 176, 109], [112, 124, 132, 114], [154, 78, 186, 95], [120, 64, 140, 74]].map(([a, b, c, d]) => line(`M${a} ${b}L${c} ${d}`, C.orangeD, 4.5)).join(''))
      + scatter(17, 3, [82, 66, 92, 60], (x, y) => ringAt(128, 94, 46, 25, x, y) < 1, 11).map(([x, y, a], i) => move(x, y, fill(poly([[-7, -3], [2, -6], [7, 2], [-3, 6]], 2), i % 3 ? '#8DB255' : C.leaf), a)).join('');
  },
  cookie: () => {
    const d = 'M120 20C132 20 142 22 152 25C146 40 154 54 168 56C166 72 180 86 198 82C204 96 220 102 233 98C236 108 236 118 236 128C236 190 188 236 128 236S20 190 20 128S62 20 120 20Z';
    const chip = (x, y, s, a) => move(x, y, vol(poly([[-13, -9], [6, -13], [14, 2], [2, 13], [-12, 8]], 5), C.choc, C.chocD, 5, 4), a, s);
    return vol(d, C.crust, C.crustD, 16, 18) + chip(88, 72, 1.1, 0) + chip(136, 92, 1, 40) + chip(62, 122, 1, 80) + chip(108, 142, 1.2, 10) + chip(170, 132, 1.1, 60) + chip(82, 184, 1, 30) + chip(142, 194, 1.15, 100) + chip(194, 170, .95, 0) + fill(oval(120, 48, 5), C.crustD) + fill(oval(56, 90, 5), C.crustD) + fill(oval(150, 160, 5), C.crustD);
  },
  chocolate: () => turn(10, 128, 128, (() => {
    const bar = rect(58, 14, 140, 160, 9), square = (x, y) => fill(rect(x, y, 34, 30, 5), C.chocD) + fill(rect(x, y, 29, 25, 5), '#7A4B30');
    return fill(bar, C.choc) + [0, 1, 2].map(i => [0, 1, 2].map(j => square(69 + i * 42, 25 + j * 39)).join('')).join('') + clip(rect(58, 14, 140, 160, 9), fill(rect(188, 14, 12, 160), C.chocD))
      + fill('M50 132L68 122L86 134L104 122L122 134L140 122L158 134L176 122L206 132V150H50Z', C.pale) + fill('M158 134L176 122L206 132V150H158Z', C.paleD)
      + duo(rect(50, 142, 156, 100, 9), C.tomato, C.tomatoD, 'M166 140H220V250H160Z') + fill(rect(74, 176, 66, 12, 6), C.cream) + fill(rect(74, 198, 44, 12, 6), C.cream);
  })()),
  cake: () => { // a slice of layer cake, a strawberry on it
    const side = 'M18 112L182 132V232Q182 236 176 235L24 214Q18 213 18 206Z', back = 'M182 132L238 88V184Q238 189 234 192L186 233Q182 236 182 230Z', top = 'M18 112L172 66Q210 58 238 88L182 132Z';
    const layers = (y, slope, x0, x1, h, color) => fill(`M${x0} ${y}L${x1} ${y + slope * (x1 - x0)}V${y + slope * (x1 - x0) + h}L${x0} ${y + h}Z`, color), s = 20 / 164, b = -44 / 56;
    return fill(top, '#F7C4BC') + clip(side, fill(side, C.bread) + layers(112, s, 18, 182, 20, C.pink) + layers(158, s, 18, 182, 16, C.cream) + layers(158, s, 18, 182, 6, C.tomato))
      + fill('M18 126L182 146Q176 166 162 149Q148 170 134 144Q118 164 106 141Q92 160 78 138Q62 154 50 135Q34 150 18 132Z', C.pink)
      + clip(back, fill(back, C.breadD) + layers(132, b, 182, 238, 34, C.pinkD) + layers(178, b, 182, 238, 16, C.creamD) + layers(178, b, 182, 238, 6, C.tomatoD))
      + vol('M152 26C178 18 202 34 196 60C192 82 172 98 160 100C144 94 126 76 128 52C130 36 138 28 152 26Z', C.tomato, C.tomatoD, 15, 6) + seeds([[148, 52, 10], [168, 46, 10], [156, 74, 10], [176, 66, 10]], C.cream, 2.6, 4.4) + fill('M136 32C142 20 152 21 158 25C164 12 176 11 187 14C183 22 179 27 174 29C183 31 189 36 191 42C176 42 166 40 158 35C150 42 140 42 128 42C130 38 132 34 136 32Z', C.leaf);
  },
  coffee: () => { // Arabic coffee in a small cup, the band painted like Hebron glaze
    const cup = 'M46 72H194C194 138 176 184 150 188H90C64 184 46 138 46 72Z';
    return vol(oval(120, 200, 104, 34), C.pale, C.paleD, 4, 12) + fill(oval(120, 192, 58, 14), C.paleD)
      + `<path fill="none" stroke="${C.paleD}" stroke-width="17" d="M184 92C222 80 240 104 224 128C212 146 190 150 172 150"/>`
      + duo(cup, C.pale, C.paleD, 'M150 60H200V200H136Q150 140 150 60Z') + clip(cup, fill(rect(40, 104, 170, 40), C.cobalt) + fill('M150 104H200V144H146Z', C.cobaltD) + [56, 92, 128, 164].map(x => fill(poly([[x, 124], [x + 14, 111], [x + 28, 124], [x + 14, 137]]), C.yellow)).join(''))
      + fill(oval(120, 72, 74, 24), C.pale) + fill(oval(120, 74, 62, 17), C.choc) + clip(oval(120, 74, 62, 17), fill(oval(104, 80, 62, 17), '#7A4B30'));
  },
  meat: () => { // a steak on the bone
    const d = 'M52 56C96 22 172 18 212 60C250 100 240 160 196 176C160 188 156 206 128 222C88 244 34 222 20 170C10 128 18 82 52 56Z';
    const inner = 'M66 72C104 44 168 42 198 74C224 102 216 146 186 158C152 170 142 192 118 204C88 218 50 202 40 162C32 128 38 92 66 72Z';
    return vol(d, C.cream, C.creamD, 8, 16) + vol(inner, C.meat, C.meatD, 14, 10) + vol(oval(84, 112, 25, 22), C.cream, C.creamD, 7, 5) + fill(oval(82, 110, 9, 8), C.meatD) + line('M124 96Q150 82 178 98', C.pink, 9) + line('M122 128Q148 114 174 130', C.pink, 9) + line('M80 162Q100 150 118 160', C.pink, 9);
  },
};

/** A carrot, a leaf and a cucumber are shared by the crate and the basket. */
export const greens = { leaf };
