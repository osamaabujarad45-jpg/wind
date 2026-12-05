// Writes src/map-version.ts from public/map.html. Run `npm run map-version` after any edit to public/map.html;
// tests/map-version.test.mjs fails until the two agree.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const mapFile = fileURLToPath(new URL('../public/map.html', import.meta.url));
const versionFile = fileURLToPath(new URL('../src/map-version.ts', import.meta.url));
// Hash the LF bytes git stores, which the server and scripts/check-deployment.mjs see, whatever this checkout's line endings.
const version = createHash('sha256').update(readFileSync(mapFile, 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
writeFileSync(versionFile, [
  '// First 16 hexadecimal characters of SHA-256(public/map.html): the app asks the server for exactly these bytes, and only',
  '// those may stay cached (server/main.ts). After any edit to public/map.html, run `npm run map-version`.',
  `export const MAP_VERSION = '${version}';`,
  '',
].join('\n'));
console.log(`MAP_VERSION=${version}`);
