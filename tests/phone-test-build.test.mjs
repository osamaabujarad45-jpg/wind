import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { EXPECTED_PACKAGES, FORBIDDEN_CONSUMER_PERMISSIONS, parseAapt2Permissions, verifyAapt2Permissions } from '../scripts/check-flavor-permissions.mjs';

const require = createRequire(import.meta.url);
const plugin = require('../plugins/with-phone-test.js');
const releasePlugin = require('../plugins/with-release-guard.js');
const variables = ['WIND_TEST_ROLE', 'WIND_TEST_SANDBOX', 'WIND_TEST_IDENTIFIER', 'WIND_TEST_PASSWORD', 'WIND_LOCAL_TEST', 'EAS_BUILD', 'WIND_RELEASE', 'EXPO_PUBLIC_API_URL',
  'GOOGLE_MAPS_ANDROID_KEY', 'GOOGLE_MAPS_IOS_KEY', 'GOOGLE_MAPS_API_KEY', 'WIND_GOOGLE_MAPS', 'EAS_BUILD_PLATFORM', 'WIND_BUILD_PLATFORM',
  'EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY'];
const saved = Object.fromEntries(variables.map(key => [key, process.env[key]]));
const setEnv = overrides => {
  for (const key of variables) delete process.env[key];
  Object.assign(process.env, { WIND_TEST_ROLE: 'customer', WIND_LOCAL_TEST: '1', EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4191', ...overrides });
};
const config = () => ({ name: 'Wind Customer Test', slug: 'wind', android: { package: 'ps.wind.app.testcustomer' } });
const dir = mkdtempSync(join(tmpdir(), 'wind-phone-build-'));
try {
  for (const overrides of [
    { WIND_LOCAL_TEST: '' }, { EAS_BUILD: '1' }, { WIND_RELEASE: '1' }, { WIND_TEST_ROLE: 'owner' },
    { EXPO_PUBLIC_API_URL: 'https://wind-production-72aa.up.railway.app' },
    { EXPO_PUBLIC_API_URL: 'http://192.168.1.2:4191' },
    { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4191@evil.example' },
    { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4191?token=private' },
  ]) {
    setEnv(overrides);
    assert.throws(() => plugin(config()), undefined, JSON.stringify(overrides));
  }
  setEnv({});
  assert.throws(() => plugin({ ...config(), android: { package: 'ps.wind.app' } }), /separate/);
  // Ordinary sign-in variant: no role, own application ID, same loopback and release refusals.
  const ordinaryConfig = () => ({ name: 'Wind Ordinary Test', slug: 'wind', android: { package: 'ps.wind.app.testordinary' } });
  const ordinaryEnv = overrides => { setEnv({ WIND_TEST_SANDBOX: '1', ...overrides }); if (!overrides.WIND_TEST_ROLE) delete process.env.WIND_TEST_ROLE; };
  for (const overrides of [
    { WIND_LOCAL_TEST: '' }, { EAS_BUILD: '1' }, { WIND_RELEASE: '1' }, { WIND_RELEASE: 'true' }, { WIND_TEST_ROLE: 'customer' },
    { WIND_TEST_IDENTIFIER: '0599000101' }, { WIND_TEST_PASSWORD: 'x'.repeat(24) },
    { EXPO_PUBLIC_API_URL: 'https://wind-production-72aa.up.railway.app' }, { EXPO_PUBLIC_API_URL: 'http://192.168.1.2:4191' },
    { EXPO_PUBLIC_API_URL: 'http://localhost:4191' }, { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4192' }, { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4191/api' },
  ]) {
    ordinaryEnv(overrides);
    assert.throws(() => plugin(ordinaryConfig()), undefined, JSON.stringify(overrides));
  }
  ordinaryEnv({});
  assert.throws(() => plugin({ ...ordinaryConfig(), android: { package: 'ps.wind.app.testcustomer' } }), /separate/);
  assert.ok(plugin(ordinaryConfig()).mods.android.dangerous, 'ordinary variant gets the loopback-only debug network policy');
  setEnv({});
  delete process.env.WIND_TEST_ROLE;
  const normal = config();
  assert.equal(plugin(normal), normal);
  assert.equal(normal.mods, undefined, 'Ordinary app configuration does not gain test mods');

  setEnv({});
  const mods = plugin(releasePlugin(config())).mods.android;
  const gradle = await mods.appBuildGradle({ modResults: { language: 'groovy', contents: 'apply plugin: "com.android.application"\n' }, modRequest: {} });
  assert.match(gradle.modResults.contents, /debuggableVariants = \[\]/);
  assert.match(gradle.modResults.contents, /CMAKE_OBJECT_PATH_MAX=240/);
  assert.match(gradle.modResults.contents, /Phone test apps cannot be built as Release/);
  assert.match(gradle.modResults.contents, /Wind release requires a public HTTPS/);
  for (const host of JSON.parse(readFileSync(new URL('../scripts/retired-api-hosts.json', import.meta.url), 'utf8')))
    assert.ok(gradle.modResults.contents.includes(`'${host}'`), `Gradle also refuses ${host}`);
  assert.match(gradle.modResults.contents, /Wind release needs a real upload signing key/);
  const main = await mods.mainApplication({
    modResults: { language: 'kt', contents: 'ExpoReactHostFactory.getDefaultReactHost(\n      context = applicationContext,\n      packageList = PackageList(this).packages\n    )' }, modRequest: {},
  });
  assert.match(main.modResults.contents, /useDevSupport = false,/);
  const repeated = await mods.mainApplication({ modResults: main.modResults, modRequest: {} });
  assert.equal([...repeated.modResults.contents.matchAll(/useDevSupport = false/g)].length, 1);

  const android = join(dir, 'android'), debug = join(android, 'app', 'src', 'debug');
  mkdirSync(debug, { recursive: true });
  writeFileSync(join(debug, 'AndroidManifest.xml'), '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application android:usesCleartextTraffic="true" /></manifest>');
  await mods.dangerous({ modRequest: { platformProjectRoot: android }, modResults: {} });
  const manifest = readFileSync(join(debug, 'AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  assert.match(manifest, /android:networkSecurityConfig="@xml\/wind_phone_test_network_security"/);
  const network = readFileSync(join(debug, 'res', 'xml', 'wind_phone_test_network_security.xml'), 'utf8');
  assert.match(network, /base-config cleartextTrafficPermitted="false"/);
  assert.match(network, /domain-config cleartextTrafficPermitted="true"/);
  assert.deepEqual([...network.matchAll(/<domain includeSubdomains="false">([^<]+)<\/domain>/g)].map(match => match[1]), ['127.0.0.1', 'localhost', '::1']);

  // T09: Google renderer opt-in is a build capability (tasks/maps-contract.md). The baseline binary needs no
  // Google key; an opted-in build fails early without the restricted key for the platform being built; key
  // strings reach only the react-native-maps plugin (native manifest), never public config. app.config.js
  // reads its environment at module load, so every case re-resolves the module.
  const base = { name: 'Wind', slug: 'wind', android: { package: 'ps.wind.app' }, extra: {}, plugins: [] };
  const build = () => {
    const path = require.resolve('../app.config.js');
    delete require.cache[path];
    return require(path)({ config: base });
  };
  const mapsPlugin = built => built.plugins.find(entry => Array.isArray(entry) && entry[0] === 'react-native-maps')[1];

  for (const key of ['GOOGLE_MAPS_ANDROID_KEY', 'GOOGLE_MAPS_IOS_KEY', 'GOOGLE_MAPS_API_KEY', 'WIND_GOOGLE_MAPS', 'EAS_BUILD_PLATFORM', 'WIND_BUILD_PLATFORM', 'EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY']) delete process.env[key];
  const savedRole = process.env.WIND_TEST_ROLE;
  delete process.env.WIND_TEST_ROLE;
  try {
    let built = build();
    assert.deepEqual(built.extra.googleMaps, { android: false, ios: false, web: false }, 'baseline binary bakes no Google capability');
    assert.equal(mapsPlugin(built).androidGoogleMapsApiKey, undefined, 'baseline build embeds no Android key');

    process.env.GOOGLE_MAPS_API_KEY = 'legacy-single-key';
    built = build();
    assert.deepEqual(built.extra.googleMaps, { android: true, ios: false, web: false }, 'the legacy single-key secret keeps existing EAS builds working');
    assert.equal(mapsPlugin(built).androidGoogleMapsApiKey, 'legacy-single-key');
    delete process.env.GOOGLE_MAPS_API_KEY;

    process.env.EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY = 'referrer-restricted-browser-key';
    built = build();
    assert.deepEqual(built.extra.googleMaps, { android: false, ios: false, web: true }, 'the browser key bakes only the web capability');
    delete process.env.EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY;

    process.env.WIND_GOOGLE_MAPS = '1';
    assert.throws(build, /missing: android, ios/, 'an opted-in build of unknown platform demands both restricted keys');
    process.env.EAS_BUILD_PLATFORM = 'android';
    assert.throws(build, /missing: android/, 'an opted-in Android build fails early without its platform key');
    process.env.GOOGLE_MAPS_ANDROID_KEY = 'restricted-android-key';
    built = build();
    assert.deepEqual(built.extra.googleMaps, { android: true, ios: false, web: false });
    assert.equal(mapsPlugin(built).androidGoogleMapsApiKey, 'restricted-android-key');
    assert.equal(mapsPlugin(built).iosGoogleMapsApiKey, undefined, 'an Android build never embeds the iOS key');
    assert.equal(JSON.stringify(built.extra).includes('restricted-android-key'), false, 'key strings never enter public config');
    const manifest = () => ({ manifest: { application: [{ 'meta-data': [
      { $: { 'android:name': 'com.google.android.geo.API_KEY', 'android:value': 'restricted-android-key' } },
      { $: { 'android:name': 'unrelated.setting', 'android:value': 'keep' } },
    ] }] } });
    const guarded = await releasePlugin(base).mods.android.manifest({ modResults: manifest(), modRequest: {} });
    assert.equal(guarded.modResults.manifest.application[0]['meta-data'].length, 2, 'platform-specific Android key survives the release guard');
    delete process.env.GOOGLE_MAPS_ANDROID_KEY;
    const baseline = await releasePlugin(base).mods.android.manifest({ modResults: manifest(), modRequest: {} });
    assert.deepEqual(baseline.modResults.manifest.application[0]['meta-data'].map(item => item.$['android:name']), ['unrelated.setting']);
    process.env.GOOGLE_MAPS_ANDROID_KEY = 'restricted-android-key';
    process.env.EAS_BUILD_PLATFORM = 'ios';
    assert.throws(build, /missing: ios/, 'an opted-in iOS build fails early without its platform key');
    process.env.GOOGLE_MAPS_IOS_KEY = 'restricted-ios-key';
    built = build();
    assert.equal(mapsPlugin(built).iosGoogleMapsApiKey, 'restricted-ios-key');
  } finally {
    if (savedRole === undefined) delete process.env.WIND_TEST_ROLE; else process.env.WIND_TEST_ROLE = savedRole;
  }
  // A release build naming a retired API host is refused (scripts/retired-api-hosts.json): installed builds keep it forever.
  {
    const savedRelease = { role: process.env.WIND_TEST_ROLE, release: process.env.WIND_RELEASE, local: process.env.WIND_LOCAL_TEST, url: process.env.EXPO_PUBLIC_API_URL };
    delete process.env.WIND_TEST_ROLE; delete process.env.WIND_GOOGLE_MAPS; delete process.env.EAS_BUILD_PLATFORM;
    Object.assign(process.env, { WIND_RELEASE: '1', WIND_LOCAL_TEST: '0' });
    try {
      for (const host of JSON.parse(readFileSync(new URL('../scripts/retired-api-hosts.json', import.meta.url), 'utf8'))) {
        process.env.EXPO_PUBLIC_API_URL = `https://${host}`;
        assert.throws(build, /retired API host/, host);
      }
      process.env.EXPO_PUBLIC_API_URL = 'https://windapp-ps.israelcentral.cloudapp.azure.com';
      assert.doesNotThrow(build, 'the current production address builds');
      process.env.EXPO_PUBLIC_API_URL = 'https://windapp-ps.israelcentral.cloudapp.azure.com/';
      assert.doesNotThrow(build, 'one trailing slash is dropped by the app');
      for (const tail of ['/api', '/?', '/#', '?', '#', '//', '\\', '\\api']) { // the app appends /api/… to this text
        process.env.EXPO_PUBLIC_API_URL = `https://windapp-ps.israelcentral.cloudapp.azure.com${tail}`;
        assert.throws(build, /no credentials, path/, tail);
      }
    } finally {
      for (const [key, value] of Object.entries({ WIND_TEST_ROLE: savedRelease.role, WIND_RELEASE: savedRelease.release, WIND_LOCAL_TEST: savedRelease.local, EXPO_PUBLIC_API_URL: savedRelease.url })) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  }
  setEnv({});
  process.env.WIND_GOOGLE_MAPS = '1';
  process.env.WIND_TEST_IDENTIFIER = '0599700001';
  process.env.WIND_TEST_PASSWORD = 'synthetic-provisioned-credential-0123456789';
  try { assert.throws(build, /baseline map/, 'phone test apps cannot opt into Google renderers'); }
  finally { delete process.env.WIND_TEST_IDENTIFIER; delete process.env.WIND_TEST_PASSWORD; }

  const buildScript = readFileSync(new URL('../scripts/build-phone-tests.ps1', import.meta.url), 'utf8');
  assert.match(buildScript, /\$env:GRADLE_USER_HOME = Join-Path \$phoneBuild /, 'Gradle files stay inside the marked build directory, never another session’s cache');
  assert.match(buildScript, /\[ValidateSet\('Scripted', 'Ordinary'\)\]/, 'build script offers the ordinary sign-in switch');
  assert.match(buildScript, /\$env:WIND_TEST_SANDBOX = '1'\s+Remove-Item Env:WIND_TEST_ROLE, Env:WIND_TEST_IDENTIFIER, Env:WIND_TEST_PASSWORD/, 'ordinary build clears every credential variable');
  assert.match(buildScript, /GOOGLE_MAPS_ANDROID_KEY, Env:GOOGLE_MAPS_IOS_KEY/, 'build clears the Google keys');
  assert.match(buildScript, /check-test-apk.mjs/, 'ordinary APK is scanned by the tested Node module');
  assert.match(buildScript, /must carry no credentials and its own application ID/, 'ordinary APK is checked for credentials');
  assert.match(buildScript, /'app\.config\.js', 'metro\.config\.js', 'index\.js'/, 'phone APKs bundle with the same Metro configuration as the EAS release');
  assert.match(buildScript, /WIND_EXPECTED_QA_SIGNER_SHA256/, 'the build requires the independently configured signer');
  assert.match(buildScript, /phoneSignerDigest.*Replace\(':', ''\)/s, 'the build canonicalizes the APK signer digest');
  assert.match(buildScript, /phoneExpectedSigner -notmatch '\^\[0-9a-f\]\{64\}\$' -or \$phoneSignerDigest -ne \$phoneExpectedSigner/, 'the build fails closed on an absent or mismatched signer');
  // A missing JDK once surfaced only after npm ci, prebuild and Gradle startup. The preflight runs before any of them.
  const installAt = buildScript.indexOf('npm.cmd ci');
  for (const [pattern, why] of [
    [/Set WIND_EXPECTED_QA_SIGNER_SHA256 to the trusted QA signer/, 'an absent or malformed trusted signer'],
    [/Set JAVA_HOME to a JDK 17 before building/, 'a missing JDK'],
    [/-version/, 'a Java version probe'],
    [/phoneJavaVersion -notmatch 'version\\s\+"17\(\?:\\\.\|-\)'/, 'a non-Java-17 toolchain'],
    [/'build-tools\\36\.0\.0\\aapt\.exe', 'build-tools\\36\.0\.0\\apksigner\.bat'/, 'missing pinned SDK tools'],
  ]) {
    const at = buildScript.search(pattern);
    assert.ok(at > 0 && at < installAt, `the build fails on ${why} before installing dependencies`);
  }
  assert.doesNotMatch(buildScript, /\?\?|\?\.[^\s]/, 'phone build script stays compatible with Windows PowerShell 5.1');
  console.log('Phone build boundaries passed: isolated role IDs/cache, loopback-only Debug policy, embedded bundle and intact Release guards; Google opt-in fails early without a restricted platform key and never leaks key strings into public config');
} finally {
  for (const key of variables) {
    if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
  assert.ok(resolve(dir).startsWith(resolve(tmpdir()) + sep + 'wind-phone-build-'));
  rmSync(dir, { recursive: true, force: true });
}

// Consumer (ps.wind.app), Captain and Control flavors of app.config.js, the release manifest guard, eas.json and the APK permission check.
{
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
    // 1. Default (unset WIND_APP_FLAVOR) and explicit consumer: ps.wind.app, zero background GPS, blockedPermissions locked.
    for (const overrides of [
      { GOOGLE_SERVICES_JSON: '/tmp/consumer-gs.json', GOOGLE_SERVICES_CAPTAIN_JSON: '/tmp/captain-gs.json' },
      { WIND_APP_FLAVOR: 'consumer', GOOGLE_SERVICES_JSON: '/tmp/consumer-gs.json', GOOGLE_SERVICES_CAPTAIN_JSON: '/tmp/captain-gs.json' },
    ]) {
      const built = loadConfig(overrides);
      assert.equal(built.name, 'Wind');
      assert.equal(built.scheme, 'wind');
      assert.equal(built.android.package, EXPECTED_PACKAGES.consumer);
      assert.equal(built.ios.bundleIdentifier, EXPECTED_PACKAGES.consumer);
      assert.equal(built.android.googleServicesFile, '/tmp/consumer-gs.json');
      assert.equal(built.extra.appFlavor, 'consumer');
      assert.equal(built.extra.backgroundLocationEnabled, false);
      const loc = locationPluginOf(built);
      assert.equal(loc.isIosBackgroundLocationEnabled, false);
      assert.equal(loc.isAndroidBackgroundLocationEnabled, false);
      assert.equal(loc.isAndroidForegroundServiceEnabled, false);
      assert.equal(loc.locationAlwaysAndWhenInUsePermission, undefined);
      for (const perm of FORBIDDEN_CONSUMER_PERMISSIONS) {
        assert.ok(built.android.blockedPermissions.includes(perm), `consumer blocks ${perm}`);
      }
    }

    // 2. Captain flavor: ps.wind.app.captain, wind-captain scheme, background GPS + FGS enabled, isolated google-services.
    const captain = loadConfig({
      WIND_APP_FLAVOR: 'captain',
      GOOGLE_SERVICES_JSON: '/tmp/consumer-gs.json',
      GOOGLE_SERVICES_CAPTAIN_JSON: '/tmp/captain-gs.json',
    });
    assert.equal(captain.name, 'Wind Captain');
    assert.equal(captain.scheme, 'wind-captain');
    assert.equal(captain.android.package, EXPECTED_PACKAGES.captain);
    assert.equal(captain.ios.bundleIdentifier, EXPECTED_PACKAGES.captain);
    assert.equal(captain.android.googleServicesFile, '/tmp/captain-gs.json');
    assert.equal(captain.extra.appFlavor, 'captain');
    assert.equal(captain.extra.backgroundLocationEnabled, true);
    const capLoc = locationPluginOf(captain);
    assert.equal(capLoc.isIosBackgroundLocationEnabled, true);
    assert.equal(capLoc.isAndroidBackgroundLocationEnabled, true);
    assert.equal(capLoc.isAndroidForegroundServiceEnabled, true);
    for (const perm of FORBIDDEN_CONSUMER_PERMISSIONS) {
      assert.ok(!captain.android.blockedPermissions.includes(perm), `captain allows ${perm}`);
    }
    // Captain build without GOOGLE_SERVICES_CAPTAIN_JSON never silently reuses consumer GOOGLE_SERVICES_JSON.
    const captainNoGs = loadConfig({ WIND_APP_FLAVOR: 'captain', GOOGLE_SERVICES_JSON: '/tmp/consumer-gs.json' });
    assert.equal(captainNoGs.android.googleServicesFile, undefined);

    // 3. Control app: ps.wind.app.control, zero background GPS.
    const control = loadConfig({ WIND_OWNER_APP: '1', EXPO_PUBLIC_API_URL: 'https://windapp-ps.israelcentral.cloudapp.azure.com' });
    assert.equal(control.android.package, EXPECTED_PACKAGES.control);
    assert.equal(control.extra.appFlavor, 'control');
    assert.equal(control.extra.backgroundLocationEnabled, false);
    assert.equal(locationPluginOf(control).isAndroidBackgroundLocationEnabled, false);

    // 4. Phone test variants: customer stays foreground-only; driver and ordinary sandbox keep background GPS.
    const testBase = { WIND_LOCAL_TEST: '1', EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4191', WIND_TEST_IDENTIFIER: '0599700001', WIND_TEST_PASSWORD: 'x'.repeat(24) };
    const testCustomer = loadConfig({ ...testBase, WIND_TEST_ROLE: 'customer' });
    assert.equal(testCustomer.extra.backgroundLocationEnabled, false);
    const testDriver = loadConfig({ ...testBase, WIND_TEST_ROLE: 'driver' });
    assert.equal(testDriver.extra.backgroundLocationEnabled, true);
    const testOrdinary = loadConfig({ WIND_LOCAL_TEST: '1', EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4191', WIND_TEST_SANDBOX: '1' });
    assert.equal(testOrdinary.extra.backgroundLocationEnabled, true);

    // 5. Invalid flavors and conflicting flags fail fast.
    assert.throws(() => loadConfig({ WIND_APP_FLAVOR: 'merchant' }), /Invalid WIND_APP_FLAVOR/);
    assert.throws(() => loadConfig({ WIND_APP_FLAVOR: 'captain', WIND_OWNER_APP: '1', EXPO_PUBLIC_API_URL: 'https://windapp-ps.israelcentral.cloudapp.azure.com' }), /cannot be combined/);
    assert.throws(() => loadConfig({ ...testBase, WIND_APP_FLAVOR: 'consumer', WIND_TEST_ROLE: 'customer' }), /cannot be combined/);

    // 6. Defense-in-depth manifest plugin strips leaked background GPS & location FGS services on consumer builds, keeps them on captain builds.
    const sampleManifest = () => ({
      manifest: {
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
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
      stripped.modResults.manifest['uses-permission'].filter(p => p.$['tools:node'] !== 'remove').map(p => p.$['android:name']),
      ['android.permission.ACCESS_FINE_LOCATION'],
    );
    // A library's own declaration survives the merge unless the app manifest carries an explicit removal marker.
    assert.deepEqual(
      stripped.modResults.manifest['uses-permission'].filter(p => p.$['tools:node'] === 'remove').map(p => p.$['android:name']).sort(),
      [...FORBIDDEN_CONSUMER_PERMISSIONS].sort(),
    );
    assert.equal(stripped.modResults.manifest.$['xmlns:tools'], 'http://schemas.android.com/tools');
    assert.deepEqual(
      stripped.modResults.manifest.application[0].service.map(s => s.$['android:name']),
      ['ps.wind.KeepOtherService'],
    );

    const kept = await releasePlugin(captain).mods.android.manifest({ modResults: sampleManifest(), modRequest: {} });
    assert.equal(kept.modResults.manifest['uses-permission'].length, 4);
    assert.equal(kept.modResults.manifest.application[0].service.length, 2);

    // 7. EAS profiles declare both consumer and captain channels/flavors cleanly.
    assert.equal(easJson.build.production.env.WIND_APP_FLAVOR, 'consumer');
    assert.equal(easJson.build['captain-production'].env.WIND_APP_FLAVOR, 'captain');
    assert.equal(easJson.build['captain-production'].channel, 'captain-production');
    assert.equal(easJson.build['captain-production-apk'].extends, 'captain-production');

    // 8. aapt2 dump permissions verifier catches leaks, wrong package names, and missing Android 14+ FGS location permission.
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

    console.log('App flavors passed: consumer/control carry no background GPS, captain does, and the aapt2 verifier catches leaks');
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
}
