// Draws Wind's flat objects: objects-*.mjs -> flat/NAME.svg -> assets/art (256 px) and assets/art/hero (480 px).
//   node scripts/art/flat.mjs [name ...]      needs @resvg/resvg-js outside the repo (RESVG_DIR, default /opt/art) and Python with PIL for webp
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resetIds } from './kit.mjs';
import { food } from './objects-food.mjs';
import { things } from './objects-things.mjs';
import { vehicles } from './objects-vehicles.mjs';

let cachedResvg;
const getResvg = () => (cachedResvg ??= createRequire(join(process.env.RESVG_DIR ?? '/opt/art', 'x.js'))('@resvg/resvg-js').Resvg);
export const objects = { ...vehicles, ...food, ...things };
export const heroes = ['bag', 'basket', 'car', 'cash', 'gift', 'parcel', 'pin', 'scooter', 'shield', 'store'];
const BOX = 256;
/** How far an object fills the canvas, so a long car and a full crate weigh the same to the eye. */
const share = { car: 0.95, van: 0.93, truck: 0.93, scooter: 0.92, parcel: 0.88, basket: 0.88, water: 0.9, bottle: 0.9, milk: 0.9, oil: 0.9, phone: 0.9, shawarma: 0.92, chicken: 0.9, books: 0.86, cake: 0.9, cheese: 0.88, eggs: 0.9, shoes: 0.92, coffee: 0.92, burger: 0.84, pizza: 0.88, produce: 0.88, flowers: 0.94, key: 0.88, pin: 0.9, shield: 0.88 };

export function svgOf(name) {
  resetIds();
  const marks = objects[name](), wrap = inner => `<svg xmlns="http://www.w3.org/2000/svg" width="${BOX}" height="${BOX}" viewBox="0 0 ${BOX} ${BOX}">${inner}</svg>\n`;
  // Measured by drawing it (a clip path hides more than a bounding box knows), then set in the middle at its share of the canvas.
  const { pixels, width } = new (getResvg())(wrap(`<g transform="translate(64 64) scale(.5)">${marks}</g>`), { fitTo: { mode: 'width', value: 1024 } }).render();
  let x0 = width, y0 = width, x1 = 0, y1 = 0;
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4 + 3] > 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
  const back = v => (v * BOX / width - 64) / .5, w = back(x1) - back(x0), h = back(y1) - back(y0), k = BOX * (share[name] ?? 0.86) / Math.max(w, h);
  return wrap(`<g transform="translate(${(BOX / 2 - k * (back(x0) + w / 2)).toFixed(2)} ${(BOX / 2 - k * (back(y0) + h / 2)).toFixed(2)}) scale(${k.toFixed(4)})">${marks}</g>`);
}

/** Pairs of [png buffer, webp path], packed by PIL. */
export function packWebp(files, quality) {
  const dir = mkdtempSync(join(tmpdir(), 'wind-art-'));
  try {
    const jobs = files.map(([png, out], i) => { const from = join(dir, `${i}.png`); writeFileSync(from, png); return [from, out]; });
    execFileSync('python3', ['-c', `import json,sys
from PIL import Image
for a,b in json.loads(sys.argv[1]): Image.open(a).convert('RGBA').save(b,'WEBP',quality=${quality},alpha_quality=90,method=6)`, JSON.stringify(jobs)]);
  } finally { rmSync(dir, { recursive: true }); }
}
export const draw = (svg, width) => new (getResvg())(svg, { fitTo: { mode: 'width', value: width }, shapeRendering: 2 }).render().asPng();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = path => fileURLToPath(new URL(path, import.meta.url)), names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(objects), out = [];
  mkdirSync(at('./flat/'), { recursive: true });
  for (const name of names) {
    const svg = svgOf(name);
    writeFileSync(at(`./flat/${name}.svg`), svg);
    out.push([draw(svg, 256), at(`../../assets/art/${name}.webp`)]);
    if (heroes.includes(name)) out.push([draw(svg, 480), at(`../../assets/art/hero/${name}.webp`)]);
  }
  packWebp(out, 86);
  console.log(`${names.length} objects, ${out.length} pictures`);
}
