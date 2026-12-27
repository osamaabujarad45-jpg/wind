// Rebuild in the Linux lane with fonttools[woff] available. Keep native assets intact.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const icons = 'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons';
export function usedIcons() {
  const map = JSON.parse(readFileSync(join(icons, 'glyphmaps/Ionicons.json')));
  const names = new Set();
  for (const path of readdirSync('src', { recursive: true }).filter(file => /\.tsx?$/.test(file) && !/\.generated\.ts$/.test(file))) { // place names are not icon names
    const source = readFileSync(join('src', path), 'utf8');
    for (const [, name] of source.matchAll(/['"`]([a-z0-9-]+)['"`]/g)) {
      names.add(name);
      names.add(name.replace(/-outline$/, '')); // selected tab in ui.tsx
    }
  }
  return Object.fromEntries(Object.entries(map).filter(([name]) => names.has(name)));
}

// IBM Plex is an OFL font with a reserved name, so a subset (a modified copy) carries our own name: Wind Sans. The app's full
// TTF files stay unmodified under their own name. The CSS family in public/index.html is the name src/theme.ts asks for.
const TEXT = 'U+0000-00FF,U+0131,U+0152-0153,U+02C6,U+02DA,U+02DC,U+0300-0304,U+0308,U+030C,U+0600-06FF,U+200B-200F,U+2010-2015,U+2018-201E,U+2020-2022,U+2026,U+202A-202E,U+2030,U+2032-2033,U+2039-203A,U+2044,U+2060,U+2066-2069,U+20AA,U+20AC,U+2116,U+2122,U+2190-2193,U+2196-2199,U+2212,U+2248,U+2260,U+2264-2265,U+FFFD';
const MAP_LABELS = 'U+0020-007E,U+00A0,U+00B7,U+060C,U+061B,U+061F,U+0621-063A,U+0640-0655,U+0660-0669,U+0671,U+067E,U+0686,U+06A4,U+06AF,U+06CC,U+200C-200F,U+2013-2014,U+2018-2019,U+2026,U+2066-2069,U+20AA';
const SHAPING = 'ccmp,init,medi,fina,isol,liga,rlig,calt,mark,mkmk,kern,locl,tnum,frac,ordn';
// The cold map budget (330,000 B, check-scenarios.mjs) has no room for kerning or the Urdu forms (locl). Keep mark and mkmk:
// without them the browser draws a kasra above its letter, and ccmp and calt keep marks and close letters from colliding.
const MAP_SHAPING = 'ccmp,init,medi,fina,isol,rlig,calt,mark,mkmk';
const RENAME = `
import sys
from fontTools.ttLib import TTFont
path, weight = sys.argv[1:]
font = TTFont(path)
names = {1: 'Wind Sans ' + weight, 2: 'Regular', 3: 'Wind Sans ' + weight, 4: 'Wind Sans ' + weight, 6: 'WindSans-' + weight, 16: 'Wind Sans', 17: weight}
font['name'].names = [r for r in font['name'].names if r.nameID in (0, 13, 14)]
for key, value in names.items(): font['name'].setName(value, key, 3, 1, 0x409)
font.save(path)
`;

function subset(source, dest, unicode, features = '*', extra = []) {
  const result = spawnSync('python3', ['-m', 'fontTools.subset', source, '--flavor=woff2',
    '--layout-features=' + features, '--unicodes=' + unicode, '--output-file=' + dest, ...extra], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Failed to subset ' + source);
}
function textFace(weight, dest, unicode, features = SHAPING) {
  subset(`assets/fonts/IBMPlexSansArabic-${weight}.ttf`, dest, unicode, features, ['--no-hinting', '--name-IDs=0,13,14']);
  const renamed = spawnSync('python3', ['-c', RENAME, dest, weight], { stdio: 'inherit' });
  if (renamed.status !== 0) throw new Error('Failed to name ' + dest);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const glyphs = usedIcons();
  writeFileSync('assets/fonts/IoniconsSubset.json', JSON.stringify(glyphs, null, 2) + '\n');
  subset(join(icons, 'Fonts/Ionicons.ttf'), 'assets/fonts/IoniconsSubset.woff2',
    Object.values(glyphs).map(n => n.toString(16)).join(','));
  for (const weight of ['Regular', 'Medium', 'SemiBold', 'Bold']) textFace(weight, `public/fonts/WindSans-${weight}.woff2`, TEXT);
  textFace('SemiBold', 'public/vendor/wind-sans-v1/WindSans-SemiBold.woff2', MAP_LABELS, MAP_SHAPING);
}
