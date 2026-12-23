// Writes every icon and splash asset from the Wind mark (scripts/brand-mark.mjs), rasterised by Playwright's Chromium.
// Run from the repo root:  node scripts/make_icon.mjs
// Chromium is needed once:  node node_modules/playwright/cli.js install chromium --only-shell
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { BRAND, markSvg } from './brand-mark.mjs';

const OUT = new URL('../assets/', import.meta.url);
mkdirSync(OUT, { recursive: true });
mkdirSync(new URL('../public/icons/', import.meta.url), { recursive: true });

const jobs = [
  // App icon (iOS, web manifest): the tile on paper, like the splash.
  ['icon.png', markSvg(1024, { background: BRAND.paper, inset: 0.1 }), false],
  // Android adaptive icon: forest background layer; the gust and dot inside the 66% safe zone on the foreground layer.
  ['android-icon-background.png', `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${BRAND.forest}"/></svg>`, false],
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
  ['../public/icons/icon-maskable-512.png', markSvg(512, { background: BRAND.forest }), false],
  ['../public/icons/apple-touch-icon.png', markSvg(180, { background: BRAND.forest }), false],
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const [file, svg, transparent] of jobs) {
    const size = Number(svg.match(/width="(\d+)"/)[1]);
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
    await page.locator('svg').screenshot({ path: fileURLToPath(new URL(file, OUT)), omitBackground: transparent });
    console.log(`wrote ${fileURLToPath(new URL(file, OUT))}`);
  }
} finally {
  await browser.close();
}
