// design/tokens.json is generated from src/theme.ts; the token groups that mirror code (type roles, motion, map sheet) equal the code.
// Run: node tests/design-tokens.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { tokensFile, tokensText } from '../scripts/export-design-tokens.mjs';
import { journeyState, layers, motion, sheet, stateLook, type } from '../src/theme.ts';

const expectMatch = (source, pattern, message) => assert.match(source, new RegExp(pattern), message);

assert.ok(fs.existsSync(tokensFile), 'design/tokens.json is missing: run node scripts/export-design-tokens.mjs');
assert.equal(fs.readFileSync(tokensFile, 'utf8'), tokensText, 'design/tokens.json is out of date: run node scripts/export-design-tokens.mjs');

const ui = fs.readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
assert.deepEqual(Object.keys(type).sort(), ['body', 'caption', 'display', 'h1', 'h2', 'label', 'micro', 'title'], 'type roles changed: update this list, ui.tsx and SYSTEM.md together');
for (const [role, t] of Object.entries(type)) {
  const m = ui.match(new RegExp(`\\n\\s+${role}: \\{ fontSize: (\\d+), lineHeight: (\\d+), fontFamily: (?:face|headingFont)\\.(\\w+)`));
  assert.ok(m, `type role ${role} is not in src/ui.tsx`);
  assert.deepEqual([+m[1], +m[2], m[3]], [t.size, t.line, t.face], `type role ${role} differs between theme.ts and ui.tsx`);
  assert.ok(t.line >= Math.ceil(t.size * 1.7), `type role ${role}: line height is under 1.7x the size`);
}
// Each duration is anchored to the style that owns it, so swapping two of them or hardcoding literals cannot pass.
expectMatch(ui, `pressable: \\{[^\\n]*transitionDuration: \\\`\\$\\{themeMotion\\.press\\.ms\\}ms\\\``, 'press duration must read themeMotion.press.ms in ui.tsx');
expectMatch(ui, `pressed: \\{ transform: \\[\\{ scale: themeMotion\\.press\\.scale \\}\\] \\}`, 'press scale must read themeMotion.press.scale in ui.tsx');
expectMatch(ui, `tiltable: \\{[^\\n]*transitionDuration: \\\`\\$\\{themeMotion\\.tilt\\.ms\\}ms\\\``, 'tilt duration must read themeMotion.tilt.ms in ui.tsx');
expectMatch(ui, `tilted: \\{[^\\n]*rotateX: \\\`\\$\\{themeMotion\\.tilt\\.deg\\}deg\\\``, 'tilt angle must read themeMotion.tilt.deg in ui.tsx');
expectMatch(ui, `transitionProperty: \\['backgroundColor', 'borderColor'\\], transitionDuration: \\\`\\$\\{themeMotion\\.choice\\}ms\\\``, 'choice duration must read themeMotion.choice in ui.tsx');
expectMatch(ui, `EASE_OUT = cubicBezier\\(\\.\\.\\.themeMotion\\.ease\\)`, 'EASE_OUT must read themeMotion.ease in ui.tsx');
expectMatch(ui, `Appear[\\s\\S]*?FadeInDown\\.duration\\(themeMotion\\.appear\\.ms\\)\\.delay\\(Math\\.min\\(index, themeMotion\\.appear\\.max\\) \\* themeMotion\\.appear\\.stagger\\)`, 'Appear uses themeMotion.appear');
expectMatch(ui, `ErrorText[\\s\\S]*?FadeInDown\\.duration\\(themeMotion\\.choice\\)`, 'ErrorText uses themeMotion.choice');
expectMatch(ui, `Pulse[\\s\\S]*?animationDuration: \\\`\\$\\{themeMotion\\.livePulse\\}ms\\\``, 'Pulse uses themeMotion.livePulse');
expectMatch(ui, `Radar[\\s\\S]*?animationDuration: \\\`\\$\\{themeMotion\\.searchRings\\}ms\\\``, 'Radar uses themeMotion.searchRings');
expectMatch(ui, `\\[0, themeMotion\\.searchRings / 3, \\(themeMotion\\.searchRings \\* 2\\) / 3\\]`, 'Radar stagger uses themeMotion.searchRings / 3');

const motionWeb = fs.readFileSync(new URL('../src/motion.tsx', import.meta.url), 'utf8');
expectMatch(motionWeb, `animationTimingFunction: cubicBezier\\(\\.\\.\\.themeMotion\\.ease\\)`, 'motion.tsx Preset uses themeMotion.ease');

const orderScreen = fs.readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
expectMatch(orderScreen, `DONE = ZoomIn\\.duration\\(motion\\.appear\\.ms\\)`, 'order/[id].tsx DONE uses motion.appear.ms');
expectMatch(orderScreen, `topBar: \\{[^\\n]*zIndex: layers\\.topBar`, 'order/[id].tsx topBar uses layers.topBar');

assert.ok(
  layers.map < layers.mapOverlay && layers.mapOverlay < layers.pin && layers.pin < layers.controls && layers.controls < layers.topBar && layers.topBar < layers.sheet,
  'layers stacking order stays strictly map < mapOverlay < pin < controls < topBar < sheet',
);

const ms = fs.readFileSync(new URL('../src/map-sheet.tsx', import.meta.url), 'utf8');
expectMatch(ms, `testID="map-sheet-dim"[\\s\\S]*?zIndex: layers\\.mapOverlay`, 'map-sheet.tsx dim uses layers.mapOverlay');
expectMatch(ms, `<KeyboardAvoidingView pointerEvents="box-none" style=\\{\\[StyleSheet\\.absoluteFill, \\{ zIndex: layers\\.sheet \\}\\]\\}`, 'map-sheet.tsx sheet container uses layers.sheet');

const kit = fs.readFileSync(new URL('../src/wind-kit.tsx', import.meta.url), 'utf8');
expectMatch(kit, `MapControls[\\s\\S]*?zIndex: layers\\.controls`, 'wind-kit.tsx MapControls uses layers.controls');
expectMatch(kit, `StateMark[\\s\\S]*?stateIcon\\[state\\]`, 'wind-kit.tsx StateMark reuses ui.tsx stateIcon');

const customerHome = fs.readFileSync(new URL('../src/app/(customer)/index.tsx', import.meta.url), 'utf8');
expectMatch(customerHome, `top: \\{[^\\n]*zIndex: layers\\.topBar`, '(customer)/index.tsx top uses layers.topBar');

const driverHome = fs.readFileSync(new URL('../src/app/driver/index.tsx', import.meta.url), 'utf8');
expectMatch(driverHome, `top: \\{[^\\n]*zIndex: layers\\.topBar`, 'driver/index.tsx top uses layers.topBar');

const bookScreen = fs.readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8');
expectMatch(bookScreen, `topBar: \\{[^\\n]*zIndex: layers\\.topBar`, 'book.tsx topBar uses layers.topBar');
expectMatch(ms, `expandedRatio = sheet\\.full\\b`, 'map-sheet.tsx expandedRatio must read sheet.full');
expectMatch(ms, `borderTopLeftRadius: sheet\\.radius\\b`, 'map-sheet.tsx borderTopLeftRadius must read sheet.radius');
expectMatch(ms, `borderTopRightRadius: sheet\\.radius\\b`, 'map-sheet.tsx borderTopRightRadius must read sheet.radius');
expectMatch(ms, `SIDE_SHEET = sheet\\.side\\b`, 'map-sheet.tsx SIDE_SHEET must read sheet.side');
expectMatch(ms, `GRIP = sheet\\.grip\\.area\\b`, 'map-sheet.tsx GRIP must read sheet.grip.area');
expectMatch(ms, `grip: \\{ width: sheet\\.grip\\.width, height: sheet\\.grip\\.height, borderRadius: 3, backgroundColor: palette\\.field\\b`, 'map-sheet.tsx grip must read sheet.grip tokens and palette.field');
expectMatch(ms, `\\.\\.\\.motion\\.sheetSpring\\b`, 'map-sheet.tsx spring must read motion.sheetSpring');

// Runtime regression: StateMark handles unknown future statuses safely without crashing on look.mark,
// and renders Pulse for live or the shared stateIcon for known non-live statuses.
{
  const stateIconMatch = ui.match(/export const stateIcon[^=]*=\s*(\{[\s\S]*?\});/);
  assert.ok(stateIconMatch, 'stateIcon is exported from src/ui.tsx');
  const stateIcon = runInNewContext(`(${stateIconMatch[1]})`);
  const js = ts.transpileModule(kit, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText;
  const mod = { exports: {} };
  const React = { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }) };
  const Pulse = props => ({ type: 'Pulse', props });
  const Ionicons = props => ({ type: 'Ionicons', props });
  const stubs = {
    react: { ...React, useEffect: () => {}, useState: v => [v, () => {}] },
    'react-native': { Animated: {}, Platform: { OS: 'ios' }, Pressable: 'Pressable', StyleSheet: { create: s => s }, View: 'View', useWindowDimensions: () => ({ fontScale: 1 }) },
    '@expo/vector-icons': { Ionicons }, '@expo/vector-icons/Ionicons': { __esModule: true, default: Ionicons },
    './theme': { journeyState, layers, lineOf: {}, motion, radius: {}, sizes: {}, space: {} },
    './theme-context': { themedStyles: () => () => ({}), useTheme: () => ({ stateLook: stateLook.day }) },
    './motion': { __esModule: true, default: { View: 'View' }, css: { create: s => s }, cubicBezier: () => 'ease', useReducedMotion: () => false },
    './text-scale': { wrapAbove: 1.3 },
    './ui': { Avatar: 'Avatar', focusRing: () => ({}), iconSize: { lg: 20 }, isKeyboardFocus: () => false, Press: 'Press', Pulse, stateIcon, Txt: 'Txt', useCopy: () => ({}), webNoOutline: {} },
    './model': { aloud: s => s, isolate: s => s, ltr: s => s },
  };
  runInNewContext(js, { module: mod, exports: mod.exports, React, require: id => stubs[id] ?? {} });
  const { StateMark } = mod.exports;
  assert.equal(StateMark({ status: 'future_status_v99' }), null, 'unknown status returns null instead of throwing');
  const live = StateMark({ status: 'in_transit' });
  assert.equal(live.type, Pulse, 'live status renders Pulse');
  assert.equal(live.props.color, stateLook.day.live.mark);
  for (const [status, expectedIcon, expectedState] of [
    ['searching', 'hourglass-outline', 'wait'],
    ['on_hold', 'alert-circle-outline', 'attention'],
    ['cancelled', 'close-circle-outline', 'problem'],
    ['completed', 'checkmark', 'done'],
  ]) {
    const node = StateMark({ status });
    assert.equal(node.type, Ionicons, `${status} renders Ionicons`);
    assert.equal(node.props.name, expectedIcon, `${status} uses shared stateIcon`);
    assert.equal(node.props.color, stateLook.day[expectedState].mark, `${status} uses stateLook mark colour`);
  }
}

console.log('design tokens ok');

// every computed pair in tokens.json meets its WCAG minimum (4.5:1 text, 3:1 non-text) in Day and Night
const { build } = await import('../scripts/export-design-tokens.mjs');
const contrast = build().contrast;
assert.deepEqual(Object.keys(contrast).sort(), ['day', 'night'], 'contrast must cover Day and Night');
for (const [theme, pairs] of Object.entries(contrast)) {
  assert.ok(Object.keys(pairs).length > 0, `${theme}: no contrast pairs are checked`);
  for (const [name, p] of Object.entries(pairs)) assert.ok(p.ratio >= p.needs, `${theme}: ${name} is ${p.ratio}:1, needs ${p.needs}:1 (${p.fg} on ${p.bg})`);
}
console.log('contrast pairs ok');
