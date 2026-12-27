// The theme provider (src/theme-context.tsx): the saved choice comes back on launch, a new choice is saved on the device, Automatic
// is Night only for a captain after dark, a late saved value never overrides a choice made meanwhile, and storage that never
// answers cannot hold the launch intro.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const theme = require('../src/theme.ts');
const source = ts.transpileModule(readFileSync(new URL('../src/theme-context.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;

function harness({ saved, role = 'customer', hang = false, platform = { OS: 'ios', Version: '18.0' }, fontScale = 1 }) {
  let slots = [], cursor = 0, effects = [], timers = [], session = { me: role ? { user: { role } } : null };
  const writes = [], appearances = [], navigationBars = [];
  let answer;
  const react = {
    createContext: value => ({ Provider: 'Provider', value }),
    useContext: context => context.value,
    useState: init => { const i = cursor++; slots[i] ??= { value: typeof init === 'function' ? init() : init };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; }]; },
    useRef: value => slots[cursor++] ??= { current: value },
    useEffect: (fn, deps) => {
      const i = cursor++;
      if (!slots[i] || !deps || deps.some((d, j) => d !== slots[i].deps[j])) { slots[i] = { deps }; effects.push(fn); }
    },
    useCallback: fn => { const i = cursor++; return (slots[i] ??= { fn }).fn; },
    useMemo: fn => fn(),
  };
  const modules = {
    react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) }, Platform: platform, useWindowDimensions: () => ({ fontScale }),
      Appearance: { setColorScheme: name => appearances.push(name) } },
    'expo-navigation-bar': { NavigationBar: { setStyle: style => navigationBars.push(style) } },
    './text-scale': require('../src/text-scale.ts'),
    './storage': { storage: {
      get: () => hang ? new Promise(() => {}) : new Promise(resolve => { answer = () => resolve(saved ?? null); }),
      set: async (key, value) => { writes.push([key, value]); },
    } },
    './session': { useSession: () => session },
    './theme': theme, './model': {},
  };
  const context = { exports: {}, require: name => { assert.ok(name in modules, name); return modules[name]; },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    setInterval: () => 1, clearInterval() {} };
  runInNewContext(source, context);
  const render = () => {
    cursor = 0;
    const tree = context.exports.ThemeProvider({ children: null });
    for (const fn of effects.splice(0)) fn();
    return tree.props.value;
  };
  return { render, writes, appearances, navigationBars, timers, answer: async () => { answer?.(); await new Promise(r => setImmediate(r)); }, session, themedStyles: context.exports.themedStyles };
}

// Android chooses three-button navigation contrast at launch. Keep it in step
// with a saved Night and a subsequent change without overriding iOS or web.
for (const [OS, Version] of [['android', '35'], ['ios', '18.0'], ['web', undefined]]) {
  const h = harness({ saved: 'night', platform: { OS, Version } });
  h.render();
  assert.deepEqual(h.appearances, []);
  await h.answer();
  h.render().setChoice('day');
  h.render();
  h.render();
  assert.deepEqual(h.appearances, OS === 'android' ? ['dark', 'light'] : []);
  assert.deepEqual(h.navigationBars, []);
}
{
  const h = harness({ saved: 'night', platform: { OS: 'android', Version: '28' } });
  h.render();
  await h.answer();
  h.render().setChoice('day');
  h.render();
  h.render();
  assert.deepEqual(h.appearances, ['dark', 'light']);
  assert.deepEqual(h.navigationBars, []);
}
{
  const { addNavigationButtons } = require('../plugins/with-navigation-buttons.js');
  const template = 'class MainActivity : ReactActivity() {\n  override fun onCreate(savedInstanceState: Bundle?) {\n    super.onCreate(null)\n  }\n}';
  const updated = addNavigationButtons(template);
  assert.match(updated, /super\.onCreate\(null\)\s+syncWindNavigationButtons\(\)/);
  assert.match(updated, /super\.onNightModeChanged\(mode\)\s+syncWindNavigationButtons\(\)/);
  assert.match(updated, /navigationBarColor = .*#0A1022.*#F3F5FA/);
  assert.match(updated, /isNavigationBarContrastEnforced = false/);
  assert.match(updated, /val preO = .*VERSION_CODES\.O/);
  assert.match(updated, /val darkBar = dark \|\| preO/);
  assert.match(updated, /if \(!preO\)/);
  assert.match(updated, /isAppearanceLightNavigationBars = !dark/);
  assert.equal(addNavigationButtons(updated), updated);
  assert.throws(() => addNavigationButtons('class MainActivity {}'), /MainActivity/);
  const appConfig = readFileSync(new URL('../app.config.js', import.meta.url), 'utf8');
  assert.match(appConfig, /'\.\/plugins\/with-navigation-buttons'/);
  assert.doesNotMatch(appConfig, /expo-navigation-bar/);
}

// Android 14+ draws sp sizes on a curve: themed text styles keep their line ratio there (200%: 14/24 -> 37.42 sp line),
// and nothing changes on older Android, iOS, web or below the curve. Each scale gets its own sheet; the sheet is built once.
{
  const sheet = () => ({ label: { fontSize: 14, lineHeight: 24, color: 'x' }, box: { padding: 4 }, bare: { fontSize: 14 } });
  const styles = (options) => { const h = harness({ saved: null, ...options }); let built = 0;
    const use = h.themedStyles(() => { built++; return sheet(); }); const a = use(); const b = use(); return { a, b, built }; };
  const curved = styles({ platform: { OS: 'android', Version: 34 }, fontScale: 2 });
  assert.equal(curved.a.label.lineHeight, 37.42, 'Android 14 at 200% keeps the 24/14 ratio of the drawn size');
  assert.equal(curved.a.label.fontSize, 14);
  assert.equal(curved.a.label.color, 'x');
  assert.deepEqual(curved.a.box, { padding: 4 });
  assert.deepEqual(curved.a.bare, { fontSize: 14 });
  assert.equal(curved.a, curved.b, 'one sheet per theme and scale');
  assert.equal(curved.built, 1);
  // Android 15+ curves 110% too (its own table); Android 14 draws 110% straight.
  assert.ok(styles({ platform: { OS: 'android', Version: 36 }, fontScale: 1.1 }).a.label.lineHeight > 24, 'Android 16 at 110% keeps the ratio');
  for (const options of [{ platform: { OS: 'android', Version: 33 }, fontScale: 2 }, { platform: { OS: 'ios', Version: '18.0' }, fontScale: 2 },
    { platform: { OS: 'web', Version: undefined }, fontScale: 2 }, { platform: { OS: 'android', Version: 36 }, fontScale: 0.94 },
    { platform: { OS: 'android', Version: 36 }, fontScale: 3.2 }, { platform: { OS: 'android', Version: 34 }, fontScale: 1.1 }])
    assert.equal(styles(options).a.label.lineHeight, 24, `${options.platform.OS} ${options.platform.Version} at ${options.fontScale}: unchanged`);
}

// a saved Night comes back, and the intro waits for it
{
  const h = harness({ saved: 'night' });
  let value = h.render();
  assert.equal(value.ready, false, 'the launch intro waits for the saved choice');
  assert.equal(value.name, 'day');
  await h.answer();
  value = h.render();
  assert.equal(value.ready, true);
  assert.equal(value.choice, 'night');
  assert.equal(value.name, 'night', 'a saved Night opens on Night');
  assert.equal(value.palette.paper, theme.palettes.night.paper);
  value.setChoice('day');
  value = h.render();
  assert.equal(value.name, 'day');
  assert.deepEqual(h.writes, [['theme', 'day']], 'the choice is saved on this device');
}

// a choice made before the saved value arrives is kept
{
  const h = harness({ saved: 'night' });
  h.render().setChoice('day');
  await h.answer();
  assert.equal(h.render().choice, 'day', 'a late saved value does not override a choice made meanwhile');
}

// junk in storage reads as Automatic; Automatic is Day for a customer whatever the hour
{
  const h = harness({ saved: 'purple' });
  h.render(); await h.answer();
  const value = h.render();
  assert.equal(value.choice, 'auto');
  assert.equal(value.name, 'day');
}

// a captain on Automatic follows the sun (the same rule as resolveTheme, read at the real time now)
{
  const h = harness({ saved: null, role: 'driver' });
  h.render(); await h.answer();
  assert.equal(h.render().name, theme.afterDark(Date.now()) ? 'night' : 'day');
}

// storage that never answers: after the timeout the app opens anyway
{
  const h = harness({ hang: true });
  assert.equal(h.render().ready, false);
  const timeout = h.timers.find(t => !t.cleared);
  assert.ok(timeout && timeout.ms <= 2000, 'a short timeout guards the read');
  timeout.fn();
  assert.equal(h.render().ready, true, 'the intro is released without the saved choice');
}

console.log('Theme provider: saved choice restored and saved, late reads never override, Automatic follows role and sun, read timeout, line ratios kept on the Android 14+ text curve');
