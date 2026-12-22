// Coming back from the home screen must not leave a captain on a blank screen (plugins/with-stable-view-mounting.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const { addStableViewMounting } = require('../plugins/with-stable-view-mounting.js');

const template = 'class MainApplication {\n  override fun onCreate() {\n    super.onCreate()\n    loadReactNative(this)\n    ApplicationLifecycleDispatcher.onApplicationCreate(this)\n  }\n}\n';
const patched = addStableViewMounting(template);
assert.match(patched, /loadReactNative\(this\)\n\s+com\.facebook\.react\.internal\.featureflags\.ReactNativeFeatureFlags\.dangerouslyForceOverride\(/, 'the flag is set right after React Native loads, before a screen starts');
assert.match(patched, /override fun disableViewPreallocationAndroid\(\): Boolean = true/);
assert.equal(addStableViewMounting(patched), patched, 'a second prebuild adds nothing');
assert.throws(() => addStableViewMounting('class MainApplication {}'), /loadReactNative/, 'a changed template fails the build instead of dropping the fix');

// Every flavour gets it, and the names it relies on still exist in the installed React Native.
assert.match(read('../app.config.js'), /'\.\/plugins\/with-stable-view-mounting',\s*\.\.\.\(testVariant/, 'the plugin is in the common list, not behind a variant');
const flags = '../node_modules/react-native/ReactAndroid/src/main/java/com/facebook/react/internal/featureflags/';
assert.match(read(`${flags}ReactNativeFeatureFlags.kt`), /public fun dangerouslyForceOverride\(provider: ReactNativeFeatureFlagsProvider\)/);
assert.match(read(`${flags}ReactNativeFeatureFlagsProvider.kt`), /fun disableViewPreallocationAndroid\(\): Boolean/);
assert.match(read(`${flags}ReactNativeNewArchitectureFeatureFlagsDefaults.kt`), /public open class ReactNativeNewArchitectureFeatureFlagsDefaults\(/, 'the class the override extends is open');
assert.match(read(`${flags}ReactNativeFeatureFlagsOverrides_RNOSS_Stable_Android.kt`), /class ReactNativeFeatureFlagsOverrides_RNOSS_Stable_Android\(\) :\s*ReactNativeNewArchitectureFeatureFlagsDefaults\(\)\s*$/, 'the stable release adds no flags of its own that the override would lose');
console.log('stable view mounting ok');
