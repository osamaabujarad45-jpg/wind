import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const reason = 'انقطع التيار عند المحل 12';
const decision = { reason: 'merchant_request', note: 'Confirmed directly with the shop' };

async function changeDuty(db, id, duty) {
  await db.atomic({ purpose: 'test' }, () => db.run('UPDATE users SET staff_role = ? WHERE id = ?', duty, id));
}

async function queue(call, token) {
  const { orders } = await call('/admin/shop/attention', { token });
  const { shopAttention } = await call('/admin/stats', { token });
  assert.equal(shopAttention, orders.length, 'the shortcut and queue agree for this duty');
  return orders;
}

async function checkDuty({ db, admin, call, err }, id) {
  if (db.backend !== 'postgres') return;
  try {
    const { token } = admin;
    for (const duty of ['finance', 'safety', 'driver_reviewer']) {
      await changeDuty(db, admin.user.id, duty);
      await err('/admin/shop/attention', { token }, 403, 'forbidden');
      assert.equal((await call('/admin/stats', { token })).shopAttention, 0, `${duty} sees no shortcut to the forbidden attention queue`);
      const { shop } = await call('/orders/' + id, { token });
      assert.equal('cancelRequestReason' in shop, false);
      assert.equal('cancelRequestedAt' in shop, false);
      await err('/admin/orders/' + id + '/shop/cancel', { token, body: decision }, 403, 'forbidden');
    }
    for (const duty of ['support', 'dispatcher']) {
      await changeDuty(db, admin.user.id, duty);
      const match = (await queue(call, token)).find(o => o.id === id);
      assert.equal(match?.shop.cancelRequestReason, reason);
      assert.ok(match?.shop.attention.includes('late'));
    }
  } finally {
    await changeDuty(db, admin.user.id, null);
  }
}

async function requestAt({ call, owner, place }, stage) {
  const { id } = await place();
  const post = (step, body) => call('/merchant/orders/' + id + '/' + step, { token: owner.token, body });
  await post('accept', { prepMinutes: 30 });
  if (stage !== 'accepted') await post('preparing', {});
  if (stage === 'ready') await post('ready', { packages: [{ sealed: true }] });
  return { id, post };
}

async function checkOtherWarning({ db, admin, call }, id) {
  await db.atomic({ purpose: 'test' }, () => db.run('UPDATE shop_orders SET accepted_at = ? WHERE order_id = ?',
    Date.now() - 86_400_000, id));
  const matches = (await queue(call, admin.token)).filter(o => o.id === id);
  assert.equal(matches.length, 1);
  assert.ok(matches[0].shop.attention.includes('late'));
  assert.equal(matches[0].shop.cancelRequestReason, reason);
}

async function checkNotice({ db, one }, id) {
  if (db.backend !== 'postgres') return;
  const notice = await one(`SELECT payload FROM domain_events WHERE order_id = ?
    AND type = 'notification.requested' AND payload->>'kind' = 'attention' ORDER BY sequence DESC LIMIT 1`, id);
  assert.equal(notice.payload.path, '/order/' + id);
  assert.ok(!JSON.stringify(notice.payload).includes(reason));
}

export async function checkCancellationRequests(context) {
  const { call, err, admin, customer, one } = context;
  const { token } = admin;
  for (const stage of ['accepted', 'preparing', 'ready']) {
    const { id, post } = await requestAt(context, stage);
    const path = '/admin/orders/' + id + '/shop/cancel';
    if (stage === 'accepted') await err(path, { token, body: decision }, 409, 'cancel_refused');
    const body = { reason, requestId: randomUUID() };
    const first = await post('cancel-request', body);
    await post('cancel-request', body);
    const again = await post('cancel-request', { reason: 'Different reason', requestId: randomUUID() });
    assert.equal(again.shop.state, stage);
    assert.equal(again.shop.cancelRequestReason, reason);
    const matches = (await queue(call, token)).filter(o => o.id === id);
    assert.equal(matches.length, 1, stage + ' cancellation must be discoverable without push');
    assert.equal(matches[0].shop.cancelRequestedAt, first.shop.cancelRequestedAt);
    assert.equal(matches[0].shop.cancelRequestReason, reason);
    const detail = viewer => call('/orders/' + id, { token: viewer.token });
    assert.equal((await detail(admin)).shop.cancelRequestReason, reason);
    assert.equal('cancelRequestReason' in (await detail(customer)).shop, false);
    if (first.status === 'searching') assert.equal('cancelRequestReason' in (await detail(context.captain)).shop, false);
    await checkNotice(context, id);
    if (stage === 'preparing') await checkOtherWarning(context, id);
    assert.equal(Number((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_CANCEL_REQUEST'", id)).n), 1);
    if (stage === 'preparing') await checkDuty(context, id);
    const resolved = await call(path, { token, body: decision });
    assert.equal(resolved.status, 'cancelled');
    assert.equal(resolved.shop.cancelReason, decision.reason);
    assert.equal('cancelRequestReason' in resolved.shop, false);
    assert.ok(!(await queue(call, token)).some(o => o.id === id));
    assert.equal(await one('SELECT 1 FROM shop_faults WHERE order_id = ?', id), undefined);
  }
}
