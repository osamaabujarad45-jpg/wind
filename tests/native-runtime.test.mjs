// An over-the-air update reaches every build with the same expo.version (runtimeVersion policy appVersion), so the
// native inputs may only change together with the version. See scripts/native-runtime.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { currentRuntime, nativeInputs, recordPath } from '../scripts/native-runtime.mjs';

const recorded = JSON.parse(readFileSync(recordPath, 'utf8'));
const now = currentRuntime();
const inputs = nativeInputs();

assert.ok(inputs.nativePackages.some(d => d.startsWith('node_modules/expo-updates@')), 'expo-updates is detected as a native package');
assert.ok(inputs.nativePackages.some(d => d.startsWith('node_modules/expo-modules-core@')), 'transitive native packages are hashed by resolved version');
assert.ok(inputs.localModules.some(f => f.startsWith('modules/deadline-wake/android/')), 'the local native module is hashed');
assert.ok(inputs.nativeConfig.updates?.url, 'the compiled-in update settings are hashed');
assert.equal(inputs.channels['production-apk'] ?? inputs.channels.production, 'production', 'the build profiles\' update channels are hashed');
assert.equal(JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo.runtimeVersion?.policy, 'appVersion');
if (now.version === recorded.version) {
  assert.equal(now.hash, recorded.hash, `Native inputs changed under version ${now.version}. A native change needs a new expo.version in app.json `
    + '(and CLIENT_BUILD), then `node scripts/native-runtime.mjs --record`. If the change has no native effect, record it without a bump.');
} else {
  assert.fail(`app.json version ${now.version} is not recorded (recorded ${recorded.version}). Run \`node scripts/native-runtime.mjs --record\`.`);
}
console.log(`native runtime ${now.version} matches its record`);
