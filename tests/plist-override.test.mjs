// GHSA-rwwr-mcmf-whxp: plist below 5.0.1 recurses without limit. npm's `xcode` reaches it through simple-plist, which still
// asks for 3.x, so package.json overrides it with the ESM-only 5.x. This checks the lock and that simple-plist can load it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { packages } = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const copies = Object.entries(packages).filter(([path]) => path.endsWith('node_modules/plist'));
assert.ok(copies.length);
for (const [path, { version }] of copies) assert.ok(Number(version.split('.')[0]) >= 5 && version !== '5.0.0', `${path} ${version}`);

const plist = createRequire(import.meta.url)('simple-plist');
const info = { CFBundleName: 'Wind', Nested: { List: [1, 'وند', true] } };
assert.deepEqual(JSON.parse(JSON.stringify(plist.parse(plist.stringify(info)))), info);
console.log('plist override: patched version locked, simple-plist reads and writes Info.plist through it');
