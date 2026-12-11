// Over-the-air updates use runtimeVersion { policy: 'appVersion' }: a build accepts any update published with the same
// expo.version. A change that alters the native app (a native module added, removed or moved; a config plugin; native
// app config) must therefore come with a new expo.version, or installed builds would load JavaScript their native code
// cannot run. This hashes those inputs (resolved native packages, app.json, app.config.js, eas.json update channels, plugins/, modules/, assets/) and records them per version; tests/native-runtime.test.mjs refuses a change to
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
  const shipped = Object.keys(lock).filter(key => key && lock[key].version && !lock[key].dev && !lock[key].link);
  // A required package missing from node_modules would silently drop out of the hash: refuse instead (run `npm ci`).
  const missing = shipped.filter(key => !lock[key].optional && !lock[key].devOptional && !existsSync(new URL(`${key}/`, root)));
  if (missing.length) throw new Error(`native-runtime: not installed, run npm ci first: ${missing.slice(0, 5).join(', ')}`);
  const nativePackages = shipped.filter(key => isNativeDir(new URL(`${key}/`, root)))
    .sort().map(key => `${key}@${lock[key].version}`);
  // Each build profile's update channel is compiled into the APK: renaming one under the same version splits delivery.
  // `extends` is followed, so a profile that inherits its channel is recorded with the channel it actually gets.
  const profiles = JSON.parse(read('eas.json')).build ?? {};
  const channelOf = (name, seen = new Set()) => {
    const config = profiles[name] ?? {};
    if (config.channel || !config.extends || seen.has(name)) return config.channel ?? null;
    return channelOf(config.extends, seen.add(name));
  };
  const channels = Object.fromEntries(Object.keys(profiles).sort().map(profile => [profile, channelOf(profile)]));
  // Everything in app.json except the version itself; `updates` stays in, its fields are compiled into the native app.
  const { version: _version, ...nativeConfig } = expo;
  return { version: expo.version, nativePackages, nativeConfig, channels, appConfig: read('app.config.js'),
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
