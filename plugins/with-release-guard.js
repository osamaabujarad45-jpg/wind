const { AndroidConfig, withAppBuildGradle, withAndroidManifest } = require('expo/config-plugins');

const retiredHosts = require('../scripts/retired-api-hosts.json').map(host => `'${host}'`).join(', ');

// Kept in a config plugin because android/ is generated and excluded from EAS uploads.
// EAS injects its managed signing config later; local releases use WIND_* upload-key variables.
const guard = String.raw`
// BEGIN WIND RELEASE GUARD
def windKeyNames = ['WIND_KEYSTORE', 'WIND_STORE_PASSWORD', 'WIND_KEY_ALIAS', 'WIND_KEY_PASSWORD']
if (windKeyNames.every { System.getenv(it) }) {
    def windSigning = android.signingConfigs.findByName('release') ?: android.signingConfigs.create('release')
    windSigning.storeFile = file(System.getenv('WIND_KEYSTORE'))
    windSigning.storePassword = System.getenv('WIND_STORE_PASSWORD')
    windSigning.keyAlias = System.getenv('WIND_KEY_ALIAS')
    windSigning.keyPassword = System.getenv('WIND_KEY_PASSWORD')
    android.buildTypes.release.signingConfig = windSigning
} else {
    android.buildTypes.release.signingConfig = null
}
gradle.taskGraph.whenReady { graph ->
    if (graph.allTasks.any { it.project == project && it.name.toLowerCase().contains('release') }) {
        def rawUrl = System.getenv('EXPO_PUBLIC_API_URL') ?: ''
        def apiUri
        try { apiUri = new URI(rawUrl) } catch (Exception ignored) { }
        def host = apiUri?.host?.toLowerCase()?.replace('[', '')?.replace(']', '') ?: ''
        def local = !host.contains('.') || host ==~ /^(localhost|127\..*|0\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2[0-9]|3[01])\..*|::.*|f[cd][0-9a-f]{2}:.*|fe80:.*)$/ || host ==~ /.*\.(localhost|local|test|invalid|example)$/ || host ==~ /(^|.*\.)example\.(com|org|net)$/
        if (System.getenv('WIND_LOCAL_TEST') == '1' || apiUri?.scheme != 'https' || local || apiUri.rawUserInfo || !(apiUri.rawPath in [null, '', '/']) || apiUri.rawQuery != null || apiUri.rawFragment != null) {
            throw new GradleException('Wind release requires a public HTTPS EXPO_PUBLIC_API_URL and forbids WIND_LOCAL_TEST.')
        }
        if (host.replaceAll('[.]+$', '') in [${retiredHosts}]) {
            throw new GradleException('EXPO_PUBLIC_API_URL names a retired API host.')
        }
        def signing = android.buildTypes.release.signingConfig
        if (!signing || signing == android.signingConfigs.debug || !signing.storeFile?.isFile() || !signing.storePassword || !signing.keyPassword || !signing.keyAlias || signing.keyAlias == 'androiddebugkey') {
            throw new GradleException('Wind release needs a real upload signing key. Configure EAS credentials or all four WIND_* signing variables; debug signing is forbidden.')
        }
    }
}
// END WIND RELEASE GUARD
`;

module.exports = config => withAndroidManifest(withAppBuildGradle(config, mod => {
  if (mod.modResults.language !== 'groovy') throw new Error('Wind release guard expects the SDK 57 Groovy Android template.');
  mod.modResults.contents = mod.modResults.contents.replace(/\n\/\/ BEGIN WIND RELEASE GUARD[\s\S]*?\/\/ END WIND RELEASE GUARD\n/g, '') + guard;
  return mod;
}), mod => {
  // No map key uses the route preview; discard metadata left by an earlier keyed prebuild.
  if (!(process.env.GOOGLE_MAPS_ANDROID_KEY ?? process.env.GOOGLE_MAPS_API_KEY)) {
    for (const application of mod.modResults.manifest.application ?? []) {
      if (application['meta-data']) application['meta-data'] = application['meta-data'].filter(item => item.$?.['android:name'] !== 'com.google.android.geo.API_KEY');
    }
  }
  // Phase 17 defense-in-depth: consumer/control flavors must never emit background GPS or location FGS in AndroidManifest.
  if (config.extra?.backgroundLocationEnabled === false) {
    const forbidden = new Set([
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
      'android.permission.FOREGROUND_SERVICE',
    ]);
    const manifest = mod.modResults.manifest;
    // A library can declare one of these itself (react-native-maps -> WorkManager: FOREGROUND_SERVICE), so leaving
    // it out here is not enough: Gradle's manifest merge needs an explicit removal marker to keep it out of the APK.
    AndroidConfig.Manifest.ensureToolsAvailable(mod.modResults);
    manifest['uses-permission'] = [
      ...(manifest['uses-permission'] ?? []).filter(item => !forbidden.has(item?.$?.['android:name'])),
      ...[...forbidden].map(name => ({ $: { 'android:name': name, 'tools:node': 'remove' } })),
    ];
    for (const application of manifest.application ?? []) {
      if (Array.isArray(application.service)) {
        application.service = application.service.filter(svc => !/\blocation\b/i.test(String(svc?.$?.['android:foregroundServiceType'] ?? '')));
      }
    }
  }
  return mod;
});
