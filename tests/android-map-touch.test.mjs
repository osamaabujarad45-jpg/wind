// Shared map host (FLOWS D7): empty map space under Home, Book and a live order must reach the one map page under
// the root stack. metro.config.js swaps the navigation layers on Android and web; this checks the swap, and runs the
// replacements against the installed expo-router copies so an upgrade that moves them fails here, not on a phone.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const rnw = require('react-native-web');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = file => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const compile = (source, fileName) => ts.transpileModule(source, { fileName,
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
const element = (type, props) => ({ type, props });
const jsxRuntime = { jsx: element, jsxs: element };
const flatten = style => Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean).map(flatten)) : style || {};
const View = 'View';
const routerElements = path.dirname(require.resolve('expo-router/build/react-navigation/elements/index.js', { paths: [root] }));
function run(source, fileName, modules) {
  const module = { exports: {} };
  runInNewContext(source, { module, exports: module.exports, require: name => {
    if (name in modules) return modules[name];
    throw new Error(`Unexpected import ${name} in ${fileName}`);
  } }, { filename: fileName });
  return module.exports;
}

// 1. Metro redirects the screen wrapper only on Android, and the router layers on Android and web.
{
  const config = require(path.join(root, 'metro.config.js'));
  const fallback = { type: 'sourceFile', filePath: 'fallback' };
  const resolve = (origin, request, platform) => config.resolver.resolveRequest({ originModulePath: origin, resolveRequest: () => fallback }, request, platform);
  const stackItem = require.resolve('react-native-screens/src/components/ScreenStackItem.tsx', { paths: [root] });
  const routerRoot = path.dirname(require.resolve('expo-router/package.json', { paths: [root] }));
  const nativeStack = path.join(routerRoot, 'build/react-navigation/native-stack/views/NativeStackView.native.js');
  const webNativeStack = path.join(routerRoot, 'build/react-navigation/native-stack/views/NativeStackView.js');
  const tabs = path.join(routerRoot, 'build/react-navigation/bottom-tabs/views/BottomTabView.js');
  const screenFallback = path.join(routerRoot, 'build/react-navigation/bottom-tabs/views/ScreenFallback.js');
  assert.equal(resolve(stackItem, './DebugContainer', 'android').filePath, path.join(root, 'src/screen-content-view.tsx'));
  for (const origin of [nativeStack, webNativeStack, tabs]) {
    assert.equal(resolve(origin, '../../elements', 'android').filePath, path.join(root, 'src/nav-pass-through.tsx'));
    assert.equal(resolve(origin, '../../elements', 'web').filePath, path.join(root, 'src/nav-pass-through.tsx'), `${path.basename(origin)} passes through on web`);
  }
  assert.equal(resolve(tabs, './ScreenFallback', 'web').filePath, path.join(root, 'src/tab-screen-pass-through.tsx'), 'web bottom tabs use pass-through fallback');
  for (const platform of ['ios']) {
    assert.deepEqual(resolve(stackItem, './DebugContainer', platform), fallback, `${platform} keeps the library wrapper`);
    assert.deepEqual(resolve(tabs, '../../elements', platform), fallback, `${platform} keeps the library elements`);
  }
  assert.deepEqual(resolve(screenFallback, './ScreenFallback', 'web'), fallback, 'only BottomTabView imports the redirected ScreenFallback');
  assert.deepEqual(resolve(tabs, './ScreenFallback', 'android'), fallback, 'Android keeps react-native-screens fallback behavior');
  // The replacement's own import of the elements, and any other file, resolve normally.
  assert.deepEqual(resolve(path.join(root, 'src/nav-pass-through.tsx'), 'expo-router/build/react-navigation/elements', 'android'), fallback);
  assert.deepEqual(resolve(path.join(routerRoot, 'build/react-navigation/stack/views/Stack/CardContainer.js'), '../../elements', 'android'), fallback);
  assert.deepEqual(resolve(path.join(root, 'src/other.tsx'), './DebugContainer', 'android'), fallback);
  assert.deepEqual(resolve(stackItem, './Other', 'android'), fallback);

  // Metro can hand the resolver an origin below a symlinked node_modules entry while require.resolve above returns the
  // target path. Exercise the real junction/symlink case so a Linux sandbox cannot silently lose the redirect.
  const linkDir = mkdtempSync(path.join(os.tmpdir(), 'wind-router-link-'));
  const linkedRouterRoot = path.join(linkDir, 'expo-router');
  try {
    symlinkSync(routerRoot, linkedRouterRoot, process.platform === 'win32' ? 'junction' : 'dir');
    const linkedNativeStack = path.join(linkedRouterRoot, 'build/react-navigation/native-stack/views/NativeStackView.js');
    const linkedTabs = path.join(linkedRouterRoot, 'build/react-navigation/bottom-tabs/views/BottomTabView.js');
    assert.equal(resolve(linkedNativeStack, '../../elements', 'web').filePath, path.join(root, 'src/nav-pass-through.tsx'), 'web redirect resolves a symlinked router origin');
    assert.equal(resolve(linkedTabs, '../../elements', 'android').filePath, path.join(root, 'src/nav-pass-through.tsx'), 'Android redirect resolves a symlinked router origin');
    assert.equal(resolve(linkedTabs, './ScreenFallback', 'web').filePath, path.join(root, 'src/tab-screen-pass-through.tsx'), 'web tab fallback resolves a symlinked router origin');
  } finally {
    rmSync(linkDir, { recursive: true, force: true });
  }
}

// 2. The stack wrapper: a non-flattened View that carries pointerEvents; form sheets keep the library wrapper.
{
  const ScreenContentWrapper = 'ScreenContentWrapper';
  const render = run(compile(read('src/screen-content-view.tsx'), 'screen-content-view.tsx'), 'screen-content-view.tsx', {
    react: {}, 'react/jsx-runtime': jsxRuntime, 'react-native': { View },
    'react-native-screens/src/components/ScreenContentWrapper': ScreenContentWrapper,
  }).default;
  const normal = render({ stackPresentation: 'push', style: 'layout', contentStyle: { pointerEvents: 'box-none' }, children: 'map' });
  assert.equal(normal.type, View);
  assert.equal(normal.props.collapsable, false, 'the library says this view must not be flattened');
  assert.equal(flatten(normal.props.style.slice(1)).pointerEvents, 'box-none', 'contentStyle reaches a view that applies it');
  const sheet = render({ stackPresentation: 'formSheet', style: 'layout', contentStyle: 'sheet', children: 'form' });
  assert.equal(sheet.type, ScreenContentWrapper, 'sheets still measure through the library wrapper');
}

// 3. The navigator elements, run against the installed expo-router copies.
{
  let insets = { top: 24, left: 0, right: 0, bottom: 16 };
  const react = {
    use: () => insets, useRef: value => ({ current: value }), useState: value => [typeof value === 'function' ? value() : value, () => {}],
    useLayoutEffect() {}, useEffect() {}, useCallback: fn => fn, useMemo: fn => fn(), createContext: value => ({ Provider: 'Provider', value }),
  };
  const reactNative = { View, StyleSheet: { create: styles => styles, flatten }, Platform: { OS: 'android' }, Dimensions: { get: () => ({ width: 390, height: 844 }) } };
  const safeArea = { useSafeAreaInsets: () => insets, SafeAreaInsetsContext: 'SafeAreaInsetsContext', SafeAreaProvider: 'SafeAreaProvider', initialWindowMetrics: null };
  const upstream = file => run(readFileSync(path.join(routerElements, file), 'utf8'), file, {
    'react/jsx-runtime': jsxRuntime, react, 'react-native': reactNative, 'react-native-safe-area-context': safeArea,
    '../native': { NavigationProvider: 'NavigationProvider' }, './Background': { Background: 'Background' },
    './Header/HeaderHeightContext': { HeaderHeightContext: { Provider: 'HeaderHeightProvider' } },
    './Header/HeaderShownContext': { HeaderShownContext: { Provider: 'HeaderShownProvider' } },
    './Header/getDefaultHeaderHeight': { getDefaultHeaderHeight: () => 56 },
    './useFrameSize': { useFrameSize: select => select({ width: 390, height: 844 }), FrameSizeProvider: ({ render }) => render({ ref: null, onLayout() {} }) },
  });
  const { Screen } = upstream('Screen.js'), { SafeAreaProviderCompat } = upstream('SafeAreaProviderCompat.js');
  const routerRoot = path.dirname(require.resolve('expo-router/package.json', { paths: [root] }));
  assert.equal(typeof Screen, 'function', 'elements.Screen is still a plain function component');
  const original = { Screen, SafeAreaProviderCompat, Header: 'Header', getHeaderTitle: () => 'title' };
  const pass = run(compile(read('src/nav-pass-through.tsx'), 'nav-pass-through.tsx'), 'nav-pass-through.tsx', {
    react: { cloneElement: (el, props, ...children) => ({ ...el, props: { ...el.props, ...props, ...(children.length ? { children } : {}) } }), isValidElement: value => !!value && typeof value === 'object' && 'type' in value },
    'react/jsx-runtime': jsxRuntime, 'react-native': reactNative, 'expo-router/build/react-navigation/elements': original,
  });
  assert.equal(pass.Header, 'Header', 'every other element is the original');
  assert.equal(pass.getHeaderTitle(), 'title');
  const scene = style => pass.Screen({ focused: true, route: { name: 'index' }, navigation: {}, headerShown: false, style, children: 'home' });
  const content = tree => [].concat(tree.props.children).find(child => child && child.type === View);

  const home = scene([{ backgroundColor: 'transparent', pointerEvents: 'box-none' }, false]);
  assert.equal(home.type, 'Background');
  assert.equal(content(home).props.pointerEvents, 'box-none', 'Home over the map lets its content box pass empty space through');
  assert.equal(flatten(home.props.style).pointerEvents, 'box-none', 'and the scene keeps its own box-none style');
  const orders = scene([{ backgroundColor: 'white' }]);
  assert.equal(content(orders).props.pointerEvents, undefined, 'every other tab scene is untouched');

  const stackContent = backgroundColor => element('HeaderBackProvider', { children: element('AnimatedHeaderHeightProvider', {
    children: element(View, { style: { flex: 1, backgroundColor, pointerEvents: backgroundColor === 'transparent' ? 'box-none' : 'auto' }, children: 'map' }),
  }) });
  const webHome = pass.Screen({ focused: true, route: { name: 'index' }, navigation: {}, headerShown: false,
    style: [{ position: 'absolute' }], children: stackContent('transparent') });
  assert.equal(flatten(webHome.props.style).backgroundColor, 'transparent', 'web NativeStackView map background is transparent');
  assert.equal(flatten(webHome.props.style).pointerEvents, 'box-none', 'web NativeStackView map background passes events through');
  assert.equal(content(webHome).props.pointerEvents, 'box-none', 'web NativeStackView content box passes events through');
  const webOrders = pass.Screen({ focused: true, route: { name: 'orders' }, navigation: {}, headerShown: false,
    style: [{ position: 'absolute', backgroundColor: '#F5F6F8' }], children: stackContent('#F5F6F8') });
  assert.equal(flatten(webOrders.props.style).backgroundColor, '#F5F6F8', 'web non-map NativeStackView stays opaque');
  assert.equal(flatten(webOrders.props.style).pointerEvents, undefined, 'web non-map NativeStackView keeps default events');
  assert.equal(content(webOrders).props.pointerEvents, undefined, 'web non-map content keeps default events');

  const sac = pass.SafeAreaProviderCompat({ style: { flex: 1 }, children: 'tabs' });
  const frame = sac.type({ ...sac.props }); // the original, with the wrapper's props: a FrameSizeProvider around the View
  const sacTree = frame.type(frame.props);
  assert.equal(sacTree.type, View, 'with insets already provided, the original draws a plain View');
  assert.equal(flatten(sacTree.props.style).pointerEvents, 'box-none', 'the navigator root never takes a touch itself');
  assert.equal(flatten(sacTree.props.style).flex, 1, 'and keeps its layout');
  assert.equal(pass.SafeAreaProviderCompat.initialMetrics, SafeAreaProviderCompat.initialMetrics, 'BottomTabView reads initialMetrics from it');

  const routerFallback = run(readFileSync(path.join(routerRoot, 'build/react-navigation/bottom-tabs/views/ScreenFallback.js'), 'utf8'), 'ScreenFallback.js', {
    'react/jsx-runtime': jsxRuntime, 'react-native': reactNative, 'react-native-screens': {},
  });
  const tab = run(compile(read('src/tab-screen-pass-through.tsx'), 'tab-screen-pass-through.tsx'), 'tab-screen-pass-through.tsx', {
    react: {}, 'react/jsx-runtime': jsxRuntime, 'react-native': reactNative,
    'expo-router/build/react-navigation/bottom-tabs/views/ScreenFallback': routerFallback,
  });
  const tabContainer = tab.MaybeScreenContainer({ style: { flex: 1 }, testID: 'container', children: 'screen' });
  const tabScene = tab.MaybeScreen({ style: { position: 'absolute' }, active: 2, enabled: true, testID: 'scene', children: 'home' });
  assert.equal(tabContainer.props.pointerEvents, 'box-none', 'web tab container passes empty map space through');
  assert.equal(tabContainer.props.style.flex, 1, 'web tab container keeps its style');
  assert.equal(tabContainer.props.testID, 'container', 'web tab container keeps all props');
  assert.equal(tabScene.props.pointerEvents, 'box-none', 'web tab scene passes empty map space through');
  assert.equal(tabScene.props.style.position, 'absolute', 'web tab scene keeps its style');
  assert.equal(tabScene.props.testID, 'scene', 'web tab scene keeps all props');
}

// 4. Render the actual installed router wrappers through React DOM and React Native Web. This catches a wrapper that looks
// pass-through in a prop-only mock but emits an interactive DIV above the iframe after RNW applies its CSS.
{
  const previousLoad = Module._load;
  const previousPng = require.extensions['.png'];
  require.extensions['.png'] = (module, file) => { module.exports = { default: file }; };
  const rnwLoad = (request, parent, isMain) => {
    if (request === 'react-native') return rnw;
    if (request === 'react-native/Libraries/Utilities/codegenNativeComponent') return () => rnw.View;
    if (request === 'react-native-screens') return { screensEnabled: () => false };
    return previousLoad.call(Module, request, parent, isMain);
  };
  Module._load = rnwLoad;
  const realScreen = require(path.join(root, 'node_modules/expo-router/build/react-navigation/elements/Screen.js')).Screen;
  const realSafeArea = require(path.join(root, 'node_modules/expo-router/build/react-navigation/elements/SafeAreaProviderCompat.js')).SafeAreaProviderCompat;
  const { HeaderBackContext } = require(path.join(root, 'node_modules/expo-router/build/react-navigation/elements/Header/HeaderBackContext.js'));
  const realFallback = require(path.join(root, 'node_modules/expo-router/build/react-navigation/bottom-tabs/views/ScreenFallback.js'));
  const navElements = {
    Screen: realScreen,
    SafeAreaProviderCompat: realSafeArea,
    HeaderBackContext,
    Header: () => null,
    HeaderBackButton: () => null,
    getHeaderTitle: () => '',
    useHeaderHeight: () => 0,
  };
  const compileRuntime = (file, replacements) => {
    const output = { exports: {} };
    const previous = Module._load;
    Module._load = (request, parent, isMain) => replacements(request, parent) ?? previous.call(Module, request, parent, isMain);
    try {
      new Function('require', 'module', 'exports', compile(read(file), file))(createRequire(path.join(root, file)), output, output.exports);
    } finally {
      Module._load = previous;
    }
    return output.exports;
  };
  const passThrough = compileRuntime('src/nav-pass-through.tsx', request => request === 'expo-router/build/react-navigation/elements' ? navElements : undefined);
  const tabPassThrough = compileRuntime('src/tab-screen-pass-through.tsx', request => request === 'expo-router/build/react-navigation/bottom-tabs/views/ScreenFallback' ? realFallback : undefined);
  const redirects = {
    'NativeStackView.js': { '../../elements': passThrough, '../../native': { useLinkBuilder: () => ({ buildHref: () => undefined }) } },
    'BottomTabView.js': { '../../elements': passThrough, './ScreenFallback': tabPassThrough },
  };
  Module._load = (request, parent, isMain) => {
    const file = path.basename(parent?.filename ?? '');
    return redirects[file]?.[request] ?? rnwLoad(request, parent, isMain);
  };
  const { NativeStackView } = require(path.join(root, 'node_modules/expo-router/build/react-navigation/native-stack/views/NativeStackView.js'));
  const { BottomTabView } = require(path.join(root, 'node_modules/expo-router/build/react-navigation/bottom-tabs/views/BottomTabView.js'));
  const { ThemeProvider } = require(path.join(root, 'node_modules/expo-router/build/react-navigation/core/theming/ThemeProvider.js'));
  const theme = { dark: false, colors: { background: '#fff', card: '#fff', text: '#000', border: '#ccc', primary: '#00f' }, fonts: {
    regular: { fontFamily: 'sans-serif', fontWeight: '400' }, medium: { fontFamily: 'sans-serif', fontWeight: '500' },
    bold: { fontFamily: 'sans-serif', fontWeight: '700' }, heavy: { fontFamily: 'sans-serif', fontWeight: '900' },
  } };
  // Keep the registered object identity. Spreading this object loses RNW's compiled CSS.
  const { mapSceneStyle } = run(compile(read('src/map-host.tsx'), 'map-host.tsx'), 'map-host.tsx', {
    react: React, 'react/jsx-runtime': jsxRuntime, 'react-native': rnw, './map-host-state': {}, './scene-map': {}, './theme-context': {},
  });
  const stackLayout = read('src/app/_layout.tsx'), tabLayout = read('src/app/(customer)/_layout.tsx');
  assert.match(stackLayout, /import \{ MapHostProvider, mapHostSupported, mapSceneStyle \} from '\.\.\/map-host'/);
  assert.match(stackLayout, /const onMap = mapHostSupported\(\) \? \{ contentStyle: mapSceneStyle \} : undefined/);
  for (const name of ['(customer)', 'book', 'order/[id]']) assert.ok(stackLayout.includes('<Stack.Screen name="' + name + '" options={onMap}'));
  assert.match(tabLayout, /import \{ mapHostSupported, mapSceneStyle \} from '\.\.\/\.\.\/map-host'/);
  assert.match(tabLayout, /<Tabs.Screen name="index" [^\n]*mapHostSupported\(\) && \{ sceneStyle: mapSceneStyle \}/);
  assert.equal(mapSceneStyle.backgroundColor, 'transparent');
  assert.equal(mapSceneStyle.pointerEvents, 'box-none');
  const mapChild = screen => React.createElement(rnw.View, { pointerEvents: 'box-none', style: { flex: 1 }, 'data-screen': screen },
    React.createElement('iframe', { 'data-wind-map': true }));
  const opaqueChild = screen => React.createElement(rnw.View, { style: { flex: 1, backgroundColor: '#F5F6F8' }, 'data-screen': screen });
  const renderWithTheme = child => renderToStaticMarkup(React.createElement(ThemeProvider, { value: theme },
    React.createElement(rnw.View, { pointerEvents: 'box-none' }, child)));
  const renderStack = (screen, map) => {
    const route = { key: screen, name: screen };
    const options = { headerShown: false, contentStyle: map ? mapSceneStyle : { backgroundColor: '#F5F6F8' } };
    const descriptors = { [screen]: { options, navigation: {}, render: () => map ? mapChild(screen) : opaqueChild(screen) } };
    return renderWithTheme(React.createElement(NativeStackView, { state: { routes: [route], preloadedRoutes: [], index: 0 }, descriptors, describe: () => null }));
  };
  const renderTabs = index => {
    const routes = [{ key: 'home', name: 'home' }, { key: 'orders', name: 'orders' }];
    const descriptors = Object.fromEntries(routes.map(route => [route.key, {
      route,
      navigation: {},
      options: { lazy: false, headerShown: false, animation: 'none', sceneStyle: route.key === 'home' ? mapSceneStyle : { backgroundColor: '#F5F6F8' } },
      render: () => route.key === 'home' ? mapChild('home') : opaqueChild('orders'),
    }]));
    return renderWithTheme(React.createElement(BottomTabView, { state: { routes, index, preloadedRouteKeys: [] }, descriptors, navigation: {}, safeAreaInsets: {}, tabBar: () => null }));
  };
  const mapAncestors = html => {
    const stack = [];
    const target = html.search(/<iframe\b[^>]*\bdata-wind-map=/);
    if (target < 0) return [];
    for (const token of html.slice(0, target).match(/<\/?div\b[^>]*>/g) ?? []) {
      if (token.startsWith('</')) stack.pop();
      else stack.push(token);
    }
    return stack;
  };
  // Each direct child of a box-none view gets auto again. Check each DIV's own rule,
  // including both halves of RNW's emitted class, without hardcoding a generated hash.
  const css = rnw.StyleSheet.getSheet().textContent.replace(/\s/g, '');
  const boxNone = [...css.matchAll(/\.([\w-]+)\{pointer-events:none!important;?\}/g)]
    .map(match => match[1]).filter(name => css.includes('.' + name + '>*{pointer-events:auto;'));
  assert.ok(boxNone.length, 'RNW emits both box-none rules');
  const passThroughDom = token => {
    const inline = token.match(/\bstyle="([^"]*)"/)?.[1] ?? '';
    if (/(?:^|;)pointer-events:box-none(?:;|$)/.test(inline)) return false;
    const classes = token.match(/\bclass="([^"]*)"/)?.[1].split(/\s+/) ?? [];
    return classes.some(name => boxNone.includes(name)) || /(?:^|;)pointer-events:none(?:;|$)/.test(inline);
  };
  // Test each option in isolation as well. A navigator can mask a broken scene style
  // by adding its own compiled class later in the style array.
  const optionDiv = style => renderToStaticMarkup(React.createElement(rnw.View, { style: [{ flex: 1 }, style] }));
  for (const [key, style] of Object.entries({ contentStyle: mapSceneStyle, sceneStyle: mapSceneStyle })) {
    assert.ok(passThroughDom(optionDiv(style)), key + ' compiles to effective CSS');
    const oldInline = optionDiv({ ...style });
    assert.match(oldInline, /pointer-events:box-none/, key + ' reproduces the old invalid CSS');
    assert.equal(passThroughDom(oldInline), false, key + ' rejects an inline copy');
  }
  for (const [label, html] of [['native home', renderStack('home', true)], ['native order', renderStack('order/[id]', true)], ['tabs home', renderTabs(0)]]) {
    const ancestors = mapAncestors(html);
    assert.ok(ancestors.length >= 4, `${label} renders the full wrapper chain`);
    assert.doesNotMatch(html, /pointer-events:box-none/);
    assert.deepEqual(ancestors.filter(token => !passThroughDom(token)), [], label + ' has no blocking ancestor');
  }
  const opaqueStack = renderStack('orders', false), opaqueTabs = renderTabs(1);
  assert.match(opaqueStack, /background-color:rgba\(245,246,248,1.00\)/, 'opaque stack screen stays opaque');
  assert.match(opaqueTabs, /background-color:rgba\(245,246,248,1.00\)/, 'opaque tab screen stays opaque');
  Module._load = previousLoad;
  if (previousPng) require.extensions['.png'] = previousPng;
  else delete require.extensions['.png'];
}

// 5. The host is on for Android and web, and every view between the stack and the map screens' chrome passes through.
{
  assert.match(read('src/map-host.tsx'), /HOST_PLATFORMS: readonly string\[\] = \['android', 'web'\];/);
  for (const file of ['src/app/(customer)/index.tsx', 'src/app/book.tsx', 'src/app/order/[id].tsx']) {
    assert.match(read(file), /<View(?:\s+onLayout=\{[^}]+\})?\s+pointerEvents=\{mapHostActive\(\) \? 'box-none' : 'auto'\} style=\{\{ flex: 1, backgroundColor: mapHostActive\(\) \? 'transparent'/, `${file} root passes empty space through`);
  }
  // Each tab's outer wrapper (bottom tabs' MaybeScreen) and the tab container are react-native-screens views: plain
  // Android ViewGroups that never claim a touch. With screens switched off they become React Native Views that would.
  const routerRoot = path.dirname(require.resolve('expo-router/package.json', { paths: [root] }));
  const fallback = readFileSync(path.join(routerRoot, 'build/react-navigation/bottom-tabs/views/ScreenFallback.js'), 'utf8');
  assert.match(fallback, /if \(Screens\?\.screensEnabled\?\.\(\)\) \{\s*return \(0, jsx_runtime_1\.jsx\)\(Screens\.Screen,/, 'MaybeScreen is a react-native-screens Screen');
  const screensRoot = path.dirname(require.resolve('react-native-screens/package.json', { paths: [root] }));
  assert.match(readFileSync(path.join(screensRoot, 'src/core.ts'), 'utf8'), /let ENABLE_SCREENS = isNativePlatformSupported;/, 'screens are on by default on Android');
  assert.match(readFileSync(path.join(screensRoot, 'src/components/Screen.web.tsx'), 'utf8'), /Animated\.createAnimatedComponent\(NativeScreen\)/, 'web Screen is the installed Animated.View wrapper');
  assert.match(readFileSync(path.join(screensRoot, 'src/components/ScreenContainer.web.tsx'), 'utf8'), /const ScreenContainer = View;/, 'web ScreenContainer is the installed View wrapper');
  assert.match(readFileSync(path.join(routerRoot, 'build/layouts/StackClient.js'), 'utf8'), /appendScreenStackPropsToOptions/, 'installed StackClient forwards screen options to the native stack');
  assert.match(readFileSync(path.join(routerRoot, 'build/fork/native-stack/createNativeStackNavigator.js'), 'utf8'), /contentStyle[\s\S]*mergeOptions/, 'installed native stack navigator preserves merged contentStyle options');
  const sources = readdirSync(path.join(root, 'src'), { recursive: true }).filter(file => /\.[jt]sx?$/.test(file));
  for (const file of sources) assert.doesNotMatch(read(path.join('src', file)), /enableScreens\s*\(/, `src/${file} must not switch screens off`);
}

console.log('Shared map touch: Metro swaps Android/web router layers, stack and tab wrappers, navigator elements, and map screen roots passed');
