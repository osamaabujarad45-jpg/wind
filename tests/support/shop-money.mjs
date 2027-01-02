import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { backdatePayouts, payoutWeekMs, withSkewedClock } from './merchant-payout.mjs';
import { inProcess } from '../../src/serial-lock.ts';
import { acknowledgeShopMoney, pendingShopMoney, refundDraft, sendShopMoney } from '../../src/shop-money-command.ts';

export function deviceStore(bytes = new Map()) {
  return {
    exclusive: (work, key) => inProcess(key, work),
    async get(key, required) {
      assert.equal(required, true);
      return bytes.get(key) ?? null;
    },
    async set(key, value, required) {
      assert.equal(required, true);
      if (value === null) bytes.delete(key);
      else bytes.set(key, value);
    },
  };
}

function assertEntryPayload(draft, response, body) {
  if (draft.kind === 'payout') {
    assert.equal(response.payoutChannel, 'bank_transfer');
    assert.equal(response.reference, draft.detail);
    assert.equal(body.expectedTermsVersion, 2);
    return;
  }
  assert.equal(response.settlementMethod, 'cash');
}

function expectedReceiptEntry(draft, actorId) {
  const extra = draft.kind === 'payout' ? { payoutChannel: 'bank_transfer', reference: draft.detail } : { settlementMethod: 'cash' };
  return { actorId, amountAgorot: draft.amountAgorot, targetId: draft.targetId, detail: draft.detail, ...extra };
}

// The HTTP response is dropped only after the server has committed. Recreate the
// client with just the stored bytes, as on app restart, and use the real retry path.
async function lostReply({ admin, reviewer, customer, call, err }, draft) {
  const bytes = new Map(), writes = [], reads = [];
  const actorId = admin.user.id;
  const dropped = new Error('connection dropped after commit');
  const client = () => ({
    store: deviceStore(bytes), alive: () => true,
    async receipt(path) {
      reads.push(path);
      return call(path, { token: admin.token });
    },
    async send(path, body) {
      writes.push({ path, body });
      const answer = await call(path, { body, token: admin.token });
      if (writes.length === 1) throw dropped;
      return answer;
    },
  });
  const first = await sendShopMoney(client(), actorId, draft);
  assert.equal(first.state, 'pending');
  assert.equal(first.error, dropped, 'the server returned success before the test discarded the response');
  assert.deepEqual(await pendingShopMoney(deviceStore(bytes), reviewer.user.id, draft.kind), []);
  const restarted = client();
  const [saved] = await pendingShopMoney(restarted.store, actorId, draft.kind);
  const reqKey = draft.kind === 'refund' ? 'refundRequestId' : 'moneyRequestId';
  assert.equal(saved.requestId, writes[0].body[reqKey]);
  assert.equal(Object.hasOwn(writes[0].body, draft.kind === 'refund' ? 'moneyRequestId' : 'refundRequestId'), false);
  for (const fresh of [draft, { ...draft, amountAgorot: draft.amountAgorot + 1 }]) {
    assert.equal((await sendShopMoney(restarted, actorId, fresh)).state, 'pending');
  }
  assert.equal(writes.length, 1, 'no new form can post over the unresolved entry');
  const response = await sendShopMoney(restarted, actorId, saved);
  assert.equal(response.state, 'recorded');
  assert.equal(writes.length, 1, 'recovery sends only a read-only receipt request');
  const { path, body } = writes[0];
  assert.equal(Object.hasOwn(body, 'requestId'), false, 'both installed handlers reject writes without requestId');
  assert.ok(Number.isSafeInteger(body.acceptUntil));
  const lookup = path + '/' + body[reqKey];
  assert.deepEqual(reads, [lookup]);
  assert.equal(bytes.size, 1);
  await acknowledgeShopMoney(restarted.store, saved, restarted.alive);
  assert.equal(bytes.size, 0);
  await call(lookup, { expect: 401 });
  await err(lookup, { token: customer.token }, 403, 'forbidden');
  const invalid = draft.kind === 'payout' ? 'invalid_request_id' : 'invalid_input';
  const malformed = '-'.repeat(36);
  await err(path + '/' + malformed, { token: admin.token }, 400, invalid);
  await err(path, { token: admin.token, body: { ...body, [reqKey]: malformed } }, 400, invalid);
  const wrong = lookup.replace('/' + draft.targetId + '/', '/9999999/');
  assert.equal((await call(wrong, { token: admin.token })).entry, null);
  const upper = body[reqKey].toUpperCase();
  assert.deepEqual((await call(path + '/' + upper, { token: admin.token })).entry, expectedReceiptEntry(draft, actorId));
  assertEntryPayload(draft, response, body);
  const replay = await call(path, { token: admin.token, body: { ...body, [reqKey]: upper } });
  assert.equal(replay.requestId, upper);
  assert.equal(replay.kind, draft.kind);
  assert.equal(replay.entry.actorId, actorId);
  assert.equal(replay.refundAgorot, response.refundAgorot);
  await call(path, { token: admin.token, body: { ...body, acceptUntil: 1 } });
  const late = { ...body, [reqKey]: randomUUID() };
  for (const missing of ['expectedActorId', 'acceptUntil']) {
    await err(path, { token: admin.token, body: { ...late, [missing]: undefined } }, 400, 'invalid_input');
  }
  await err(path, { token: admin.token, body: { ...late, requestId: randomUUID() } }, 400, 'invalid_input');
  const empty = await call(path + '/' + late[reqKey], { token: admin.token });
  assert.equal(empty.entry, null);
  assert.equal(empty.requestId, late[reqKey]);
  assert.equal(empty.targetId, draft.targetId);
  assert.ok(Number.isSafeInteger(empty.checkedAt) && empty.checkedAt > 0);
  await err(path, { token: admin.token, body: { ...late, acceptUntil: empty.checkedAt } }, 409, 'command_expired');
  await err(path, { token: admin.token, body: { ...late, acceptUntil: '1' } }, 400, 'invalid_input');
  assert.equal((await call(path + '/' + late[reqKey], { token: admin.token })).entry, null);
  assert.equal(body.expectedActorId, actorId);
  await err(path, { token: admin.token, body: { ...body, amountAgorot: draft.amountAgorot + 1 } }, 409, 'idempotency_conflict');
  await err(path, { token: reviewer.token, body }, 403, 'forbidden');
  await err(path, { token: reviewer.token, body: { ...body, expectedActorId: reviewer.user.id } }, 409, 'idempotency_conflict');
  return { path, body, restarted };
}

async function installedPayout({ admin, call, err, one }, merchantId, realBefore = Date.now()) {
  const path = `/admin/merchants/${merchantId}/payout`;
  const requestId = 'A87b2354-9c24-4b33-9AAC-bfd445a1376c';
  const body = { requestId, amountAgorot: 100, reference: 'BANK-LEGACY' };
  const statement = await call(path, { token: admin.token, body });
  assert.ok(statement.payableAgorot >= body.amountAgorot, 'funds remain for an accidental second payout');
  // The installed server looks up this exact key on retry, without LOWER().
  const old = await one('SELECT * FROM shop_ledger WHERE business_ref = ?', `shop-payout-${requestId}`);
  assert.equal(old?.reference, body.reference, 'an installed server must recognize the committed payout');
  assert.ok(Number(old.created_at) >= realBefore - 60_000, 'payout created_at uses the database clock, not skewed JS Date.now()');
  const variant = { ...body, requestId: requestId.toLowerCase() };
  const replay = await call(path, { token: admin.token, body: variant });
  assert.equal(replay.payableAgorot, statement.payableAgorot);
  await err(path, { token: admin.token, body: { ...variant, amountAgorot: 101 } }, 409, 'idempotency_conflict');
  const receipt = await call(`${path}/${variant.requestId}`, { token: admin.token });
  assert.equal(receipt.entry.detail, body.reference);
  assert.equal(receipt.entry.reference, body.reference);
  assert.equal(receipt.entry.payoutChannel, 'bank_transfer');
}

async function payouts(ctx, merchantId) {
  const { admin, call, err, one, db } = ctx;
  await backdatePayouts(db, merchantId);
  const draft = { kind: 'payout', targetId: merchantId, shopName: 'Bakery', expectedTermsVersion: 2, amountAgorot: 100, detail: 'RECEIPT-A' };
  const { path, body, restarted } = await lostReply(ctx, draft);
  const count = async () => Number((await one(`SELECT COUNT(*) AS n FROM shop_ledger
    WHERE merchant_id = ? AND kind = 'payout' AND reference IN ('RECEIPT-A', 'RECEIPT B')`, merchantId)).n);
  assert.equal(await count(), 1);
  const otherDevice = { token: admin.token, body: { ...body, moneyRequestId: randomUUID() } };
  await err(path, otherDevice, 409, 'payout_already_recorded');
  await err(path, { token: admin.token, body: { ...body, moneyRequestId: randomUUID(), reference: 'RECEIPT\u200f-A' } }, 409, 'payout_already_recorded');
  await err(path, { token: admin.token, body: { ...body, moneyRequestId: randomUUID(), reference: 'receipt-a' } }, 409, 'payout_already_recorded');
  await err(path, { token: admin.token, body: { ...body, moneyRequestId: randomUUID(), reference: 'RECE\u200bIPT-A' } }, 409, 'payout_already_recorded');
  await err(path, { token: admin.token, body: { ...body, moneyRequestId: randomUUID(), reference: 'R\u200d\u200b' } }, 400, 'invalid_input');
  await err(path, { token: admin.token, body: { amountAgorot: 100, reference: 'RECEIPT-A', requestId: randomUUID() } }, 409, 'payout_already_recorded');
  await err(path, { token: admin.token, body: { ...body, moneyRequestId: randomUUID(), amountAgorot: 110 } }, 409, 'idempotency_conflict');
  await err(path, { token: admin.token, body: { ...body, reference: 'CHANGED' } }, 409, 'idempotency_conflict');
  await err(path, { token: admin.token, body: { ...body, moneyRequestId: body.moneyRequestId.toUpperCase(), reference: 'OTHER' } }, 409, 'idempotency_conflict');
  await err(path, { token: admin.token, body: { ...body, moneyRequestId: randomUUID(), reference: '\u200f\u2066\u2069' } }, 400, 'invalid_input');
  await err(`/admin/merchants/${merchantId}/payout`, { token: admin.token, body: { ...body, refundRequestId: randomUUID() } }, 400, 'invalid_input');
  const receipt = await call(`${path}/${body.moneyRequestId}`, { token: admin.token });
  assert.deepEqual(receipt.entry, { targetId: merchantId, actorId: admin.user.id, amountAgorot: 100, detail: 'RECEIPT-A', payoutChannel: 'bank_transfer', reference: 'RECEIPT-A' });
  assert.equal((await call(`${path}/${randomUUID()}`, { token: admin.token })).entry, null);
  assert.equal(await count(), 1);
  const early = { ...body, reference: 'TOO-EARLY', moneyRequestId: randomUUID() };
  await err(path, { token: admin.token, body: early }, 409, 'not_due');
  await withSkewedClock(payoutWeekMs * 2, () => err(path, {
    token: admin.token,
    body: { ...body, reference: 'SKEW-FORWARD', moneyRequestId: randomUUID() },
  }, 409, 'not_due'));
  await backdatePayouts(db, merchantId);
  await err(path, { token: admin.token, body: early }, 409, 'not_due');
  const spaced = await sendShopMoney(restarted, admin.user.id, { ...draft, detail: 'RECEIPT B' });
  assert.equal(spaced.state, 'recorded');
  assert.notEqual(spaced.command.requestId, body.moneyRequestId);
  await err(path, { token: admin.token, body: { amountAgorot: 100, reference: 'RECEIPT   B', requestId: randomUUID() } }, 409, 'payout_already_recorded');
  assert.equal(await count(), 2);
  const statement = await call(`/admin/merchants/${merchantId}/statement`, { token: admin.token });
  assert.deepEqual(statement.entries.filter(row => row.reference?.startsWith('RECEIPT')).map(row => row.amountAgorot), [-100, -100]);
}

// Preserve the actual route's status and error code through the command layer.
async function refusal(ctx, draft, status, code) {
  const { admin, call } = ctx;
  const store = deviceStore();
  const result = await sendShopMoney({
    store, alive: () => true,
    async send(path, body) {
      const reply = await call(path, { token: admin.token, body, expect: status });
      throw Object.assign(new Error(reply.error), { status });
    },
  }, admin.user.id, draft);
  assert.equal(result.state, 'refused');
  assert.equal(result.error.message, code);
  assert.deepEqual(await pendingShopMoney(store, admin.user.id, draft.kind), []);
  return result;
}

async function refunds(ctx, orderId) {
  const { admin, call, err, one } = ctx;
  const beforeFault = { token: admin.token, body: { amountAgorot: 1000, reason: 'Missing sealed goods', requestId: randomUUID() } };
  await err(`/admin/orders/${orderId}/shop/refund`, beforeFault, 409, 'fault_required');
  await call(`/admin/orders/${orderId}/shop/fault`, { token: admin.token, body: { result: 'merchant', note: 'Missing sealed goods' } });
  await err(`/admin/orders/${orderId}/shop/refund`, beforeFault, 409, 'fault_required');
  const creditBody = {
    refundRequestId: randomUUID(), acceptUntil: Date.now() + 30_000, expectedActorId: admin.user.id,
    expectedRefundAgorot: 0, amountAgorot: 1000, reason: 'Missing sealed goods', settlementMethod: 'account_credit',
  };
  await err(`/admin/orders/${orderId}/shop/refund`, { token: admin.token, body: creditBody }, 409, 'settlement_method_unavailable');
  await err(`/admin/orders/${orderId}/shop/refund`, { token: admin.token, body: creditBody }, 409, 'settlement_method_unavailable');
  await err(`/admin/orders/${orderId}/shop/refund`, { token: admin.token, body: { ...creditBody, settlementMethod: 'cash' } }, 409, 'idempotency_conflict');
  await err(`/admin/orders/${orderId}/shop/refund`, { token: admin.token, body: { ...creditBody, refundRequestId: randomUUID(), settlementMethod: undefined } }, 400, 'invalid_input');
  await err(`/admin/orders/${orderId}/shop/refund`, { token: admin.token, body: { ...creditBody, refundRequestId: randomUUID(), settlementMethod: 'wire' } }, 400, 'invalid_input');
  await err(`/admin/orders/${orderId}/shop/refund`, { token: admin.token, body: { ...creditBody, moneyRequestId: randomUUID() } }, 400, 'invalid_input');
  await err(`/admin/orders/${orderId}/shop/refund`, { token: admin.token, body: { ...creditBody, requestId: randomUUID() } }, 400, 'invalid_input');
  assert.equal(await one("SELECT 1 FROM shop_ledger WHERE order_id = ? AND kind = 'refund'", orderId), undefined);

  const draft = refundDraft(orderId, { amountAgorot: 1000, detail: 'Missing sealed goods', refundedAgorot: 0, settlementMethod: 'cash' });
  const { path, body } = await lostReply(ctx, draft);
  const refundReceipt = await call(`${path}/${body.refundRequestId}`, { token: admin.token });
  const decision = await one("SELECT detail FROM security_events WHERE order_id = ? AND action = 'SHOP_REFUND'", orderId);
  assert.equal(JSON.parse(decision.detail).source, 'office');
  assert.equal(JSON.parse(decision.detail).settlementMethod, 'cash');
  assert.equal(await one("SELECT 1 FROM shop_ledger WHERE order_id = ? AND kind = 'refund_relief'", orderId), undefined);
  assert.deepEqual(refundReceipt.entry, { targetId: orderId, actorId: admin.user.id, amountAgorot: 1000, detail: 'Missing sealed goods', settlementMethod: 'cash' });
  assert.equal((await call(`${path}/${randomUUID()}`, { token: admin.token })).entry, null);
  await err(path, { token: admin.token, body: { ...body, reason: 'A different reason' } }, 409, 'idempotency_conflict');
  await err(path, { token: admin.token, body: { ...body, settlementMethod: 'account_credit' } }, 409, 'idempotency_conflict');
  await err(path, { token: admin.token, body: { ...body, refundRequestId: randomUUID() } }, 409, 'order_changed');
  const oldBody = { amountAgorot: 1000, reason: draft.detail, requestId: randomUUID() };
  await err(path, { token: admin.token, body: oldBody }, 409, 'refund_already_recorded');
  await err(path, { token: admin.token, body: { ...oldBody, expectedRefundAgorot: 1000, additionalRefund: true } }, 409, 'idempotency_conflict');
  await err(path, { token: admin.token, body: { ...oldBody, requestId: randomUUID(), reason: 'MISSING  sealed\u200f goods' } }, 409, 'refund_already_recorded');
  await err(path, { token: admin.token, body: { ...oldBody, requestId: randomUUID(), reason: 'Missing sea\u200bled goods' } }, 409, 'refund_already_recorded');
  await err(path, { token: admin.token, body: { ...oldBody, requestId: randomUUID(), reason: '\u200f\u2066\u2069\u200b\u200d' } }, 400, 'invalid_input');
  await err(path, { token: admin.token, body: { ...oldBody, requestId: randomUUID(), expectedRefundAgorot: 0 } }, 409, 'order_changed');
  await err(path, { token: admin.token, body: { ...oldBody, requestId: randomUUID(), additionalRefund: true } }, 409, 'order_changed');
  const repeated = { ...draft, refundedAgorot: 1000 };
  const warning = await refusal(ctx, repeated, 409, 'refund_already_recorded');
  await refusal(ctx, { ...repeated, amountAgorot: 10_000_000 }, 400, 'invalid_amount');
  const rows = await one(`SELECT COUNT(*) AS n,
    SUM(CASE WHEN kind = 'refund' THEN amount_agorot ELSE 0 END) AS debit,
    SUM(CASE WHEN book = 'merchant' AND kind = 'commission' THEN amount_agorot ELSE 0 END) AS credit,
    SUM(CASE WHEN book = 'wind' THEN amount_agorot ELSE 0 END) AS reversal
    FROM shop_ledger WHERE order_id = ? AND business_ref LIKE 'shop-refund-%'`, orderId);
  assert.deepEqual([rows.n, rows.debit, rows.credit, rows.reversal].map(Number), [3, -1000, 100, -100]);
  assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_REFUND'", orderId)).n), 1);
  assert.ok(Number((await one('SELECT goods_agorot FROM shop_orders WHERE order_id = ?', orderId)).goods_agorot) > 3000);
  const confirmed = refundDraft(orderId, { amountAgorot: draft.amountAgorot, detail: draft.detail, refundedAgorot: 1000, settlementMethod: 'cash' }, warning);
  assert.equal(confirmed.additional, true);
  await lostReply(ctx, confirmed);
  return { path, body };
}

async function race(ctx, path, body, conflict) {
  const reqKey = body.refundRequestId ? 'refundRequestId' : 'moneyRequestId';
  const post = async actor => {
    const response = await ctx.fetch(ctx.base + path, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${actor.token}` },
      body: JSON.stringify({ ...body, [reqKey]: randomUUID(), acceptUntil: Date.now() + 30_000, expectedActorId: actor.user.id }) });
    const reply = await response.json();
    if (response.status === 409) assert.equal(reply.error, conflict, 'the duplicate guard, even with sufficient balance');
    return response.status;
  };
  const statuses = await Promise.all([post(ctx.admin), post(ctx.reviewer)]);
  assert.deepEqual(statuses.sort(), [200, 409], 'only one admin can post the same money while funds remain');
}

function matchesLogoutLock(sql, args, { target, userId, onStaffLock }) {
  if (onStaffLock) return sql.includes('FROM users WHERE id=?') && sql.includes('FOR SHARE') && Number(args[0]) === userId;
  return sql.includes('FROM ' + target + ' WHERE id = ?') && /FOR (SHARE|UPDATE)/.test(sql);
}

// Pause at the actual target (or staff authority) read. A second HTTP
// request revokes the session before the waiting handler can use the row.
async function afterLogout({ db, call, phone, fetch, base }, [path, body, target], receipt, onStaffLock = false) {
  const { token, user } = await call('/auth/login', { body: { phone, password: 'secret1' } });
  const read = db.one;
  let revoked = false;
  db.one = async function (sql, ...args) {
    const row = await read.call(this, sql, ...args);
    if (!revoked && matchesLogoutLock(sql, args, { target, userId: user.id, onStaffLock })) {
      revoked = true;
      await call('/auth/logout', { token, body: {} });
    }
    return row;
  };
  try {
    const response = await fetch(base + path + (receipt ? '/' + body.requestId : ''), {
      method: receipt ? 'GET' : 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: receipt ? undefined : JSON.stringify(body),
    });
    assert.ok(revoked, 'the lock read ran and logout completed');
    return { status: response.status, actorId: user.id };
  } finally { db.one = read; }
}

export async function checkMoneyLogout(ctx, merchantId, orderId) {
  const results = [];
  const ledger = () => ctx.one("SELECT COUNT(*) n, SUM(amount_agorot) total FROM shop_ledger WHERE kind IN ('refund','payout')");
  const before = await ledger();
  const commands = [
    ['/admin/merchants/' + merchantId + '/payout', { requestId: randomUUID(), amountAgorot: 1, reference: 'Logged out' }, 'merchants'],
    ['/admin/orders/' + orderId + '/shop/refund', { requestId: randomUUID(), amountAgorot: 1, reason: 'Logged out' }, 'orders'],
  ];
  for (const args of commands) {
    for (const receipt of [false, true]) results.push((await afterLogout(ctx, args, receipt)).status);
  }
  assert.deepEqual(results, [401, 401, 401, 401], 'revoked sessions cannot post or read receipts after the target wait');
  // A non-finance admin whose session is revoked before confirmSession must get 401 with zero persisted refusal rows.
  const { user } = await ctx.call('/auth/login', { body: { phone: ctx.phone, password: 'secret1' } });
  const deniedCommands = [
    ['/admin/merchants/' + merchantId + '/payout', { requestId: randomUUID(), amountAgorot: 1, reference: 'Forbidden logout' }, 'merchants'],
    ['/admin/orders/' + orderId + '/shop/refund', { requestId: randomUUID(), amountAgorot: 1, reason: 'Forbidden logout' }, 'orders'],
  ];
  await ctx.db.atomic({ purpose: 'test' }, () => ctx.db.run("UPDATE users SET staff_role='support' WHERE id=?", user.id));
  try {
    const deniedStatuses = [];
    for (const args of deniedCommands) {
      deniedStatuses.push((await afterLogout(ctx, args, false, true)).status);
      const leaked = await ctx.one('SELECT COUNT(*) n FROM shop_money_refusals WHERE actor_id = ? AND request_id = ?',
        user.id, args[1].requestId.toLowerCase());
      assert.equal(Number(leaked.n), 0, '401 logout race must not commit a forbidden refusal row');
    }
    assert.deepEqual(deniedStatuses, [401, 401], 'revoked non-finance session returns 401 before persisting refusal');
  } finally {
    await ctx.db.atomic({ purpose: 'test' }, () => ctx.db.run('UPDATE users SET staff_role=NULL WHERE id=?', user.id));
  }
  assert.deepEqual(await ledger(), before);
}

export async function checkShopMoney(ctx, merchantId, orderId) {
  await payouts(ctx, merchantId);
  await backdatePayouts(ctx.db, merchantId);
  const realBefore = Date.now();
  await withSkewedClock(-payoutWeekMs * 2, () => installedPayout(ctx, merchantId, realBefore));
  const { path, body } = await refunds(ctx, orderId);
  await race(ctx, path, { ...body, expectedRefundAgorot: 2000, reason: 'Another damaged item' }, 'order_changed');
  // Pre-#07 guarded client sending moneyRequestId without settlementMethod still posts 'cash'.
  const pre07Id = randomUUID();
  const pre07 = await ctx.call(path, { token: ctx.admin.token, body: {
    moneyRequestId: pre07Id, acceptUntil: Date.now() + 30_000, expectedActorId: ctx.admin.user.id,
    expectedRefundAgorot: 3000, amountAgorot: 100, reason: 'Pre-07 guarded cash refund',
  } });
  assert.equal(pre07.entry.settlementMethod, 'cash');
  assert.equal((await ctx.one('SELECT settlement_method FROM shop_ledger WHERE business_ref = ?', `shop-refund-${orderId}-${pre07Id}`)).settlement_method, 'cash');
  await backdatePayouts(ctx.db, merchantId);
  await race(ctx, `/admin/merchants/${merchantId}/payout`, { reference: 'RECEIPT-RACE', amountAgorot: 100 }, 'payout_already_recorded');
  const payoutsPosted = await ctx.one("SELECT COUNT(*) n FROM shop_ledger WHERE merchant_id = ? AND kind = 'payout' AND reference = 'RECEIPT-RACE'", merchantId);
  assert.equal(Number(payoutsPosted.n), 1);
  const total = await ctx.one("SELECT SUM(amount_agorot) n FROM shop_ledger WHERE order_id = ? AND kind = 'refund'", orderId);
  assert.equal(Number(total.n), -3100);
  await refusal(ctx, { kind: 'payout', targetId: merchantId, shopName: 'Bakery', amountAgorot: 10_000_000,
    detail: 'ABOVE-BALANCE' }, 409, 'insufficient_balance');
}
