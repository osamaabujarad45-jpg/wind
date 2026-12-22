import { C, PI, TAU, THREE, ball, bend, blobShape, cyl, gloss, grains, group, lump, mat, mesh, noise, outline, place, puck, rbox, ring, rng, roundRect, slab, sweep, turned } from './kit.js';

const seeds = (n, seed, at, color = '#F9EBC8', size = 0.05) => { // small grains scattered on a dome; `at(u, a)` returns [position, normal]
  const r = rng(seed), g = ball(1, 12), m = mat(color, { roughness: 0.6 });
  return Array.from({ length: n }, (_, i) => {
    const [p, normal] = at(Math.sqrt((i + 0.5) / n), i * 2.39996 + r() * 0.5), s = mesh(g, m, p, [0, 0, 0], [size * 0.62, size * 0.36, size]);
    s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...normal).normalize()); s.rotateY(r() * TAU);
    return s;
  });
};
const leafShape = (l, w) => outline(s => { s.moveTo(0, 0); s.quadraticCurveTo(w, l * 0.35, 0, l); s.quadraticCurveTo(-w, l * 0.35, 0, 0); });
const leaf = (l = 0.6, w = 0.34, color = C.leaf, curl = 0.25) => mesh(bend(slab(leafShape(l, w), 0.05, 0.022, { seg: 20 }), v => { v.z += curl * (v.y / l) ** 2 * l - Math.abs(v.x) * 0.25; }), mat(color));
const ruffle = (r, y, color, waves = 11, amp = 0.09, t = 0.05) => mesh(bend(turned([[0, -t], [r * 0.9, -t], [r, 0], [r * 0.9, t], [0, t]], { hard: true, seg: 220 }), v => { const a = Math.atan2(v.z, v.x), q = Math.hypot(v.x, v.z) / r; v.y += Math.sin(a * waves) * amp * q ** 3; v.x *= 1 + Math.sin(a * 7) * 0.03 * q; v.z *= 1 + Math.sin(a * 7) * 0.03 * q; }), mat(color), [0, y, 0]);

const burger = () => {
  const crust = mat('#DE9343', { roughness: 0.38, clearcoat: 0.6 }), inside = mat(C.dough), sesame = mat('#FFF1CF');
  const top = turned([[0, 0], [0.98, 0], [1.05, 0.1], [1.03, 0.3], [0.86, 0.56], [0.52, 0.75], [0, 0.82]]);
  return group(
    mesh(turned([[0, 0], [0.8, 0], [0.98, 0.1], [1, 0.22], [0.96, 0.32], [0, 0.32]]), crust),
    ruffle(1.12, 0.4, C.leaf), mesh(bend(puck(1.08, 0.36, 0.16, 140), v => { const k = 1 + 0.012 * noise(v.x * 9, v.y * 9, v.z * 9); v.x *= k; v.z *= k; }), mat('#7A4326', { roughness: 0.75 }), [0, 0.42, 0]),
    mesh(bend(new THREE.BoxGeometry(1.78, 0.07, 1.78, 40, 1, 40), v => { const q = Math.max(0, Math.hypot(v.x, v.z) - 0.9); v.y -= q * 0.7 + q * q * 1.2; }), gloss('#FFC23A', { roughness: 0.4 }), [0, 0.845, 0], [0, 0.55, 0]),
    [[0.38, 0.2], [-0.42, 0.3], [0.02, -0.45]].map(([x, z]) => mesh(puck(0.6, 0.13, 0.05), gloss(C.tomato), [x, 0.83, z])),
    ruffle(1.06, 0.98, '#84BE55', 13, 0.07),
    place(group(mesh(top, crust), grains(top, 64, 3, () => { const g = mesh(ball(1, 12), sesame, [0, 0, 0], [0, 0, 0], [0.045, 0.024, 0.075]); g.userData.gap = 0.15; return g; }, (_, n) => n.y > 0.32)), [0, 1.04, 0]), mesh(puck(0.96, 0.05, 0.02), inside, [0, 1.01, 0]),
  );
};
const shawarma = () => {
  const wrapAt = t => 0.5 + 0.12 * t, r = rng(9);
  return place(group(
    mesh(bend(cyl(0.6, 0.47, 2.2, 90, true), v => { const a = Math.atan2(v.z, v.x); const k = 1 + 0.035 * Math.sin(a * 2 + v.y * 2.4); v.x *= k; v.z *= k; }), mat('#EFC98B', { roughness: 0.7 }), [0, 1.1, 0]),
    mesh(bend(cyl(0.66, 0.6, 0.5, 90, true), v => { const a = Math.atan2(v.z, v.x); v.y += 0.12 * Math.sin(a + 0.6); }), mat('#F6D69C', { roughness: 0.7 }), [0, 2.05, 0]),
    seeds(26, 5, (u, a) => [[Math.cos(a) * 0.6, 0.95 + u * 1.2, Math.sin(a) * 0.6], [Math.cos(a), 0, Math.sin(a)]], '#A8622B', 0.075),
    Array.from({ length: 26 }, (_, i) => { const a = i * 2.4, q = Math.sqrt(r()) * 0.45; return mesh(rbox(0.3, 0.13, 0.18, 0.055), mat(['#A85B30', '#8D4727', '#C17440'][i % 3], { roughness: 0.6 }), [Math.cos(a) * q, 2.24 + r() * 0.2 - q * 0.2, Math.sin(a) * q], [r() * 2, r() * 3, r()]); }),
    [0, 1, 2, 3, 4].map(i => mesh(ball(0.2, 24), gloss(i % 2 ? C.tomato : '#7CB650', { roughness: 0.4 }), [Math.cos(i * 1.3 + 0.4) * 0.42, 2.32, Math.sin(i * 1.3 + 0.4) * 0.42], [i, i, 0], [1, 0.5, 0.8])),
    [0, 1, 2].map(i => place(leaf(0.44, 0.3, C.leafDeep), [Math.cos(i * 2 + 1.6) * 0.36, 2.26, Math.sin(i * 2 + 1.6) * 0.36], [0.4, -i * 2, 0.2])),
    // paper sleeve with a torn, folded edge
    mesh(bend(cyl(0.68, 0.5, 1.36, 160, true), v => { const a = Math.atan2(v.z, v.x), top = v.y > 0 ? 1 : 0; v.y += top * (0.07 * Math.sin(a * 5) + 0.22 * Math.sin(a - 0.7)); const f = 1 + 0.02 * Math.sin(a * 24); v.x *= f; v.z *= f; }), mat(C.clay, { roughness: 0.8, clearcoat: 0 }), [0, 0.62, 0]),
    mesh(bend(cyl(0.65, 0.625, 0.16, 160, true), v => { const a = Math.atan2(v.z, v.x); v.y += 0.12 * Math.sin(a - 0.7); }), mat(C.cream, { roughness: 0.8 }), [0, 0.86, 0], [0, 0, 0], 1.03),
    mesh(ball(0.5), mat(C.clay, { roughness: 0.8, clearcoat: 0 }), [0, -0.05, 0], [0, 0, 0], [1, 0.36, 1]),
  ), [0, 0, 0], [0.12, 0.3, -0.5]);
  void wrapAt;
};
const loafScore = (x, z) => Math.max(...[-0.62, -0.2, 0.22, 0.64].map(c => Math.exp(-(((x - c) - z * 0.25) ** 2) / 0.006)));
const bread = () => group(
  mesh(lump(v => { const s = v.y > 0 ? loafScore(v.x * 1.02, v.z) * Math.min(1, v.y * 1.6) : 0, k = 1 - s * 0.1 + 0.012 * noise(v.x * 5, v.y * 5, v.z * 5); v.x *= 1.62 * k; v.y = v.y < -0.4 ? -0.4 - (v.y + 0.4) * -0.12 : v.y; v.y *= 0.72 * k; v.z *= 0.74 * k; }, 90), mat(C.crust, { roughness: 0.5, clearcoat: 0.35 })),
  [-0.62, -0.2, 0.22, 0.64].map(c => mesh(sweep(Array.from({ length: 9 }, (_, i) => { const z = -0.44 + i * 0.11, x = c * 1.62 + z * 0.55; return [x, 0.7 * Math.sqrt(Math.max(0, 1 - (x / 1.62) ** 2 - (z / 0.74) ** 2)), z]; }), t => 0.004 + 0.085 * Math.sin(PI * t), { flat: 0.8 }), mat('#F8E3B8', { roughness: 0.9 }), [0, -0.035, 0])),
);
const cake = () => {
  const drip = blobShape(Array.from({ length: 26 }, (_, i) => { const a = i / 26 * TAU, r = i % 2 ? 1.02 : 1.0; return [Math.cos(a) * r, Math.sin(a) * r]; })), h = [0.42, 0.2, 0.52, 0.3, 0.44, 0.24, 0.36, 0.5, 0.26, 0.4, 0.22, 0.46];
  return group(
    mesh(puck(1.36, 0.1, 0.045), mat(C.white)), mesh(puck(1, 0.46, 0.09), mat('#F8D9A0'), [0, 0.1, 0]), mesh(puck(1.01, 0.12, 0.05), mat('#FFF4EA'), [0, 0.52, 0]), mesh(puck(1, 0.5, 0.1), mat('#F8D9A0'), [0, 0.6, 0]),
    mesh(slab(drip, 0.16, 0.07), gloss('#F08BA5', { roughness: 0.3 }), [0, 1.12, 0], [PI / 2, 0, 0]),
    h.map((l, i) => { const a = i / h.length * TAU + 0.1; return mesh(sweep([[0, 0, 0], [0, -l / 2, 0], [0, -l, 0]], t => 0.115 + 0.02 * t), gloss('#F08BA5', { roughness: 0.3 }), [Math.cos(a) * 0.99, 1.12, Math.sin(a) * 0.99]); }),
    h.map((l, i) => { const a = i / h.length * TAU + 0.1; return mesh(ball(0.137, 24), gloss('#F08BA5', { roughness: 0.3 }), [Math.cos(a) * 0.99, 1.12 - l, Math.sin(a) * 0.99]); }),
    Array.from({ length: 7 }, (_, i) => { const a = i / 7 * TAU + 0.3; return group(mesh(turned([[0, 0.3], [0.06, 0.24], [0.16, 0.12], [0.2, 0], [0, 0]]), mat('#FFFDF8'), [Math.cos(a) * 0.68, 1.18, Math.sin(a) * 0.68]), mesh(ball(0.14, 32), gloss('#D22B34', { roughness: 0.15 }), [Math.cos(a) * 0.68, 1.5, Math.sin(a) * 0.68])); }),
  );
};
const coffee = () => group(
  mesh(turned([[0, 0], [0.56, 0], [0.6, 0.04], [0.8, 1.7], [0.8, 1.74]], { hard: true }), mat(C.white)),
  mesh(cyl(0.795, 0.7, 0.74, 96, true), mat(C.clay, { roughness: 0.8, clearcoat: 0 }), [0, 0.96, 0], [0, 0, 0], 1.02),
  mesh(turned([[0.8, 0], [0.88, 0.02], [0.88, 0.12], [0.82, 0.15], [0.8, 0.28], [0.72, 0.33], [0.66, 0.28], [0, 0.26]], { hard: true }), mat(C.ink, { roughness: 0.4 }), [0, 1.7, 0]),
  mesh(rbox(0.22, 0.04, 0.1, 0.018), mat('#15110F'), [-0.2, 2.02, 0.5]),
  mesh(lump(v => { v.x *= 0.17; v.y *= 0.1; v.z *= 0.24; v.y -= Math.exp(-((v.x) ** 2) / 0.0008) * Math.max(0, v.y) * 0.7; }, 24), mat(C.choc, { roughness: 0.4 }), [0.98, 0.1, 0.62], [0, 0.7, 0]),
  mesh(lump(v => { v.x *= 0.17; v.y *= 0.1; v.z *= 0.24; v.y -= Math.exp(-((v.x) ** 2) / 0.0008) * Math.max(0, v.y) * 0.7; }, 24), mat(C.choc, { roughness: 0.4 }), [0.72, 0.1, 0.95], [0, -0.5, 0]),
);
export const apple = (color = '#D8322C') => group(
  mesh(turned([[0, 0.16], [0.14, 0.06], [0.36, 0], [0.66, 0.18], [0.9, 0.66], [0.94, 1.08], [0.76, 1.42], [0.44, 1.54], [0.18, 1.44], [0, 1.28]]), gloss(color, { roughness: 0.25 })),
  mesh(sweep([[0, 1.26, 0], [0.02, 1.55, 0], [0.12, 1.82, 0]], t => 0.045 + 0.02 * t), mat(C.brown)), place(leaf(0.62, 0.36, C.leaf, 0.3), [0.06, 1.62, 0], [0.5, 0.4, -1.1]),
);
export const tomato = () => group(
  mesh(lump(v => { const a = Math.atan2(v.z, v.x), q = Math.hypot(v.x, v.z), k = 1 - 0.045 * Math.abs(Math.sin(a * 3)) * q; v.x *= 1.04 * k; v.z *= 1.04 * k; v.y = v.y * 0.82 - Math.exp(-(q * q) / 0.05) * Math.sign(v.y) * 0.12; }, 60), gloss(C.tomato, { roughness: 0.2 }), [0, 0.8, 0]),
  Array.from({ length: 6 }, (_, i) => place(leaf(0.56, 0.17, C.leafDeep, -0.5), [0, 1.5, 0], [0, 0, 0]).rotateY(i / 6 * TAU).rotateX(1.35)), mesh(sweep([[0, 1.48, 0], [0.02, 1.66, 0], [0.09, 1.82, 0]], 0.055), mat(C.leafDeep)),
);
const cucumber = () => mesh(sweep([[-1, 0, 0], [-0.4, 0.08, 0.04], [0.4, 0.08, 0.04], [1, 0, 0]], t => 0.23 * Math.sqrt(Math.max(0.001, 1 - (2 * t - 1) ** 8))), gloss('#4C8A38', { roughness: 0.35 }));
const aubergine = () => group(mesh(sweep([[0, 0, 0], [0.02, 0.5, 0], [0.1, 1.1, 0], [0.24, 1.6, 0]], t => (0.42 - 0.24 * t ** 1.6) * Math.sqrt(Math.max(0.001, 1 - (1 - Math.min(1, t * 3.2)) ** 2))), gloss('#4B2A55', { roughness: 0.15 })), mesh(ball(0.23, 28), mat(C.leafDeep), [0.24, 1.6, 0], [0, 0, -0.2], [1, 0.55, 1]), mesh(sweep([[0.25, 1.66, 0], [0.3, 1.86, 0]], 0.065), mat(C.leafDeep)));
const carrot = () => group(mesh(sweep([[0, 0, 0], [0, 0.6, 0], [0, 1.3, 0]], t => 0.05 + 0.19 * t ** 0.8 - (t > 0.93 ? (t - 0.93) * 2.2 : 0)), mat('#EE7F2D')), [0, 1, 2, 3].map(i => place(leaf(0.7, 0.16, C.leaf, 0.3), [0, 1.26, 0], [0.25, i * 1.6, 0.1])));
const basket = () => {
  const weave = mat(C.clay, { roughness: 0.5 }), bars = [];
  for (let i = -4; i <= 4; i++) for (const s of [-1, 1]) bars.push(mesh(rbox(0.13, 0.66, 0.07, 0.03), weave, [i * 0.28, 0.44, s * 0.79], [s * 0.13, 0, 0]));
  for (let i = -2; i <= 2; i++) for (const s of [-1, 1]) bars.push(mesh(rbox(0.07, 0.66, 0.13, 0.03), weave, [s * 1.26, 0.44, i * 0.28], [0, 0, -s * 0.13]));
  return group(bars,
    mesh(rbox(2.42, 0.14, 1.5, 0.065), weave, [0, 0.08, 0]),
    [[0, 0.86, 2.86, 1.86], [0, 0.42, 2.62, 1.68]].map(([, y, w, d], i) => { const o = roundRect(w, d, 0.26); o.holes.push(new THREE.Path(roundRect(w - 0.2, d - 0.2, 0.18).getPoints(12).reverse())); return mesh(slab(o, i ? 0.1 : 0.2, 0.045), weave, [0, y, 0], [PI / 2, 0, 0]); }),
    mesh(sweep([[-1.36, 0.92, 0], [-1.22, 1.7, 0], [-0.6, 2.2, 0], [0, 2.32, 0], [0.6, 2.2, 0], [1.22, 1.7, 0], [1.36, 0.92, 0]], 0.075), mat(C.ink)),
    mesh(rbox(2.3, 0.5, 1.4, 0.1), mat('#8E3417'), [0, 0.42, 0]),
    place(apple(), [-0.72, 0.5, 0.24], [0.1, 0, 0.15], 0.5), place(apple('#8DB63C'), [-0.2, 0.52, 0.36], [0.1, 1, -0.1], 0.46), place(tomato(), [0.38, 0.56, 0.36], [0, 0, 0], 0.4),
    place(mesh(sweep([[0, 0, 0], [0.12, 1, 0], [0.36, 1.9, 0]], t => 0.2 * Math.sqrt(Math.max(0.001, 1 - (2 * t - 1) ** 6))), mat(C.crust, { roughness: 0.6 })), [0.2, 0.5, -0.4], [0, 0, -0.2]),
    place(milkCarton(), [-0.55, 0.5, -0.34], [0, 0.3, 0.06], 0.52), place(cucumber(), [0.78, 0.98, 0], [0.3, 1, 0.5], 0.62), place(leaf(0.9, 0.5, C.leaf), [0.94, 0.7, -0.2], [0, 0.3, -0.5]), place(leaf(0.8, 0.46, C.leafDeep), [0.98, 0.7, 0.1], [0, 0.6, -0.8]),
  );
};
const produce = () => {
  const plank = mat(C.wood, { roughness: 0.75, clearcoat: 0 });
  return group(
    [0.16, 0.52].map(y => [[0, 0.86, 2.7, 0.08], [0, -0.86, 2.7, 0.08]].map(([x, z, w, d]) => mesh(rbox(w, 0.29, d, 0.035), plank, [x, y, z]))), [0.16, 0.52].map(y => [-1.31, 1.31].map(x => mesh(rbox(0.08, 0.29, 1.72, 0.035), plank, [x, y, 0]))),
    [-1.26, 1.26].map(x => [-0.8, 0.8].map(z => mesh(rbox(0.16, 0.86, 0.16, 0.04), mat(C.kraftDeep, { roughness: 0.8 }), [x, 0.42, z]))), mesh(rbox(2.5, 0.4, 1.6, 0.05), mat(C.brown), [0, 0.3, 0]),
    place(tomato(), [-0.86, 0.36, 0.42], [0.1, 0, 0.1], 0.5), place(tomato(), [-0.2, 0.4, 0.5], [0.2, 1, 0], 0.46), place(tomato(), [-0.6, 0.62, -0.1], [0, 2, -0.2], 0.48),
    place(aubergine(), [0.42, 0.62, 0.42], [0.1, 0.2, -1.1], 0.78), place(cucumber(), [0.3, 0.98, -0.12], [0.1, 0.3, 0.12], 0.8), place(cucumber(), [0.44, 0.88, -0.46], [0.1, 0.12, 0.05], 0.8),
    [0, 1, 2].map(i => place(carrot(), [-1.02 + i * 0.3, 0.42, -0.5], [-0.24, i, 0.16 - i * 0.1], 0.92)), Array.from({ length: 5 }, (_, i) => place(leaf(0.86, 0.5, i % 2 ? C.leaf : C.leafDeep, 0.35), [0.98 + (i % 2) * 0.1, 0.55, -0.4 + i * 0.16], [0.1, i * 1.3, -0.35])),
  );
};
const steakShape = s => blobShape([[-1.1, -0.1], [-0.95, 0.52], [-0.4, 0.82], [0.3, 0.72], [0.86, 0.42], [1.16, -0.04], [1.0, -0.5], [0.42, -0.62], [-0.2, -0.56], [-0.8, -0.58]].map(([x, y]) => [x * s, y * s]));
const meat = () => place(group(
  mesh(slab(steakShape(1), 0.42, 0.13), mat('#F7E3D3', { roughness: 0.45 })), mesh(slab(steakShape(0.86), 0.46, 0.05), gloss('#C23F3B', { roughness: 0.35 }), [0.01, 0.01, 0.01]),
  [[[-0.6, 0.3], [-0.25, 0.42], [0.1, 0.3]], [[-0.1, -0.2], [0.2, -0.05], [0.55, -0.18]], [[0.3, 0.3], [0.55, 0.2], [0.75, 0]], [[-0.3, 0.02], [-0.12, 0.1], [0.1, 0.06]]].map(l => mesh(sweep(l.map(([x, y]) => [x, y, 0.235]), t => 0.035 * Math.sin(PI * Math.min(0.97, Math.max(0.03, t))) + 0.004), mat('#F6D5C6'))),
  mesh(slab(blobShape([[-0.2, 0.1], [0, 0.17], [0.2, 0.08], [0.16, -0.13], [-0.05, -0.17], [-0.2, -0.08]]), 0.52, 0.06), mat('#FBF0E0'), [-0.62, -0.12, 0]), mesh(ball(0.085, 24), mat('#C98E75'), [-0.62, -0.12, 0.25], [0, 0, 0], [1.1, 0.9, 0.3]),
  place(leaf(0.62, 0.2, C.leafDeep, 0.3), [0.72, -0.42, 0.24], [0, 0, 0.9]), place(leaf(0.5, 0.18, C.leaf, 0.3), [0.72, -0.42, 0.24], [0, 0, 0.3]),
), [0, 0, 0], [-0.75, 0.2, 0.1]);

const pita = () => {
  const one = (y, seed, tilt = 0, x = 0) => place(group(mesh(lump(v => { v.y = Math.sign(v.y) * Math.abs(v.y) ** 0.55 * (0.13 + 0.035 * noise(v.x * 3 + seed, 0, v.z * 3)); const k = 1.15 + 0.03 * Math.sin(Math.atan2(v.z, v.x) * 3 + seed); v.x *= k; v.z *= k; }, 60), mat('#EFC88C', { roughness: 0.75 })),
    seeds(12, seed, (u, a) => [[Math.cos(a) * u * 0.86, 0.13 - u * u * 0.03, Math.sin(a) * u * 0.86], [Math.cos(a) * u * 0.3, 1, Math.sin(a) * u * 0.3]], '#B8732F', 0.13)), [x, y, 0], [tilt, seed, tilt / 2]);
  return group(one(0.14, 1), one(0.39, 2, 0.02, 0.06), one(0.64, 3, -0.02, -0.05), one(0.93, 4, 0.1, 0.07));
};
const kaakRing = () => [[-1.1, 0, 0], [-0.8, 0, 0.62], [0, 0, 0.74], [0.8, 0, 0.62], [1.1, 0, 0], [0.8, 0, -0.62], [0, 0, -0.74], [-0.8, 0, -0.62]];
const kaak = () => {
  const curve = new THREE.CatmullRomCurve3(kaakRing().map(p => new THREE.Vector3(...p)), true), r = rng(12), g = ball(1, 10), m = mat('#FBE9C0');
  return group(mesh(sweep(kaakRing(), 0.3, { closed: true, seg: 160, round: 36 }), mat('#D3853B', { roughness: 0.4, clearcoat: 0.5 })), Array.from({ length: 300 }, () => {
    const t = r(), p = curve.getPointAt(t), tan = curve.getTangentAt(t), side = new THREE.Vector3(-tan.z, 0, tan.x), a = PI * (0.12 + r() * 0.76), n = side.multiplyScalar(Math.cos(a)).add(new THREE.Vector3(0, Math.sin(a), 0));
    const s = mesh(g, m, p.addScaledVector(n, 0.3).toArray(), [0, 0, 0], [0.03, 0.02, 0.05]); s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n); s.rotateY(r() * TAU); return s;
  }));
};
const flat = (crust, top, extra) => group(mesh(lump(v => { const q = Math.hypot(v.x, v.z); v.y = v.y * 0.16 + (v.y > 0 ? 0.1 * Math.exp(-((q - 0.9) ** 2) / 0.008) : 0); v.x *= 1.3; v.z *= 1.3; }, 70), mat(crust, { roughness: 0.6 }), [0, 0.12, 0]), mesh(bend(puck(1.1, 0.09, 0.04, 160), v => { const a = Math.atan2(v.z, v.x), q = Math.hypot(v.x, v.z); const k = 1 + 0.03 * Math.sin(a * 5) * q; v.x *= k; v.z *= k; v.y += 0.018 * noise(v.x * 6, 1, v.z * 6); }), top, [0, 0.2, 0]), extra);
const scatter = (n, seed, R, make, y = 0.3) => { const r = rng(seed); return Array.from({ length: n }, (_, i) => { const a = i * 2.39996, q = Math.sqrt((i + 0.5) / n) * R; return make(Math.cos(a) * q, y, Math.sin(a) * q, r, i); }); };
const manakish = () => flat('#E9B871', mat('#5E7431', { roughness: 0.85, clearcoat: 0.3 }), [
  scatter(150, 4, 1.04, (x, y, z, r, i) => mesh(ball(1, 8), mat(i % 3 ? '#7E9440' : '#F6E8BE'), [x, y - 0.005, z], [r(), r(), r()], 0.024 + r() * 0.016)),
  [0, 1, 2].map(i => mesh(puck(0.21, 0.06, 0.025), gloss(C.tomato), [Math.cos(i * 2.1 + 0.5) * 0.6, 0.29, Math.sin(i * 2.1 + 0.5) * 0.6], [0.1, 0, 0.1])), [0, 1, 2, 3].map(i => place(leaf(0.4, 0.24, '#6FBF4A', 0.3), [Math.cos(i * 1.6 + 1.6) * 0.36, 0.33, Math.sin(i * 1.6 + 1.6) * 0.36], [-1.3, i * 2, 0]))]);
const pizza = () => flat('#DF9C4C', mat('#FFD069', { roughness: 0.4, clearcoat: 0.6 }), [
  [[0, 0], [0.62, 0.24], [-0.56, 0.42], [-0.36, -0.58], [0.4, -0.52], [0.1, 0.78], [-0.86, -0.12], [0.86, -0.28]].map(([x, z]) => mesh(puck(0.22, 0.07, 0.03), gloss('#C5392A', { roughness: 0.35 }), [x, 0.28, z], [0.05, 0, 0.05])),
  scatter(12, 8, 0.96, (x, y, z, r) => mesh(ring(0.07, 0.03, 24), gloss('#2F2B2B'), [x + 0.1, y + 0.03, z + 0.16], [PI / 2 + r() * 0.4, 0, 0])), scatter(8, 21, 0.9, (x, y, z, r) => place(leaf(0.28, 0.18, '#5FAE43', 0.2), [x - 0.1, y + 0.03, z - 0.14], [-1.35, r() * 6, 0])), scatter(16, 31, 1, (x, y, z, r) => mesh(ball(1, 14), mat('#FFF3CF'), [x, y - 0.01, z], [0, 0, 0], [0.1 + r() * 0.06, 0.03, 0.09 + r() * 0.05]))]);
const fries = () => {
  const r = rng(77), box = mat(C.clay, { roughness: 0.55 });
  const front = outline(s => { s.moveTo(-0.62, 0); s.lineTo(0.62, 0); s.lineTo(0.92, 1.5); s.quadraticCurveTo(0, 0.86, -0.92, 1.5); s.lineTo(-0.62, 0); }), back = outline(s => { s.moveTo(-0.62, 0); s.lineTo(0.62, 0); s.lineTo(0.98, 1.8); s.quadraticCurveTo(0, 2.05, -0.98, 1.8); s.lineTo(-0.62, 0); });
  return group(mesh(slab(front, 0.08, 0.035), box, [0, 0, 0.36], [0.06, 0, 0]), mesh(slab(back, 0.08, 0.035), box, [0, 0, -0.34], [-0.06, 0, 0]), [-1, 1].map(s => mesh(bend(rbox(0.07, 1.55, 0.72, 0.03, 8), v => { v.x += s * (v.y + 0.77) * 0.195; }), box, [s * 0.63, 0.77, 0])), mesh(rbox(1.24, 0.08, 0.7, 0.035), box, [0, 0.04, 0]),
    Array.from({ length: 30 }, (_, i) => { const x = -0.7 + (i % 10) * 0.155 + (r() - 0.5) * 0.06, z = -0.2 + Math.floor(i / 10) * 0.2, h = 1.35 + r() * 0.62 - Math.floor(i / 10) * 0.16; return mesh(rbox(0.145, h, 0.145, 0.035), mat(['#FFCF57', '#F9C043', '#FFD978'][i % 3], { roughness: 0.5 }), [x * 1.1, 0.72 + h / 2, z], [(r() - 0.5) * 0.12, r(), -x * 0.2 + (r() - 0.5) * 0.12]); }));
};
const glassMat = (color = '#EAF4F8', opacity = 0.32) => gloss(color, { transparent: true, opacity, roughness: 0.05, depthWrite: false, side: THREE.FrontSide });
const clear = m => { m.castShadow = false; m.userData.clear = true; return m; };
const juice = () => group(
  mesh(turned([[0, 0.12], [0.56, 0.12], [0.6, 0.18], [0.74, 1.5], [0, 1.5]], { hard: true }), gloss('#FF8000', { roughness: 0.18 })), mesh(puck(0.735, 0.05, 0.02), gloss('#FFA02C'), [0, 1.47, 0]),
  clear(mesh(turned([[0, 0], [0.62, 0], [0.67, 0.06], [0.85, 1.94], [0.82, 1.97], [0.79, 1.94]], { hard: true }), glassMat('#EAF4F8', 0.17))), mesh(ring(0.82, 0.03, 96), gloss('#F4FBFD', { transparent: true, opacity: 0.75 }), [0, 1.95, 0], [PI / 2, 0, 0]),
  mesh(sweep([[-0.12, 0.3, 0], [0.18, 1.6, 0], [0.32, 2.3, 0], [0.72, 2.56, 0]], 0.065), mat(C.clay)),
  place(group(mesh(puck(0.52, 0.12, 0.045), gloss('#F58A1F'), [0, -0.06, 0]), mesh(puck(0.46, 0.125, 0.01), mat('#FFF0CE'), [0, -0.0625, 0]), Array.from({ length: 8 }, (_, i) => mesh(slab(outline(s => { s.moveTo(0.05, 0.02); s.lineTo(0.38, 0.12); s.quadraticCurveTo(0.44, 0, 0.38, -0.12); s.lineTo(0.05, -0.02); s.lineTo(0.05, 0.02); }), 0.135, 0.02), gloss('#FFA62F'), [0, 0, 0], [PI / 2, 0, i / 8 * TAU]))), [-0.72, 1.92, 0.24], [PI / 2 - 0.1, 0.35, 0.3]),
);
const water = () => group(
  mesh(turned([[0, 0.06], [0.5, 0.06], [0.55, 0.12], [0.55, 1.3], [0.52, 1.62], [0, 1.62]], { hard: true }), gloss('#7FC4EE', { roughness: 0.1 })),
  clear(mesh(turned([[0, 0], [0.52, 0], [0.6, 0.08], [0.6, 0.34], [0.565, 0.4], [0.6, 0.46], [0.6, 1.42], [0.56, 1.72], [0.3, 2.06], [0.22, 2.14], [0.22, 2.3]], { hard: true }), glassMat('#CDEBFA', 0.45))),
  mesh(cyl(0.606, 0.606, 0.56, 96, true), mat(C.blue), [0, 0.98, 0]), mesh(ball(0.16, 32), mat(C.white), [-0.36, 0.98, 0.5], [0, -0.62, 0], [1, 1.25, 0.2]), mesh(cyl(0.609, 0.609, 0.05, 96, true), mat(C.white), [0, 0.76, 0]), mesh(cyl(0.609, 0.609, 0.05, 96, true), mat(C.white), [0, 1.2, 0]),
  mesh(puck(0.27, 0.27, 0.05), mat(C.blue), [0, 2.22, 0]),
);
export const milkCarton = () => group(mesh(rbox(1.1, 1.6, 1.1, 0.06), mat(C.white), [0, 0.8, 0]),
  mesh(bend(rbox(1.1, 0.56, 1.1, 0.05, 8), v => { const t = Math.max(0, v.y / 0.56 + 0.5); v.z *= 1 - 0.9 * t; }), mat(C.white), [0, 1.84, 0]), mesh(rbox(1.1, 0.26, 0.12, 0.035), mat(C.blue), [0, 2.2, 0]), mesh(rbox(1.112, 0.5, 1.112, 0.05), mat(C.blue), [0, 0.42, 0]),
  mesh(slab(blobShape([[0, 0.3], [0.2, 0], [0.16, -0.2], [0, -0.27], [-0.16, -0.2], [-0.2, 0]]), 0.06, 0.025), mat('#BFE0F6'), [0, 1.08, 0.55]), mesh(slab(blobShape([[0, 0.3], [0.2, 0], [0.16, -0.2], [0, -0.27], [-0.16, -0.2], [-0.2, 0]]), 0.06, 0.025), mat('#BFE0F6'), [-0.55, 1.08, 0], [0, PI / 2, 0]), mesh(puck(0.17, 0.16, 0.04), mat(C.blue), [0, 1.86, 0.36], [0.85, 0, 0]));
const cheese = () => {
  const holes = [[-0.2, 0.5, 0.52, 0.2], [0.5, 0.74, 0.72, 0.15], [0.62, 0.3, 0.8, 0.17], [0.08, 0.18, 0.62, 0.12], [-0.7, 0.62, 0.34, 0.11], [0.2, 0.98, 0.1, 0.2], [0.66, 0.98, -0.3, 0.16], [-0.3, 0.98, 0.04, 0.12]];
  let g = new THREE.BoxGeometry(2.3, 0.96, 2, 150, 60, 110);
  g = bend(g, v => { const t = (v.x + 1.15) / 2.3, w = 0.09 + 0.91 * t; v.z *= w; v.y += 0.48; v.x += 0.14 * (1 - (v.z / 1) ** 2) * t; for (const [x, y, z, r] of holes) { const d = Math.hypot(v.x - x, v.y - y, v.z - z); if (d < r) { const k = Math.sqrt(r * r - d * d) * 0.85; const top = y > 0.9; if (top) v.y -= k; else { v.z -= k * 0.9; v.x += k * 0.3; } } } }, 0.75);
  return group(mesh(g, mat('#FFCB45', { roughness: 0.42 })));
};
const egg = (at, tilt = [0, 0, 0], color = '#F3D2AE') => mesh(turned([[0, 0], [0.26, 0.05], [0.42, 0.3], [0.4, 0.62], [0.24, 0.96], [0, 1.08]]), mat(color, { roughness: 0.45 }), at, tilt);
const eggs = () => group(mesh(bend(rbox(2.7, 0.44, 1.7, 0.16, 10), v => { v.x *= 1 + v.y * 0.14; v.z *= 1 + v.y * 0.2; }), mat('#A9B7A0', { roughness: 0.95, clearcoat: 0 }), [0, 0.22, 0]),
  [-0.84, 0, 0.84].map(x => [-0.38, 0.38].map(z => mesh(ring(0.36, 0.09, 40), mat('#98A78F', { roughness: 0.95, clearcoat: 0 }), [x, 0.44, z], [PI / 2, 0, 0]))), [-0.84, 0, 0.84].map((x, i) => [-0.38, 0.38].map((z, j) => egg([x, 0.24, z], [0, 0, 0], (i + j) % 2 ? '#F7E4CE' : '#E9B98C'))));
const banana = () => { const one = turn => place(group(mesh(sweep([[-1.15, 0.72, 0], [-0.75, 0.2, 0], [-0.1, -0.08, 0], [0.62, 0.1, 0], [1.1, 0.62, 0]], t => 0.05 + 0.24 * Math.sin(PI * Math.min(1, Math.max(0, t * 0.94 + 0.03))) ** 0.55, { round: 6 + 30, flat: 0.92 }), mat('#FBD23F', { roughness: 0.4 })), mesh(sweep([[1.06, 0.58, 0], [1.22, 0.84, 0], [1.3, 1.02, 0]], 0.075), mat('#8F7A2B')), mesh(ball(0.07, 20), mat('#4B3A1A'), [-1.17, 0.75, 0])), [0, 0, 0], turn); return group(one([0.5, 0.12, 0]), one([0, -0.02, 0.03]), one([-0.5, -0.14, 0])); };
const potatoLump = (seed, s) => { const g = lump(v => { const k = 1 + 0.1 * noise(v.x * 1.4 + seed, v.y * 1.4, v.z * 1.4); v.x *= 1.05 * s * k; v.y *= 0.72 * s * k; v.z *= 0.78 * s * k; }, 50), eye = mat('#A97B45', { roughness: 0.9 });
  return group(mesh(g, mat('#D2A468', { roughness: 0.8, clearcoat: 0.05 })), grains(g, 16, seed + 3, () => { const m = mesh(ball(1, 10), eye, [0, 0, 0], [0, 0, 0], [0.055, 0.012, 0.03]); m.userData.gap = 0.26; return m; }, () => true)); };
const potato = () => group(place(potatoLump(1, 0.9), [-0.5, 0.62, 0.1], [0, 0.3, 0.1]), place(potatoLump(4, 0.8), [0.72, 0.55, 0.32], [0, -0.5, -0.1]), place(potatoLump(8, 0.78), [0.2, 1.18, -0.42], [0.2, 0.8, 0.1]));
const rice = () => { const cloth = mat('#E4CFA6', { roughness: 0.95, clearcoat: 0 }); return group(mesh(lump(v => { const t = (v.y + 1) / 2, a = Math.atan2(v.z, v.x), fold = 1 + 0.03 * Math.sin(a * 9) * t; v.x *= (1.04 - 0.14 * t) * fold; v.z *= (0.9 - 0.12 * t) * fold; v.y = Math.min(v.y, 0.55) * 0.95; v.y = Math.max(v.y, -0.8); }, 70), cloth, [0, 0.78, 0]),
  mesh(bend(ring(0.68, 0.16, 120), v => { const a = Math.atan2(v.y, v.x); v.z += 0.04 * Math.sin(a * 8); v.x *= 1.08; v.y *= 0.94; }), cloth, [0, 1.34, 0], [PI / 2, 0, 0]), mesh(lump(v => { v.x *= 0.66; v.z *= 0.58; v.y = v.y * 0.4 + 0.02 * noise(v.x * 14, v.y * 14, v.z * 14); }, 50), mat('#FFFCF2', { roughness: 0.8 }), [0, 1.32, 0]),
  scatter(150, 14, 0.6, (x, _, z, r) => mesh(ball(1, 8), mat('#FFFFFF'), [x, 1.33 + 0.4 * Math.sqrt(Math.max(0, 1 - (x / 0.66) ** 2 - (z / 0.6) ** 2)), z], [r() * 3, r() * 3, r()], [0.022, 0.022, 0.06])), mesh(slab(roundRect(0.86, 0.62, 0.12), 0.05, 0.02), mat(C.green), [-0.05, 0.68, 0.82], [-0.02, 0, 0]), place(leaf(0.4, 0.2, C.cream, 0), [-0.05, 0.5, 0.86], [0, 0, 0.3])); };
const oil = () => group(
  mesh(turned([[0, 0.05], [0.5, 0.05], [0.54, 0.1], [0.54, 1.02], [0, 1.02]], { hard: true }), gloss('#A7A528', { roughness: 0.15 })),
  clear(mesh(turned([[0, 0], [0.54, 0], [0.62, 0.08], [0.62, 1.26], [0.56, 1.5], [0.28, 1.78], [0.2, 1.92], [0.2, 2.36], [0.24, 2.38], [0.24, 2.46], [0.2, 2.48]], { hard: true }), glassMat('#8FA13A', 0.6))),
  mesh(puck(0.17, 0.34, 0.05), mat('#C79A63', { roughness: 0.9 }), [0, 2.38, 0]), mesh(cyl(0.627, 0.627, 0.72, 96, true), mat(C.cream), [0, 0.66, 0]), mesh(cyl(0.63, 0.63, 0.06, 96, true), mat(C.leafDeep), [0, 0.36, 0]), mesh(cyl(0.63, 0.63, 0.06, 96, true), mat(C.leafDeep), [0, 0.96, 0]),
  place(group(mesh(ball(0.14, 28), gloss('#5F7F2D'), [0, 0, 0], [0, 0, 0.3], [0.8, 1.05, 0.5]), place(leaf(0.3, 0.13, C.leafDeep, 0), [0.03, 0.1, 0.02], [0, 0, -0.7])), [-0.36, 0.64, 0.53], [0, -0.6, 0]),
  mesh(ball(0.2, 32), gloss('#5F7F2D'), [0.92, 0.2, 0.42], [0, 0, 1.2], [0.85, 1.15, 0.85]), mesh(ball(0.2, 32), gloss('#39402A'), [0.78, 0.2, 0.86], [0, 0.6, 1.3], [0.85, 1.15, 0.85]), place(leaf(0.62, 0.2, C.leafDeep, 0.2), [0.8, 0.3, 0.6], [-1.2, 0, -1]),
);
const drumstick = () => group(mesh(sweep([[0, 0, 0], [0.04, 0.5, 0], [0, 1.1, 0], [-0.04, 1.72, 0]], t => { const k = Math.min(1, Math.max(0, (t - 0.02) / 0.6)), e = k * k * (3 - 2 * k), r = 0.17 + 0.45 * e; return t > 0.66 ? r * Math.sqrt(Math.max(0.0004, 1 - ((t - 0.66) / 0.34) ** 2)) : r; }, { round: 40, seg: 140 }), mat('#C96F2B', { roughness: 0.32, clearcoat: 0.75 })), mesh(sweep([[0, 0.1, 0], [0, -0.36, 0], [0, -0.72, 0]], 0.1), mat('#FBF0DC')), mesh(ball(0.15, 24), mat('#FBF0DC'), [-0.09, -0.78, 0]), mesh(ball(0.15, 24), mat('#FBF0DC'), [0.09, -0.78, 0]));
const chicken = () => group(place(drumstick(), [-0.62, 0.42, 0.3], [0.1, 0.1, -0.72]), place(drumstick(), [0.86, 0.5, -0.45], [-0.1, 0.2, 0.62], 0.94), place(leaf(0.9, 0.46, C.leaf, 0.4), [0.4, 0.05, 0.66], [-1.2, 0.3, 0]), place(leaf(0.8, 0.4, C.leafDeep, 0.4), [0.7, 0.05, 0.5], [-1.25, 1.1, 0]));
const knafeh = () => group(mesh(turned([[0, 0], [1.24, 0], [1.46, 0.1], [1.5, 0.2], [1.42, 0.2], [1.22, 0.1], [0, 0.08]], { hard: true }), gloss(C.white)), mesh(puck(1.14, 0.22, 0.08), mat('#FFF7E4'), [0, 0.1, 0]), mesh(bend(puck(1.16, 0.26, 0.09, 200), v => { v.y += 0.016 * noise(v.x * 16, 2, v.z * 16); }), gloss('#F0811F', { roughness: 0.32 }), [0, 0.3, 0]),
  scatter(110, 41, 0.62, (x, _, z, r, i) => mesh(rbox(0.09, 0.05, 0.06, 0.018, 2), mat(['#7FA53A', '#93B84C', '#5F8A2C'][i % 3]), [x, 0.575 + r() * 0.03, z], [r(), r() * 6, r()])), scatter(60, 43, 1.08, (x, _, z, r) => mesh(sweep([[0, 0, 0], [0.09, 0.012, 0.02], [0.18, 0, 0]], 0.011, { seg: 6, round: 6 }), mat('#FFA348'), [x, 0.565, z], [0, r() * 6, 0])));
const cookie = () => { const one = (seed, at, turn) => place(group(mesh(lump(v => { v.y = v.y * 0.21 + 0.02 * noise(v.x * 7 + seed, 0, v.z * 7) * (v.y > 0 ? 1 : 0); const a = Math.atan2(v.z, v.x), k = 1 + 0.02 * Math.sin(a * 6 + seed); v.x *= k; v.z *= k; }, 60), mat('#D7964D', { roughness: 0.75 })), scatter(11, seed, 0.78, (x, _, z, r) => mesh(lump(v => { v.y *= 0.7; }, 8), gloss(C.choc, { roughness: 0.3 }), [x, 0.2 - (x * x + z * z) * 0.06, z], [r(), r() * 3, 0], 0.09 + r() * 0.05))), at, turn); return group(one(2, [-0.3, 0.22, 0.1], [0, 0, 0]), one(7, [0.44, 0.62, -0.16], [0.35, 1, -0.38])); };
const chocolate = () => place(group(mesh(rbox(1.5, 2.3, 0.22, 0.06), mat(C.choc, { roughness: 0.35, clearcoat: 0.6 }), [0, 1.15, 0]), [0, 1, 2].map(i => [0, 1, 2, 3].map(j => mesh(bend(rbox(0.42, 0.48, 0.16, 0.05, 6), v => { if (v.z > 0) { v.x *= 0.84; v.y *= 0.84; } }), mat('#5A331F', { roughness: 0.32, clearcoat: 0.7 }), [-0.47 + i * 0.47, 0.32 + j * 0.555, 0.15]))),
  mesh(bend(rbox(1.62, 1.24, 0.42, 0.06, 14), v => { if (v.y > 0.4) v.y += 0.06 * Math.sin(v.x * 14) + 0.1 * Math.sin(v.x * 3 + 1); }), mat(C.gold, { roughness: 0.3, metalness: 0.5 }), [0, 0.6, 0.02]), mesh(rbox(1.66, 0.92, 0.46, 0.06), mat(C.clay), [0, 0.45, 0.02]), mesh(ball(0.22, 32), mat(C.cream), [0, 0.48, 0.25], [0, 0, 0], [1.3, 1.3, 0.12])), [0, 0, 0], [-0.2, 0.1, -0.2]);

const plate = { az: -30, el: 42 };
export const food = {
  burger: () => ({ object: burger(), view: { el: 14 } }), shawarma: () => ({ object: shawarma(), view: { el: 14, az: 0 } }), bread: () => ({ object: bread(), view: { az: -30, el: 30 } }), cake: () => ({ object: cake(), view: { el: 24 } }), coffee: () => ({ object: coffee(), view: { az: 20, el: 14 } }),
  basket: () => ({ object: basket(), view: { az: -26, el: 22 } }), produce: () => ({ object: produce(), view: { az: -28, el: 28 } }), meat: () => ({ object: meat(), view: { az: 0, el: 12 } }),
  pita: () => ({ object: pita(), view: { el: 26 } }), kaak: () => ({ object: place(kaak(), [0, 0, 0], [0, 0.4, 0]), view: plate }), manakish: () => ({ object: manakish(), view: plate }), pizza: () => ({ object: pizza(), view: plate }), fries: () => ({ object: fries(), view: { az: 20, el: 10 } }), juice: () => ({ object: juice(), view: { az: 0, el: 12 } }), water: () => ({ object: water(), view: { az: -30, el: 10 } }), milk: () => ({ object: milkCarton(), view: { az: -38, el: 16 } }),
  cheese: () => ({ object: cheese(), view: { az: -14, el: 28 } }), eggs: () => ({ object: eggs(), view: { az: -26, el: 28 } }), tomato: () => ({ object: tomato(), view: { el: 26 } }), banana: () => ({ object: banana(), view: { az: 14, el: 30 } }), apple: () => ({ object: apple(), view: { el: 18 } }), potato: () => ({ object: potato(), view: { az: -8, el: 20 } }), rice: () => ({ object: rice(), view: { az: -10, el: 24 } }), oil: () => ({ object: oil(), view: { az: 14, el: 12 } }),
  chicken: () => ({ object: chicken(), view: { az: 0, el: 18 } }), knafeh: () => ({ object: knafeh(), view: plate }), cookie: () => ({ object: cookie(), view: { az: 0, el: 42 } }), chocolate: () => ({ object: chocolate(), view: { az: -18, el: 8 } }),
};
