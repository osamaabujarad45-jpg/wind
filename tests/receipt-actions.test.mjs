// TRK-11 (02b): the receipt's "Lost item" action appears only for the customer of a finished order (the server's own
// rule, finishedStatuses), and it opens the support composer with the order and the lost_item topic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { receiptActions } from '../src/receipt-actions.ts';
import { aloud, finishedStatuses, ltr, orderCode } from '../src/model.ts';
import { copy, fill } from '../src/copy.ts';

const statuses = ['requested', 'searching', 'assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning', 'completed', 'returned', 'cancelled'];
for (const service of ['ride', 'parcel', 'shop']) for (const status of statuses) {
  const order = { id: 7, service, status };
  const lost = receiptActions(order, 'customer').lostItem;
  if (finishedStatuses.includes(status)) assert.deepEqual(lost, { pathname: '/support', params: { order: '7', topic: 'lost_item' } }, `${service} ${status}`);
  else assert.equal(lost, null, `${service} ${status} has no lost-item action`);
  for (const role of ['driver', 'admin', 'merchant', undefined]) assert.equal(receiptActions(order, role).lostItem, null, `${role} never reports a lost item`);
}
assert.equal(copy.ar.lostItem, 'غرض مفقود');
assert.equal(copy.en.lostItem, 'Lost item');

// The composer shows the target order caption, sends the topic with its order, and never offers to detach it.
const support = readFileSync(new URL('../src/app/support.tsx', import.meta.url), 'utf8');
assert.match(support, /const captionOrder = lostItem \? orderId : linked;/);
assert.match(support, /\{captionOrder != null &&[\s\S]*code\(captionOrder\)/);
assert.match(support, /lostItem \? \{ orderId, topic: 'lost_item' \}/);
assert.match(support, /const offerOrder = !lostItem && /);
// The optional attachment shares the kit checkbox (named, 48 dp); the receipt stays LTR, even in Arabic.
const attachment = /offerOrder && <Check\b([^>]*)\/>/.exec(support)?.[1] ?? '';
assert.match(attachment, /checked=\{attach\}/);
assert.match(attachment, /onChange=\{setAttach\}/);
assert.match(attachment, /label=\{fill\(c\.supportAttachOrder, \{ order: code\(orderId\) \}\)\}/);
assert.match(support, /const code = \(id: number\) => ltr\(orderCode\(id\)\);/);
for (const [language, spoken] of [['ar', 'إرفاق الطلب W-00007'], ['en', 'Attach order W-00007']]) {
  const label = fill(copy[language].supportAttachOrder, { order: ltr(orderCode(7)) });
  assert.ok(label.includes('\u2066W-00007\u2069'));
  assert.equal(aloud(label), spoken);
}
console.log('receipt actions: lost item only for a finished order\'s customer, sent with its order and topic');
