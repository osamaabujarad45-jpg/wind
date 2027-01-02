// Staff-role survival through real HTTP requests on two independent PostgreSQL API processes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { copy } from '../src/copy.ts';
import { fixture } from './eligibility-support.mjs';
import { verifyAdminEditConflicts } from './support/admin-edit-conflicts.mjs';

const f = await fixture('staffroles', { WIND_ENABLED_SERVICES: 'parcel,ride,freight,shop', WIND_SHOP_TOWN: '' });
const grant = async (base, actor, target, staffRole) => {
  const response = await fetch(`${base}/admin/staff/${target.user.id}/role`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${actor.token}` },
    body: JSON.stringify({ staffRole, purpose: 'Synthetic role survival test' }),
  });
  return { status: response.status, data: await response.json() };
};
const role = async account => (await f.db.one('SELECT staff_role FROM users WHERE id=?', account.user.id)).staff_role;
const platformAdmins = () => f.db.all("SELECT id FROM users WHERE role='admin' AND COALESCE(staff_role,'platform_admin')='platform_admin' ORDER BY id");
// Waits until another session's statement is held up by a row this transaction locked, and returns that statement.
const heldUp = async what => {
  for (let i = 0; i < 200; i++) {
    await f.db.one('SELECT pg_stat_clear_snapshot()');
    const waiting = await f.db.one('SELECT query FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid)) LIMIT 1');
    if (waiting) return waiting.query;
    await sleep(25);
  }
  assert.fail(`${what} never reached the held row`);
};
try {
  assert.notEqual(f.a.child.pid, f.b.child.pid, 'mutual demotions use different API processes');
  for (const language of ['ar', 'en']) assert.ok(copy[language].err_last_platform_admin?.length > 0);
  assert.equal(await role(f.admin), null, 'legacy NULL staff role is effective platform_admin');
  for (const staffRole of ['support', 'dispatcher']) {
    const refused = await grant(f.a.base, f.admin, f.admin, staffRole);
    assert.equal(refused.status, 409, JSON.stringify(refused));
    assert.equal(refused.data.error, 'last_platform_admin');
    assert.equal(await role(f.admin), null, 'last admin keeps their role');
  }
  assert.equal((await f.db.one("SELECT COUNT(*) n FROM staff_actions WHERE action='grant_role'")).n, 0, 'refused demotions write no success audit');
  assert.equal((await grant(f.a.base, f.admin, f.admin, 'platform_admin')).status, 200);
  const explicit = await grant(f.a.base, f.admin, f.admin, 'finance');
  assert.equal(explicit.status, 409, JSON.stringify(explicit));
  assert.equal(explicit.data.error, 'last_platform_admin');
  assert.equal(await role(f.admin), 'platform_admin', 'explicit last platform admin also keeps their role');

  const second = await f.account('admin');
  await f.db.run("UPDATE users SET status='blocked' WHERE id=?", second.user.id);
  const lastActive = await grant(f.a.base, f.admin, f.admin, 'support');
  assert.deepEqual([lastActive.status, lastActive.data.error], [409, 'last_platform_admin']);
  assert.equal(await role(f.admin), 'platform_admin');
  await f.call('/admin/stats', { token: second.token, expect: 401 });
  await f.call('/admin/stats', { token: f.customer.token, expect: 403 });
  await f.db.run("UPDATE users SET status='active' WHERE id=?", second.user.id);
  const demoted = await grant(f.a.base, f.admin, f.admin, 'support');
  assert.equal(demoted.status, 200, JSON.stringify(demoted));
  assert.equal(await role(f.admin), 'support');
  assert.deepEqual((await platformAdmins()).map(r => r.id), [second.user.id]);
  assert.equal((await grant(f.a.base, f.admin, second, 'support')).status, 403, 'demoted admin cannot grant roles');
  assert.equal((await grant(f.b.base, f.customer, second, 'support')).status, 403, 'customers cannot grant roles');
  const last = await grant(f.b.base, second, second, 'support');
  assert.equal(last.status, 409, JSON.stringify(last));
  assert.equal(last.data.error, 'last_platform_admin');

  // Restore the pair through HTTP before each race; alternate request/process order.
  for (let round = 0; round < 12; round++) {
    const survivor = (await role(f.admin)) === 'support' ? second : f.admin;
    assert.equal((await grant(f.a.base, survivor, f.admin, null)).status, 200);
    assert.equal((await grant(f.b.base, survivor, second, 'platform_admin')).status, 200);
    const before = (await f.db.one("SELECT COUNT(*) n FROM staff_actions WHERE action='grant_role'")).n;
    const requests = round % 2 ? [[f.b.base, second, f.admin], [f.a.base, f.admin, second]]
      : [[f.a.base, f.admin, second], [f.b.base, second, f.admin]];
    const results = await Promise.all(requests.map(([base, actor, target]) => grant(base, actor, target, 'support')));
    assert.equal(results.filter(r => r.status === 200).length, 1, `one mutual demotion succeeds: ${JSON.stringify(results)}`);
    const refused = results.find(r => r.status !== 200);
    assert.ok((refused.status === 409 && refused.data.error === 'last_platform_admin')
      || (refused.status === 403 && refused.data.error === 'forbidden'), JSON.stringify(results));
    assert.equal((await platformAdmins()).length, 1, 'concurrent mutual demotions retain one effective platform admin');
    assert.equal((await f.db.one("SELECT COUNT(*) n FROM staff_actions WHERE action='grant_role'")).n, before + 1, 'only the successful demotion is audited');
  }
  // Support replies to a conversation an administrator owns while a grant locks that administrator and then the replying staff
  // row: neither waits on the other's lock in a circle (a grant takes NO KEY UPDATE, the owner is pinned with KEY SHARE).
  const owner = (await role(f.admin)) === 'support' ? second : f.admin, helper = owner === second ? f.admin : second;
  const thread = await f.db.one(`INSERT INTO support_threads(user_id,status,last_from,created_at,updated_at)
    VALUES(?,'open','user',1,1) RETURNING id`, owner.user.id);
  const post = async (base, path, account, body) => {
    const response = await fetch(`${base}${path}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${account.token}` }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  for (let round = 0; round < 12; round++) {
    const outcomes = await Promise.all([
      post(f.a.base, `/admin/support/${thread.id}/reply`, helper, { body: `Synthetic ${round}`, requestId: randomUUID() }),
      grant(f.b.base, owner, helper, 'support')]);
    assert.deepEqual(outcomes.map(r => r.status), [200, 200], JSON.stringify(outcomes));
  }
  // Forced overlap of the same pair: the grant holds the owner and waits for the helper's row, and the reply then shares the
  // helper's row and pins the owner. A grant that took the owner FOR UPDATE would stop the reply here and close the circle.
  let granting;
  await f.db.transaction(async () => {
    await f.db.one('SELECT id FROM users WHERE id=? FOR SHARE', helper.user.id);
    granting = grant(f.b.base, owner, helper, 'support');
    assert.match(await heldUp('the grant'), /SELECT id,role,staff_role,status FROM users/);
    const replied = await Promise.race([
      post(f.a.base, `/admin/support/${thread.id}/reply`, helper, { body: 'Synthetic overlap', requestId: randomUUID() }),
      sleep(5_000).then(() => ({ status: 'the reply waits for the grant' }))]);
    assert.equal(replied.status, 200, JSON.stringify(replied));
  }, { commandId: 'synthetic-grant-reply-overlap' });
  const granted = await granting;
  assert.equal(granted.status, 200, JSON.stringify(granted));
  // An administrator's order write waits for its own staff row before it holds the order, with and without a command envelope.
  const customer = await f.account();
  const order = await f.call('/orders', { token: customer.token, body: { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small',
    shared: false, contact: '0599700191', detail: 'Synthetic box', pickupNote: 'Synthetic pickup', dropoffNote: 'Synthetic dropoff' } });
  const { version } = await f.db.one('SELECT version FROM orders WHERE id=?', order.id);
  for (const envelope of [{}, { commandId: randomUUID(), expectedVersion: Number(version) }]) {
    let pending;
    await f.db.transaction(async () => {
      await f.db.one('SELECT id FROM users WHERE id=? FOR NO KEY UPDATE', owner.user.id);
      pending = post(f.a.base, `/admin/orders/${order.id}/resolve`, owner, { action: 'reattempt', reason: 'Synthetic reason', ...envelope });
      assert.match(await heldUp('the resolve'), /FROM users WHERE id=.* FOR SHARE/);
      assert.ok(await f.db.one('SELECT id FROM orders WHERE id=? FOR UPDATE NOWAIT', order.id), 'the waiting resolve holds no order lock');
    }, { commandId: `synthetic-staff-first-${envelope.commandId ?? 'plain'}` });
    const refused = await pending;
    assert.deepEqual([refused.status, refused.data.error], [409, 'cannot_resolve'], JSON.stringify(refused));
  }
  // An administrator demoted or blocked after a write passed its first check: the write reads the row again, locked, and refuses.
  const roadsBefore = (await f.db.one('SELECT COUNT(*) n FROM checkpoints')).n;
  for (const change of ["staff_role='support'", "status='blocked'"]) {
    let pending;
    await f.db.transaction(async () => {
      await f.db.one('SELECT id FROM users WHERE id=? FOR UPDATE', owner.user.id);
      pending = post(f.a.base, '/admin/roads', owner, { name: 'Synthetic road', cities: ['nablus'] });
      await heldUp('the road');
      await f.db.run(`UPDATE users SET ${change} WHERE id=?`, owner.user.id);
    }, { commandId: `synthetic-demotion-${change}` });
    const refused = await pending;
    assert.deepEqual([refused.status, refused.data.error], [403, 'forbidden'], JSON.stringify(refused));
    await f.db.run("UPDATE users SET staff_role=NULL,status='active' WHERE id=?", owner.user.id);
  }
  assert.equal((await f.db.one('SELECT COUNT(*) n FROM checkpoints')).n, roadsBefore, 'a refused write creates nothing');
  assert.equal((await post(f.a.base, '/admin/roads', owner, { name: 'Synthetic road', cities: ['nablus'] })).status, 200);

  const rival = await f.account('admin');
  const driverId = f.d1.user.id;
  await f.db.run("UPDATE users SET status='pending',approved_at=NULL WHERE id=?", driverId);
  const { id: subscriptionId } = await f.db.one(`INSERT INTO subscriptions(user_id,plan,status,price,created_at)
    VALUES(?,'plus','pending',29,?) RETURNING id`, customer.user.id, Date.now());
  const token = owner.token;
  const { settings } = await f.call('/me?payroll=1', { token });
  const town = (await f.call('/admin/shop/towns', { token })).towns.find(item => item.city === 'ramallah');
  const queue = '/admin/users?role=driver&review=captains';
  assert.equal((await f.call(queue, { token })).find(item => item.id === driverId).status, 'pending');
  const routes = [
    ['/admin/settings', { parcelPrice: 25, expected: { parcelPrice: settings.parcelPrice } }],
    ['/admin/shop/towns', { city: town.city, enabled: !town.enabled, expectedEnabled: town.enabled, expectedUpdatedAt: town.updatedAt }],
    [`/admin/subscriptions/${subscriptionId}`, { action: 'reject' }],
    [`/admin/users/${driverId}/approve`, { expectedStatus: 'pending' }],
  ];
  for (const [path, body] of routes) {
    let pending;
    await f.db.transaction(async () => {
      await f.db.one('SELECT id FROM users WHERE id=? FOR NO KEY UPDATE', owner.user.id);
      pending = post(f.a.base, path, owner, body);
      assert.match(await heldUp(path), /FROM users WHERE id=.* FOR SHARE/);
      await f.db.run('UPDATE users SET staff_role=? WHERE id=?', path === '/admin/settings' ? 'finance' : 'dispatcher', owner.user.id);
    }, { commandId: `synthetic-revoke-${path}` });
    const answer = await pending;
    assert.deepEqual([answer.status, answer.data.error], [403, 'forbidden'], path);
    await f.db.run('UPDATE users SET staff_role=NULL WHERE id=?', owner.user.id);
  }

  // The same bearer token reads only queues allowed by its current role.
  const { merchant } = await f.call('/admin/merchants', { token, body: {
    ownerPhone: f.customer.user.phone, phone: f.customer.user.phone, name: 'Synthetic Role Matrix Shop', kind: 'bakery', city: 'tulkarm',
    point: { latitude: 32.312, longitude: 35.029 }, licenceNo: 'Synthetic Licence', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 86_400_000,
  } });
  const rejectedOwner = await f.account();
  const { merchant: rejectedMerchant } = await f.call('/admin/merchants', { token, body: {
    ownerPhone: rejectedOwner.user.phone, phone: rejectedOwner.user.phone, name: 'Synthetic Rejected Onboarding', kind: 'bakery', city: 'tulkarm',
    point: { latitude: 32.312, longitude: 35.029 }, licenceNo: 'Synthetic Rejected Licence', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 86_400_000,
  } });
  await f.call(`/admin/merchants/${rejectedMerchant.id}/reject`, { token, body: { reason: 'Incomplete documents', expectedUpdatedAt: rejectedMerchant.updatedAt } });
  const statement = `/admin/merchants/${merchant.id}/statement`;
  await f.other(statement, { token });
  const attention = '/admin/shop/attention', driverDocs = `/admin/driver-docs/${driverId}`;
  const shopReview = `/admin/users/${customer.user.id}/shop-review`;
  const staleId = randomUUID(), now = Date.now();
  await f.db.run(`INSERT INTO phone_challenges(id,purpose,user_id,actor_id,actor_role,canonical_group,target_e164,display_phone,country_context,device_hash,scope_hash,code_digest,secret_version,created_at,expires_at,resend_at,delivery_state,provider_transaction_id,send_lease_until)
    VALUES(?::uuid,'verify',?,?,'customer','+970599700191','+970599700191','0599700191','PS','synthetic-device','synthetic-scope','synthetic-digest','v1',?,?,?,'prepared',?::uuid,?)`,
    staleId, customer.user.id, customer.user.id, now - 60_000, now + 300_000, now - 15_000, staleId, now - 10_000);
  const phoneAuditBefore = (await f.db.one('SELECT COUNT(*) n FROM phone_audit')).n;
  const phoneEventsBefore = (await f.db.one("SELECT COUNT(*) n FROM domain_events WHERE type='phone.identity'")).n;
  const readRaces = [
    [statement, "status='blocked'"],
    ['/admin/staff-actions', "staff_role='support'"],
    ['/admin/staff-actions', "status='blocked'"],
    [shopReview, "staff_role='dispatcher'"],
    [shopReview, "status='blocked'"],
    [driverDocs, "staff_role='dispatcher'"],
    ['/support/cases', "status='blocked'"],
    ['/admin/phone/review', "role='customer'"],
    ['/admin/phone/review', "status='blocked'"],
  ];
  for (const [path, change] of readRaces) {
    let pendingRead;
    await f.db.transaction(async () => {
      await f.db.one('SELECT id FROM users WHERE id=? FOR NO KEY UPDATE', owner.user.id);
      pendingRead = f.other(path, { token, expect: 403 });
      assert.match(await heldUp(path), /FROM users WHERE id=.* FOR SHARE/);
      await f.db.run(`UPDATE users SET ${change} WHERE id=?`, owner.user.id);
    }, { commandId: `synthetic-read-race-${path}-${change}` });
    assert.deepEqual(await pendingRead, { error: 'forbidden' }, `${path} (${change})`);
    await f.db.run("UPDATE users SET role='admin',staff_role=NULL,status='active' WHERE id=?", owner.user.id);
  }
  const staleAfterRevoke = await f.db.one('SELECT delivery_state,completed_at,send_lease_until FROM phone_challenges WHERE id=?::uuid', staleId);
  assert.equal(staleAfterRevoke.delivery_state, 'prepared', 'revoked /admin/phone/review must not reconcile stale challenge');
  assert.equal(staleAfterRevoke.completed_at, null, 'revoked /admin/phone/review must not set completed_at');
  assert.notEqual(staleAfterRevoke.send_lease_until, null, 'revoked /admin/phone/review must retain send_lease_until');
  assert.equal((await f.db.one('SELECT COUNT(*) n FROM phone_audit')).n, phoneAuditBefore, 'revoked /admin/phone/review writes no phone_audit rows');
  assert.equal((await f.db.one("SELECT COUNT(*) n FROM domain_events WHERE type='phone.identity'")).n, phoneEventsBefore, 'revoked /admin/phone/review appends no phone.identity domain events');
  await f.other('/admin/phone/review', { token });
  const staleAfterRestore = await f.db.one('SELECT delivery_state,completed_at,send_lease_until FROM phone_challenges WHERE id=?::uuid', staleId);
  assert.equal(staleAfterRestore.delivery_state, 'unknown', 'restored admin /admin/phone/review reconciles stale challenge');
  assert.notEqual(staleAfterRestore.completed_at, null, 'restored admin /admin/phone/review sets completed_at');
  assert.equal(staleAfterRestore.send_lease_until, null, 'restored admin /admin/phone/review clears send_lease_until');
  assert.equal((await f.db.one('SELECT COUNT(*) n FROM phone_audit')).n, phoneAuditBefore + 1, 'restored admin /admin/phone/review writes one phone_audit row');
  assert.equal((await f.db.one("SELECT COUNT(*) n FROM domain_events WHERE type='phone.identity'")).n, phoneEventsBefore + 1, 'restored admin /admin/phone/review appends one phone.identity domain event');
  const ownCase = await f.call('/support/cases', { token: f.d1.token, body: { category: 'account', severity: 'normal' } });
  await f.call('/support/cases', { token: customer.token, body: { category: 'account', severity: 'normal' } });
  assert.deepEqual((await f.other('/support/cases', { token: f.d1.token })).map(c => c.id), [ownCase.id], 'pending driver reads own support case');
  let pendingBlockedCase;
  await f.db.transaction(async () => {
    await f.db.one('SELECT id FROM users WHERE id=? FOR NO KEY UPDATE', driverId);
    pendingBlockedCase = f.other('/support/cases', { token: f.d1.token, expect: 403 });
    assert.match(await heldUp('/support/cases (blocked driver)'), /FROM users WHERE id=.* FOR SHARE/);
    await f.db.run("UPDATE users SET status='blocked' WHERE id=?", driverId);
  }, { commandId: 'synthetic-pending-driver-blocked-case-race' });
  assert.deepEqual(await pendingBlockedCase, { error: 'forbidden' }, 'blocked account loses own support cases read');
  await f.db.run("UPDATE users SET status='pending' WHERE id=?", driverId);
  assert.notEqual((await f.call('/admin/stats', { token })).openSupport, null);
  const shopAttentionOrder = await f.db.one(`INSERT INTO orders(customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,status,created_at,updated_at)
    VALUES(?,'shop',0,'tulkarm','tulkarm','Synthetic shop pickup','Synthetic shop dropoff','0599700191','Synthetic shop alert','shop',0,15,'searching',?,?) RETURNING id`,
    customer.user.id, now, now);
  await f.db.run(`INSERT INTO shop_orders(order_id,merchant_id,merchant_state,accept_deadline,accepted_at,prep_minutes,no_captain_alerted_at,goods_estimate_agorot,goods_cap_agorot,delivery_fee_agorot,service_fee_agorot,agree_limit,pickup_code)
    VALUES(?,?,'preparing',?,?,30,?,1000,1200,1500,0,0.2,'1234')`,
    shopAttentionOrder.id, merchant.id, now + 600_000, now - 60_000, now - 60_000);
  assert.equal((await f.call('/admin/stats', { token })).shopAttention, 1, 'platform_admin sees seeded non-cancellation shop warning');
  assert.deepEqual((await f.call(attention, { token })).orders.map(item => [item.id, item.shop.attention]), [[shopAttentionOrder.id, ['no_captain']]]);
  const protectedReads = [queue, '/admin/subscriptions', '/admin/merchants?status=pending', '/admin/shop/towns',
    '/admin/place-suggestions?status=pending', driverDocs, '/admin/eligibility', '/me?payroll=1', statement, attention,
    '/admin/staff-actions', shopReview];
  const allowedPaths = {
    support: ['/admin/place-suggestions?status=pending', attention, shopReview],
    dispatcher: [attention],
    safety: [],
    driver_reviewer: [queue, '/admin/eligibility'],
    finance: ['/admin/subscriptions', statement],
  };
  for (const [staffRole, allowed] of Object.entries(allowedPaths)) {
    await f.db.run('UPDATE users SET staff_role=? WHERE id=?', staffRole, owner.user.id);
    const stats = await f.other('/admin/stats', { token });
    assert.equal(stats.openSupport !== null, staffRole === 'support', staffRole);
    assert.equal(stats.shopAttention, allowed.includes(attention) ? 1 : 0, `${staffRole} shopAttention`);
    if (staffRole === 'finance') {
      const visible = (await f.other('/admin/merchants', { token })).merchants;
      assert.equal(visible.some(item => item.id === merchant.id || item.id === rejectedMerchant.id), false, 'finance unscoped /admin/merchants excludes pending and rejected onboarding applications');
      assert.equal((await f.other('/admin/merchants?status=rejected', { token, expect: 403 })).error, 'forbidden', 'finance /admin/merchants?status=rejected');
      for (const [label, targetId] of [['pending', merchant.id], ['rejected', rejectedMerchant.id]]) {
        const before = await f.db.one('SELECT payout_terms_verified_at, payout_channel, payout_terms_version, updated_at FROM merchants WHERE id=?', targetId);
        const guards = [
          { expectedTermsVersion: Number(before.payout_terms_version) },
          { expectedUpdatedAt: Number(before.updated_at) },
          {},
          { expectedUpdatedAt: 'invalid' },
        ];
        for (const guard of guards) {
          const refused = await post(f.b.base, `/admin/merchants/${targetId}`, owner, {
            verifyPayout: true, ...guard, payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100,
          });
          assert.deepEqual([refused.status, refused.data], [403, { error: 'forbidden' }], `finance verifyPayout blocked on ${label} merchant (${JSON.stringify(guard)})`);
        }
        const after = await f.db.one('SELECT payout_terms_verified_at, payout_channel, payout_terms_version, updated_at FROM merchants WHERE id=?', targetId);
        assert.deepEqual(after, before, `finance verifyPayout leaves ${label} onboarding merchant unchanged`);
      }
    }
    for (const path of protectedReads) {
      if (allowed.includes(path)) {
        const body = await f.other(path, { token });
        if (path === attention) assert.deepEqual(body.orders.map(item => [item.id, item.shop.attention]), [[shopAttentionOrder.id, ['no_captain']]], `${staffRole} ${path}`);
      }
      else if (path === driverDocs && staffRole === 'driver_reviewer')
        assert.equal((await f.other(path, { token, expect: 409 })).error, 'sqlite_driver_docs_only');
      else assert.equal((await f.other(path, { token, expect: 403 })).error, 'forbidden', `${staffRole} ${path}`);
    }
  }
  await f.db.run('UPDATE users SET staff_role=NULL WHERE id=?', owner.user.id);
  assert.equal((await f.db.one('SELECT status FROM subscriptions WHERE id=?', subscriptionId)).status, 'pending');
  assert.equal((await f.db.one('SELECT status FROM users WHERE id=?', driverId)).status, 'pending');
  assert.equal((await f.call('/me?payroll=1', { token })).settings.parcelPrice, settings.parcelPrice);
  assert.equal((await f.call('/admin/shop/towns', { token })).towns.find(item => item.city === town.city).enabled, town.enabled);
  const lastActor = async action => (await f.db.one('SELECT actor_id FROM security_events WHERE action=? ORDER BY id DESC LIMIT 1', action)).actor_id;
  await verifyAdminEditConflicts({ call: f.call, other: f.other, admin: owner, second: rival, customer, driverId, subscriptionId, lastActor });
  console.log('pg-staff-roles: ok');
} finally {
  try {
    await Promise.all([f.a.stop(), f.b.stop()]);
    await f.db.run(`DROP SCHEMA "${f.schema}" CASCADE`);
  } finally { await f.close(); }
}
