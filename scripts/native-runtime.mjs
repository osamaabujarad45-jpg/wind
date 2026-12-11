// Over-the-air updates use runtimeVersion { policy: 'appVersion' }: a build accepts any update published with the same
// expo.version. A change that alters the native app (a native module added, removed or moved; a config plugin; native
// app config) must therefore come with a new expo.version, or installed builds would load JavaScript their native code
// cannot run. This hashes those inputs (resolved native packages, app.json, app.config.js, plugins/, modules/, assets/) and records them per version; tests/native-runtime.test.mjs refuses a change to
// the hash under an unchanged version.
//   node scripts/native-runtime.mjs            print the current version and hash
//   node scripts/native-runtime.mjs --record   record them (after a version bump, or when a change has no native effect)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n'); // the same hash on a CRLF checkout
export const recordPath = new URL('scripts/native-runtime.json', root);

/** A package is native when it ships Android/iOS code or an Expo module config. */
const nativeEntries = ['android', 'ios', 'expo-module.config.json', 'react-native.config.js'];
const isNativeDir = dir => nativeEntries.some(entry => existsSync(new URL(entry, dir)));

/** Every file under a directory, sorted, with its content (line endings normalised), or with a SHA-256 of its bytes. */
function tree(path, binary = false) {
  const out = [];
  const walk = rel => {
    for (const entry of readdirSync(new URL(rel, root), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const child = `${rel}${entry.name}`;
      if (entry.isDirectory()) walk(`${child}/`);
      else out.push(`${child}:${binary ? createHash('sha256').update(readFileSync(new URL(child, root))).digest('hex') : read(child)}`);
    }
  };
  walk(path);
  return out;
}

export function nativeInputs() {
  const lock = JSON.parse(read('package-lock.json')).packages;
  const expo = JSON.parse(read('app.json')).expo;
  // Resolved versions of every installed native package in the tree, transitive ones included (autolinking links them
  // all): a lockfile-only bump inside a ~ range changes native code too. Dev-only packages never reach the app.
  const nativePackages = Object.keys(lock).filter(key => key && !lock[key].dev && !lock[key].link && isNativeDir(new URL(`${key}/`, root)))
    .sort().map(key => `${key}@${lock[key].version}`);
  // Everything in app.json except the version itself; `updates` stays in, its fields are compiled into the native app.
  const { version: _version, ...nativeConfig } = expo;
  return { version: expo.version, nativePackages, nativeConfig, appConfig: read('app.config.js'),
    plugins: tree('plugins/'), localModules: tree('modules/'),
    // Icons, splash and fonts are compiled into the native app (app.json and the expo-font plugin point at them).
    assets: tree('assets/', true) };
}

export function currentRuntime() {
  const { version, ...rest } = nativeInputs();
  const hash = createHash('sha256').update(JSON.stringify(rest)).digest('hex');
  return { version, hash };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const now = currentRuntime();
  if (process.argv.includes('--record')) {
    writeFileSync(recordPath, `${JSON.stringify(now, null, 2)}\n`);
    console.log(`recorded ${now.version} ${now.hash}`);
  } else console.log(`${now.version} ${now.hash}`);
}
