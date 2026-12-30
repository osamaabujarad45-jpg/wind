// Actual ShopAdminPanel/JSX with delayed synthetic API replies. No order or money is sent.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { copy } from '../src/copy.ts';
import { isolate, ltr, minorFromText, orderCode } from '../src/model.ts';

const source = readFileSync(new URL('../src/shop-ui.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('shop-ui.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'ShopAdminPanel');
assert.ok(panel, 'ShopAdminPanel is the actual mounted component');
const code = ts.transpileModule(panel.getText(ast).replace(/^export /, '') + '\nmodule.exports=ShopAdminPanel;', {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
}).outputText;
const script = new vm.Script(code);
const kinds = ['Button','Field','Choices','Card','Txt','Section','ErrorText'];
function fixture(language, status, fault) {
  const c = copy[language], slots = [], requests = [], values = [], asked = []; let cursor, complete, fail, changed = 0;
  const args = { order: { id: 45, status, shop: { state: 'ready', handoverOverdue: true, fault,
    lines: [{id: 4, nameAr:'خبز', nameEn:'Bread'}] } }, onChange: () => { changed++; } };
  const mod = { exports: null };
  script.runInNewContext({ module: mod,
    ...Object.fromEntries(kinds.map(k => [k,k])),
    React: { Fragment:'Fragment', createElement: (type,props,...children) => ({type,props:props || {},children}) },
    useCopy: () => ({c,language,rtl: language === 'ar',money: n => `₪${n}`,err: () => 'retry'}), isolate, ltr, orderCode,
    confirm: (message, yes, label, no) => { asked.push({ message, label, no }); return yes(); }, useOnce: () => fn => fn(),
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
    },
    minorFromText, newRequestId: () => 'qa-1', fill: text => text,
    lineName: (line, lang) => lang === 'ar' ? line.nameAr : line.nameEn,
    api: (url,body) => { requests.push({url,body}); return new Promise((a,b) => {complete=a;fail=b;}); },
  });
  function render() {
    cursor=0; values.length=0;
    function collect(el) {
      if (Array.isArray(el)) { el.forEach(collect); return; }
      if (!el || typeof el !== 'object') return;
      values.push(el); el.children.forEach(collect);
    }
    collect(mod.exports(args));
  }
  function find(type, key) {
    const el = values.find(e => e.type === type && e.props[type === 'Button' ? 'title' : 'label'] === c[key]);
    assert.ok(el, key); return el.props;
  }
  render();
  return { render, find, requests, values, asked, changed: () => changed, settle(ok) { if (ok) complete(args.order); else fail(Error('offline')); } };
}
const cases = [
  ['adminShopResetPickup','at_pickup'], ['adminShopRemoveLine','at_pickup'], ['adminShopCancel','at_pickup'],
  ['adminShopRecordFault','returned'], ['adminShopUnsellable','returned','wind'], ['adminShopRecordRefund','completed','merchant'],
];
for (const language of ['en','ar']) for (const [action,status,fault] of cases) for (const ok of [true,false]) {
  test(language+' '+action+' holds edits until '+(ok?'success':'failure'), async () => {
    const job=fixture(language,status,fault), field=key=>job.find('Field',key);
    field('adminNote').onChangeText('Initial QA statement');
    if (status === 'at_pickup') job.find('Choices','adminShopCancelWhy').onChange('operational');
    if (action === 'adminShopRecordRefund') field('adminShopRefund').onChangeText('5.00');
    job.render();
    assert.ok(!job.find('Button',action).disabled, 'preconditions allow action');
    const pending=job.find('Button',action).onPress(); job.render();
    assert.equal(job.asked.length,1,'the action asks before it is sent');
    assert.ok(job.asked[0].message.startsWith(copy[language][action]) && job.asked[0].message.includes(orderCode(45)),'the question names the action and the order');
    if (action === 'adminShopRecordRefund') assert.ok(job.asked[0].message.includes('₪5'),'a refund names its amount');
    assert.equal(job.asked[0].no,copy[language].cancel);
    assert.equal(job.requests.length,1); assert.equal(job.find('Button',action).loading,true);
    for (const el of job.values) {
      if (el.type === 'Button') assert.ok(el.props.loading || el.props.disabled, 'no available-looking silent action');
      if (el.type === 'Field' || el.type === 'Choices') assert.ok(el.props.disabled, 'a pending request may not discard new input');
    }
    job.settle(ok); await pending; job.render();
    assert.equal(job.changed(), Number(ok)); assert.equal(job.requests.length,1);
    assert.ok(!field('adminNote').disabled);
    assert.equal(field('adminNote').value, ok ? '' : 'Initial QA statement');
    if (!ok) assert.ok(!job.find('Button',action).disabled, 'a failed request can be retried');
  });
}

// The captain at the counter: one labelled call to the shop, whether the order is ready or not, and never the customer's number under it.
const handover = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'ShopHandover');
const handoverScript = new vm.Script(ts.transpileModule(handover.getText(ast).replace(/^export /, '') + '\nmodule.exports=ShopHandover;', {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
}).outputText);
for (const language of ['en', 'ar']) for (const state of ['ready', 'preparing']) test(`${language} captain can call the shop at pickup (${state})`, () => {
  const c = copy[language], opened = [], mod = { exports: null };
  handoverScript.runInNewContext({ module: mod, ...Object.fromEntries(kinds.map(k => [k, k])), handoverExceptions: [],
    React: { Fragment: 'Fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }) },
    useCopy: () => ({ c, language, err: () => 'retry', openLink: url => opened.push(url) }), isolate, latinDigits: t => t,
    useState: initial => [initial, () => {}], useRef: () => ({ current: null }), useOnce: () => fn => fn(), fill: text => text });
  const calls = pickupContact => {
    const found = [], walk = el => { if (Array.isArray(el)) el.forEach(walk); else if (el && typeof el === 'object') { if (el.type === 'Button' && el.props.icon === 'call-outline') found.push(el.props); el.children.forEach(walk); } };
    walk(mod.exports({ order: { id: 45, contact: '0599000001', pickupContact, shop: { state, merchantName: 'مخبز الريحان', packages: [], lines: [] } } }));
    return found;
  };
  const [call, ...more] = calls('0599000300');
  assert.equal(more.length, 0);
  assert.equal(call.title, `${c.call} · ${isolate('مخبز الريحان')}`);
  call.onPress();
  assert.deepEqual(opened, ['tel:0599000300']);
  assert.deepEqual([calls(null).length, calls('0599000001').length], [0, 0], 'no shop number, no button');
});
