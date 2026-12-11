// Over-the-air updates use runtimeVersion { policy: 'appVersion' }: a build accepts any update published with the same
// expo.version. A change that alters the native app (a native module added, removed or moved; a config plugin; native
// app config) must therefore come with a new expo.version, or installed builds would load JavaScript their native code
// cannot run. This hashes those inputs and records them per version; tests/native-runtime.test.mjs refuses a change to
// the hash under an unchanged version.
//   node scripts/native-runtime.mjs            print the current version and hash
//   node scripts/native-runtime.mjs --record   record them (after a version bump, or when a change has no native effect)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n'); // the same hash on a CRLF checkout
export const recordPath = new URL('scripts/native-runtime.json', root);

/** A dependency is native when its package ships Android/iOS code or an Expo module config. */
function isNative(name) {
  const dir = new URL(`node_modules/${name}/`, root);
  return ['android', 'ios', 'expo-module.config.json', 'react-native.config.js'].some(entry => existsSync(new URL(entry, dir)));
}

export function nativeInputs() {
  const pkg = JSON.parse(read('package.json'));
  const expo = JSON.parse(read('app.json')).expo;
  const deps = { ...pkg.dependencies };
  const nativeDeps = Object.keys(deps).sort().filter(isNative).map(name => `${name}@${deps[name]}`);
  // Everything in app.json except what changes without a native effect (the version itself and the update settings).
  const { version: _version, updates: _updates, ...nativeConfig } = expo;
  const pluginFiles = readdirSync(new URL('plugins/', root)).sort().map(file => `${file}:${read(`plugins/${file}`)}`);
  return { version: expo.version, nativeDeps, nativeConfig, appConfig: read('app.config.js'), pluginFiles };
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
