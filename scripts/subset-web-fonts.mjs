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

function subset(source, dest, unicode) {
  const result = spawnSync('python', ['-m', 'fontTools.subset', source, '--flavor=woff2',
    '--layout-features=*', '--unicodes=' + unicode, '--output-file=' + dest], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Failed to subset ' + source);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const glyphs = usedIcons();
  writeFileSync('assets/fonts/IoniconsSubset.json', JSON.stringify(glyphs, null, 2) + '\n');
  subset(join(icons, 'Fonts/Ionicons.ttf'), 'assets/fonts/IoniconsSubset.woff2',
    Object.values(glyphs).map(n => n.toString(16)).join(','));
  for (const weight of ['Regular', 'Medium', 'SemiBold', 'Bold']) {
    const family = 'ReadexPro-' + weight;
    subset('assets/fonts/' + family + '.ttf', 'public/fonts/' + family + '.woff2',
      '0000-024F,0300-036F,0600-06FF,0750-077F,08A0-08FF,1E00-1EFF,2000-22FF,FB50-FDFF,FE70-FEFF,FFFD');
  }
}
