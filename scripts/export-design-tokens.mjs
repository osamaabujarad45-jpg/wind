// Writes design/tokens.json from src/theme.ts: the machine-readable copy of the Wind design tokens, for any agent or tool that
// cannot import TypeScript. src/theme.ts is the source; never edit the JSON by hand.
//   node scripts/export-design-tokens.mjs           write design/tokens.json
//   node scripts/export-design-tokens.mjs --check   exit 1 when the file is not what theme.ts produces
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as theme from '../src/theme.ts';

const lum = hex => {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.floor(((x + 0.05) / (y + 0.05)) * 100) / 100; }; // floor, so 4.496 can never read as a pass of 4.5

/** The pairs agents most often get wrong, computed for both themes (WCAG: 4.5 text, 3 for non-text marks and large text). */
function pairs(name) {
  const c = theme.colors[name], p = theme.palettes[name], s = theme.stateLook[name];
  const pair = (fg, bg, kind) => ({ fg, bg, ratio: contrast(fg, bg), needs: kind === 'text' ? 4.5 : 3, kind });
  return {
    'ink on ground': pair(c.ink, c.ground, 'text'), 'ink on surface': pair(c.ink, c.surface, 'text'),
    'inkSecondary on ground': pair(c.inkSecondary, c.ground, 'text'), 'inkSecondary on surfaceSunken': pair(c.inkSecondary, c.surfaceSunken, 'text'),
    'inkFaint on ground': pair(c.inkFaint, c.ground, 'text'), 'onAction on action': pair(c.onAction, c.action, 'text'),
    'onActionSoft on actionSoft': pair(c.onActionSoft, c.actionSoft, 'text'), 'danger on surface': pair(c.danger, c.surface, 'text'),
    'olive on olivePale': pair(p.olive, p.olivePale, 'text'), 'olive on muted': pair(p.olive, p.muted, 'text'),
    'faint on muted': pair(p.faint, p.muted, 'text'), 'warn on warnPale': pair(p.warn, p.warnPale, 'text'),
    'control edge (field) on paper': pair(p.field, p.paper, 'non-text'), 'control edge (field) on card': pair(p.field, p.card, 'non-text'),
    'sheet grip (field) on paper': pair(p.field, p.paper, 'non-text'),
    // Yellow never carries meaning alone on a light ground: what is written or drawn on it does.
    'ink on clay': pair(theme.brandInk, p.clay, 'text'),
    ...Object.fromEntries(Object.entries(s).map(([state, look]) => [`state ${state}: fg on bg`, pair(look.fg, look.bg, 'text')])),
  };
}

export function build() {
  const t = theme;
  return {
    $comment: 'Generated from src/theme.ts by scripts/export-design-tokens.mjs. Do not edit by hand.',
    version: 1,
    brand: t.colors.day && { forest: t.colors.day.forest, lime: t.colors.day.lime, clay: t.colors.day.clay },
    colors: t.colors, palettes: t.palettes, lines: t.lines, journeyState: t.journeyState, stateLook: t.stateLook, shadows: t.shadows,
    sheetDepth: t.sheetDepth, space: t.space, radius: t.radius, sizes: t.sizes, type: t.type, face: t.face, sheet: t.sheet, motion: t.motion,
    layers: t.layers, mapColors: t.mapColors, themeChoices: t.themeChoices,
    contrast: { day: pairs('day'), night: pairs('night') },
  };
}

const file = fileURLToPath(new URL('../design/tokens.json', import.meta.url));
const text = JSON.stringify(build(), null, 2) + '\n';
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { console.error('design/tokens.json is out of date: run node scripts/export-design-tokens.mjs'); process.exit(1); }
    console.log('design/tokens.json is current');
  } else {
    fs.mkdirSync(fileURLToPath(new URL('../design/', import.meta.url)), { recursive: true });
    fs.writeFileSync(file, text);
    console.log(`wrote ${file}`);
  }
}
export { text as tokensText, file as tokensFile };
