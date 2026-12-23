import { C, PI, ball, bend, gloss, glow, group, mat, mesh, metal, outline, place, rbox, ring, slab, sweep, turned } from './kit.js';

const wheel = (r = 0.36, w = 0.3, hub = C.cream) => group( // axle along z
  mesh(turned([[0, -w / 2], [r * 0.7, -w / 2], [r * 0.93, -w * 0.44], [r, -w * 0.25], [r, w * 0.25], [r * 0.93, w * 0.44], [r * 0.7, w / 2], [0, w / 2]], { hard: true }), mat(C.rubber, { roughness: 0.8 }), [0, 0, 0], [PI / 2, 0, 0]),
  [-1, 1].map(s => mesh(turned([[0, 0.05], [r * 0.2, 0.05], [r * 0.3, 0.02], [r * 0.52, 0.015], [r * 0.6, 0.04], [r * 0.64, 0.01], [r * 0.64, -0.03]], { hard: true }), mat(hub), [0, 0, s * (w / 2 - 0.005)], [s * PI / 2, 0, 0])),
);

/** Lower body: a side profile with wheel arches, given width. */
function shell({ back, front, base = 0.3, wheels, arch = 0.42, width, bevel = 0.17, top }) {
  const shape = outline(s => {
    s.moveTo(back, base + 0.1); s.quadraticCurveTo(back, base, back + 0.1, base);
    for (const x of wheels) { s.lineTo(x - arch - 0.1, base); s.quadraticCurveTo(x - arch - 0.01, base, x - arch, base + 0.1); s.absarc(x, base + 0.06, arch, PI, 0, true); s.quadraticCurveTo(x + arch + 0.01, base, x + arch + 0.1, base); }
    s.lineTo(front - 0.12, base); s.quadraticCurveTo(front, base, front, base + 0.12);
    top(s);
    s.lineTo(back, base + 0.1);
  });
  return slab(shape, width, bevel, { seg: 40, bevelSeg: 10, crease: 0.65 });
}
/** A greenhouse: a rounded box that narrows upwards and leans in at both ends; the same form, resized, makes the windows. */
function cabin({ x0, x1, y, h, w, lean = [0.3, 0.42], tuck = 0.16, r = 0.2, sx = 1, sy = 1, sz = 1, cx = 0 }) {
  const len = x1 - x0, g = rbox(len, h, w, r, 10);
  return bend(g, v => {
    const t = v.y / h + 0.5;
    v.x = (v.x + (v.x < 0 ? lean[0] : -lean[1]) * t * Math.abs(v.x) / (len / 2)) * sx + cx; v.z *= (1 - tuck * t) * sz; v.y = (v.y) * sy;
    v.x += (x0 + x1) / 2; v.y += y + h / 2;
  }, 0.8);
}

export function car(paint = C.clay) {
  const body = gloss(paint, { roughness: 0.3 }), glass = gloss(C.glass, { roughness: 0.08 }), cab = { x0: -1.08, x1: 0.78, y: 0.88, h: 0.66, w: 1.44 };
  return group(
    mesh(shell({ back: -1.62, front: 1.74, base: 0.24, arch: 0.4, wheels: [-0.92, 0.94], width: 1.72, bevel: 0.13, top: s => {
      s.quadraticCurveTo(1.8, 0.68, 1.64, 0.86); s.quadraticCurveTo(1.5, 0.96, 0.7, 1.05); s.lineTo(-1.26, 1.07); s.quadraticCurveTo(-1.6, 1.05, -1.66, 0.82); s.quadraticCurveTo(-1.68, 0.6, -1.62, 0.4);
    } }), body),
    mesh(cabin(cab), body),
    mesh(cabin({ ...cab, sx: 0.84, sy: 0.7, sz: 1.012 }), glass, [0, 0.02, 0]),
    mesh(cabin({ ...cab, sx: 1.012, sy: 0.7, sz: 0.84 }), glass, [0, 0.02, 0]),
    mesh(cabin({ ...cab, x0: -0.3, x1: -0.16, lean: [0, 0], r: 0.05, sy: 0.74, sz: 1.018 }), body, [0, 0.01, 0]),
    [-1, 1].map(s => [
      mesh(ball(0.15), glow('#FFF3D2', 0.55), [1.68, 0.74, s * 0.58], [0, 0, 0.2], [0.5, 0.85, 1.25]),
      mesh(ball(0.13), glow('#E33B2C', 0.35), [-1.63, 0.82, s * 0.6], [0, 0, 0], [0.42, 0.75, 1.2]),
      mesh(rbox(0.12, 0.16, 0.2, 0.055), body, [0.62, 1.12, s * 0.9]),
      mesh(rbox(0.22, 0.05, 0.05, 0.022), mat(C.cream), [-0.42, 0.88, s * 0.862]),
      place(wheel(), [-0.92, 0.36, s * 0.73]), place(wheel(), [0.94, 0.36, s * 0.73]),
    ]),
    mesh(rbox(0.12, 0.13, 0.74, 0.05), mat(C.ink), [1.72, 0.54, 0]),
    mesh(rbox(0.06, 0.12, 0.42, 0.02), mat(C.white), [1.79, 0.44, 0]),
    mesh(rbox(2.7, 0.2, 1.2, 0.05), mat(C.ink), [0.02, 0.4, 0]),
  );
}

export function van(paint = '#F4C23C', stripe = C.cream) {
  const body = gloss(paint, { roughness: 0.32 }), glass = gloss(C.glass, { roughness: 0.08 }), cab = { x0: -1.66, x1: 1.12, y: 0.86, h: 0.98, w: 1.6, lean: [0.1, 0.5], tuck: 0.1 };
  return group(
    mesh(shell({ back: -1.76, front: 1.7, wheels: [-1.02, 1.04], width: 1.8, bevel: 0.2, top: s => {
      s.quadraticCurveTo(1.76, 0.8, 1.58, 0.98); s.quadraticCurveTo(1.4, 1.1, 1, 1.18); s.lineTo(-1.5, 1.2); s.quadraticCurveTo(-1.76, 1.18, -1.78, 0.96); s.quadraticCurveTo(-1.8, 0.6, -1.76, 0.4);
    } }), body),
    mesh(cabin(cab), body),
    mesh(cabin({ ...cab, sx: 0.88, sy: 0.56, sz: 1.012 }), glass, [0, 0.1, 0]),
    mesh(cabin({ ...cab, sx: 1.01, sy: 0.6, sz: 0.86 }), glass, [0, 0.08, 0]),
    [-0.86, 0.02].map(x => mesh(cabin({ ...cab, x0: x - 0.05, x1: x + 0.05, lean: [0, 0], r: 0.04, sy: 0.6, sz: 1.016 }), body, [0, 0.09, 0])),
    [-1, 1].map(s => [
      mesh(ball(0.16), glow('#FFF3D2', 0.55), [1.66, 0.86, s * 0.62], [0, 0, 0.2], [0.55, 0.9, 1.15]),
      mesh(rbox(0.08, 0.34, 0.16, 0.035), glow('#E33B2C', 0.3), [-1.76, 0.92, s * 0.7]),
      mesh(rbox(0.12, 0.2, 0.2, 0.055), body, [0.96, 1.24, s * 0.95]),
      mesh(rbox(2.9, 0.1, 0.04, 0.018), mat(stripe), [-0.1, 0.84, s * 0.895]),
      place(wheel(0.38, 0.3), [-1.02, 0.38, s * 0.76]), place(wheel(0.38, 0.3), [1.04, 0.38, s * 0.76]),
    ]),
    mesh(rbox(0.1, 0.16, 0.8, 0.05), mat(C.ink), [1.7, 0.54, 0]),
    mesh(rbox(2.8, 0.24, 1.4, 0.05), mat(C.ink), [0, 0.42, 0]),
  );
}

export function truck(paint = C.clay) {
  const body = gloss(paint, { roughness: 0.32 }), glass = gloss(C.glass, { roughness: 0.08 }), cab = { x0: 0.62, x1: 1.86, y: 0.5, h: 1.3, w: 1.5, lean: [0, 0.3], tuck: 0.07, r: 0.18 };
  return group(
    mesh(cabin(cab), body),
    mesh(cabin({ ...cab, sx: 0.66, sy: 0.4, sz: 1.012, cx: 0.06 }), glass, [0, 0.2, 0]),
    mesh(cabin({ ...cab, sx: 1.012, sy: 0.42, sz: 0.86 }), glass, [0, 0.2, 0]),
    mesh(rbox(2.5, 1.64, 1.72, 0.12), mat(C.cream), [-0.76, 1.4, 0]),
    [-1.5, -0.9, -0.3].map(x => [-1, 1].map(s => mesh(rbox(0.06, 1.3, 0.04, 0.018), mat(C.limestone), [x - 0.16, 1.4, s * 0.865]))),
    mesh(rbox(3.7, 0.18, 1.2, 0.05), mat(C.ink), [-0.1, 0.5, 0]),
    mesh(rbox(0.14, 0.2, 1.5, 0.06), mat(C.ink), [1.86, 0.5, 0]),
    [-1, 1].map(s => [
      mesh(ball(0.13), glow('#FFF3D2', 0.55), [1.84, 0.78, s * 0.54], [0, 0, 0], [0.5, 0.9, 1.15]),
      mesh(rbox(0.1, 0.3, 0.14, 0.04), body, [1.62, 1.24, s * 0.88]),
      place(wheel(0.38, 0.32), [-1.25, 0.38, s * 0.68]), place(wheel(0.38, 0.32), [1.18, 0.38, s * 0.68]),
    ]),
  );
}

export function scooter() {
  const paint = gloss(C.clay, { roughness: 0.3 }), dark = mat(C.ink), chrome = metal(C.steel);
  return group(
    place(wheel(0.42, 0.24), [-0.95, 0.42, 0]), place(wheel(0.42, 0.24), [1.08, 0.42, 0]),
    // rear body, step and leg shield in one flowing line
    mesh(sweep([[-1.35, 0.9, 0], [-0.9, 0.98, 0], [-0.4, 0.82, 0], [-0.18, 0.5, 0], [0.2, 0.4, 0], [0.55, 0.5, 0]], t => 0.3 - 0.13 * Math.sin(Math.min(1, t * 1.05) * PI * 0.5) + (t < 0.12 ? -0.16 * (1 - t / 0.12) ** 2 : 0), { flat: 1.15 }), paint),
    mesh(bend(rbox(0.16, 1.15, 0.86, 0.078, 8), v => { v.x += 0.1 * Math.cos(v.z * 3) - v.y * 0.24; v.z *= 1 - 0.22 * Math.max(0, -v.y); }), paint, [0.66, 0.98, 0]),
    mesh(sweep([[1.08, 0.42, 0], [0.94, 0.86, 0], [0.62, 1.62, 0]], 0.06), chrome),
    mesh(ring(0.5, 0.11, 48, PI * 0.95), paint, [1.08, 0.44, 0], [0, 0, 0.12]),
    mesh(ball(0.2), paint, [0.66, 1.62, 0], [0, 0, 0], [1.1, 0.9, 1.2]), mesh(ball(0.13), glow('#FFF3D2', 0.6), [0.82, 1.6, 0], [0, 0, 0], [0.6, 1, 1.05]),
    [-1, 1].map(s => [mesh(sweep([[0.6, 1.68, s * 0.12], [0.56, 1.76, s * 0.36], [0.46, 1.76, s * 0.6]], 0.045), chrome), mesh(sweep([[0.51, 1.77, s * 0.46], [0.42, 1.76, s * 0.68]], 0.075), dark), mesh(ball(0.12), chrome, [0.6, 2.0, s * 0.5], [0, 0, 0], [0.35, 1, 1.15]), mesh(sweep([[0.55, 1.76, s * 0.42], [0.6, 1.96, s * 0.5]], 0.02), chrome)]),
    mesh(bend(rbox(0.9, 0.18, 0.46, 0.085, 8), v => { v.y += 0.12 * (v.x / 0.45) ** 2; }), dark, [-0.52, 1.24, 0]),
    // delivery box
    mesh(rbox(0.86, 0.84, 0.92, 0.12), mat(C.cream), [-1.2, 1.72, 0]), mesh(rbox(0.9, 0.16, 0.96, 0.075), paint, [-1.2, 2.12, 0]), mesh(rbox(0.12, 0.12, 0.3, 0.05), dark, [-0.76, 1.98, 0]),
    mesh(rbox(0.1, 0.12, 0.3, 0.04), glow('#E33B2C', 0.4), [-1.42, 0.98, 0]),
    mesh(sweep([[-0.5, 0.4, 0.26], [-1, 0.38, 0.3], [-1.45, 0.46, 0.3]], t => 0.06 + t * 0.04), chrome),
  );
}

const road = { az: 38, el: 20 }; // front quarter: the front of a vehicle looks towards the reader's lower right
export const vehicles = {
  car: () => ({ object: car(), view: road }),
  van: () => ({ object: van(), view: road }),
  truck: () => ({ object: truck(), view: road }),
  scooter: () => ({ object: scooter(), view: { az: 34, el: 14 } }),
};
