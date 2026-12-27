// Extends app.json. Baseline maps are MapLibre (web/Android WebView) and Apple (iOS): a binary built without
// Google keys needs none. Google renderers are an explicit opt-in (WIND_GOOGLE_MAPS=1) that requires a
// restricted key for the platform being built; keys are written to the native manifest via the react-native-maps
// plugin only — public config (extra) carries the boolean capability, never the key strings.
const googleAndroidKey = process.env.GOOGLE_MAPS_ANDROID_KEY ?? process.env.GOOGLE_MAPS_API_KEY; // single-key name keeps existing EAS secrets working
const googleIosKey = process.env.GOOGLE_MAPS_IOS_KEY;
// A referrer-restricted browser key is public by design; it only ever reaches the web bundle, and the
// server widens its CSP for Google origins only when this same variable is configured there.
const googleBrowserKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY;
// Android push: an EAS file variable holding the Firebase project's google-services.json, which names only the store package.
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
const googleServicesCaptainFile = process.env.GOOGLE_SERVICES_CAPTAIN_JSON;

// Store builds bake EXPO_PUBLIC_API_URL into the bundle. Missing or plain http would ship an app that
// can't reach the server (release builds block cleartext), so fail the EAS build instead.
const apiUrl = process.env.EXPO_PUBLIC_API_URL;
// Side-by-side USB test apps use disposable accounts on a loopback-only API.
// These credentials must never be bundled in an EAS/store build or sent to a public server.
const testRole = process.env.WIND_TEST_ROLE;
// WIND_TEST_SANDBOX=1 is the same sandbox with ORDINARY sign-in: no role, no bundled credentials, own package id.
const sandbox = process.env.WIND_TEST_SANDBOX === '1';
const testVariant = sandbox ? 'ordinary' : testRole;
// Private locally-built Android Wind Control owner app (ps.wind.app.control): never built in EAS, never combined with
// test variants, requires public HTTPS EXPO_PUBLIC_API_URL, disables OTA updates, carries zero secrets in extra.
const ownerApp = process.env.WIND_OWNER_APP === '1';
// Phase 17 (Owner Decision 2A): clean Consumer vs Captain flavor separation.
// Consumer (ps.wind.app) carries ZERO background location and ZERO foreground location service permissions.
// Captain (ps.wind.app.captain) is a separately packaged/signed binary with background delivery GPS enabled.
const rawFlavor = process.env.WIND_APP_FLAVOR?.trim();
if (rawFlavor && !['consumer', 'captain'].includes(rawFlavor)) {
  throw new Error(`Invalid WIND_APP_FLAVOR (${rawFlavor}). Expected "consumer" or "captain".`);
}
if (rawFlavor && (ownerApp || testVariant)) {
  throw new Error('WIND_APP_FLAVOR cannot be combined with WIND_OWNER_APP or phone test variants.');
}
const flavor = rawFlavor || 'consumer';
const captainApp = !ownerApp && !testVariant && flavor === 'captain';
const appFlavor = ownerApp ? 'control' : testVariant ? (sandbox || testRole === 'driver' ? 'captain' : 'consumer') : flavor;
const backgroundLocationEnabled = captainApp || (!!testVariant && (sandbox || testRole === 'driver'));
const CONSUMER_BLOCKED_LOCATION_PERMISSIONS = [
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
];
if (ownerApp) {
  if (testVariant || process.env.EAS_BUILD || process.env.WIND_LOCAL_TEST === '1') {
    throw new Error('WIND_OWNER_APP=1 is for local private release builds only (never EAS or test variants).');
  }
}
let phoneTest;
if (testVariant) {
  if (sandbox ? !!testRole || process.env.WIND_TEST_IDENTIFIER || process.env.WIND_TEST_PASSWORD : !['customer', 'driver', 'admin'].includes(testRole)) {
    throw new Error(sandbox ? 'The ordinary sandbox variant carries no role or credentials.' : 'Phone test roles require an explicitly local debug build.');
  }
  if (process.env.WIND_LOCAL_TEST !== '1' || process.env.EAS_BUILD || !['', '0', undefined].includes(process.env.WIND_RELEASE)) {
    throw new Error('Phone test roles require an explicitly local debug build.');
  }
  let testUrl;
  try { testUrl = new URL(apiUrl); } catch { /* rejected below */ }
  if (testUrl?.origin !== 'http://127.0.0.1:4191' || testUrl.pathname !== '/' || testUrl.search || testUrl.hash
    || testUrl.username || testUrl.password
    || (!sandbox && (!/^05[69]\d{7}$/.test(process.env.WIND_TEST_IDENTIFIER ?? '') || (process.env.WIND_TEST_PASSWORD ?? '').length < 24))) {
    throw new Error('Phone tests require the isolated loopback API and provisioned synthetic credentials.');
  }
  if (!sandbox) phoneTest = { role: testRole, identifier: process.env.WIND_TEST_IDENTIFIER, password: process.env.WIND_TEST_PASSWORD };
}
const release = !!process.env.EAS_BUILD || process.env.WIND_RELEASE === '1' || ownerApp
  || (process.env.NODE_ENV === 'production' && process.env.WIND_LOCAL_TEST !== '1');
// T09: a Google-intended build must already hold its restricted platform key (restricted by QA package IDs
// and the release signing certificate) — an EAS build failing after assembly would be a wasted outward run.
const googleMaps = { android: !!googleAndroidKey, ios: !!googleIosKey, web: !!googleBrowserKey };
if (process.env.WIND_GOOGLE_MAPS === '1') {
  if (testVariant) throw new Error('Phone test apps stay on the baseline map: Google renderers are a store-build capability.');
  const platform = process.env.EAS_BUILD_PLATFORM ?? process.env.WIND_BUILD_PLATFORM ?? null;
  const missing = (platform === 'android' ? ['android'] : platform === 'ios' ? ['ios'] : ['android', 'ios'])
    .filter(p => !googleMaps[p]);
  if (missing.length) throw new Error(`WIND_GOOGLE_MAPS=1 requires a restricted Google Maps key for the built platform (missing: ${missing.join(', ')}). Set GOOGLE_MAPS_ANDROID_KEY / GOOGLE_MAPS_IOS_KEY.`);
}
if (release) {
  let url;
  try { url = new URL(apiUrl); } catch { /* handled below */ }
  const host = url?.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const local = !host || !host.includes('.') || /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::|f[cd][0-9a-f]{2}:|fe80:)/.test(host)
    || /\.(localhost|local|test|invalid|example)$/.test(host)
    || /(^|\.)example\.(com|org|net)$/.test(host);
  if (process.env.WIND_LOCAL_TEST === '1' || url?.protocol !== 'https:' || local || url.username || url.password || !/^https:\/\/[^/\\?#\s]+\/?$/i.test(apiUrl)) { // the raw text: URL hides an empty ? or # and reads \ as /
    throw new Error('Production builds require EXPO_PUBLIC_API_URL=https://your-public-api-domain with no credentials, path, query or fragment. WIND_LOCAL_TEST is for local debug exports only.');
  }
  // Every installed build keeps the address it was built with: one that names a retired host is stranded the day it ships.
  if (require('./scripts/retired-api-hosts.json').includes(host)) {
    throw new Error(`EXPO_PUBLIC_API_URL names a retired API host (${host}). Use the current production address: docs/operations/deploy.md.`);
  }
}

const locationPluginForFlavor = backgroundLocationEnabled
  ? ['expo-location', {
    locationWhenInUsePermission: 'Wind uses your location for pickup and to share your position during active deliveries.',
    locationAlwaysAndWhenInUsePermission: 'Wind shares the driver location during active deliveries, including when the screen is locked. Sharing stops when deliveries end or you sign out.',
    isIosBackgroundLocationEnabled: true,
    isAndroidBackgroundLocationEnabled: true,
    isAndroidForegroundServiceEnabled: true,
  }]
  : ['expo-location', {
    locationWhenInUsePermission: 'Wind uses your location for pickup and nearby landmarks.',
    isIosBackgroundLocationEnabled: false,
    isAndroidBackgroundLocationEnabled: false,
    isAndroidForegroundServiceEnabled: false,
  }];

module.exports = ({ config }) => {
  const baseBlocked = Array.isArray(config.android?.blockedPermissions) ? config.android.blockedPermissions : [];
  const blockedPermissions = backgroundLocationEnabled
    ? baseBlocked.filter(p => !CONSUMER_BLOCKED_LOCATION_PERMISSIONS.includes(p))
    : Array.from(new Set([...baseBlocked, ...CONSUMER_BLOCKED_LOCATION_PERMISSIONS]));
  const basePlugins = Array.isArray(config.plugins) ? config.plugins : [];
  const hasLocationPlugin = basePlugins.some(entry => entry === 'expo-location' || (Array.isArray(entry) && entry[0] === 'expo-location'));
  const resolvedBasePlugins = hasLocationPlugin
    ? basePlugins.map(entry => (entry === 'expo-location' || (Array.isArray(entry) && entry[0] === 'expo-location')) ? locationPluginForFlavor : entry)
    : [...basePlugins, locationPluginForFlavor];
  const resolvedGoogleServices = testVariant || ownerApp
    ? undefined
    : captainApp ? googleServicesCaptainFile : googleServicesFile;
  const androidBase = {
    ...config.android,
    blockedPermissions,
    ...(resolvedGoogleServices && { googleServicesFile: resolvedGoogleServices }),
  };

  return {
    ...config,
    android: androidBase,
    ...(captainApp && {
      name: 'Wind Captain',
      scheme: 'wind-captain',
      android: { ...androidBase, package: 'ps.wind.app.captain' },
      ios: { ...config.ios, bundleIdentifier: 'ps.wind.app.captain' },
    }),
    ...(ownerApp && {
      name: 'Wind Control',
      scheme: 'wind-control',
      android: { ...androidBase, package: 'ps.wind.app.control' },
      updates: { ...config.updates, enabled: false },
    }),
    ...(testVariant && {
      name: `Wind ${testVariant[0].toUpperCase() + testVariant.slice(1)} Test`,
      scheme: `wind-test-${testVariant}`,
      android: { ...androidBase, package: `ps.wind.app.test${testVariant}` },
      ios: { ...config.ios, bundleIdentifier: `ps.wind.app.test${testVariant}` },
    }),
    extra: { ...config.extra, appFlavor, backgroundLocationEnabled, ...(phoneTest && { phoneTest }), googleMaps },
    plugins: [...resolvedBasePlugins, 'expo-web-browser', 'expo-notifications',
      ...(!ownerApp ? [['expo-sharing', { android: { enabled: true, singleShareMimeTypes: ['text/plain'] } }]] : []),
      // A test variant never carries a Google key, even when one is in the environment.
      ['react-native-maps', testVariant ? {} : { ...(googleAndroidKey && { androidGoogleMapsApiKey: googleAndroidKey }), ...(googleIosKey && { iosGoogleMapsApiKey: googleIosKey }) }],
      './plugins/with-release-guard', './plugins/with-deadline-wake', './plugins/with-navigation-buttons',
      './plugins/with-stable-view-mounting',
      ...(testVariant ? ['./plugins/with-phone-test'] : [])],
  };
};
