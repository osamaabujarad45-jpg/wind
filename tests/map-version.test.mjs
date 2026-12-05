import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const map = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const source = readFileSync(new URL('../src/map-version.ts', import.meta.url), 'utf8');
const expected = createHash('sha256').update(map).digest('hex').slice(0, 16);
const actual = /^export const MAP_VERSION = '([a-f0-9]{16})';$/mu.exec(source)?.[1];
assert.equal(actual, expected, 'MAP_VERSION must match public/map.html: run npm run map-version');
console.log(`Map version: ${expected}`);
