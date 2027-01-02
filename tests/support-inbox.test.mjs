// In-app support inbox (SPEC-support-inbox.md): one open thread per person, own orders only, idempotent sends,
// staff-only admin routes, replies reopen, close/reopen guards, stale-close refusal, fixed tag set, order links (customer, captain,
// shop; one per message), paging, deletion blanks the person's words and closes their conversation.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { maskPhone } from '../server/domain/support.ts';
import { nativeSuppression } from '../server/domain/native-push.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-support-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { shutdown, server, db, promote, remindSupport } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(() => base);

try {
  assert.equal(maskPhone('0599712754'), '059 ••• 2754');
  assert.equal(maskPhone('+970 59 712 7547'), '970 ••• 7547');
  assert.equal(maskPhone(''), '•••');
  // a support reply follows the person's push preferences like other non-essential alerts
  assert.equal(nativeSuppression(JSON.stringify({ nonessentialMuted: true, mutedKinds: [], quietHours: null }), 'support_reply', null), 'nonessential_muted');
  assert.equal(nativeSuppression(JSON.stringify({ nonessentialMuted: false, mutedKinds: [], quietHours: null }), 'support_reply', null), null);

  const admin = await call('/auth/register', { body: { phone: '0599120001', name: 'Admin', password: 'secret1' } });
  await promote('0599120001');
  admin.token = (await call('/auth/login', { body: { phone: '0599120001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599120002', name: 'Laila', password: 'secret1' } });
  const stranger = await call('/auth/register', { body: { phone: '0599120003', name: 'Other', password: 'secret1' } });
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599120002', detail: 'Box' };
  const order = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  const say = (token, body, extra = {}, expect = 200) => call('/support/messages', { token, body: { body, requestId: randomUUID(), ...extra }, expect });

  // nothing yet
  assert.deepEqual(await call('/support/thread', { token: customer.token }), { thread: null, messages: [], more: false });
  await call('/support/thread', { expect: 401 });

  // input rules
  for (const body of ['', '   ', 'x'.repeat(1001)]) await say(customer.token, body, {}, 400);
  await call('/support/messages', { token: customer.token, body: { body: 'hi' }, expect: 400 }); // a request id is required
  await say(customer.token, 'hi', { requestId: 'not-a-uuid' }, 400);
  // someone else's order reads as missing, never as forbidden
  await say(stranger.token, 'about this order', { orderId: order.id }, 404);
  await say(customer.token, 'bad id', { orderId: -1 }, 400);

  // first message opens a thread linked to the order
  const first = randomUUID();
  let mine = await say(customer.token, ' The parcel is late and the driver does not answer ', { orderId: order.id, requestId: first });
  assert.equal(mine.thread.status, 'open');
  assert.equal(mine.thread.orderId, order.id);
  assert.equal('tags' in mine.thread, false); // tags are staff triage, never shown to the person
  assert.deepEqual(mine.messages.map(m => [m.body, m.mine, m.fromStaff]), [['The parcel is late and the driver does not answer', true, false]]);
  // a resend with the same request id replays; a different body under it conflicts
  const replay = await say(customer.token, 'The parcel is late and the driver does not answer', { requestId: first });
  assert.equal(replay.messages.length, 1);
  await say(customer.token, 'something else', { requestId: first }, 409);
  // a follow-up joins the same open thread
  mine = await say(customer.token, 'Order W-1, please');
  assert.equal(mine.messages.length, 2);
  const threadId = mine.thread.id;

  // admin routes are staff-only
  await call('/admin/support', { token: customer.token, expect: 403 });
  await call(`/admin/support/${threadId}`, { token: stranger.token, expect: 403 });
  await call(`/admin/support/${threadId}/reply`, { token: customer.token, body: { body: 'x', requestId: randomUUID() }, expect: 403 });

  // the inbox: waiting first, masked phone in the list, full phone on the thread
  let inbox = await call('/admin/support', { token: admin.token });
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].waiting, true);
  assert.equal(inbox[0].person.phone, '059 ••• 0002');
  assert.equal(inbox[0].last.body, 'Order W-1, please');
  assert.deepEqual([inbox[0].order.id, inbox[0].order.from, inbox[0].order.to], [order.id, 'ramallah', 'nablus']); // the row names its order
  for (const limit of [0, 1001, 'x']) await call(`/admin/support?limit=${limit}`, { token: admin.token, expect: 400 });
  assert.equal((await call('/admin/support?limit=1', { token: admin.token })).length, 1);
  assert.equal((await call('/admin/stats', { token: admin.token })).openSupport, 1);
  const detail = await call(`/admin/support/${threadId}`, { token: admin.token });
  assert.equal(detail.person.phone, '0599120002');
  assert.equal(detail.order.id, order.id);
  assert.equal(detail.order.from, 'ramallah');
  await call('/admin/support/999999', { token: admin.token, expect: 404 });

  // a staff reply is visible to the person, stops the thread from "waiting", and is idempotent
  const replyId = randomUUID();
  let staff = await call(`/admin/support/${threadId}/reply`, { token: admin.token, body: { body: 'The driver is at the Huwwara checkpoint, about 15 minutes.', requestId: replyId } });
  assert.equal(staff.messages.at(-1).fromStaff, true);
  staff = await call(`/admin/support/${threadId}/reply`, { token: admin.token, body: { body: 'The driver is at the Huwwara checkpoint, about 15 minutes.', requestId: replyId } });
  assert.equal(staff.messages.length, 3);
  assert.equal((await call('/admin/stats', { token: admin.token })).openSupport, 0);
  mine = await call('/support/thread', { token: customer.token });
  assert.deepEqual(mine.messages.map(m => m.fromStaff), [false, false, true]);
  assert.equal(mine.messages.at(-1).mine, false);

  // tags: only the fixed set, stored in a stable order; the improvements view counts them
  await call(`/admin/support/${threadId}/tags`, { token: admin.token, body: { tags: ['nonsense'] }, expect: 400 });
  await call(`/admin/support/${threadId}/tags`, { token: admin.token, body: { tags: 'eta' }, expect: 400 });
  staff = await call(`/admin/support/${threadId}/tags`, { token: admin.token, body: { tags: ['eta', 'checkpoints', 'eta'] } });
  assert.deepEqual(staff.tags, ['checkpoints', 'eta']);
  const counts = Object.fromEntries((await call('/admin/support/tags', { token: admin.token })).map(t => [t.tag, t.count]));
  assert.equal(counts.checkpoints, 1);
  assert.equal(counts.pricing, 0);
  assert.equal((await call('/admin/support?tag=eta', { token: admin.token })).length, 1);
  assert.equal((await call('/admin/support?tag=pricing', { token: admin.token })).length, 0);
  await call('/admin/support?tag=bogus', { token: admin.token, expect: 400 });

  await call(`/admin/support/${threadId}/close`, { token: admin.token, body: {}, expect: 400 }); // seen is required
  // waiting since the first unanswered message: cleared by a staff reply, set again by the next message, kept by follow-ups
  assert.equal(db.prepare('SELECT waiting_since FROM support_threads WHERE id = ?').get(threadId).waiting_since, null);
  // close with a stale screen: a message that arrived after the last one seen keeps the conversation open
  const seen = staff.messages.at(-1).id;
  await say(customer.token, 'Wait, one more question');
  const waitStart = db.prepare('SELECT waiting_since FROM support_threads WHERE id = ?').get(threadId).waiting_since;
  assert.ok(waitStart > 0);
  await say(customer.token, 'Still there?');
  assert.equal(db.prepare('SELECT waiting_since FROM support_threads WHERE id = ?').get(threadId).waiting_since, waitStart);
  await call(`/admin/support/${threadId}/close`, { token: admin.token, body: { seen }, expect: 409 });
  staff = await call(`/admin/support/${threadId}`, { token: admin.token });
  assert.equal(staff.status, 'open');
  const queuedAt = db.prepare('SELECT updated_at FROM support_threads WHERE id = ?').get(threadId).updated_at;
  // close: leaves the open list; the person's next message opens a new thread
  staff = await call(`/admin/support/${threadId}/close`, { token: admin.token, body: { seen: staff.messages.at(-1).id } });
  assert.equal(staff.status, 'closed');
  assert.equal((await call('/admin/support', { token: admin.token })).length, 0);
  assert.equal((await call('/admin/support?status=closed', { token: admin.token })).length, 1);
  assert.equal((await call('/support/thread', { token: customer.token })).thread.status, 'closed'); // the latest, read-only
  const second = await say(customer.token, 'One more thing about my account');
  assert.notEqual(second.thread.id, threadId);
  // reopening the old thread would split the conversation: refused while the new one is open
  await call(`/admin/support/${threadId}/reopen`, { token: admin.token, body: {}, expect: 409 });
  // answering the old closed thread would do the same: refused, and nothing is written there
  const before = db.prepare('SELECT COUNT(*) n FROM support_messages WHERE thread_id = ?').get(threadId).n;
  await call(`/admin/support/${threadId}/reply`, { token: admin.token, body: { body: 'Late answer', requestId: randomUUID() }, expect: 409 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM support_messages WHERE thread_id = ?').get(threadId).n, before);
  assert.equal((await call(`/admin/support/${threadId}`, { token: admin.token })).status, 'closed');
  await call(`/admin/support/${second.thread.id}/close`, { token: admin.token, body: { seen: Number.MAX_SAFE_INTEGER } });
  assert.equal((await call(`/admin/support/${threadId}/reopen`, { token: admin.token, body: {} })).status, 'open');
  // close and reopen never move the queue position (updated_at is the person's last message while they wait)
  assert.equal(db.prepare('SELECT updated_at FROM support_threads WHERE id = ?').get(threadId).updated_at, queuedAt);
  // answering a closed thread reopens it
  await call(`/admin/support/${threadId}/close`, { token: admin.token, body: { seen: Number.MAX_SAFE_INTEGER } });
  assert.equal((await call(`/admin/support/${threadId}/reply`, { token: admin.token, body: { body: 'Following up', requestId: randomUUID() } })).status, 'open');

  // a second order raised in the same conversation stays on its message; the thread keeps the first
  const order2 = await call('/orders', { token: customer.token, body: { ...input, detail: 'Envelope', quotedPrice: quote(defaultSettings, input) } });
  mine = await say(customer.token, 'Also this one', { orderId: order2.id });
  assert.equal(mine.thread.orderId, order.id);
  assert.equal(mine.messages.at(-1).orderId, order2.id);
  assert.equal(mine.messages[0].orderId, order.id);
  // the shop that prepared an order may link it too (as owner of the merchant on shop_orders)
  const order3 = await call('/orders', { token: customer.token, body: { ...input, detail: 'Basket', quotedPrice: quote(defaultSettings, input) } });
  const now = Date.now();
  db.prepare(`INSERT INTO merchants (owner_user_id, name, category, city, lat, lng, status, min_order_agorot, delivery_fee_agorot, service_fee_agorot,
    commission_bps, prep_minutes, licence_no, licence_expires_at, created_at, updated_at) VALUES (?, 'Shop', 'goods', 'ramallah', 31.9, 35.2, 'active', 0, 0, 0, 0, 10, 'L-1', ?, ?, ?)`)
    .run(stranger.user.id, now + 86_400_000, now, now);
  const merchantId = db.prepare('SELECT id FROM merchants WHERE owner_user_id = ?').get(stranger.user.id).id;
  db.prepare(`INSERT INTO shop_orders (order_id, merchant_id, accept_deadline, goods_estimate_agorot, goods_cap_agorot, delivery_fee_agorot, service_fee_agorot,
    agree_limit, pickup_code) VALUES (?, ?, ?, 0, 0, 0, 0, 0, '0000')`).run(order3.id, merchantId, now);
  const shopSays = await say(stranger.token, 'About the basket order', { orderId: order3.id });
  assert.equal(shopSays.thread.orderId, order3.id);
  await say(stranger.token, 'and the other one', { orderId: order.id }, 404); // not theirs: no shop link to it
  // paging: the latest 50, then "Earlier messages" by cursor
  const stamp = Date.now();
  for (let i = 0; i < 55; i++) db.prepare('INSERT INTO support_messages (thread_id, sender_id, from_staff, body, created_at) VALUES (?, ?, 0, ?, ?)').run(shopSays.thread.id, stranger.user.id, `old ${i}`, stamp);
  const latestPage = await call('/support/thread', { token: stranger.token });
  assert.equal(latestPage.messages.length, 50);
  assert.equal(latestPage.more, true);
  const olderPage = await call(`/support/thread?before=${latestPage.messages[0].id}`, { token: stranger.token });
  assert.equal(olderPage.messages.length, 6);
  assert.equal(olderPage.more, false);
  assert.equal(olderPage.messages[0].body, 'About the basket order');
  await call('/support/thread?before=abc', { token: stranger.token, expect: 400 });
  // the database also refuses an empty or over-long body
  for (const body of ['', 'x'.repeat(1001)]) assert.throws(() => db.prepare('INSERT INTO support_messages (thread_id, sender_id, from_staff, body, created_at) VALUES (?, ?, 0, ?, 1)').run(threadId, customer.user.id, body));
  // one open thread per person, enforced by the database too
  assert.throws(() => db.prepare("INSERT INTO support_threads (user_id, status, tags, last_from, created_at, updated_at) VALUES (?, 'open', '', 'user', 1, 1)").run(customer.user.id));

  // deleting the account blanks what the person wrote to support (no active orders may remain)
  await call(`/orders/${order.id}/cancel`, { token: customer.token, body: {} });
  await call(`/orders/${order2.id}/cancel`, { token: customer.token, body: {} });
  db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(order3.id); // the hand-made shop link has no shop flow to cancel through
  await call('/me/delete', { token: customer.token, body: { password: 'secret1' } });
  const bodies = db.prepare('SELECT body FROM support_messages WHERE sender_id = ?').all(customer.user.id).map(r => r.body);
  assert.ok(bodies.length >= 3 && bodies.every(b => b === '—'), JSON.stringify(bodies));
  // and closes their open conversation, so the inbox does not wait on someone who is gone; staff cannot reopen or answer it
  assert.equal(db.prepare("SELECT COUNT(*) n FROM support_threads WHERE user_id = ? AND status = 'open'").get(customer.user.id).n, 0);
  await call(`/admin/support/${threadId}/reply`, { token: admin.token, body: { body: 'Hello?', requestId: randomUUID() }, expect: 409 });
  await call(`/admin/support/${threadId}/reopen`, { token: admin.token, body: {}, expect: 409 });

  // Ticket #51 regression suite: isolated claimant, actor/reason retention, operator races, SLA/overdue, disconnected reopen & cross-order negative controls.
  await verifyDisputeAndInboxTicket51({ call, db, promote, remindSupport, say, input, admin });
  console.log('Support inbox: one open thread, own orders only, idempotent sends, staff-only admin, replies, tags, close/reopen, races, SLA and deletion passed');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

async function verifyDisputeAndInboxTicket51({ call, db, promote, remindSupport, say, input, admin }) {
  const HOUR = 3_600_000;
  const admin2 = await call('/auth/register', { body: { phone: '0599120004', name: 'Admin Two', password: 'secret1' } });
  await promote('0599120004');
  admin2.token = (await call('/auth/login', { body: { phone: '0599120004', password: 'secret1' } })).token;
  const claimant = await call('/auth/register', { body: { phone: '0599120005', name: 'Claimant', password: 'secret1' } });
  const outsider = await call('/auth/register', { body: { phone: '0599120006', name: 'Outsider', password: 'secret1' } });
  const priced = { ...input, contact: '0599120005', quotedPrice: quote(defaultSettings, input) };
  const caseOrder = await call('/orders', { token: claimant.token, body: { ...priced, detail: 'Ticket 51 box' } });
  const otherOrder = await call('/orders', { token: outsider.token, body: { ...priced, contact: '0599120006', detail: 'Outsider box' } });
  const now = Date.now();
  db.prepare("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id IN (?, ?)").run(now, now, caseOrder.id, otherOrder.id);

  // Negative controls: cross-order access, unauthorized admin mutations, overflow thread ID, and cross-order requestId replay conflict.
  await call(`/admin/support/99999999999999999999`, { token: admin.token, expect: 404 });
  const sharedReq = randomUUID();
  const opened = await say(claimant.token, 'Item arrived crushed', { orderId: caseOrder.id, requestId: sharedReq });
  const caseThreadId = opened.thread.id;
  const conflict = await say(claimant.token, 'Item arrived crushed', { orderId: otherOrder.id, requestId: sharedReq }, 409);
  assert.equal(conflict.error, 'idempotency_conflict');
  await say(outsider.token, 'Snooping claimant order', { orderId: caseOrder.id }, 404);
  const outsiderOwn = await say(outsider.token, 'Item arrived crushed', { orderId: otherOrder.id, requestId: sharedReq });
  assert.notEqual(outsiderOwn.thread.id, caseThreadId);
  assert.equal(outsiderOwn.messages.length, 1);
  for (const [path, body] of [
    [`/admin/support/${caseThreadId}/close`, { seen: 0 }],
    [`/admin/support/${caseThreadId}/reopen`, {}],
    [`/admin/support/${caseThreadId}/tags`, { tags: ['payment'] }],
    ['/admin/support/tags', null],
    ['/admin/disputes', null],
  ]) await call(path, { token: outsider.token, ...(body === null ? {} : { body }), expect: 403 });

  // Support deadline / SLA / overdue handling (fresh vs overdue vs legacy waiting_since IS NULL).
  const openList = await call('/admin/support', { token: admin.token });
  const freshRow = openList.find(r => r.id === caseThreadId);
  assert.equal(freshRow.waitingSince, freshRow.dueAt - HOUR);
  assert.equal(freshRow.overdue, false);
  const newerRow = await say(outsider.token, 'Follow-up on outsider order', { orderId: otherOrder.id });
  db.prepare('UPDATE support_threads SET waiting_since = ? WHERE id = ?').run(now - 2 * HOUR, caseThreadId);
  db.prepare('UPDATE support_threads SET waiting_since = NULL, updated_at = ? WHERE id = ?').run(now - 3 * HOUR, outsiderOwn.thread.id);
  const overdueList = await call('/admin/support', { token: admin.token });
  assert.equal(overdueList[0].id, outsiderOwn.thread.id, 'oldest waiting legacy NULL row sorts first');
  assert.equal(overdueList[0].overdue, true);
  assert.equal(overdueList[0].dueAt, overdueList[0].waitingSince + HOUR);
  const caseOverdue = overdueList.find(r => r.id === caseThreadId);
  assert.equal(caseOverdue.overdue, true);
  assert.equal((await call(`/admin/support/${caseThreadId}`, { token: admin.token })).overdue, true);
  assert.ok(newerRow.thread.id);
  // Remind sweep honours legacy waiting_since IS NULL rows too.
  db.prepare("DELETE FROM request_limits WHERE key LIKE 'support-reminder%'").run();
  db.prepare("UPDATE support_threads SET status = 'closed' WHERE id NOT IN (?)").run(outsiderOwn.thread.id);
  const hebronNoon = (() => { const d = new Date(); d.setUTCHours(10, 0, 0, 0); return d.getTime(); })();
  db.prepare('UPDATE support_threads SET waiting_since = NULL, updated_at = ? WHERE id = ?').run(hebronNoon - 2 * HOUR, outsiderOwn.thread.id);
  assert.equal(await remindSupport(hebronNoon), true, 'legacy row with NULL waiting_since still triggers SLA reminder');
  db.prepare("UPDATE support_threads SET status = 'open' WHERE id = ?").run(caseThreadId);

  // Two operators reply; staff view keeps exact senderId/senderName while claimant view never leaks internal staff identity.
  const r1 = await call(`/admin/support/${caseThreadId}/reply`, { token: admin.token, body: { body: 'Checking photos', requestId: randomUUID() } });
  const r2 = await call(`/admin/support/${caseThreadId}/reply`, { token: admin2.token, body: { body: 'Issuing review update', requestId: randomUUID() } });
  const staffMsgs = r2.messages.filter(m => m.fromStaff);
  assert.deepEqual(staffMsgs.map(m => [m.senderId, m.senderName]), [[admin.user.id, 'Admin'], [admin2.user.id, 'Admin Two']]);
  assert.equal(r2.waitingSince, null);
  assert.equal(r2.dueAt, null);
  assert.equal(r2.overdue, false);
  const claimantView = await call('/support/thread', { token: claimant.token });
  for (const m of claimantView.messages.filter(m => m.fromStaff)) {
    assert.equal('senderId' in m, false);
    assert.equal('senderName' in m, false);
  }
  for (const hidden of ['tags', 'closedBy', 'closedByName']) assert.equal(hidden in claimantView.thread, false);

  // Stale close using a cursor before admin2's reply must fail with 409 new_message instead of closing over the reply.
  const staleSeen = r1.messages.at(-1).id;
  const staleClose = await call(`/admin/support/${caseThreadId}/close`, { token: admin.token, body: { seen: staleSeen }, expect: 409 });
  assert.equal(staleClose.error, 'new_message');
  assert.equal((await call(`/admin/support/${caseThreadId}`, { token: admin.token })).status, 'open');

  // Racing tag edits with expectedTags: one wins, the loser gets 409 tags_changed (no silent overwrite).
  const tagResults = await Promise.all([
    call(`/admin/support/${caseThreadId}/tags`, { token: admin.token, body: { tags: ['payment'], expectedTags: [] } }).then(() => 200, e => e.message),
    call(`/admin/support/${caseThreadId}/tags`, { token: admin2.token, body: { tags: ['captain'], expectedTags: [] } }).then(() => 200, e => e.message),
  ]);
  assert.equal(tagResults.filter(x => x === 200).length, 1);
  assert.ok(tagResults.some(x => typeof x === 'string' && x.includes('tags_changed')));

  // Concurrent close by two operators preserves a single closedBy/closedByName/closedAt without overwrite.
  const latestSeen = r2.messages.at(-1).id;
  const [c1, c2] = await Promise.all([
    call(`/admin/support/${caseThreadId}/close`, { token: admin.token, body: { seen: latestSeen } }),
    call(`/admin/support/${caseThreadId}/close`, { token: admin2.token, body: { seen: latestSeen } }),
  ]);
  assert.equal(c1.status, 'closed');
  assert.equal(c1.closedBy, c2.closedBy);
  assert.equal(c1.closedByName, c2.closedByName);
  assert.equal(c1.closedAt, c2.closedAt);
  assert.ok([admin.user.id, admin2.user.id].includes(c1.closedBy));

  // Disconnected claimant (no push subscriptions) reads the closed outcome, then reads again after staff reopen.
  const closedRead = await call('/support/thread', { token: claimant.token });
  assert.equal(closedRead.thread.status, 'closed');
  assert.equal(closedRead.thread.orderId, caseOrder.id);
  assert.ok(closedRead.thread.closedAt > 0);
  assert.deepEqual(closedRead.messages.filter(m => m.fromStaff).map(m => m.body), ['Checking photos', 'Issuing review update']);
  await call(`/admin/support/${caseThreadId}/reopen`, { token: admin2.token, body: {} });
  const reopenedRead = await call('/support/thread', { token: claimant.token });
  assert.equal(reopenedRead.thread.status, 'open');
  assert.equal(reopenedRead.thread.closedAt, null);
  assert.equal(reopenedRead.thread.orderId, caseOrder.id);
  assert.equal(reopenedRead.messages.length, 3);

  await verifyDisputeDeadlineAndIdGuards({
    call, db, say, admin, admin2, claimant, outsider, priced, caseOrder, otherOrder, caseThreadId, now, hour: HOUR,
  });
}

async function verifyDisputeDeadlineAndIdGuards({
  call, db, say, admin, admin2, claimant, outsider, priced, caseOrder, otherOrder, caseThreadId, now, hour,
}) {
  // Order dispute race & actor retention + deadline, overflow ID & cross-order negative controls.
  const DAY = 24 * hour;
  await call('/orders/99999999999999999999/dispute', { token: claimant.token, body: { reason: 'Overflow order id check' }, expect: 404 });
  await call('/orders/abc/dispute', { token: claimant.token, body: { reason: 'Non-numeric order id check' }, expect: 404 });
  await call('/admin/disputes/99999999999999999999/resolve', { token: admin.token, body: { resolution: 'Overflow dispute id' }, expect: 404 });
  await call('/admin/disputes/abc/resolve', { token: admin.token, body: { resolution: 'Non-numeric dispute id' }, expect: 404 });
  const expiredOrder = await call('/orders', { token: claimant.token, body: { ...priced, detail: 'Expired dispute box' } });
  db.prepare("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?").run(now - 8 * DAY, now - 8 * DAY, expiredOrder.id);
  const expiredRes = await call(`/orders/${expiredOrder.id}/dispute`, { token: claimant.token, body: { reason: 'Too late after eight days' }, expect: 409 });
  assert.equal(expiredRes.error, 'cannot_dispute');
  await call(`/orders/${caseOrder.id}/dispute`, { token: outsider.token, body: { reason: 'Trying to file on another order' }, expect: 404 });
  await call(`/orders/${caseOrder.id}/dispute`, { token: claimant.token, body: { reason: 'Corner crushed during delivery' } });
  const conflictDispute = await call(`/orders/${caseOrder.id}/dispute`, { token: claimant.token, body: { reason: 'Different reason after open' }, expect: 409 });
  assert.equal(conflictDispute.error, 'dispute_exists');
  // Same-reason replay succeeds even after the 7-day window closes.
  db.prepare('UPDATE orders SET completed_at = ? WHERE id = ?').run(now - 8 * DAY, caseOrder.id);
  const replayedDispute = await call(`/orders/${caseOrder.id}/dispute`, { token: claimant.token, body: { reason: 'Corner crushed during delivery' } });
  assert.equal(replayedDispute.dispute.reason, 'Corner crushed during delivery');
  const disputeRow = (await call('/admin/disputes', { token: admin.token })).find(d => d.orderId === caseOrder.id);
  const disputeRace = await Promise.all([
    call(`/admin/disputes/${disputeRow.id}/resolve`, { token: admin.token, body: { resolution: 'Verified photo from Admin One' } }).then(() => admin.user.id, () => null),
    call(`/admin/disputes/${disputeRow.id}/resolve`, { token: admin2.token, body: { resolution: 'Verified call from Admin Two' } }).then(() => admin2.user.id, () => null),
  ]);
  const winners = disputeRace.filter(id => id !== null);
  assert.equal(winners.length, 1);
  const resolved = (await call('/admin/disputes', { token: admin.token })).find(d => d.id === disputeRow.id);
  assert.equal(resolved.resolvedBy, winners[0]);
  assert.equal(resolved.resolvedByName, winners[0] === admin.user.id ? 'Admin' : 'Admin Two');
  assert.equal(resolved.resolution, winners[0] === admin.user.id ? 'Verified photo from Admin One' : 'Verified call from Admin Two');
  const auditEvent = db.prepare("SELECT actor_id, order_id, detail FROM security_events WHERE order_id = ? AND action = 'DISPUTE_RESOLVED' ORDER BY id DESC LIMIT 1").get(caseOrder.id);
  assert.equal(auditEvent.actor_id, winners[0]);
  assert.equal(JSON.parse(auditEvent.detail).resolution, resolved.resolution);
  const claimantOrder = await call(`/orders/${caseOrder.id}`, { token: claimant.token });
  assert.equal(claimantOrder.dispute.status, 'resolved');
  assert.equal(claimantOrder.dispute.reason, 'Corner crushed during delivery');
  assert.equal(claimantOrder.dispute.resolution, resolved.resolution);
  assert.equal((await call(`/orders/${otherOrder.id}`, { token: outsider.token })).dispute, null);
  await call(`/orders/${caseOrder.id}`, { token: outsider.token, expect: 404 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id = ?').get(claimant.user.id).n, 0);
  // Once closed and the claimant starts a newer thread, reopening the old disconnected thread is refused.
  await call(`/admin/support/${caseThreadId}/close`, { token: admin.token, body: { seen: Number.MAX_SAFE_INTEGER } });
  const freshThread = await say(claimant.token, 'New conversation after close');
  assert.notEqual(freshThread.thread.id, caseThreadId);
  await call(`/admin/support/${caseThreadId}/reopen`, { token: admin2.token, body: {}, expect: 409 });
}
