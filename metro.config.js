// Android only: three imports inside navigation libraries are pointed at app files, so a finger on empty map space reaches
// the one shared map page under the root stack (src/map-host.tsx, FLOWS D7). On Android any React Native View with the
// default pointerEvents claims every touch, and these library views take no pointerEvents option:
// - react-native-screens wraps every stack screen in RNSScreenContentWrapper, whose manager ignores pointerEvents;
//   src/screen-content-view.tsx renders a plain View instead (form sheets keep the library wrapper).
// - expo-router's bundled native stack and bottom tabs draw full-screen layout Views (SafeAreaProviderCompat, the tab
//   scene's content box); src/nav-pass-through.tsx makes those pass empty space through.
// iOS and web navigation resolve as before. If a library moves an anchor, this file throws instead of silently doing nothing.
const fs = require('node:fs');
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);
if (!config.resolver.assetExts.includes('woff2')) config.resolver.assetExts.push('woff2');
const packageRoot = name => path.dirname(require.resolve(`${name}/package.json`, { paths: [__dirname] }));
const screensRoot = packageRoot('react-native-screens');
const routerRoot = packageRoot('expo-router');

const redirects = [
  {
    // react-native-screens' "react-native" entry is src/index; lib/ is matched too in case a bundler picks it.
    origin: relative => path.dirname(relative) === 'src/components' || /^lib\/[^/]+\/components$/.test(path.dirname(relative))
      ? /^ScreenStackItem\.(?:js|jsx|ts|tsx)$/.test(path.basename(relative)) : false,
    root: screensRoot, request: './DebugContainer', anchor: 'src/components/ScreenStackItem.tsx',
    target: path.resolve(__dirname, 'src/screen-content-view.tsx'),
  },
  {
    origin: relative => relative === 'build/react-navigation/native-stack/views/NativeStackView.native.js'
      || relative === 'build/react-navigation/bottom-tabs/views/BottomTabView.js',
    root: routerRoot, request: '../../elements', anchor: 'build/react-navigation/bottom-tabs/views/BottomTabView.js',
    anchors: ['build/react-navigation/native-stack/views/NativeStackView.native.js', 'build/react-navigation/bottom-tabs/views/BottomTabView.js'],
    target: path.resolve(__dirname, 'src/nav-pass-through.tsx'),
  },
];

for (const redirect of redirects) {
  if (!fs.existsSync(redirect.target)) throw new Error(`Android map touch: missing ${redirect.target}`);
  for (const anchor of redirect.anchors ?? [redirect.anchor]) {
    const file = path.join(redirect.root, anchor);
    const source = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const imported = [`from '${redirect.request}'`, `require("${redirect.request}")`, `require('${redirect.request}')`]
      .some(form => source.includes(form));
    if (!imported) throw new Error(`Android map touch: ${file} no longer imports ${redirect.request}; re-check metro.config.js`);
  }
}

// Modules a web build never runs (src/web-absent.ts). The conditions are the ones the app itself checks at run time.
const absentOnWeb = new Set(['expo-notifications',
  ...(process.env.EXPO_PUBLIC_ENTRA_TENANT_ID?.trim() ? [] : ['expo-auth-session', 'expo-web-browser']),
  ...(process.env.EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY?.trim() ? [] : ['./google-map.web'])]);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && moduleName === './copy-data.ts' && context.originModulePath === path.resolve(__dirname, 'src/copy.ts'))
    return { type: 'sourceFile', filePath: path.resolve(__dirname, 'src/copy-data.web.ts') };
  if (platform === 'web' && path.dirname(context.originModulePath) === path.resolve(__dirname, 'src') && absentOnWeb.has(moduleName))
    return { type: 'sourceFile', filePath: path.resolve(__dirname, 'src/web-absent.ts') };
  // Leave the native font and its matching glyph map together. Only the web build uses the subset.
  if (platform === 'web' && context.originModulePath.endsWith('Ionicons.js')) {
    if (moduleName === './vendor/react-native-vector-icons/Fonts/Ionicons.ttf')
      return context.resolveRequest(context, path.resolve(__dirname, 'assets/fonts/IoniconsSubset.woff2'), platform);
    if (moduleName === './vendor/react-native-vector-icons/glyphmaps/Ionicons.json')
      return context.resolveRequest(context, path.resolve(__dirname, 'assets/fonts/IoniconsSubset.json'), platform);
  }
  if (platform === 'android' && typeof context.originModulePath === 'string') {
    for (const redirect of redirects) {
      if (moduleName !== redirect.request) continue;
      const relative = path.relative(redirect.root, path.resolve(context.originModulePath)).split(path.sep).join('/');
      if (!relative.startsWith('..') && redirect.origin(relative)) return { type: 'sourceFile', filePath: redirect.target };
    }
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
