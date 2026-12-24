// Draws the first-run picture: terraced hills, a stone town with its roof tanks, and the road to it, with a shared taxi on the way.
//   node scripts/art/hills.mjs      writes flat/welcome-hills.svg and assets/welcome-hills.jpg; needs what scripts/art/flat.mjs needs
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { draw } from './flat.mjs';
import { C, clip, fill, line, move, oval, poly, rect, resetIds, seeded, vol } from './kit.mjs';
import { vehicles } from './objects-vehicles.mjs';

const W = 1170, H = 1380;
const P = { sky: '#C9DAFF', skyLow: '#E6EEFF', cloud: '#F6F9FF', far: '#A8BDF1', farD: '#93ABE8', near: '#7F9ADD', nearD: '#6C88CF',
  grass: '#A9BE78', grassD: '#8AA35C', field: '#8DAA5E', fieldD: '#6E8C45', soil: '#DDB87F', soilD: '#C39A5E', wall: '#F7EAD2', wallD: '#CDB48A',
  stone: '#FBEFD8', stoneD: '#DFC59B', stone2: '#F2DDB8', stone2D: '#CFAF80', pane: '#3A4C80', crown: '#6F9158', crownD: '#4C6E40', cypress: '#3F6B4A', cypressD: '#2C5038', road: '#3A4870' };

// ---------- the land ----------
/** A smooth line through points, sampled: [[x, y, width?], ...]. */
const spline = (points, steps = 24) => {
  const out = [], at = i => points[Math.max(0, Math.min(points.length - 1, i))];
  for (let i = 0; i < points.length - 1; i++) for (let s = 0; s < steps; s++) {
    const t = s / steps, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    out.push(b.map((_, k) => .5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)));
  }
  return [...out, points.at(-1)];
};
const path = points => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
const hill = crest => `${path(spline(crest))}V${H}H${crest[0][0]}Z`;
/** Dry stone terraces: bands that follow the crest and flatten as they come down, each ending in a wall. */
const terraces = (crest, steps, bands, wall) => {
  const top = spline(crest), mean = top.reduce((n, p) => n + p[1], 0) / top.length;
  let y = 0;
  return steps.map((step, i) => {
    y += step;
    const flat = 1 - Math.min(.75, i * .13), edge = top.map(([x, v]) => [x, mean + (v - mean) * flat + y]);
    return fill(`${path(edge)}V${H}H${crest[0][0]}Z`, bands[i % bands.length]) + line(path(edge), P.wallD, wall + 5, 'butt') + line(path(edge.map(([x, v]) => [x, v - wall * .4])), P.wall, wall, 'butt');
  }).join('');
};
/** A road that narrows with distance. */
const ribbon = (points, extra = 0) => {
  const s = spline(points), left = [], right = [];
  s.forEach(([x, y, w], i) => {
    const a = s[Math.max(0, i - 1)], b = s[Math.min(s.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy) || 1;
    // Seen from low down the road is wide where it crosses the view and narrow where it climbs, so its edges move up and down more than sideways.
    const half = w / 2 + extra, ox = -dy / n * half, oy = dx / n * half * .62;
    left.push([x + ox, y + oy]); right.push([x - ox, y - oy]);
  });
  return `${path(left)}${path(right.reverse()).replace('M', 'L')}Z`;
};
const dashes = (points, from, to) => {
  const s = spline(points, 60), marks = [];
  let run = 0;
  for (let i = Math.floor(s.length * from); i < s.length * to; i++) {
    const [x, y, w] = s[i], [px, py] = s[i - 1] ?? s[i];
    run += Math.hypot(x - px, y - py) / w;
    if (run % 1 < .42) marks.push([x, y, w, run]);
  }
  return marks.map(([x, y, w]) => { const i = s.findIndex(p => p[0] === x && p[1] === y), [qx, qy] = s[Math.min(s.length - 1, i + 1)]; return line(`M${x.toFixed(1)} ${y.toFixed(1)}L${qx.toFixed(1)} ${qy.toFixed(1)}`, C.white, (w * .055).toFixed(1), 'butt'); }).join('');
};

// ---------- what stands on it ----------
const olive = (x, y, s) => move(x, y, fill('M-6 0C-4-14-16-22-20-36L-8-34C-4-26 0-26 4-36L16-34C8-22 8-12 10 0Z', C.brown) + fill('M2 0C2-14 0-20 4-36L16-34C8-22 8-12 10 0Z', C.brownD) + fill(oval(3, 1, 34, 5), P.crownD)
  + vol(`${oval(-26, -54, 26, 22)}`, P.crown, P.crownD, 10, 8) + vol(oval(26, -52, 27, 22), P.crown, P.crownD, 14, 8) + vol(oval(-2, -72, 33, 26), P.crown, P.crownD, 13, 10), 0, s);
const cypress = (x, y, s) => move(x, y, fill(rect(-3, -12, 6, 14), C.brownD) + fill('M0-124C16-96 18-52 16-26Q14-8 0-8T-16-26C-18-52-16-96 0-124Z', P.cypress) + fill('M0-124C16-96 18-52 16-26Q14-8 0-8C8-40 8-84 0-124Z', P.cypressD), 0, s);
const tank = (x, y, dark) => fill(rect(x + 2, y - 6, 3, 7) + rect(x + 17, y - 6, 3, 7), P.stone2D) + fill(rect(x, y - 24, 22, 19, 4), dark ? C.slate : C.white) + fill(rect(x + 14, y - 24, 8, 19, [0, 4, 4, 0]), dark ? C.slateD : C.paleD);
const heater = (x, y) => fill(poly([[x, y], [x + 10, y - 20], [x + 38, y - 20], [x + 28, y]]), C.cobaltD) + fill(rect(x + 8, y - 29, 32, 10, 5), C.white) + fill(rect(x + 28, y - 29, 12, 10, [0, 5, 5, 0]), C.paleD);
/** A flat-roofed stone house: front lit, one side in shade. */
const house = (x, y, w, h, { side = w * .26, warm = false, roof = '', door = false, rows = 1, cols = 2, extra = 0 } = {}) => {
  const [l, d] = warm ? [P.stone2, P.stone2D] : [P.stone, P.stoneD], ww = Math.min(15, w * .14), gap = w / cols;
  let marks = '';
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const wx = x + gap * (c + .5) - ww / 2, wy = y - h + 20 + r * 40;
    marks += door && r === rows - 1 && c === 0 ? fill(rect(wx - 2, y - 34, ww + 5, 34, [9, 9, 0, 0]), C.cobalt) : fill(rect(wx, wy, ww, 22, [ww / 2, ww / 2, 0, 0]), P.pane);
  }
  const top = y - h, on = { t: tank(x + w * .12, top), T: tank(x + w * .55, top, true), h: heater(x + w * .3, top), b: tank(x + w * .08, top) + tank(x + w * .08 + 27, top, true) }[roof] ?? '';
  return on + fill(rect(x, top, w, h + extra), l) + fill(rect(x + w, top, side, h + extra), d) + fill(rect(x - 3, top - 5, w + 3, 9), P.wall) + fill(rect(x + w, top - 5, side + 3, 9), P.wallD) + marks;
};
const minaret = (x, y) => fill(rect(x, y - 172, 26, 172), P.stone) + fill(rect(x + 17, y - 172, 9, 172), P.stoneD) + fill(rect(x - 7, y - 134, 40, 10, 2), P.wall) + fill(rect(x + 17, y - 134, 16, 10, 2), P.wallD) + fill(rect(x + 8, y - 164, 8, 22, [4, 4, 0, 0]), P.pane)
  + fill(`M${x - 3} ${y - 172}Q${x - 3} ${y - 194} ${x + 13} ${y - 206}Q${x + 29} ${y - 194} ${x + 29} ${y - 172}Z`, C.leaf) + fill(`M${x + 16} ${y - 172}Q${x + 20} ${y - 194} ${x + 13} ${y - 206}Q${x + 29} ${y - 194} ${x + 29} ${y - 172}Z`, C.leafD) + line(`M${x + 13} ${y - 206}V${y - 218}`, C.leafD, 3);

export function hills() {
  resetIds();
  const townCrest = [[-40, 900], [140, 850], [340, 770], [560, 700], [760, 676], [940, 716], [1090, 780], [1230, 810]];
  const leftCrest = [[-60, 800], [90, 812], [260, 880], [440, 960], [640, 1010], [860, 1030], [1230, 1060]];
  const frontCrest = [[-60, 1130], [160, 1096], [420, 1060], [700, 1010], [960, 940], [1230, 890]];
  const climb = [[985, 1010, 74], [840, 972, 60], [640, 944, 50], [520, 905, 42], [560, 862, 34], [690, 834, 28], [770, 800, 23], [742, 768, 18], [716, 748, 15]];
  const near = [[-120, 1262, 190], [120, 1246, 182], [420, 1214, 168], [700, 1176, 150], [930, 1122, 122], [1050, 1070, 98], [1040, 1032, 82], [985, 1010, 74]];
  const next = seeded(41), trees = (list, s) => list.map(([x, y]) => olive(x, y, s * (.92 + next() * .2))).join('');
  const car = (x, y, scale, tilt) => move(x, y, vehicles.van(), tilt, scale);
  const inside = hill(townCrest);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
    + fill(rect(0, 0, W, H), P.sky) + fill(hill([[-40, 470], [260, 440], [640, 452], [900, 420], [1230, 440]]), P.skyLow)
    + fill(rect(70, 372, 250, 26, 13) + rect(130, 346, 130, 40, 20), P.cloud) + fill(rect(930, 300, 200, 24, 12) + rect(970, 276, 96, 36, 18), P.cloud)
    // Three ridges, bluer with distance.
    + fill(hill([[-40, 590], [120, 540], [290, 566], [470, 512], [660, 560], [860, 506], [1040, 548], [1230, 500]]), P.far) + clip(hill([[-40, 590], [120, 540], [290, 566], [470, 512], [660, 560], [860, 506], [1040, 548], [1230, 500]]), fill('M120 520L240 700H700L470 500L560 760H1000L860 490L1230 800V480H1100L1040 560Z', P.farD))
    + fill(hill([[-40, 660], [150, 640], [340, 600], [520, 650], [760, 640], [960, 590], [1230, 640]]), P.near) + clip(hill([[-40, 660], [150, 640], [340, 600], [520, 650], [760, 640], [960, 590], [1230, 640]]), fill('M340 590L470 800H1000L960 580L1230 900V600Z', P.nearD))
    // The town's hill.
    + fill(inside, P.grass) + clip(inside, terraces(townCrest, [44, 46, 50, 54, 58], [P.soil, P.grassD, P.grass, P.soil, P.grassD], 6))
    + cypress(420, 742, .9) + cypress(452, 734, 1.1) + cypress(1062, 780, 1.05) + cypress(1094, 792, .85)
    + minaret(880, 712)
    + house(566, 706, 74, 74, { roof: 't' }) + house(660, 690, 78, 92, { warm: true, roof: 'h', rows: 2 }) + house(786, 692, 72, 78, { roof: 'T' }) + house(920, 724, 82, 82, { warm: true, roof: 'b' }) + house(500, 742, 82, 70, { warm: true, roof: 'T' })
    + house(596, 746, 88, 76, { roof: 'h', door: true }) + house(792, 742, 92, 84, { warm: true, roof: 't', rows: 1 }) + house(934, 768, 92, 78, { roof: 'T', door: true })
    + cypress(906, 776, .8)
    // The hill between, in olives.
    + fill(hill(leftCrest), P.field) + clip(hill(leftCrest), terraces(leftCrest, [52, 58, 66, 76], [P.soil, P.fieldD, P.field, P.soil], 7))
    + clip(`${rect(0, 0, W, H)}`, fill(ribbon(climb, 5), P.wall) + fill(ribbon(climb), P.road) + dashes(climb, .02, .72))
    + trees([[92, 838], [196, 872], [306, 926]], .72) + trees([[52, 912], [170, 940], [286, 984], [410, 1012]], .86)
    + trees([[872, 900], [1000, 912], [1112, 934]], .8)
    // The near slope and the road the taxi is on.
    + fill(hill(frontCrest), P.grass) + clip(hill(frontCrest), terraces(frontCrest, [64, 150, 90], [P.soil, P.grassD, P.soil], 9))
    + fill(ribbon(near, 9), P.wall) + fill(ribbon(near), P.road) + dashes(near, 0, .93)
    + trees([[610, 1092], [760, 1070]], 1.15) + trees([[1120, 1190]], 1.5) + trees([[250, 1130]], 1.2)
    + trees([[60, 1386], [520, 1400], [930, 1356]], 1.9)
    + fill('M300 1268L620 1226L650 1244L330 1290Z', '#27345A') + car(316, 1075, 1.16, -7)
    // The place it is going.
    + fill(oval(716, 750, 40, 11), P.wallD) + move(716, 750, fill(PIN(0), C.pale) + clip(PIN(0), fill('M0-420H200V40H0Z', C.paleD)) + fill(PIN(14), C.cobalt) + clip(PIN(14), fill('M34-420H240V60H-10Q60-120 34-420Z', C.cobaltD)) + vol(oval(0, -238, 38), C.yellow, C.yellowD, 14, 10))
    + '</svg>\n';
}
/** The end mark of the map, tall: its tip at 0,0; `inset` draws it inside its own rim. */
function PIN(inset) {
  const r = 104 - inset, cy = -238, tip = -inset * 1.9;
  return `M${-r} ${cy}A${r} ${r} 0 0 1 ${r} ${cy}C${r} ${cy + r * .95} ${r * .3} ${tip - r * .4} 0 ${tip}C${-r * .3} ${tip - r * .4} ${-r} ${cy + r * .95} ${-r} ${cy}Z`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = file => fileURLToPath(new URL(file, import.meta.url)), svg = hills(), png = at('./flat/hills.tmp.png');
  writeFileSync(at('./flat/welcome-hills.svg'), svg);
  writeFileSync(png, draw(svg, W));
  try { execFileSync('python3', ['-c', `import sys
from PIL import Image
Image.open(sys.argv[1]).convert('RGB').save(sys.argv[2], 'JPEG', quality=80, optimize=True, progressive=True)`, png, at('../../assets/welcome-hills.jpg')]); } finally { rmSync(png); }
  console.log('assets/welcome-hills.jpg');
}
