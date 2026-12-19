// Android shared map host (FLOWS D7): empty map space under Home, Book and a live order must reach the one map page under
// the root stack. metro.config.js swaps three library views on Android only; this checks the swap, and runs the
// replacements against the installed expo-router copies so an upgrade that moves them fails here, not on a phone.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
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

// 1. Metro redirects exactly the three library imports, on Android only.
{
  const config = require(path.join(root, 'metro.config.js'));
  const fallback = { type: 'sourceFile', filePath: 'fallback' };
  const resolve = (origin, request, platform) => config.resolver.resolveRequest({ originModulePath: origin, resolveRequest: () => fallback }, request, platform);
  const stackItem = require.resolve('react-native-screens/src/components/ScreenStackItem.tsx', { paths: [root] });
  const routerRoot = path.dirname(require.resolve('expo-router/package.json', { paths: [root] }));
  const nativeStack = path.join(routerRoot, 'build/react-navigation/native-stack/views/NativeStackView.native.js');
  const tabs = path.join(routerRoot, 'build/react-navigation/bottom-tabs/views/BottomTabView.js');
  assert.equal(resolve(stackItem, './DebugContainer', 'android').filePath, path.join(root, 'src/screen-content-view.tsx'));
  for (const origin of [nativeStack, tabs]) assert.equal(resolve(origin, '../../elements', 'android').filePath, path.join(root, 'src/nav-pass-through.tsx'));
  for (const platform of ['ios', 'web']) {
    assert.deepEqual(resolve(stackItem, './DebugContainer', platform), fallback, `${platform} keeps the library wrapper`);
    assert.deepEqual(resolve(tabs, '../../elements', platform), fallback, `${platform} keeps the library elements`);
  }
  // The replacement's own import of the elements, and any other file, resolve normally.
  assert.deepEqual(resolve(path.join(root, 'src/nav-pass-through.tsx'), 'expo-router/build/react-navigation/elements', 'android'), fallback);
  assert.deepEqual(resolve(path.join(routerRoot, 'build/react-navigation/stack/views/Stack/CardContainer.js'), '../../elements', 'android'), fallback);
  assert.deepEqual(resolve(path.join(root, 'src/other.tsx'), './DebugContainer', 'android'), fallback);
  assert.deepEqual(resolve(stackItem, './Other', 'android'), fallback);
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

  const sac = pass.SafeAreaProviderCompat({ style: { flex: 1 }, children: 'tabs' });
  const frame = sac.type({ ...sac.props }); // the original, with the wrapper's props: a FrameSizeProvider around the View
  const sacTree = frame.type(frame.props);
  assert.equal(sacTree.type, View, 'with insets already provided, the original draws a plain View');
  assert.equal(flatten(sacTree.props.style).pointerEvents, 'box-none', 'the navigator root never takes a touch itself');
  assert.equal(flatten(sacTree.props.style).flex, 1, 'and keeps its layout');
  assert.equal(pass.SafeAreaProviderCompat.initialMetrics, SafeAreaProviderCompat.initialMetrics, 'BottomTabView reads initialMetrics from it');
}

// 4. The host is on for Android only, and every view between the stack and the map screens' chrome passes through.
{
  assert.match(read('src/map-host.tsx'), /const HOST_PLATFORMS: readonly string\[\] = \['android'\];/);
  assert.match(read('src/app/_layout.tsx'), /contentStyle: \{ backgroundColor: 'transparent', pointerEvents: 'box-none'/);
  assert.match(read('src/app/(customer)/_layout.tsx'), /sceneStyle: \{ backgroundColor: 'transparent', pointerEvents: 'box-none'/);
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
  const sources = readdirSync(path.join(root, 'src'), { recursive: true }).filter(file => /\.[jt]sx?$/.test(file));
  for (const file of sources) assert.doesNotMatch(read(path.join('src', file)), /enableScreens\s*\(/, `src/${file} must not switch screens off`);
}

console.log('Android map touch: Metro swaps, stack wrapper, navigator elements against expo-router, and map screen roots passed');
