// Modelling helpers for Wind's 3D objects. Everything is code: no downloaded models, so the set stays ours and stays one style.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

export const C = {
  clay: '#E05A2B', clayDeep: '#B8431C', ember: '#FF9C6B', cream: '#F6ECDC', limestone: '#E9DDC8', white: '#FBF8F2', ink: '#2A2420', rubber: '#332D29',
  glass: '#2B3A4A', blue: '#3F78DC', green: '#5E9440', leaf: '#6FAE46', leafDeep: '#3F7A34', plum: '#A3457A', steel: '#C9CCD0', gold: '#F0B63A',
  kraft: '#D9A76E', kraftDeep: '#C08B52', wood: '#B77B46', crust: '#D98F45', crustDeep: '#B9692B', dough: '#F1CF96', red: '#D93A2B', tomato: '#E2432F',
  yellow: '#F7C53C', butter: '#FBDD84', brown: '#6B3E23', choc: '#4A2A1A', meat: '#C4553F',
};

/** Soft clay by default; pass roughness or clearcoat for glass, metal and glaze. */
export const mat = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.55, clearcoat: 0.22, clearcoatRoughness: 0.45, side: THREE.DoubleSide, ...o });
export const gloss = (color, o = {}) => mat(color, { roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.12, ...o });
export const metal = (color, o = {}) => mat(color, { roughness: 0.3, metalness: 0.75, clearcoat: 0.4, ...o });
export const glow = (color, strength = 0.6) => mat(color, { emissive: color, emissiveIntensity: strength });

export const mesh = (geometry, material, at = [0, 0, 0], turn = [0, 0, 0], scale = [1, 1, 1]) => {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(...at); m.rotation.set(...turn); m.scale.set(...(typeof scale === 'number' ? [scale, scale, scale] : scale));
  return m;
};
export const group = (...children) => { const g = new THREE.Group(); g.add(...children.flat(Infinity).filter(Boolean)); return g; };
export const place = (object, at = [0, 0, 0], turn = [0, 0, 0], scale = 1) => {
  object.position.set(...at); object.rotation.set(...turn);
  object.scale.set(...(typeof scale === 'number' ? [scale, scale, scale] : scale));
  return object;
};
export const smooth = (geometry, angle = 0.7) => toCreasedNormals(geometry, angle);

export const rbox = (w, h, d, r = 0.1, seg = 6) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
export const ball = (r = 1, seg = 48) => new THREE.SphereGeometry(r, seg, Math.round(seg * 0.75));
export const cyl = (r1, r2, h, seg = 64, open = false) => new THREE.CylinderGeometry(r1, r2, h, seg, 1, open);
export const ring = (r, t, seg = 96, arc = Math.PI * 2) => new THREE.TorusGeometry(r, t, 24, seg, arc);

/** A turned solid from [radius, height] points joined by a smooth line; `hard` keeps the corners. */
export function turned(points, { hard = false, seg = 96, steps = 80 } = {}) {
  const v = points.map(([x, y]) => new THREE.Vector2(Math.max(x, 0), y));
  const line = hard ? v : new THREE.SplineCurve(v).getPoints(steps).map(p => new THREE.Vector2(Math.max(p.x, 0), p.y));
  return new THREE.LatheGeometry(line, seg);
}
/** A cylinder with rounded edges, standing on y = 0. */
export function puck(r, h, edge = 0.08, seg = 96) {
  const e = Math.min(edge, h / 2 - 1e-3, r - 1e-3), pts = [[0, 0]];
  for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + (i / 8) * (Math.PI / 2); pts.push([r - e + Math.cos(a) * e, e + Math.sin(a) * e]); }
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * (Math.PI / 2); pts.push([r - e + Math.cos(a) * e, h - e + Math.sin(a) * e]); }
  pts.push([0, h]);
  return turned(pts, { hard: true, seg });
}

/** A flat outline given thickness and a soft edge, centred on z. */
export function slab(shape, depth, bevel = 0.06, { seg = 32, bevelSeg = 8, crease = 0.6 } = {}) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(depth - bevel * 2, 1e-3), bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: bevelSeg, curveSegments: seg });
  g.translate(0, 0, -Math.max(depth - bevel * 2, 1e-3) / 2);
  return toCreasedNormals(g, crease);
}
export const outline = draw => { const s = new THREE.Shape(); draw(s); return s; };
/** A closed smooth outline through points. */
export const blobShape = points => new THREE.Shape(new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), true, 'catmullrom', 0.5).getPoints(160).map(p => new THREE.Vector2(p.x, p.y)));
export const roundRect = (w, h, r) => outline(s => {
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0); s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI); s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
});

/** Moves every vertex; normals are rebuilt so light follows the new form. */
export function bend(geometry, move, angle = 0.9) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone(), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); move(v); p.setXYZ(i, v.x, v.y, v.z); }
  return toCreasedNormals(g, angle);
}
/** A soft body: a dense sphere pushed around by `move`, with fully smooth normals. */
export function lump(move, detail = 40) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-5);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); move(v); p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals();
  return g;
}
/** A round body swept along points, its radius given by `radius(t)`; `flat` squashes the section. */
export function sweep(points, radius, { seg = 90, round = 28, closed = false, flat = 1 } = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), closed), frames = curve.computeFrenetFrames(seg, closed);
  const pos = [], idx = [], c = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    const t = i / seg; curve.getPointAt(t, c);
    const n = frames.normals[i], b = frames.binormals[i], r = typeof radius === 'function' ? radius(t) : radius;
    for (let j = 0; j < round; j++) {
      const a = (j / round) * Math.PI * 2, x = Math.cos(a) * r, y = Math.sin(a) * r * flat;
      pos.push(c.x + n.x * x + b.x * y, c.y + n.y * x + b.y * y, c.z + n.z * x + b.z * y);
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < round; j++) {
    const a = i * round + j, b = i * round + (j + 1) % round, d = a + round, e = b + round;
    idx.push(a, b, d, b, e, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Skin over cross-sections along x: each is { x, y, h, w, p } (bottom y, height, width, squareness). */
export function hull(sections, { seg = 80, round = 48 } = {}) {
  const key = k => new THREE.CatmullRomCurve3(sections.map((s, i) => new THREE.Vector3(i, s[k] ?? 2.4, 0)), false, 'catmullrom', 0.5);
  const cs = Object.fromEntries(['x', 'y', 'h', 'w', 'p'].map(k => [k, key(k)])), pos = [], idx = [];
  const at = (k, t) => cs[k].getPoint(t).y;
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, x = at('x', t), y = at('y', t), h = Math.max(at('h', t), 0.002), w = Math.max(at('w', t), 0.002), p = at('p', t);
    for (let j = 0; j < round; j++) {
      const a = (j / round) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      pos.push(x, y + h / 2 + Math.sign(sa) * Math.abs(sa) ** (2 / p) * h / 2, Math.sign(ca) * Math.abs(ca) ** (2 / p) * w / 2);
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < round; j++) {
    const a = i * round + j, b = i * round + (j + 1) % round;
    idx.push(a, a + round, b, b, a + round, b + round);
  }
  for (const [row, flip] of [[0, false], [seg, true]]) { // caps
    const c = pos.length / 3; let cy = 0; for (let j = 0; j < round; j++) cy += pos[(row * round + j) * 3 + 1] / round;
    pos.push(pos[row * round * 3], cy, 0);
    for (let j = 0; j < round; j++) { const a = row * round + j, b = row * round + (j + 1) % round; idx.push(...(flip ? [c, b, a] : [c, a, b])); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return toCreasedNormals(g, 0.8);
}

/** Grains that sit on a form's real surface: `n` picks, by seed, where `where(point, normal)` allows. */
export function grains(geometry, n, seed, make, where = (_, normal) => normal.y > 0.25) {
  const r = rng(seed), a = geometry.attributes.position, b = geometry.attributes.normal, p = new THREE.Vector3(), q = new THREE.Vector3(), out = [], up = new THREE.Vector3(0, 1, 0);
  for (let tries = 0; out.length < n && tries < n * 60; tries++) {
    const i = Math.floor(r() * a.count); p.fromBufferAttribute(a, i); q.fromBufferAttribute(b, i).normalize();
    if (!where(p, q) || out.some(o => o.position.distanceTo(p) < o.userData.gap)) continue;
    const m = make(r, out.length); m.userData.gap ??= 0.12; m.position.copy(p); m.quaternion.setFromUnitVectors(up, q); m.rotateY(r() * Math.PI * 2); out.push(m);
  }
  return out;
}

/** The same "random" every run, so a re-render only changes what the code changed. */
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const noise = (x, y, z) => Math.sin(x * 2.1 + y * 1.3) * Math.cos(y * 2.7 - z * 1.9) * 0.5 + Math.sin(z * 3.1 + x * 1.7) * 0.3 + Math.sin(x * 5.3 - z * 4.1 + y * 3.7) * 0.2;
export const TAU = Math.PI * 2, PI = Math.PI;
export { THREE };
