// design/tokens.json is generated from src/theme.ts; the token groups that mirror code (type roles, motion, map sheet) equal the code.
// Run: node tests/design-tokens.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tokensFile, tokensText } from '../scripts/export-design-tokens.mjs';
import { layers, motion, sheet, type } from '../src/theme.ts';

const esc = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
// Each duration is anchored to the style that owns it, so swapping two of them cannot pass.
expectMatch(ui, `pressable: \\{[^\\n]*transitionDuration: (?:\\\`\\$\\{themeMotion\\.press\\.ms\\}ms\\\`|'${motion.press.ms}ms')`, 'press duration differs from ui.tsx');
expectMatch(ui, `pressed: \\{ transform: \\[\\{ scale: (?:themeMotion\\.press\\.scale|${esc(motion.press.scale)}) \\}\\] \\}`, 'press scale differs from ui.tsx');
expectMatch(ui, `tiltable: \\{[^\\n]*transitionDuration: (?:\\\`\\$\\{themeMotion\\.tilt\\.ms\\}ms\\\`|'${motion.tilt.ms}ms')`, 'tilt duration differs from ui.tsx');
expectMatch(ui, `tilted: \\{[^\\n]*rotateX: (?:\\\`\\$\\{themeMotion\\.tilt\\.deg\\}deg\\\`|'${motion.tilt.deg}deg')`, 'tilt angle differs from ui.tsx');
expectMatch(ui, `transitionProperty: \\['backgroundColor', 'borderColor'\\], transitionDuration: (?:\\\`\\$\\{themeMotion\\.choice\\}ms\\\`|'${motion.choice}ms')`, 'choice duration differs from ui.tsx');
expectMatch(ui, `EASE_OUT = cubicBezier\\((?:\\.\\.\\.themeMotion\\.ease|${motion.ease.map(esc).join(', ')})\\)`, 'motion.ease differs from EASE_OUT in ui.tsx');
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
expectMatch(ms, `expandedRatio = (?:sheet\\.full|${esc(sheet.full)}(?![\\d.]))`, 'sheet.full differs from map-sheet.tsx');
expectMatch(ms, `borderTopLeftRadius: (?:sheet\\.radius|${sheet.radius}(?![\\d.]))`, 'sheet.radius differs from map-sheet.tsx');
expectMatch(ms, `borderTopRightRadius: (?:sheet\\.radius|${sheet.radius}(?![\\d.]))`, 'sheet.radius (right) differs from map-sheet.tsx');
expectMatch(ms, `SIDE_SHEET = (?:sheet\\.side|${sheet.side}(?![\\d.]))`, 'sheet.side differs from map-sheet.tsx');
expectMatch(ms, `GRIP = (?:sheet\\.grip\\.area|${sheet.grip.area}(?![\\d.]))`, 'sheet.grip.area differs from map-sheet.tsx');
expectMatch(ms, `grip: \\{ width: (?:sheet\\.grip\\.width|${sheet.grip.width}), height: (?:sheet\\.grip\\.height|${sheet.grip.height}), borderRadius: 2, backgroundColor: palette\\.field\\b`, 'sheet grip size or its field colour differs from map-sheet.tsx');
expectMatch(ms, `(?:\\.\\.\\.motion\\.sheetSpring|damping: ${esc(motion.sheetSpring.damping)}, stiffness: ${esc(motion.sheetSpring.stiffness)}, mass: ${esc(motion.sheetSpring.mass)}(?![\\d.]))`, 'sheet spring differs from map-sheet.tsx');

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
