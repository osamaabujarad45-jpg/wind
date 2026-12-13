// TRK-11 (02b): the receipt's "Lost item" action appears only for the customer of a finished order (the server's own
// rule, finishedStatuses), and it opens the support composer with the order and the lost_item topic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { receiptActions } from '../src/receipt-actions.ts';
import { finishedStatuses } from '../src/model.ts';
import { copy } from '../src/copy.ts';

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
console.log('receipt actions: lost item only for a finished order\'s customer, sent with its order and topic');
