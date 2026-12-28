// Staff-role survival through real HTTP requests on two independent PostgreSQL API processes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { copy } from '../src/copy.ts';
import { fixture } from './eligibility-support.mjs';

const f = await fixture('staffroles');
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
    assert.match(await heldUp('the grant'), /SELECT id,role,staff_role FROM users/);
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
  console.log('pg-staff-roles: ok');
} finally {
  try {
    await Promise.all([f.a.stop(), f.b.stop()]);
    await f.db.run(`DROP SCHEMA "${f.schema}" CASCADE`);
  } finally { await f.close(); }
}
