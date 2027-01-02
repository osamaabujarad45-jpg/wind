// In-app support inbox on PostgreSQL with two API processes (SPEC-support-inbox.md): staff scopes, racing first messages,
// racing duplicate replies, and a close racing the person's message. The SQLite suite (support-inbox.test.mjs) covers the rules.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture } from './eligibility-support.mjs';

const f = await fixture('supportinbox');
const grant = (target, staffRole) => f.call(`/admin/staff/${target.user.id}/role`, { token: f.admin.token, body: { staffRole, purpose: 'Synthetic support inbox scope test' } });
const say = (call, person, body) => call('/support/messages', { token: person.token, body: { body, requestId: randomUUID() } });
// A close may succeed or be refused (409 new_message) in the race below: return the status rather than assert one.
const closeOn = async (base, token, id, seen) => {
  const res = await fetch(`${base}/admin/support/${id}/close`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ seen }) });
  const data = await res.json();
  assert.ok(res.status === 200 || (res.status === 409 && data.error === 'new_message'), JSON.stringify(data));
  return res.status;
};
try {
  // Scopes: finance staff neither see the inbox nor its count; support staff do; the platform admin does.
  const finance = await f.account('admin'), support = await f.account('admin');
  await grant(finance, 'finance');
  await grant(support, 'support');
  assert.equal((await f.call('/admin/stats', { token: finance.token })).openSupport, null);
  await f.call('/admin/support', { token: finance.token, expect: 403 });
  assert.equal(typeof (await f.call('/admin/stats', { token: support.token })).openSupport, 'number');
  assert.equal(typeof (await f.call('/admin/stats', { token: f.admin.token })).openSupport, 'number');

  // Two first messages at once, one on each process: one open thread holds both.
  const laila = await f.account();
  const both = await Promise.all([say(f.call, laila, 'first A'), say(f.other, laila, 'first B')]);
  assert.equal(both[0].thread.id, both[1].thread.id);
  assert.equal((await f.db.one("SELECT COUNT(*) n FROM support_threads WHERE user_id = ? AND status = 'open'", laila.user.id)).n, 1);
  assert.equal((await f.db.one('SELECT COUNT(*) n FROM support_messages WHERE thread_id = ?', both[0].thread.id)).n, 2);

  // The same staff reply sent twice at once (a retry racing the original): one message, both answers succeed.
  const threadId = both[0].thread.id;
  const reply = { body: 'We are on it.', requestId: randomUUID() };
  const replies = await Promise.all([f.call(`/admin/support/${threadId}/reply`, { token: support.token, body: reply }),
    f.other(`/admin/support/${threadId}/reply`, { token: support.token, body: reply })]);
  assert.deepEqual(replies.map(r => r.messages.filter(m => m.fromStaff).length), [1, 1]);
  assert.equal((await f.db.one('SELECT COUNT(*) n FROM support_messages WHERE thread_id = ? AND from_staff = 1', threadId)).n, 1);

  // A close racing the person's next message: the message never ends up unseen in a closed conversation. Either the close
  // is refused (new_message), or the message opens a fresh conversation after the close.
  let refused = 0, reopened = 0;
  for (let round = 0; round < 12; round++) {
    const person = await f.account();
    const opened = await say(f.call, person, `round ${round}`);
    const seen = opened.messages.at(-1).id;
    const [close, sent] = await Promise.allSettled([
      closeOn(round % 2 ? f.a.base : f.b.base, support.token, opened.thread.id, seen),
      say(round % 2 ? f.other : f.call, person, `follow-up ${round}`)]);
    assert.equal(sent.status, 'fulfilled', String(sent.reason));
    assert.equal(close.status, 'fulfilled', String(close.reason));
    const buried = await f.db.one(`SELECT COUNT(*) n FROM support_messages m JOIN support_threads t ON t.id = m.thread_id
      WHERE t.status = 'closed' AND m.from_staff = 0 AND m.id > ? AND t.id = ?`, seen, opened.thread.id);
    assert.equal(buried.n, 0, `round ${round}: a message after the close's view sits in a closed conversation`);
    if (sent.value.thread.id !== opened.thread.id) reopened++;
    else if ((await f.db.one('SELECT status FROM support_threads WHERE id = ?', opened.thread.id)).status === 'open') refused++;
    assert.equal((await f.db.one("SELECT COUNT(*) n FROM support_threads WHERE user_id = ? AND status = 'open'", person.user.id)).n, 1);
  }
  assert.equal(refused + reopened, 12, 'every round ends with the follow-up in an open conversation');

  // A staff reply racing the person's next message: the waiting flag always matches whoever wrote last.
  for (let round = 0; round < 8; round++) {
    const person = await f.account();
    const opened = await say(f.call, person, `question ${round}`);
    await Promise.all([
      (round % 2 ? f.call : f.other)(`/admin/support/${opened.thread.id}/reply`, { token: support.token, body: { body: `answer ${round}`, requestId: randomUUID() } }),
      say(round % 2 ? f.other : f.call, person, `more ${round}`)]);
    const last = await f.db.one('SELECT from_staff FROM support_messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1', opened.thread.id);
    const thread = await f.db.one('SELECT last_from, waiting_since FROM support_threads WHERE id = ?', opened.thread.id);
    assert.equal(thread.last_from, last.from_staff ? 'staff' : 'user', `round ${round}: waiting flag disagrees with the last message`);
    assert.equal(thread.waiting_since == null, !!last.from_staff, `round ${round}: waiting_since disagrees with the last message`);
  }
  // A send racing the account's deletion: the deletion holds the user row; the send parks on holdPerson's FOR KEY SHARE (seen in
  // pg_stat_activity, so the test fails if the lock is not taken), then sees the account is gone and writes nothing. The
  // deletion commits as soon as the wait shows, well inside the API's 500 ms lock timeout (which runs only while it waits).
  const leaving = await f.account();
  await f.call('/support/thread', { token: leaving.token }); // warm the session so the send arrives promptly
  await f.db.scope(async () => {
    await f.db.exec('BEGIN');
    try {
      await f.db.one('SELECT id FROM users WHERE id = ? FOR UPDATE', leaving.user.id);
      const send = f.call('/support/messages', { token: leaving.token, body: { body: 'are you there', requestId: randomUUID() }, expect: 401 })
        .then(value => ({ value }), error => ({ error }));
      let parked = false;
      for (const started = Date.now(); !parked && Date.now() - started < 3000; await new Promise(done => setTimeout(done, 10))) {
        await f.db.one('SELECT pg_stat_clear_snapshot()'); // activity stats are cached per transaction: read them fresh each time
        parked = (await f.db.one(`SELECT COUNT(*) n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FOR KEY SHARE%'
          AND query LIKE '%deleted-%'`)).n > 0;
      }
      await f.db.run('UPDATE users SET phone = ? WHERE id = ?', `deleted-${leaving.user.id}`, leaving.user.id);
      await f.db.exec('COMMIT');
      const outcome = await send;
      if (outcome.error) throw outcome.error;
      assert.ok(parked, 'the send waited on the user row lock');
    } catch (error) { if (f.db.inTransaction) await f.db.exec('ROLLBACK'); throw error; }
  });
  assert.equal((await f.db.one('SELECT COUNT(*) n FROM support_messages WHERE sender_id = ?', leaving.user.id)).n, 0);
  assert.equal((await f.db.one('SELECT COUNT(*) n FROM support_threads WHERE user_id = ?', leaving.user.id)).n, 0);

  // Ticket #51 PG parity: staff dispute scopes, overflow ID, actor retention, operator races, SLA/overdue, disconnected reopen & cross-order isolation.
  await verifyTicket51Postgres({ f, grant, say, closeOn });

  console.log(`pg-support-inbox: scopes, racing first messages and replies, close vs message (${refused} refused, ${reopened} new), reply vs message, Ticket #51 parity ok`);
} finally {
  await f.close();
}

async function verifyTicket51Postgres({ f, grant, say, closeOn }) {
  const HOUR = 3_600_000;
  const supportOp = await f.account('admin'), dispatcher = await f.account('admin'), financeOp = await f.account('admin');
  await grant(supportOp, 'support');
  await grant(dispatcher, 'dispatcher');
  await grant(financeOp, 'finance');
  await f.db.run('UPDATE users SET name = ? WHERE id = ?', 'Platform Op', f.admin.user.id);
  await f.db.run('UPDATE users SET name = ? WHERE id = ?', 'Support Op', supportOp.user.id);

  const claimant = await f.account(), outsider = await f.account();
  const caseOrder = await f.book({}, claimant);
  const outsiderOrder = await f.book({}, outsider);
  const now = Date.now();
  await f.db.run("UPDATE orders SET driver_id = ?, status = 'completed', completed_at = ?, updated_at = ? WHERE id IN (?, ?)", f.d1.user.id, now, now, caseOrder.id, outsiderOrder.id);

  // Negative controls: dispatcher cannot read /admin/disputes; overflow thread ID returns 404 (not PG 22003); cross-order links & replays fail.
  await f.call('/admin/disputes', { token: dispatcher.token, expect: 403 });
  assert.ok(Array.isArray(await f.call('/admin/disputes', { token: financeOp.token })));
  await f.call('/admin/support/99999999999999999999', { token: supportOp.token, expect: 404 });
  const reqId = randomUUID();
  const opened = await f.call('/support/messages', { token: claimant.token, body: { body: 'Damaged parcel', orderId: caseOrder.id, requestId: reqId } });
  const caseThreadId = opened.thread.id;
  await f.call('/support/messages', { token: claimant.token, body: { body: 'Damaged parcel', orderId: outsiderOrder.id, requestId: reqId }, expect: 409 });
  await f.call('/support/messages', { token: outsider.token, body: { body: 'Cross order peek', orderId: caseOrder.id, requestId: randomUUID() }, expect: 404 });
  const outsiderThread = await f.call('/support/messages', { token: outsider.token, body: { body: 'Damaged parcel', orderId: outsiderOrder.id, requestId: reqId } });
  assert.notEqual(outsiderThread.thread.id, caseThreadId);
  assert.equal(outsiderThread.messages.length, 1);

  // SLA / overdue handling on PostgreSQL (both explicit waiting_since and legacy NULL).
  await f.db.run('UPDATE support_threads SET waiting_since = ? WHERE id = ?', now - 2 * HOUR, caseThreadId);
  await f.db.run('UPDATE support_threads SET waiting_since = NULL, updated_at = ? WHERE id = ?', now - 3 * HOUR, outsiderThread.thread.id);
  const inbox = await f.call('/admin/support', { token: supportOp.token });
  assert.equal(inbox.find(r => r.id === caseThreadId).overdue, true);
  assert.equal(inbox.find(r => r.id === caseThreadId).dueAt, now - HOUR);
  const legacyRow = inbox.find(r => r.id === outsiderThread.thread.id);
  assert.equal(legacyRow.overdue, true);
  assert.equal(legacyRow.dueAt, legacyRow.waitingSince + HOUR);

  // Racing operator reply vs stale close across two processes: reply is never silently closed over.
  const initialSeen = opened.messages.at(-1).id;
  const [raceReply, raceClose] = await Promise.all([
    f.call(`/admin/support/${caseThreadId}/reply`, { token: supportOp.token, body: { body: 'Reviewing case evidence', requestId: randomUUID() } }),
    closeOn(f.b.base, f.admin.token, caseThreadId, initialSeen),
  ]);
  assert.ok(raceClose === 200 || raceClose === 409);
  const afterReplyRace = await f.other(`/admin/support/${caseThreadId}`, { token: f.admin.token });
  assert.equal(afterReplyRace.status, 'open');
  assert.equal(afterReplyRace.closedBy, null);
  assert.equal(afterReplyRace.overdue, false);
  assert.equal(afterReplyRace.dueAt, null);
  const opReply = afterReplyRace.messages.find(m => m.fromStaff && m.body === 'Reviewing case evidence');
  assert.equal(opReply.senderId, supportOp.user.id);
  assert.equal(opReply.senderName, 'Support Op');
  assert.ok(raceReply.id === caseThreadId);

  // Racing tags across two processes with expectedTags: exactly one succeeds, one gets 409 tags_changed.
  const tagRace = await Promise.all([
    f.call(`/admin/support/${caseThreadId}/tags`, { token: supportOp.token, body: { tags: ['payment'], expectedTags: [] } }).then(() => 200, e => e.message),
    f.other(`/admin/support/${caseThreadId}/tags`, { token: f.admin.token, body: { tags: ['captain'], expectedTags: [] } }).then(() => 200, e => e.message),
  ]);
  assert.equal(tagRace.filter(x => x === 200).length, 1);
  assert.ok(tagRace.some(x => typeof x === 'string' && x.includes('tags_changed')));

  // Racing close across two processes preserves one winner's closedBy/closedByName/closedAt.
  const latestSeen = afterReplyRace.messages.at(-1).id;
  const [cA, cB] = await Promise.all([
    f.call(`/admin/support/${caseThreadId}/close`, { token: supportOp.token, body: { seen: latestSeen } }),
    f.other(`/admin/support/${caseThreadId}/close`, { token: f.admin.token, body: { seen: latestSeen } }),
  ]);
  assert.equal(cA.status, 'closed');
  assert.equal(cA.closedBy, cB.closedBy);
  assert.equal(cA.closedByName, cB.closedByName);
  assert.equal(cA.closedAt, cB.closedAt);

  // Disconnected claimant outcome visibility (no push) & staff reopen across processes.
  const closedClaimant = await f.call('/support/thread', { token: claimant.token });
  assert.equal(closedClaimant.thread.status, 'closed');
  assert.equal(closedClaimant.thread.orderId, caseOrder.id);
  assert.equal('closedBy' in closedClaimant.thread, false);
  assert.equal('senderName' in closedClaimant.messages.find(m => m.fromStaff), false);
  await f.other(`/admin/support/${caseThreadId}/reopen`, { token: f.admin.token, body: {} });
  const reopenedClaimant = await f.call('/support/thread', { token: claimant.token });
  assert.equal(reopenedClaimant.thread.status, 'open');
  assert.equal(reopenedClaimant.thread.closedAt, null);
  assert.equal(reopenedClaimant.messages.length, 2);

  // Racing dispute resolve across two processes retains exact actor & resolution, with deadline, overflow ID & negative controls.
  const DAY = 24 * HOUR;
  await f.call('/orders/99999999999999999999/dispute', { token: claimant.token, body: { reason: 'Overflow order id check' }, expect: 404 });
  await f.call('/orders/abc/dispute', { token: claimant.token, body: { reason: 'Non-numeric order id check' }, expect: 404 });
  await f.call('/admin/disputes/99999999999999999999/resolve', { token: supportOp.token, body: { resolution: 'Overflow dispute id' }, expect: 404 });
  await f.call('/admin/disputes/abc/resolve', { token: supportOp.token, body: { resolution: 'Non-numeric dispute id' }, expect: 404 });
  const expiredOrder = await f.book({}, claimant);
  await f.db.run("UPDATE orders SET driver_id = ?, status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", f.d1.user.id, now - 8 * DAY, now - 8 * DAY, expiredOrder.id);
  const expiredRes = await f.call(`/orders/${expiredOrder.id}/dispute`, { token: claimant.token, body: { reason: 'Too late after eight days' }, expect: 409 });
  assert.equal(expiredRes.error, 'cannot_dispute');
  await f.call(`/orders/${caseOrder.id}/dispute`, { token: outsider.token, body: { reason: 'Cross order dispute denied' }, expect: 404 });
  await f.call(`/orders/${caseOrder.id}/dispute`, { token: claimant.token, body: { reason: 'Seal broken on arrival' } });
  const conflictDispute = await f.call(`/orders/${caseOrder.id}/dispute`, { token: claimant.token, body: { reason: 'Different reason after open' }, expect: 409 });
  assert.equal(conflictDispute.error, 'dispute_exists');
  await f.db.run('UPDATE orders SET completed_at = ? WHERE id = ?', now - 8 * DAY, caseOrder.id);
  assert.equal((await f.call(`/orders/${caseOrder.id}/dispute`, { token: claimant.token, body: { reason: 'Seal broken on arrival' } })).dispute.reason, 'Seal broken on arrival');
  const d = (await f.call('/admin/disputes', { token: supportOp.token })).find(x => x.orderId === caseOrder.id);
  const winners = (await Promise.all([
    f.call(`/admin/disputes/${d.id}/resolve`, { token: supportOp.token, body: { resolution: 'Support Op confirmed damage' } }).then(() => supportOp.user.id, () => null),
    f.other(`/admin/disputes/${d.id}/resolve`, { token: f.admin.token, body: { resolution: 'Platform Op confirmed damage' } }).then(() => f.admin.user.id, () => null),
  ])).filter(id => id !== null);
  assert.equal(winners.length, 1);
  const resolved = (await f.call('/admin/disputes', { token: supportOp.token })).find(x => x.id === d.id);
  assert.equal(resolved.resolvedBy, winners[0]);
  assert.equal(resolved.resolvedByName, winners[0] === supportOp.user.id ? 'Support Op' : 'Platform Op');
  const auditEvent = await f.db.one("SELECT actor_id, detail FROM security_events WHERE order_id = ? AND action = 'DISPUTE_RESOLVED' ORDER BY id DESC LIMIT 1", caseOrder.id);
  assert.equal(auditEvent.actor_id, winners[0]);
  assert.equal(JSON.parse(auditEvent.detail).resolution, resolved.resolution);
  assert.equal((await f.call(`/orders/${caseOrder.id}`, { token: claimant.token })).dispute.resolution, resolved.resolution);
  assert.equal((await f.call(`/orders/${outsiderOrder.id}`, { token: outsider.token })).dispute, null);
  assert.equal((await f.db.one('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id = ?', claimant.user.id)).n, 0);
  // Once closed and claimant starts a newer thread, reopening the old disconnected thread is refused across processes.
  await f.call(`/admin/support/${caseThreadId}/close`, { token: supportOp.token, body: { seen: Number.MAX_SAFE_INTEGER } });
  const freshThread = await say(f.call, claimant, 'Thanks for checking');
  assert.notEqual(freshThread.thread.id, caseThreadId);
  await f.other(`/admin/support/${caseThreadId}/reopen`, { token: f.admin.token, body: {}, expect: 409 });
}
