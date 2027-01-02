// Writes every icon and splash asset from the Wind mark (scripts/brand-mark.mjs), rasterised by resvg, so no browser is needed.
// Run from the repo root:  node scripts/make_icon.mjs
// It needs @resvg/resvg-js in a folder outside the repo (RESVG_DIR, default /opt/art), like scripts/art/flat.mjs, and Python with PIL
// to write the opaque icons without an alpha channel (the App Store refuses an icon that has one).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND, markSvg } from './brand-mark.mjs';

const { Resvg } = createRequire(join(process.env.RESVG_DIR ?? '/opt/art', 'x.js'))('@resvg/resvg-js');
const OUT = new URL('../assets/', import.meta.url);
mkdirSync(OUT, { recursive: true });
mkdirSync(new URL('../public/icons/', import.meta.url), { recursive: true });

const jobs = [
  // App icon (iOS, web manifest): the tile on paper, like the splash.
  ['icon.png', markSvg(1024, { background: BRAND.paper, inset: 0.1 }), false],
  // Android adaptive icon: obsidian background layer; the gust and dot inside the 66% safe zone on the foreground layer.
  ['android-icon-background.png', `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${BRAND.tile}"/></svg>`, false],
  ['android-icon-foreground.png', markSvg(1024, { tile: false, inset: 0.15 }), true],
  ['android-icon-monochrome.png', markSvg(1024, { tile: false, monochrome: true, inset: 0.15 }), true],
  // Native splash: the tile alone; the animated intro (src/intro.tsx) picks up from this exact frame.
  ['splash-icon.png', markSvg(512), true],
  ['favicon.png', markSvg(64, { background: BRAND.paper, inset: 0.04 }), false],
  // The web app and its install page (public/manifest.webmanifest, index.html, install.html). The tile on transparency for the
  // manifest; iOS fills transparency with black and rounds its own corners, so the Home Screen icon is the tile full-bleed.
  ['../public/icons/icon-192.png', markSvg(192), true],
  ['../public/icons/icon-512.png', markSvg(512), true],
  // Android cuts a maskable icon to the phone's own shape instead of setting it on a white disc.
  ['../public/icons/icon-maskable-512.png', markSvg(512, { background: BRAND.tile }), false],
  ['../public/icons/apple-touch-icon.png', markSvg(180, { background: BRAND.tile }), false],
];

for (const [file, svg, transparent] of jobs) {
  const path = fileURLToPath(new URL(file, OUT));
  writeFileSync(path, new Resvg(svg, { shapeRendering: 2 }).render().asPng());
  execFileSync('python3', ['-c', `import sys
from PIL import Image
im = Image.open(sys.argv[1])
im.convert('${transparent ? 'RGBA' : 'RGB'}').save(sys.argv[1], optimize=True)`, path]);
  console.log(`wrote ${path}`);
}
