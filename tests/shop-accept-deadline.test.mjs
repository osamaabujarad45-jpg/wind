import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { copy } from '../src/copy.ts';
import * as model from '../src/model.ts';

const c = copy.en;
const request = (id, acceptDeadline) => ({ id, status: 'requested', shop: { state: null, acceptDeadline, lines: [] } });

function harness(feed, order = feed[0]) {
  let now = 1000, cursor = 0;
  const slots = [], effects = [];
  const routes = [], timers = new Map(), modules = new Map();
  let id = 0;
  function useEffect(run, deps) {
    const index = cursor++, previous = slots[index];
    if (!previous || deps.some((dep, i) => dep !== previous.deps[i])) {
      effects.push(() => {
        previous?.cleanup?.();
        slots[index] = { deps, cleanup: run() };
      });
    }
  }
  const jsx = (type, props) => ({ type, props });
  const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  const stubs = {
    react: {
      useEffect, useLayoutEffect: useEffect,
      useState(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
        return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-native': { View: 'View', Platform: { OS: 'web' } },
    'expo-router': { router: { push: path => routes.push(path) }, useLocalSearchParams: () => ({ id: order.id }) },
    model, ui: { fill, useCopy: () => ({ c }) }, 'theme-context': { useTheme: () => ({ palette: {} }) },
    session: { useSession: () => ({ me: { accountProfile: { mode: 'shop' } } }) },
    'native-push': { registerNativePush() {} },
    'merchant-settings': { useMerchantStatement: () => ({}), merchantStatus: () => '' },
    parts: { useFormat: () => ({}) },
    api: { useApi: path => ({ data: path === '/merchant' ? { merchant: { name: 'Shop', status: 'active' } }
      : path === '/merchant/orders' ? { orders: feed } : path.startsWith('/orders/') ? order : undefined }) },
  };
  const files = { 'shop-ui': 'src/shop-ui.tsx' };
  const add = (run, delay, repeat) => { timers.set(++id, { run, at: now + delay, repeat }); return id; };
  function load(path) {
    if (modules.has(path)) return modules.get(path);
    const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
    const exports = {};
    runInNewContext(outputText, {
      exports, require: name => {
        const local = name.split('/').at(-1);
        return files[local] ? load(files[local]) : stubs[name] ?? stubs[local] ?? {};
      },
      Date: { now: () => now },
      setInterval: (run, delay) => add(run, delay, delay), clearInterval: key => timers.delete(key),
      setTimeout: (run, delay) => add(run, delay), clearTimeout: key => timers.delete(key),
    }, { filename: path });
    modules.set(path, exports);
    return exports;
  }
  return {
    routes,
    render(route = 'index') {
      const component = load(`src/app/merchant/${route}.tsx`).default;
      cursor = 0;
      component();
      for (const effect of effects.splice(0)) effect();
      cursor = 0;
      return component();
    },
    advance(to) {
      for (;;) {
        const next = [...timers].sort(([, a], [, b]) => a.at - b.at)[0];
        if (!next || next[1].at > to) break;
        const [key, timer] = next;
        now = timer.at;
        if (timer.repeat) timer.at += timer.repeat;
        else timers.delete(key);
        timer.run();
      }
      now = to;
    },
  };
}

/** Accept sits after what it confirms (the basket and preparation time), so it is looked for anywhere on the screen. */
function accept(node) {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) return node.map(accept).find(Boolean);
  if (node.props?.title === c.merchantAccept && node.props.onPress) return node.props;
  return accept(node.props?.children) ?? accept(node.props?.footer);
}

test('the Shop inbox skips expired requests and switches to the next one without a poll', () => {
  const h = harness([request(1, 999), request(2, 2500), request(3, 4100)]);
  let footer = h.render().props.footer;
  assert.ok(footer.props.title.includes('2'), 'only the two still-acceptable orders count');
  footer.props.onPress();
  h.advance(2500);
  footer = h.render().props.footer;
  assert.equal(footer.props.title, c.merchantNewOrder);
  footer.props.onPress();
  assert.deepEqual(h.routes, ['/merchant/order/2', '/merchant/order/3']);
  h.advance(4100);
  assert.equal(h.render().props.footer, undefined, 'there is no action once the final request expires');
});

test('Shop detail accepts up to the deadline and removes the action at the deadline', () => {
  const h = harness([request(1, 1200)]);
  assert.ok(accept(h.render('order/[id]')), 'a request with less than half a second left is still acceptable');
  assert.ok(!h.render('order/[id]').props.footer, 'Accept is not pinned over a basket that may be off screen');
  h.advance(1200);
  assert.equal(accept(h.render('order/[id]')), undefined, 'the action is gone at the deadline');
});
