// Actual ShopAdminPanel/JSX with delayed synthetic API replies. No order or money is sent.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { copy, fill } from '../src/copy.ts';
import { isolate, orderCode } from '../src/model.ts';
import { collect, declarations, fixture, hooks, turn } from './support/shop-admin-screen.mjs';

const cases = [
  ['adminShopResetPickup','at_pickup'], ['adminShopRemoveLine','at_pickup'], ['adminShopCancel','at_pickup'],
  ['adminShopRecordFault','returned'], ['adminShopUnsellable','returned','wind'], ['adminShopRecordRefund','completed','merchant'],
];
for (const language of ['ar', 'en']) {
  test(language + ' merchant cancellation is visible without selecting a reason for the operator', async () => {
    const shop = { state: 'accepted', handoverOverdue: false, merchantName: 'Bakery', cancelRequestedAt: 123, cancelRequestReason: 'انقطع التيار 12' };
    const queue = await fixture(language, '', '', { screen: 'AdminMerchants', attention: [{ id: 45, status: 'searching', shop }] });
    const label = language === 'ar' ? 'طلب المحل الإلغاء' : 'Shop requests cancellation';
    assert.ok(queue.values.some(el => el.type === 'AdminStatus' && el.children.includes(label)));
    assert.ok(queue.values.some(el => el.type === 'Press' && el.props.accessibilityLabel?.includes(label)));
    const detail = await fixture(language, 'searching', null, { shop });
    assert.ok(detail.values.some(el => el.type === 'Txt' && el.children.join('').includes(shop.cancelRequestReason)));
    const choices = detail.find('Choices', 'adminShopCancelWhy');
    assert.ok(choices.items.some(item => item.key === 'merchant_request'));
    assert.equal(choices.value, '');
    assert.equal(detail.requests.length, 0);
    const ordinary = await fixture(language, 'searching', null, { shop: { state: 'accepted' } });
    const flagged = await fixture(language, '', '', { screen: 'AdminMerchants',
      attention: [{ id: 45, status: 'searching', shop: { ...shop, attention: ['late'] } }] });
    const flags = flagged.values.filter(el => el.type === 'AdminStatus').flatMap(el => el.children);
    assert.ok(flags.includes(label) && flags.includes(copy[language].adminAttn_late));
    assert.ok(!flags.includes(copy[language].adminAttn_no_captain));
    assert.ok(!ordinary.find('Choices', 'adminShopCancelWhy').items.some(item => item.key === 'merchant_request'));
    for (const view of [queue, detail, ordinary, flagged]) view.close();
  });
}
for (const language of ['en','ar']) for (const [action,status,fault] of cases) for (const ok of [true,false]) {
  test(language+' '+action+' holds edits until '+(ok?'success':'failure'), async () => {
    const job=await fixture(language,status,fault), field=key=>job.find('Field',key);
    field('adminNote').onChangeText('Initial QA statement');
    if (action === 'adminShopRecordFault') {
      job.render();
      assert.equal(job.find('Choices', 'adminShopFault').value, '');
      const button = job.find('Button', action);
      assert.equal(button.disabled, true);
      assert.equal(button.hint, copy[language].adminShopFault);
      button.onPress();
      assert.equal(job.asked.length, 0);
      assert.equal(job.requests.length, 0);
      job.find('Choices', 'adminShopFault').onChange('merchant');
    }
    if (status === 'at_pickup') job.find('Choices','adminShopCancelWhy').onChange('operational');
    if (action === 'adminShopRecordRefund') field('adminShopRefund').onChangeText('5.00');
    job.render();
    assert.ok(!job.find('Button',action).disabled, 'preconditions allow action');
    const pending=job.find('Button',action).onPress(); await turn(); job.render();
    assert.equal(job.asked.length,1,'the action asks before it is sent');
    assert.ok(job.asked[0].message.startsWith(copy[language][action]) && job.asked[0].message.includes(orderCode(45)),'the question names the action and the order');
    if (action === 'adminShopRecordRefund') {
      const c = copy[language];
      assert.ok(job.asked[0].message.includes('₪5'), 'a refund names its amount');
      assert.ok(job.asked[0].message.includes(fill(c.adminShopFaultIs, { f: c.adminFault_merchant })), 'a refund names its payer');
      assert.ok(job.asked[0].message.includes(c.refundCash), 'a refund names its settlement method');
      const settlement = job.find('Choices', 'refundSettlement');
      assert.equal(settlement.value, 'cash');
      assert.equal(settlement.items.find(item => item.key === 'account_credit')?.disabled, true);
      assert.ok(job.values.some(el => el.type === 'Txt' && el.children.join('').includes(`${c.refundCredit}: ${c.refundCreditOff}`)));
    }
    assert.equal(job.asked[0].no,copy[language].cancel);
    assert.equal(job.requests.length,1); assert.equal(job.find('Button',action).loading,true);
    if (action === 'adminShopRecordFault') assert.equal(job.requests[0].body.result, 'merchant');
    for (const el of job.values) {
      if (el.type === 'Button') assert.ok(el.props.loading || el.props.disabled, 'no available-looking silent action');
      if (el.type === 'Field' || el.type === 'Choices') assert.ok(el.props.disabled, 'a pending request may not discard new input');
    }
    if (ok) job.succeed();
    else if (action === 'adminShopRecordRefund') job.fail('invalid_amount', 400);
    else job.fail('offline');
    await pending; job.render();
    assert.equal(job.changed(), Number(ok)); assert.equal(job.requests.length,1);
    if (ok && action === 'adminShopRecordRefund') {
      assert.ok(!job.values.some(item => item.type === 'Field'), 'the same target stays locked until acknowledgement');
      await job.find('Button', 'close').onPress();
      job.render();
    }
    assert.ok(!field('adminNote').disabled);
    assert.equal(field('adminNote').value, ok ? '' : 'Initial QA statement');
    if (!ok) assert.ok(!job.find('Button',action).disabled, 'a failed request can be retried');
  });
}

const handoverScript = new vm.Script(ts.transpileModule(
  declarations('shop-ui.tsx', ['ShopHandover', 'ShopHandoverWait', 'ShopPickupCall']) + '\nmodule.exports = ShopHandover;',
  { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } },
).outputText);

function shopCallFixture(language, state) {
  const c = copy[language], opened = [], module = { exports: null }, react = hooks(() => {});
  const primitives = ['Button', 'Card', 'Choices', 'ErrorText', 'Field', 'Section', 'Txt'];
  handoverScript.runInNewContext({
    module, ...react, fill, isolate, handoverExceptions: [], useOnce: () => run => run(),
    ...Object.fromEntries(primitives.map(name => [name, name])),
    React: { Fragment: 'Fragment', createElement: (type, props, ...children) => ({ type, props, children }) },
    useCopy: () => ({ c, language, openLink: url => opened.push(url) }),
  });
  const shop = { state, merchantName: 'مخبز الريحان', packages: [], lines: [] };
  const customerPhone = '0599000001';
  return { opened, shop, customerPhone, buttons(pickupContact) {
    const elements = [];
    react.reset();
    collect(module.exports({ order: { id: 45, shop, contact: customerPhone, pickupContact } }), elements);
    return elements.filter(({ type, props }) => type === 'Button' && props.icon === 'call-outline').map(({ props }) => props);
  } };
}

for (const language of ['ar', 'en']) for (const state of ['ready', 'preparing']) {
  test(`${language} pickup calls the shop while ${state}`, () => {
    const { opened, shop, customerPhone, buttons } = shopCallFixture(language, state);
    const phone = '0599000300';
    const available = buttons(phone);
    assert.equal(available.length, 1);
    assert.equal(available[0].title, `${copy[language].call} · ${isolate(shop.merchantName)}`);
    available[0].onPress();
    assert.deepEqual(opened, [`tel:${phone}`]);
    assert.equal(buttons(null).length, 0);
    assert.equal(buttons(customerPhone).length, 0);
  });
}

for (const language of ['en', 'ar']) {
  const interrupted = { actorId: 7, requestId: '00112233-4455-4677-8899-aabbccddeeff', kind: 'refund', targetId: 45,
    amountAgorot: 500, detail: 'Damaged bread', refundedAgorot: 0 };
  const stored = (...commands) => new Map([['adminShopMoney.v1.7.refund', JSON.stringify(commands)]]);
  const receipt = { kind: 'refund', requestId: interrupted.requestId, targetId: 45, checkedAt: Date.now(), refundAgorot: 500,
    entry: { actorId: 7, targetId: 45, amountAgorot: 500, detail: interrupted.detail } };

  test(language + ' refocus waits for the current receipt book before accepting a confirmation', async () => {
    const job = await fixture(language, 'completed', 'merchant');
    job.find('Field', 'adminNote').onChangeText('Broken bread');
    job.find('Field', 'adminShopRefund').onChangeText('2');
    job.render();
    assert.equal(job.find('Button', 'adminShopRecordRefund').disabled, false);
    job.blur();
    let resume;
    job.storage.get = () => new Promise(resolve => { resume = resolve; });
    job.focus();
    await turn();
    job.render();
    try {
      assert.ok(job.find('Button', 'adminShopRecordRefund').disabled);
      assert.equal(job.asked.length, 0);
    } finally { resume(null); }
    await turn();
    job.render();
    assert.equal(job.find('Button', 'adminShopRecordRefund').disabled, false);
    assert.equal(job.find('Field', 'adminNote').value, 'Broken bread');
    job.close();
  });

  test(language + ' list recovery supplies a floor for stale order details in the same session', async () => {
    const list = await fixture(language, '', '', { screen: 'AdminOrders', bytes: stored(interrupted) });
    const checking = list.find('Button', 'cashCheckRecord').onPress();
    await turn();
    list.succeed({ ...receipt, refundAgorot: 700 });
    await checking;
    list.render();
    await list.find('Button', 'close').onPress();
    list.close();
    for (const [cached, expected, actor, revision] of [[0, 700, 7, 1], [800, 800, 7, 1], [0, 0, 8, 1], [0, 0, 7, 2]]) {
      const job = await fixture(language, 'completed', 'merchant', { sharedStore: list.storage, refunded: cached, actor });
      if (revision !== 1) {
        job.setRevision(revision);
        await turn();
        job.render();
      }
      job.find('Field', 'adminNote').onChangeText('Damaged oranges');
      job.find('Field', 'adminShopRefund').onChangeText('2');
      job.render();
      const sending = job.find('Button', 'adminShopRecordRefund').onPress();
      await turn();
      try {
        assert.ok(job.asked[0].message.includes(fill(copy[language].shopRefundRecorded, { r: '₪' + expected / 100 })));
        assert.equal(job.requests[0].body.expectedRefundAgorot, expected);
      } finally {
        job.fail('network');
        await sending;
      }
      job.close();
      // A new attempt must not inherit the synthetic dropped reply.
      await list.storage.set(`adminShopMoney.v1.${actor}.refund`, null, true);
    }
  });

  test(language + ' an unreadable receipt never claims that nothing was sent', async () => {
    const bytes = stored(interrupted);
    const job = await fixture(language, 'completed', 'merchant', { bytes });
    job.storage.get = async () => { throw new Error('unavailable'); };
    await job.find('Button', 'cashCheckRecord').onPress();
    job.render();
    const errors = job.values.filter(el => el.type === 'ErrorText').flatMap(el => el.children);
    assert.ok(errors.includes('shop_money_wait'));
    assert.ok(!errors.includes('storage_unavailable'));
    assert.ok(job.find('Button', 'cashCheckRecord').disabled);
    assert.equal(job.requests.length, 0);
    assert.equal(bytes.size, 1);
    job.close();
  });

  test(language + ' the next confirmation uses the ledger total immediately after a recovered refund', async () => {
    const job = await fixture(language, 'completed', 'merchant', { bytes: stored(interrupted) });
    const checking = job.find('Button', 'cashCheckRecord').onPress();
    await turn();
    job.succeed({ ...receipt, refundAgorot: 700 });
    await checking;
    job.render();
    assert.equal(job.changed(), 1, 'the open order also receives the verified refund total');
    await job.find('Button', 'close').onPress();
    job.render();
    job.find('Field', 'adminNote').onChangeText('Another damaged bag');
    job.find('Field', 'adminShopRefund').onChangeText('2');
    job.render();
    const sending = job.find('Button', 'adminShopRecordRefund').onPress();
    await turn();
    assert.ok(job.asked[0].message.includes(fill(copy[language].shopRefundRecorded, { r: '₪7' })));
    assert.ok(job.asked[0].message.includes(`${copy[language].total}: ₪9`));
    assert.equal(job.requests[1].body.expectedRefundAgorot, 700);
    job.succeed();
    await sending;
    job.close();
  });

  test(language + ' a slow Close disables both acknowledgement and other receipt checks until storage settles', async () => {
    const bytes = stored(interrupted, { ...interrupted, requestId: '00112233-4455-4677-8899-aabbccddee00', targetId: 48 });
    const job = await fixture(language, 'completed', 'merchant', { bytes, screen: 'AdminOrders' });
    const checking = job.find('Button', 'cashCheckRecord').onPress();
    await turn();
    job.succeed(receipt);
    await checking;
    job.render();
    const pause = Promise.withResolvers(), write = job.storage.set;
    job.storage.set = async (...args) => { await pause.promise; await write(...args); };
    const closing = job.find('Button', 'close').onPress();
    await turn();
    job.render();
    assert.ok(job.find('Button', 'close').loading);
    assert.ok(job.find('Button', 'close').disabled);
    assert.ok(job.find('Button', 'cashCheckRecord').disabled);
    pause.resolve();
    await closing;
    job.render();
    assert.ok(!job.find('Button', 'cashCheckRecord').disabled);
    assert.equal(job.requests.length, 1);
    assert.equal(JSON.parse([...bytes.values()][0])[0].targetId, 48);
    job.close();
  });

  test(language + ' repeating an identical partial refund requires a second decision showing the new total', async () => {
    const job = await fixture(language, 'completed', 'merchant', { refunded: 500 });
    job.find('Field', 'adminNote').onChangeText('Damaged bread');
    job.find('Field', 'adminShopRefund').onChangeText('5.00');
    job.render();
    const first = job.find('Button', 'adminShopRecordRefund').onPress();
    await turn();
    assert.equal(job.requests[0].body.additionalRefund, undefined);
    assert.ok(job.asked[0].message.includes(fill(copy[language].shopRefundRecorded, { r: '₪5' })));
    assert.ok(job.asked[0].message.includes(`${copy[language].total}: ₪10`));
    job.fail('refund_already_recorded', 409);
    await first;
    job.render();
    assert.equal(job.requests.length, 1);
    assert.equal(job.asked.length, 1, 'the warning never starts a payment');
    assert.ok(job.values.some(el => el.type === 'ErrorText' && el.children.join('').includes(copy[language].err_refund_already_recorded)));
    assert.equal(job.changed(), 0);
    const next = job.find('Button', 'adminShopRecordRefund').onPress();
    await turn();
    assert.ok(job.asked[1].message.includes(`${copy[language].total}: ₪10`));
    assert.equal(job.asked[1].label, copy[language].shopAdditionalRefund);
    assert.equal(job.requests[1].body.additionalRefund, true);
    assert.equal(job.requests[0].body.moneyRequestId, undefined);
    assert.equal(job.requests[1].body.moneyRequestId, undefined);
    assert.notEqual(job.requests[1].body.refundRequestId, job.requests[0].body.refundRequestId);
    job.succeed();
    await next;
    assert.equal(job.changed(), 1);
  });

  test(language + ' an unanswered order refund is locked and recoverable above the orders list after restart', async () => {
    const bytes = new Map();
    const job = await fixture(language, 'completed', 'merchant', { bytes });
    job.find('Field', 'adminNote').onChangeText('Damaged bread');
    job.find('Field', 'adminShopRefund').onChangeText('5.00');
    job.render();
    const sending = job.find('Button', 'adminShopRecordRefund').onPress();
    await turn();
    job.fail('network');
    await sending;
    job.render();
    assert.ok(!job.values.some(el => el.type === 'Field'), 'no edits while the first outcome is unknown');
    assert.ok(job.find('Button', 'cashCheckRecord').label.includes(orderCode(45)));
    job.close();

    const list = await fixture(language, 'completed', 'merchant', { bytes, screen: 'AdminOrders' });
    await checkRecovery(list, job.requests, language, [orderCode(45), 'Damaged bread', '₪5']);
    assert.equal(bytes.size, 0);
  });

  test(language + ' missing, below-minimum and early payouts have visible blockers', async () => {
    const c = copy[language];
    for (const [fields, message] of [
      [{ payoutChannel: null, payoutTermsVerifiedAt: null, payoutTermsVersion: 0 }, c.err_terms_missing],
      [{ payoutMinAgorot: 1001 }, c.err_payout_under_minimum],
      [{ lastPayoutAt: Date.now() }, c.err_not_due],
    ]) {
      const job = await fixture(language, '', '', { screen: 'AdminMerchants', merchant: fields });
      job.find('AdminDisclosure', 'manage').onPress();
      job.render();
      job.find('Field', 'amount').onChangeText('10');
      job.find('Field', 'adminShopReference').onChangeText('DRAFT-10');
      job.render();
      assert.equal(job.find('Button', 'adminShopRecordPayout').disabled, true);
      assert.ok(job.values.some(el => el.props.error === message || el.children.includes(message)));
      assert.equal(job.requests.length, 0);
      job.close();
    }
  });

  test(language + ' a payout draft survives collapsing its shop without sending', async () => {
    const job = await fixture(language, '', '', { screen: 'AdminMerchants' });
    const toggle = (action = 'manage') => {
      job.find('AdminDisclosure', action).onPress();
      job.render();
    };
    toggle();
    job.find('Field', 'amount').onChangeText('10.50');
    job.find('Field', 'adminShopReference').onChangeText('REF-42');
    job.render();
    toggle('hide');
    assert.ok(!job.values.some(el => el.props.label === copy[language].adminShopReference));
    toggle();
    assert.equal(job.find('Field', 'amount').value, '10.50');
    assert.equal(job.find('Field', 'adminShopReference').value, 'REF-42');
    assert.equal(job.requests.length, 0);
    job.close();
  });

  test(language + ' payout recovery survives another admin and a shop absent from the current filter', async () => {
    const bytes = new Map(), screen = 'AdminMerchants';
    const job = await fixture(language, '', '', { bytes, screen });
    job.find('AdminDisclosure', 'manage').onPress();
    job.render();
    job.find('Field', 'amount').onChangeText('10');
    job.find('Field', 'adminShopReference').onChangeText('PAY-01');
    job.render();
    const sending = job.find('Button', 'adminShopRecordPayout').onPress();
    await turn();
    job.render();
    assert.ok(job.asked[0].message.includes('PAY-01'));
    assert.equal(job.requests[0].body.expectedTermsVersion, 1);
    assert.ok(job.asked[0].message.includes(copy[language].merchantPayoutOffice));
    assert.ok(job.find('Button', 'adminShopRecordPayout').loading);
    assert.ok(job.find('Field', 'adminShopReference').disabled);
    job.fail('network');
    await sending;
    job.render();
    assert.ok(job.find('Button', 'cashCheckRecord'));
    assert.ok(!job.values.some(el => el.props.label === copy[language].adminShopReference));
    job.close();

    const other = await fixture(language, '', '', { bytes, screen, actor: 8, empty: true });
    assert.ok(!other.values.some(el => el.props.title === copy[language].cashCheckRecord));
    const list = await fixture(language, '', '', { bytes, screen, empty: true });
    await checkRecovery(list, job.requests, language, ['Bakery', '#24', 'PAY-01', '₪10']);
    assert.equal(bytes.size, 0);
  });

  test(language + ' recovery clears the matching payout draft after a lost reply', async () => {
    const job = await fixture(language, '', '', { screen: 'AdminMerchants' });
    job.find('AdminDisclosure', 'manage').onPress();
    job.render();
    job.find('Field', 'amount').onChangeText('10.50');
    job.find('Field', 'adminShopReference').onChangeText('REF-42');
    job.render();
    const sending = job.find('Button', 'adminShopRecordPayout').onPress();
    await turn();
    job.fail('network');
    await sending;
    job.render();
    const checking = job.find('Button', 'cashCheckRecord').onPress();
    await turn();
    job.succeed({ kind: 'payout', requestId: job.requests[0].body.moneyRequestId, targetId: 24, checkedAt: Date.now(),
      entry: { actorId: 7, targetId: 24, amountAgorot: 1050, detail: 'REF-42', payoutChannel: 'office_cash', reference: 'REF-42' } });
    await checking;
    job.render();
    await job.find('Button', 'close').onPress();
    job.render();
    assert.equal(job.find('Field', 'amount').value, '');
    assert.equal(job.find('Field', 'adminShopReference').value, '');
    assert.equal(job.requests.length, 2);
    assert.equal(job.requests[1].body, undefined);
    job.close();
  });

  test(language + ' duplicate payout refusal explains that no second payment was sent', async () => {
    const job = await fixture(language, '', '', { screen: 'AdminMerchants' });
    job.find('AdminDisclosure', 'manage').onPress();
    job.render();
    job.find('Field', 'amount').onChangeText('10');
    job.find('Field', 'adminShopReference').onChangeText('PAY\u200f\u200b-01');
    job.render();
    const sending = job.find('Button', 'adminShopRecordPayout').onPress();
    await turn();
    assert.equal(job.requests[0].body.reference, 'PAY-01', 'bidi marks are stripped before submit');
    job.fail('payout_already_recorded', 409);
    await sending;
    job.render();
    assert.ok(job.values.some(el => el.type === 'ErrorText' && el.children.join('').includes(copy[language].err_payout_already_recorded)));
    assert.ok(!job.values.some(el => el.type === 'ErrorText' && el.children.join('').includes(copy[language].saved)));
    job.close();
  });

  test(language + ' rendering in a hidden screen cannot acknowledge a success or enable a second refund', async () => {
    const bytes = new Map();
    const job = await fixture(language, 'completed', 'merchant', { bytes, platform: 'web' });
    job.find('Field', 'adminNote').onChangeText('\u200B\u200F\u200D\u2060\u200E');
    job.find('Field', 'adminShopRefund').onChangeText('5.00');
    job.render();
    assert.equal(job.find('Button', 'adminShopRecordRefund').disabled, true);
    job.find('Field', 'adminNote').onChangeText('Damaged bread');
    job.render();
    const sending = job.find('Button', 'adminShopRecordRefund').onPress();
    await turn();
    job.succeed();
    await sending;
    job.render();
    await turn();
    assert.equal(bytes.size, 1);
    assert.ok(job.find('Button', 'close').label.includes(orderCode(45)));
    assert.ok(!job.values.some(item => item.type === 'Field'));
    job.close();
    const list = await fixture(language, 'completed', 'merchant', { bytes, screen: 'AdminOrders' });
    await checkRecovery(list, job.requests, language, [orderCode(45), 'Damaged bread']);
    assert.equal(bytes.size, 0);
  });

  test(language + ' web requires Web Locks before exposing the refund form', async () => {
    const web = await fixture(language, 'completed', 'merchant', { platform: 'web', webLocks: false });
    assert.ok(web.values.some(el => el.type === 'ErrorText' && el.children.includes('cash_browser_unsupported')));
    assert.ok(!web.values.some(el => el.type === 'Field' || el.props.title === copy[language].adminShopRecordRefund));
    assert.equal(web.requests.length, 0);
    web.close();
    const supported = await fixture(language, 'completed', 'merchant', { platform: 'web' });
    assert.ok(supported.find('Button', 'adminShopRecordRefund'));
    supported.close();
  });

  for (const boundary of ['blur', 'revision', 'signingOut']) {
    test(language + ' ' + boundary + ' fences a delayed refund and restores the receipt check on return', async () => {
      const bytes = new Map();
      const job = await fixture(language, 'completed', 'merchant', { bytes });
      job.find('Field', 'adminNote').onChangeText('Damaged bread');
      job.find('Field', 'adminShopRefund').onChangeText('5.00');
      job.render();
      const sending = job.find('Button', 'adminShopRecordRefund').onPress();
      await turn();
      if (boundary === 'blur') job.blur();
      if (boundary === 'revision') job.setRevision(2);
      if (boundary === 'signingOut') job.setSigningOut(true);
      job.succeed();
      await sending;
      assert.equal(job.changed(), 0);
      assert.equal(bytes.size, 1, 'an unseen success stays persisted');
      if (boundary === 'signingOut') job.setSigningOut(false);
      job.focus();
      await turn();
      job.render();
      assert.ok(job.find('Button', 'cashCheckRecord').label.includes(orderCode(45)));
      assert.equal(job.requests.length, 1, 'returning never sends another payment');
      job.close();
    });
  }

  test(language + ' failed receipt lookup keeps the saved entry visible and reports the error', async () => {
    const command = { actorId: 7, requestId: '00112233-4455-4677-8899-aabbccddeeff', kind: 'refund', targetId: 45,
      amountAgorot: 500, detail: 'Damaged bread', refundedAgorot: 0, settled: 'refused' };
    const bytes = new Map([['adminShopMoney.v1.7.refund', JSON.stringify([command])]]);
    const job = await fixture(language, 'completed', 'merchant', { bytes });
    const checking = job.find('Button', 'cashCheckRecord').onPress();
    await turn();
    assert.equal(job.requests[0].body, undefined);
    job.fail('network');
    await checking;
    job.render();
    assert.ok(job.values.some(el => el.type === 'ErrorText' && el.children.includes('network')));
    assert.ok(!job.find('Button', 'cashCheckRecord').disabled);
    assert.equal(bytes.size, 1);
    job.close();
  });
}

function checkReceiptText(list, body, c) {
  const text = list.values.filter(el => el.type === 'Txt' && el.props.selectable);
  const detail = isolate(body.reference ?? body.reason);
  assert.ok(text.some(el => el.children.join('') === detail), 'the reference or reason has its own selectable line');
  const title = body.reference ? c.adminShopPayout : c.ledger_refund;
  assert.ok(text.some(el => el.children.join('').includes(title)), 'a receipt names the transaction');
}

function assertRecoveredChannel(list, body, c) {
  const expected = body.reference ? c.merchantPayoutOffice : body.settlementMethod === 'cash' ? c.refundCash : body.settlementMethod === 'account_credit' ? c.refundCredit : undefined;
  if (expected) assert.ok(list.values.some(el => el.type === 'Txt' && el.children.join('').includes(expected)));
}

async function checkRecovery(list, original, language, details) {
  assert.equal(list.requests.length, 0, 'opening a screen never moves money');
  assert.ok(list.values.some(el => el.type === 'ErrorText' && el.children.includes(copy[language].shopMoneyCheckHint)));
  const check = list.find('Button', 'cashCheckRecord');
  assert.ok(!check.disabled);
  for (const detail of details) assert.ok(check.label.includes(detail), detail);
  checkReceiptText(list, original[0].body, copy[language]);
  const checking = check.onPress();
  await turn();
  assert.equal(original.length, 1);
  const [{ url, body }] = original;
  const requestId = body.refundRequestId ?? body.moneyRequestId;
  assert.deepEqual(list.requests, [{ url: url + '/' + requestId, body: undefined }]);
  const targetId = body.reference ? 24 : 45;
  list.succeed({ targetId, kind: body.reference ? 'payout' : 'refund', refundAgorot: body.reference ? undefined : body.amountAgorot,
    requestId, checkedAt: Date.now(), entry: { targetId, actorId: body.expectedActorId,
    ...(body.reference ? { payoutChannel: 'office_cash', reference: body.reference } : { settlementMethod: body.settlementMethod }),
    amountAgorot: body.amountAgorot, detail: body.reference ?? body.reason } });
  await checking;
  list.render();
  await turn();
  checkReceiptText(list, body, copy[language]);
  assertRecoveredChannel(list, body, copy[language]);
  assert.ok(list.values.some(el => el.type === 'Txt' && el.children.join('').includes(copy[language].saved)));
  assert.ok(!list.values.some(el => el.props.title === copy[language].cashCheckRecord));
  await list.find('Button', 'close').onPress();
  assert.equal(list.requests.length, 1, 'closing only acknowledges local storage');
}
