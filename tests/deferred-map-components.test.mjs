import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { driverLocationDiagnostics } from '../src/driver-location-diagnostics.ts';

const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
const workspace = read('session-workspace.tsx'), home = read('app/(customer)/index.tsx');
const source = [
  read('use-deferred-component.ts'),
  workspace.slice(workspace.indexOf('const loadDriver =')),
  home.slice(home.indexOf('const loadPlace ='), home.indexOf('function footerUrgentStrip')),
  'export { HomePlaceSheet };',
].join('\n');
const compile = code => ts.transpileModule(code, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const element = (type, props, key) => ({ type, props, key });
const settle = () => new Promise(resolve => setImmediate(resolve));

function harness() {
  const session = { ready: true, me: { user: { id: 3, role: 'driver' } } };
  const hooks = [], frames = new Map(), calls = [];
  let cursor, frame = 0, fail = true, writes = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      hooks[index] ??= { value: initial };
      const slot = hooks[index];
      return [slot.value, next => {
        slot.value = typeof next === 'function' ? next(slot.value) : next;
        writes++;
      }];
    },
    useEffect(effect, deps) {
      const index = cursor++, old = hooks[index];
      if (old && deps.every((dep, i) => dep === old.deps[i])) return;
      old?.cleanup();
      hooks[index] = { deps, cleanup: effect() };
    },
  };
  const context = {
    exports: {}, Platform: { OS: 'web' }, useSession: () => session, useSyncExternalStore: () => false,
    subscribeClientUpdate() {}, clientUpdateRequired() {}, useTheme: () => ({ palette: { paper: 'white' } }),
    useCopy: () => ({ c: { close: 'Close' } }), isolate: text => text, space: [0, 4, 8],
    Loading: 'Loading', ScrollView: 'ScrollView', View: 'View', MapSheet: 'MapSheet', Row: 'Row', Txt: 'Txt', IconButton: 'Close',
    requestAnimationFrame(callback) { frames.set(++frame, callback); return frame; },
    cancelAnimationFrame(id) { frames.delete(id); },
    require(id) {
      if (id === 'react') return react;
      if (id === 'react/jsx-runtime') return { jsx: element, jsxs: element };
      assert.ok(['./driver-work', '../../place-sheet'].includes(id), id);
      calls.push(id);
      if (fail) throw new Error('chunk unavailable');
      return { DriverWorkProvider: 'RealProvider', PlaceSheet: 'RealSheet' };
    },
  };
  runInNewContext(compile(source), context);
  const role = () => context.exports.DriverWorkProvider({ children: 'Routes' });
  return {
    session, calls, role, frames, writes: () => writes,
    renderDriver() { cursor = 0; const gate = role(); return gate.type(gate.props); },
    renderPlace(props) { cursor = 0; return context.exports.HomePlaceSheet(props); },
    unmount() { for (const hook of hooks) hook.cleanup?.(); },
    advance() { const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(); },
    recover() { fail = false; },
  };
}

const driver = harness();
const captainStatus = () => driver.renderDriver().props.children.props;
assert.equal(driver.renderDriver().props.children.type, 'Loading');
assert.equal(captainStatus().failed, false);
for (const gate of ['offline', 'locationCleanupRequired', 'recoveryGate']) {
  driver.session[gate] = true;
  assert.equal(driver.renderDriver(), 'Routes', gate + ' remains accessible during loading');
  driver.session[gate] = false;
}
assert.deepEqual(driver.calls, [], 'wait for the web frame');
driver.advance();
await settle();
assert.equal(captainStatus().error, 'network');
captainStatus().onRetry();
assert.equal(captainStatus().failed, false);
driver.recover();
driver.advance();
await settle();
assert.deepEqual(driver.calls, ['./driver-work', './driver-work']);
assert.equal(driver.renderDriver().type, 'RealProvider');
assert.equal(driver.renderDriver().props.children, 'Routes');
driver.session.me.user.id++;
assert.equal(driver.role().key, 4, 'another captain gets a new provider instance');
driver.session.me.user.role = 'customer';
assert.equal(driver.role(), 'Routes');

const stale = harness();
stale.recover();
stale.renderDriver();
stale.advance();
stale.session.me = null;
assert.equal(stale.role(), 'Routes');
stale.unmount();
await settle();
assert.equal(stale.writes(), 0, 'no late captain state after sign-out');
const cancelled = harness();
cancelled.renderDriver();
cancelled.unmount();
assert.equal(cancelled.frames.size, 0);

const place = harness();
let closed = false;
const props = { place: { name: 'رام الله' }, onClose: () => { closed = true; } };
const header = () => place.renderPlace(props).props.header.props.children;
assert.equal(header()[1].type, 'Loading');
await settle();
const [row, error] = header();
assert.equal(row.props.children[0].props.children, props.place.name);
assert.equal(error.props.error, 'network');
error.props.onRetry();
place.recover();
assert.equal(header()[1].props.failed, false);
await settle();
assert.deepEqual(place.calls, ['../../place-sheet', '../../place-sheet']);
assert.equal(place.renderPlace(props).type, 'RealSheet');
assert.equal(place.renderPlace(props).props.place, props.place);
row.props.children[1].props.onPress();
assert.equal(closed, true);

const context = { exports: {}, require(id) {
  if (id === 'react') return { createContext: value => value };
  if (id === 'react-native') return { Platform: { OS: 'web' } };
  if (id === './driver-location-diagnostics') return { driverLocationDiagnostics };
  throw new Error(id);
} };
runInNewContext(compile(read('driver-work-context.ts')), context);
assert.deepEqual(context.exports.emptyWork.diagnostics, driverLocationDiagnostics(null, null, null, 'web'));
console.log('Captain and place loading, failure, Retry, dismissal and session isolation passed');
