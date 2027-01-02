import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { copy, fill } from '../src/copy.ts';
import * as model from '../src/model.ts';
import * as payoutRules from '../src/merchant-payout-rules.ts';
import * as input from '../src/merchant-input.ts';
import * as schedule from '../src/merchant-hours-draft.ts';
import { weekKey } from '../src/merchant-schedule.ts';
import * as inbox from '../src/merchant-orders.ts';
import * as kinds from '../src/shop-kinds.ts';
import { collect, declarations, fixture, hooks, turn } from './support/shop-admin-screen.mjs';

const originalHours = [
  { weekday: 5, openMinute: 480, closeMinute: 720 },
  { weekday: 5, openMinute: 780, closeMinute: 960 },
  { weekday: 6, openMinute: 1200, closeMinute: 60 },
];
const merchant = {
  hours: originalHours,
  id: 13, name: 'مخبز 12', kind: 'sweets', category: 'bakery', status: 'pending', city: 'tulkarm',
  updatedAt: 123, phone: '0599800007', point: { latitude: 32.312, longitude: 35.029 },
  payoutChannel: 'bank_transfer', payoutFrequency: 'biweekly', payoutAccountRef: 'QA-PRIVATE', payoutMinAgorot: 125,
  licenceNo: 'QA-44', licenceExpiresAt: Date.UTC(2036, 4, 20), rejectedAt: 122, rejectReason: 'راجع الرخصة 12',
};
const moved = { latitude: 32.313, longitude: 35.03 };
const source = [
  declarations('use-once.ts'),
  declarations('app/merchant/index.tsx'),
  declarations('merchant-payout-fields.tsx'),
  declarations('merchant-application.tsx'),
  'module.exports = MerchantHome;',
].join('\n');
const script = new vm.Script(ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
}).outputText);

function ownerScreen(language, shop, profile) {
  const state = hooks(render), values = [], requests = [], switches = [];
  const me = { user: { id: 8, phone: '0599800005' }, accountProfile: profile };
  let reloads = 0, offline = true;
  // Refresh can fail after a successful POST. Its acknowledged response must still win.
  const mine = { data: { merchant: shop }, reload() { reloads++; return Promise.resolve('network'); },
    setData(next) { mine.data = next; } };
  const mod = { exports: {} };
  const api = async (url, body) => {
    requests.push({ url, body });
    if (offline) throw new Error('offline');
    return { merchant: { ...shop, rejectedAt: null } };
  };
  script.runInNewContext({
    module: mod, ...payoutRules, ...state, ...model, ...input, ...schedule, weekKey, WeekFields: 'WeekFields', CaptainDisclosure: 'CaptainDisclosure', ...inbox, ...kinds, fill, api, ApiError: class extends Error {},
    React: { Fragment: 'Fragment', createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }) },
    ...Object.fromEntries(['Screen', 'Header', 'Empty', 'View', 'Field', 'Choices', 'ErrorText', 'Txt',
      'Button', 'KindGrid', 'PinSheet'].map(name => [name, name])),
    useCopy: () => ({ c: copy[language], language, err: e => e.message }),
    useTheme: () => ({}), useSession: () => ({ me, switchMode: mode => switches.push(mode) }),
    useApi: path => path === '/merchant' ? mine : {}, serverNow: Date.now, useNewIds() {},
    apiSessionSigningOut: () => false, apiSessionRevision: () => 4,
    subscribeApiSessionRevision: () => () => {}, space: {},
    kindOf: m => kinds.shopKindByKey(m.kind) ?? kinds.shopKindForCategory(m.category),
  });
  function render() {
    state.reset();
    values.length = 0;
    collect(mod.exports(), values);
    state.finish();
  }
  function find(type, key) {
    const el = values.find(v => v.type === type && (!key || v.props[type === 'Button' ? 'title' : 'label'] === copy[language][key]));
    assert.ok(el, key ?? type);
    return el.props;
  }
  render();
  return { render, find, requests, values, switches, update(merchant) { mine.setData({ merchant }); render(); }, reconnect() { offline = false; }, reloads: () => reloads };
}

function changePin(screen, c) {
  const pin = screen.values.find(e => e.type === 'Button' && [c.merchantPinSet, c.merchantPinChange].includes(e.props.title));
  assert.ok(pin, 'explicit shop pin picker');
  pin.props.onPress();
  screen.render();
  const picker = screen.values.find(e => e.type === 'PinSheet').props;
  assert.ok(picker.pointIssue(model.city('ramallah')));
  assert.equal(picker.pointIssue(moved), undefined);
  picker.onConfirm(moved);
  screen.render();
}

for (const language of ['ar', 'en']) {
  const c = copy[language];
  test(language + ' rejected shop reopens the saved details, retains edits offline and submits once', async () => {
    const screen = ownerScreen(language, merchant, { mode: 'shop' });
    const field = key => screen.find('Field', key);
    assert.equal(field('merchantName').value, merchant.name);
    assert.equal(field('merchantLicence').value, merchant.licenceNo);
    assert.equal(field('payoutAccount').value, 'QA-PRIVATE');
    assert.equal(field('payoutMinimum').value, '1.25');
    assert.equal(field('merchantExpiry').value, '2036-05-20');
    assert.equal(field('merchantPhone').value, merchant.phone);
    assert.equal(screen.find('KindGrid').value, merchant.kind);
    assert.ok(screen.values.some(v => v.children.includes(model.isolate(merchant.rejectReason))));
    assert.equal(screen.requests.length, 0);
    field('merchantExpiry').onChangeText('٢٠٣٧٠٢٣٠');
    screen.render();
    assert.equal(screen.find('Button', 'merchantApply').disabled, true);
    field('merchantExpiry').onChangeText('٢٠٣٧٠٢٢٨');
    field('merchantLicence').onChangeText('  QA-45  ');
    changePin(screen, c);
    const send = screen.find('Button', 'merchantApply');
    assert.ok(!send.disabled);
    await Promise.all([send.onPress(), send.onPress()]);
    screen.render();
    assert.equal(screen.requests.length, 1);
    assert.equal(screen.reloads(), 0);
    assert.equal(field('payoutAccount').value, 'QA-PRIVATE');
    assert.equal(field('merchantLicence').value.trim(), 'QA-45');
    assert.equal(field('merchantExpiry').value, '2037-02-28');
    screen.reconnect();
    await screen.find('Button', 'merchantApply').onPress();
    assert.equal(screen.reloads(), 1);
    screen.render();
    assert.equal(screen.find('Empty').title, c.merchantPending);
    assert.ok(!screen.values.some(v => v.type === 'Field'));
    assert.deepEqual(screen.switches, []);
    assert.equal(screen.requests[1].url, '/merchant/apply');
    assert.deepEqual(JSON.parse(JSON.stringify(screen.requests[1].body)), {
      name: merchant.name, category: merchant.category, kind: merchant.kind, city: merchant.city, point: moved,
      hours: originalHours, expectedHours: originalHours,
      payoutChannel: 'bank_transfer', payoutFrequency: 'biweekly', payoutAccountRef: 'QA-PRIVATE', payoutMinAgorot: 125,
      phone: merchant.phone, licenceNo: 'QA-45', licenceExpiresAt: Date.UTC(2037, 1, 28), expectedRejectedAt: merchant.rejectedAt, expectedUpdatedAt: merchant.updatedAt,
    });
  });

  test(language + ' unrejected pending shops cannot edit and a missing shop number stays blank', () => {
    const pending = ownerScreen(language, { ...merchant, rejectedAt: null }, { mode: 'shop' });
    assert.equal(pending.find('Empty').title, c.merchantPending);
    assert.ok(!pending.values.some(v => v.type === 'Field'));
    const legacy = ownerScreen(language, { ...merchant, phone: null });
    assert.equal(legacy.find('Field', 'merchantPhone').value, '');
    assert.equal(legacy.find('Button', 'merchantApply').reason, c.merchantPhoneNeeded);
    assert.ok(c.merchantPhoneNeeded);
    legacy.find('Field', 'merchantPhone').onBlur();
    legacy.render();
    assert.equal(legacy.find('Field', 'merchantPhone').error, c.fieldRequired);
    legacy.find('Field', 'merchantPhone').onChangeText('123');
    legacy.render();
    assert.equal(legacy.find('Field', 'merchantPhone').error, c.err_invalid_phone);
    assert.equal(legacy.find('Button', 'merchantApply').disabled, true);
    const first = ownerScreen(language, null, { mode: 'personal' });
    assert.equal(first.find('Field', 'merchantName').value, '');
    assert.equal(first.find('Button', 'merchantApply').disabled, true);
    assert.equal(first.find('Button', 'merchantApply').reason, c.merchantNameNeeded);
  });

  test(language + ' changing town clears the staff pin until the new location is confirmed', async () => {
    const screen = await fixture(language, '', '', { screen: 'AdminMerchants' });
    screen.find('AdminDisclosure', 'manage').onPress();
    screen.render();
    screen.find('AdminDisclosure', 'adminShopIdentity').onPress();
    screen.render();
    const save = () => screen.values.filter(e => e.type === 'Button' && e.props.title === c.save).at(-1).props;
    screen.find('Choices', 'adminShopCity').onChange('tulkarm');
    screen.render();
    assert.equal(save().disabled, true, 'no silent town centre');
    assert.equal(save().reason, c.merchantPinSet);
    assert.equal(screen.find('Field', 'merchantPhone').value, '0599800007');
    changePin(screen, c);
    const submit = save();
    assert.ok(!submit.disabled);
    const saved = submit.onPress();
    await turn();
    const update = screen.requests.find(r => r.url === '/admin/merchants/24/identity');
    assert.deepEqual(update.body.point, moved);
    assert.equal(update.body.city, 'tulkarm');
    assert.equal(update.body.phone, '0599800007');
    assert.equal(update.body.expectedUpdatedAt, 23);
    screen.succeed({ merchant: { ...merchant, id: 24, updatedAt: 24 } });
    await saved;
    screen.close();
  });

  test(language + ' a staff rejection is bound to the version under review', async () => {
    const screen = await fixture(language, '', '', { screen: 'AdminMerchants', merchant: { status: 'pending' } });
    screen.find('AdminDisclosure', 'shopDecline').onPress();
    screen.render();
    screen.find('Field', 'adminShopRejectWhy').onChangeText('Correct the licence');
    screen.render();
    const reject = screen.find('Button', 'shopDecline');
    const sent = reject.onPress();
    await turn();
    assert.equal(screen.requests.length, 1);
    assert.equal(screen.requests[0].body.expectedUpdatedAt, 23);
    assert.equal(screen.requests[0].body.reason, 'Correct the licence');
    screen.succeed({ merchant: { ...merchant, id: 24, updatedAt: 24 } });
    await sent;
    await turn();
    screen.render();
    assert.ok(!screen.values.some(v => v.props.label === c.adminShopRejectWhy));
    screen.close();
  });

  test(language + ' an admin edit cannot silently turn into the owner’s submitted version', () => {
    const screen = ownerScreen(language, merchant, { mode: 'shop' });
    screen.find('Field', 'merchantName').onChangeText('Unsaved bakery');
    screen.update({ ...merchant, updatedAt: merchant.updatedAt + 1, phone: '0599800011' });
    assert.equal(screen.find('Field', 'merchantName').value, 'Unsaved bakery');
    assert.ok(screen.find('Button', 'merchantLoadChanges'));
    assert.ok(!screen.values.some(v => v.type === 'Button' && v.props.title === c.merchantApply));
    assert.equal(screen.requests.length, 0);
  });

  test(language + ' a changed week alone needs review, but reordered shifts do not', () => {
    const screen = ownerScreen(language, merchant, { mode: 'shop' });
    screen.update({ ...merchant, hours: [...originalHours].reverse() });
    assert.ok(!screen.find('Button', 'merchantApply').disabled);
    screen.find('CaptainDisclosure', 'merchantHours').onPress();
    screen.render();
    const days = schedule.toDays(originalHours);
    const editor = () => screen.find('WeekFields');
    days[5][0].close = '14:00';
    editor().update(days);
    screen.render();
    assert.equal(screen.find('Button', 'merchantApply').reason, c.merchantOverlap);
    screen.update({ ...merchant, hours: originalHours.slice(1) });
    assert.equal(editor().days[5][0].close, '14:00');
    assert.ok(screen.find('Button', 'merchantLoadChanges'));
    assert.ok(!screen.values.some(v => v.type === 'Button' && v.props.title === c.merchantApply));
    assert.equal(screen.requests.length, 0);
  });

  test(language + ' malformed historical dates leave the licence editable and approval blocked', async () => {
    const screen = await fixture(language, '', '', { screen: 'AdminMerchants', merchant: {
      status: 'pending', licenceExpiresAt: Number.MAX_SAFE_INTEGER,
    } });
    assert.equal(screen.find('Field', 'merchantExpiry').value, '');
    const approve = screen.find('Button', 'adminShopApprove');
    assert.ok(approve.disabled);
    assert.equal(approve.reason, c.adminShopTermsNeeded);
    assert.equal(screen.requests.length, 0);
    screen.find('Field', 'merchantExpiry').onChangeText('2036-05-20');
    screen.render();
    screen.find('Button', 'adminShopApprove').onPress();
    await turn();
    assert.equal(screen.asked[0].label, c.adminShopApprove);
    assert.equal(screen.requests[0].body.status, 'active');
    assert.equal(screen.requests[0].body.expectedUpdatedAt, 23);
    screen.succeed();
    await turn();
    screen.close();
  });

  test(language + ' staff supply owner, shop contact, licence date and an explicit pin', async () => {
    const screen = await fixture(language, '', '', { screen: 'AdminMerchants', empty: true });
    screen.find('AdminDisclosure', 'adminShopNew').onPress();
    screen.render();
    const enter = (key, value) => screen.find('Field', key).onChangeText(value);
    enter('adminShopOwnerPhone', '0599800005');
    enter('merchantPhone', merchant.phone);
    enter('merchantName', merchant.name);
    enter('merchantLicence', merchant.licenceNo);
    enter('merchantExpiry', '٢٠٣٦٠٥٢٠');
    screen.render();
    assert.equal(screen.find('Button', 'adminShopNew').disabled, true);
    assert.equal(screen.find('Button', 'adminShopNew').reason, c.merchantPinSet);
    assert.equal(screen.requests.length, 0);
    changePin(screen, c);
    const incomplete = screen.find('Button', 'adminShopNew');
    assert.ok(incomplete.disabled, 'staff choose the actual schedule before creating the shop');
    assert.equal(incomplete.reason, c.merchantHoursNeeded);
    screen.find('CaptainDisclosure', 'merchantHours').onPress();
    screen.render();
    const editor = screen.values.find(el => el.type === 'WeekFields').props;
    assert.deepEqual(schedule.readWeek(editor.days).hours, [], 'no invented opening hours');
    editor.update(schedule.toDays(originalHours));
    screen.render();
    assert.equal(screen.find('Button', 'adminShopNew').reason, c.merchantPayoutMethod);
    screen.find('Choices', 'merchantPayoutMethod').onChange('office_cash');
    screen.find('Choices', 'payoutFrequency').onChange('weekly');
    enter('payoutMinimum', '١');
    screen.render();
    const add = screen.find('Button', 'adminShopNew');
    assert.ok(!add.disabled);
    const submitted = add.onPress();
    await turn();
    assert.equal(screen.requests.length, 1);
    assert.equal(screen.requests[0].url, '/admin/merchants');
    const { body } = screen.requests[0];
    assert.equal(body.name, merchant.name, 'consecutive edits before render retain the name');
    assert.equal(body.ownerPhone, '0599800005');
    assert.equal(body.payoutChannel, 'office_cash');
    assert.equal(body.payoutMinAgorot, 100);
    assert.deepEqual(body.hours, originalHours);
    assert.equal(body.phone, merchant.phone);
    assert.equal(body.licenceExpiresAt, merchant.licenceExpiresAt);
    assert.deepEqual(body.point, moved);
    screen.succeed({ merchant });
    await submitted;
    screen.close();
  });
}
