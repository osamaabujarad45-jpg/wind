// Phase 17 (Owner Decision 2A): verifies Consumer (ps.wind.app) vs Captain (ps.wind.app.captain) vs Control (ps.wind.app.control)
// flavor config, zero background GPS / FGS in consumer manifest, EAS profiles, and aapt2 dump permissions verification.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import {
  CAPTAIN_PACKAGE, CONSUMER_BLOCKED_LOCATION_PERMISSIONS, CONSUMER_PACKAGE, CONTROL_PACKAGE,
  expectedAndroidPackageForFlavor, flavorSupportsBackgroundLocation,
} from '../src/app-flavor.ts';
import { parseAapt2Permissions, verifyAapt2Permissions } from '../scripts/check-flavor-permissions.mjs';

const require = createRequire(import.meta.url);
const releasePlugin = require('../plugins/with-release-guard.js');
const appJson = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo;
const easJson = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url), 'utf8'));

const envKeys = [
  'WIND_APP_FLAVOR', 'WIND_OWNER_APP', 'WIND_TEST_ROLE', 'WIND_TEST_SANDBOX', 'WIND_TEST_IDENTIFIER',
  'WIND_TEST_PASSWORD', 'WIND_LOCAL_TEST', 'EAS_BUILD', 'WIND_RELEASE', 'EXPO_PUBLIC_API_URL',
  'GOOGLE_SERVICES_JSON', 'GOOGLE_SERVICES_CAPTAIN_JSON', 'WIND_GOOGLE_MAPS',
  'GOOGLE_MAPS_ANDROID_KEY', 'GOOGLE_MAPS_IOS_KEY', 'GOOGLE_MAPS_API_KEY',
];
const saved = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));

const loadConfig = overrides => {
  for (const k of envKeys) delete process.env[k];
  Object.assign(process.env, overrides);
  const configPath = require.resolve('../app.config.js');
  delete require.cache[configPath];
  return require(configPath)({ config: structuredClone(appJson) });
};

const locationPluginOf = cfg => {
  const entry = cfg.plugins.find(p => Array.isArray(p) && p[0] === 'expo-location');
  assert.ok(entry, 'expo-location plugin present');
  return entry[1];
};

try {
  // 1. Pure flavor helper invariants.
  assert.equal(expectedAndroidPackageForFlavor('consumer'), CONSUMER_PACKAGE);
  assert.equal(expectedAndroidPackageForFlavor('captain'), CAPTAIN_PACKAGE);
  assert.equal(expectedAndroidPackageForFlavor('control'), CONTROL_PACKAGE);
  assert.equal(flavorSupportsBackgroundLocation('consumer'), false);
  assert.equal(flavorSupportsBackgroundLocation('control'), false);
  assert.equal(flavorSupportsBackgroundLocation('captain'), true);

  // 2. Default (unset WIND_APP_FLAVOR) and explicit consumer: ps.wind.app, zero background GPS, blockedPermissions locked.
  for (const overrides of [
    { GOOGLE_SERVICES_JSON: '/tmp/consumer-gs.json', GOOGLE_SERVICES_CAPTAIN_JSON: '/tmp/captain-gs.json' },
    { WIND_APP_FLAVOR: 'consumer', GOOGLE_SERVICES_JSON: '/tmp/consumer-gs.json', GOOGLE_SERVICES_CAPTAIN_JSON: '/tmp/captain-gs.json' },
  ]) {
    const built = loadConfig(overrides);
    assert.equal(built.name, 'Wind');
    assert.equal(built.scheme, 'wind');
    assert.equal(built.android.package, CONSUMER_PACKAGE);
    assert.equal(built.ios.bundleIdentifier, CONSUMER_PACKAGE);
    assert.equal(built.android.googleServicesFile, '/tmp/consumer-gs.json');
    assert.equal(built.extra.appFlavor, 'consumer');
    assert.equal(built.extra.backgroundLocationEnabled, false);
    const loc = locationPluginOf(built);
    assert.equal(loc.isIosBackgroundLocationEnabled, false);
    assert.equal(loc.isAndroidBackgroundLocationEnabled, false);
    assert.equal(loc.isAndroidForegroundServiceEnabled, false);
    assert.equal(loc.locationAlwaysAndWhenInUsePermission, undefined);
    for (const perm of CONSUMER_BLOCKED_LOCATION_PERMISSIONS) {
      assert.ok(built.android.blockedPermissions.includes(perm), `consumer blocks ${perm}`);
    }
  }

  // 3. Captain flavor: ps.wind.app.captain, wind-captain scheme, background GPS + FGS enabled, isolated google-services.
  const captain = loadConfig({
    WIND_APP_FLAVOR: 'captain',
    GOOGLE_SERVICES_JSON: '/tmp/consumer-gs.json',
    GOOGLE_SERVICES_CAPTAIN_JSON: '/tmp/captain-gs.json',
  });
  assert.equal(captain.name, 'Wind Captain');
  assert.equal(captain.scheme, 'wind-captain');
  assert.equal(captain.android.package, CAPTAIN_PACKAGE);
  assert.equal(captain.ios.bundleIdentifier, CAPTAIN_PACKAGE);
  assert.equal(captain.android.googleServicesFile, '/tmp/captain-gs.json');
  assert.equal(captain.extra.appFlavor, 'captain');
  assert.equal(captain.extra.backgroundLocationEnabled, true);
  const capLoc = locationPluginOf(captain);
  assert.equal(capLoc.isIosBackgroundLocationEnabled, true);
  assert.equal(capLoc.isAndroidBackgroundLocationEnabled, true);
  assert.equal(capLoc.isAndroidForegroundServiceEnabled, true);
  for (const perm of CONSUMER_BLOCKED_LOCATION_PERMISSIONS) {
    assert.ok(!captain.android.blockedPermissions.includes(perm), `captain allows ${perm}`);
  }
  // Captain build without GOOGLE_SERVICES_CAPTAIN_JSON never silently reuses consumer GOOGLE_SERVICES_JSON.
  const captainNoGs = loadConfig({ WIND_APP_FLAVOR: 'captain', GOOGLE_SERVICES_JSON: '/tmp/consumer-gs.json' });
  assert.equal(captainNoGs.android.googleServicesFile, undefined);

  // 4. Control app: ps.wind.app.control, zero background GPS.
  const control = loadConfig({ WIND_OWNER_APP: '1', EXPO_PUBLIC_API_URL: 'https://4.223.118.16.sslip.io' });
  assert.equal(control.android.package, CONTROL_PACKAGE);
  assert.equal(control.extra.appFlavor, 'control');
  assert.equal(control.extra.backgroundLocationEnabled, false);
  assert.equal(locationPluginOf(control).isAndroidBackgroundLocationEnabled, false);

  // 5. Phone test variants: customer stays foreground-only; driver and ordinary sandbox keep background GPS.
  const testBase = { WIND_LOCAL_TEST: '1', EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4191', WIND_TEST_IDENTIFIER: '0599700001', WIND_TEST_PASSWORD: 'x'.repeat(24) };
  const testCustomer = loadConfig({ ...testBase, WIND_TEST_ROLE: 'customer' });
  assert.equal(testCustomer.extra.backgroundLocationEnabled, false);
  const testDriver = loadConfig({ ...testBase, WIND_TEST_ROLE: 'driver' });
  assert.equal(testDriver.extra.backgroundLocationEnabled, true);
  const testOrdinary = loadConfig({ WIND_LOCAL_TEST: '1', EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4191', WIND_TEST_SANDBOX: '1' });
  assert.equal(testOrdinary.extra.backgroundLocationEnabled, true);

  // 6. Invalid flavors and conflicting flags fail fast.
  assert.throws(() => loadConfig({ WIND_APP_FLAVOR: 'merchant' }), /Invalid WIND_APP_FLAVOR/);
  assert.throws(() => loadConfig({ WIND_APP_FLAVOR: 'captain', WIND_OWNER_APP: '1', EXPO_PUBLIC_API_URL: 'https://4.223.118.16.sslip.io' }), /cannot be combined/);
  assert.throws(() => loadConfig({ ...testBase, WIND_APP_FLAVOR: 'consumer', WIND_TEST_ROLE: 'customer' }), /cannot be combined/);

  // 7. Defense-in-depth manifest plugin strips leaked background GPS & location FGS services on consumer builds, keeps them on captain builds.
  const sampleManifest = () => ({
    manifest: {
      'uses-permission': [
        { $: { 'android:name': 'android.permission.ACCESS_FINE_LOCATION' } },
        { $: { 'android:name': 'android.permission.ACCESS_BACKGROUND_LOCATION' } },
        { $: { 'android:name': 'android.permission.FOREGROUND_SERVICE' } },
        { $: { 'android:name': 'android.permission.FOREGROUND_SERVICE_LOCATION' } },
      ],
      application: [{
        service: [
          { $: { 'android:name': 'expo.modules.location.services.LocationTaskService', 'android:foregroundServiceType': 'location' } },
          { $: { 'android:name': 'ps.wind.KeepOtherService', 'android:foregroundServiceType': 'dataSync' } },
        ],
      }],
    },
  });
  const consumerCfg = loadConfig({ WIND_APP_FLAVOR: 'consumer' });
  const stripped = await releasePlugin(consumerCfg).mods.android.manifest({ modResults: sampleManifest(), modRequest: {} });
  assert.deepEqual(
    stripped.modResults.manifest['uses-permission'].map(p => p.$['android:name']),
    ['android.permission.ACCESS_FINE_LOCATION'],
  );
  assert.deepEqual(
    stripped.modResults.manifest.application[0].service.map(s => s.$['android:name']),
    ['ps.wind.KeepOtherService'],
  );

  const kept = await releasePlugin(captain).mods.android.manifest({ modResults: sampleManifest(), modRequest: {} });
  assert.equal(kept.modResults.manifest['uses-permission'].length, 4);
  assert.equal(kept.modResults.manifest.application[0].service.length, 2);

  // 8. EAS profiles declare both consumer and captain channels/flavors cleanly.
  assert.equal(easJson.build.production.env.WIND_APP_FLAVOR, 'consumer');
  assert.equal(easJson.build['captain-production'].env.WIND_APP_FLAVOR, 'captain');
  assert.equal(easJson.build['captain-production'].channel, 'captain-production');
  assert.equal(easJson.build['captain-production-apk'].extends, 'captain-production');

  // 9. aapt2 dump permissions verifier catches leaks, wrong package names, and missing Android 14+ FGS location permission.
  const consumerAapt = [
    "package: name='ps.wind.app' versionCode='10119' versionName='1.1.19'",
    "uses-permission: name='android.permission.INTERNET'",
    "uses-permission: name='android.permission.ACCESS_FINE_LOCATION'",
  ].join('\n');
  assert.equal(parseAapt2Permissions(consumerAapt).packageName, 'ps.wind.app');
  assert.equal(parseAapt2Permissions('package: ps.wind.app\n').packageName, 'ps.wind.app');
  assert.equal(verifyAapt2Permissions(consumerAapt, 'consumer').permissions.length, 2);
  assert.throws(
    () => verifyAapt2Permissions(`${consumerAapt}\nuses-permission: name='android.permission.ACCESS_BACKGROUND_LOCATION'\n`, 'consumer'),
    /leaked forbidden permissions/,
  );
  const captainAapt = [
    "package: name='ps.wind.app.captain' versionCode='10119' versionName='1.1.19'",
    "uses-permission: name='android.permission.ACCESS_FINE_LOCATION'",
    "uses-permission: name='android.permission.ACCESS_BACKGROUND_LOCATION'",
    "uses-permission: name='android.permission.FOREGROUND_SERVICE'",
    "uses-permission: name='android.permission.FOREGROUND_SERVICE_LOCATION'",
  ].join('\n');
  assert.equal(verifyAapt2Permissions(captainAapt, 'captain').packageName, 'ps.wind.app.captain');
  assert.throws(
    () => verifyAapt2Permissions(captainAapt.replace("uses-permission: name='android.permission.FOREGROUND_SERVICE_LOCATION'", ''), 'captain'),
    /FOREGROUND_SERVICE_LOCATION/,
  );
  assert.throws(() => verifyAapt2Permissions(consumerAapt, 'captain'), /expects package ps\.wind\.app\.captain/);

  console.log('app-flavor: ok');
} finally {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
