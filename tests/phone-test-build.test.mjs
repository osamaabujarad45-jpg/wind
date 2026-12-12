import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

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
      process.env.EXPO_PUBLIC_API_URL = 'https://4.223.118.16.sslip.io';
      assert.doesNotThrow(build, 'the current production address builds');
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
    [/-version 2>&1 \| Out-String/, 'a Java version probe'],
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
