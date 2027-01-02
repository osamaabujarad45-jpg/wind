// In-trip chat (SPEC-in-app-chat.md): parties only, open while active, readable 24 h after, admins read-only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-chat-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { shutdown, server, db, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

const call = apiCaller(() => base);
const advance = (token, order, extra = {}) =>
  call(`/orders/${order.id}/advance`, { token, body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });

try {
  const admin = await call('/auth/register', { body: { phone: '0599110001', name: 'Admin', password: 'secret1' } });
  await promote('0599110001');
  admin.token = (await call('/auth/login', { body: { phone: '0599110001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599110002', name: 'Nour', password: 'secret1' } });
  const stranger = await call('/auth/register', { body: { phone: '0599110005', name: 'Other', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599110003', name: 'Yousef', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const driver2 = await call('/auth/register', { body: { phone: '0599110004', name: 'Second', password: 'secret1', role: 'driver', vehicle: 'car' } });
  for (const d of [driver, driver2]) await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {} });
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599110002', detail: 'Box' };
  let order = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  const say = (token, body, expect) => call(`/orders/${order.id}/messages`, { token, body: { body }, expect });

  assert.equal((await say(customer.token, 'Hello?', 409)).error, 'chat_closed'); // nobody to talk to yet
  order = await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });

  await say(stranger.token, 'hi', 404);
  await say(driver2.token, 'hi', 404);
  await say(admin.token, 'hi', 403);
  for (const body of ['', '   ', 'x'.repeat(501)]) await say(customer.token, body, 400);

  const assignment = `${order.driverId}:${order.assignedAt}`;
  for (const previous of [`${driver2.user.id}:${order.assignedAt}`, `${order.driverId}:${order.assignedAt - 1}`]) {
    const rejected = await call(`/orders/${order.id}/messages`, { token: customer.token, body: { body: 'Old directions', expectedAssignment: previous }, expect: 409 });
    assert.equal(rejected.error, 'chat_closed');
  }
  assert.deepEqual(await call(`/orders/${order.id}/messages`, { token: driver.token }), []);
  await call(`/orders/${order.id}/messages`, { token: customer.token, body: { body: ' I am at the blue gate ', expectedAssignment: assignment } });
  let thread = await say(driver.token, 'On my way, 5 minutes');
  assert.deepEqual(thread.map(m => [m.role, m.body, m.mine]), [['customer', 'I am at the blue gate', false], ['driver', 'On my way, 5 minutes', true]]);
  assert.deepEqual((await call(`/orders/${order.id}/messages`, { token: customer.token })).map(m => m.mine), [true, false]);
  assert.equal((await call(`/orders/${order.id}/messages`, { token: admin.token })).length, 2);
  await call(`/orders/${order.id}/messages`, { token: stranger.token, expect: 404 });
  // A resend after a lost reply replays instead of posting twice.
  const resend = { body: 'At the gate now', requestId: randomUUID() };
  const concurrent = await Promise.all([1, 2, 3].map(() => call(`/orders/${order.id}/messages`, { token: customer.token, body: resend })));
  const once = concurrent[0];
  assert.deepEqual(concurrent[1], once);
  assert.deepEqual(concurrent[2], once);
  assert.deepEqual(await call(`/orders/${order.id}/messages`, { token: customer.token, body: resend }), once);
  assert.equal(once.length, 3);
  await call(`/orders/${order.id}/messages`, { token: customer.token, body: { ...resend, body: 'Somewhere else' }, expect: 409 });
  await call(`/orders/${order.id}/messages`, { token: customer.token, body: { body: 'hi', requestId: 'not-a-uuid' }, expect: 400 });

  // A released job's thread stays with that assignment.
  const other = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  const second = await call(`/jobs/${other.id}/accept`, { token: driver2.token, body: {} });
  await call(`/orders/${other.id}/messages`, { token: driver2.token, body: { body: 'Gate code 4411' } });
  await call(`/orders/${other.id}/release`, { token: driver2.token, body: {} });
  await call(`/orders/${other.id}/messages`, { token: driver2.token, expect: 404 });
  assert.deepEqual(await call(`/orders/${other.id}/messages`, { token: customer.token }), []); // unassigned: nothing shown
  assert.equal((await call(`/orders/${other.id}/messages`, { token: admin.token })).length, 1); // support still sees it
  const third = await call('/auth/register', { body: { phone: '0599110006', name: 'Third', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${third.user.id}/approve`, { token: admin.token, body: {} });
  const replacement = await call(`/jobs/${other.id}/accept`, { token: third.token, body: {} });
  const stale = { body: 'Old directions', requestId: randomUUID() };
  const messages = `/orders/${other.id}/messages`;
  for (const body of [stale, { ...stale, expectedAssignment: `${second.driverId}:${second.assignedAt}` }]) {
    const refused = await call(messages, { token: customer.token, body, expect: 409 });
    assert.equal(refused.error, 'chat_closed');
  }
  assert.deepEqual(await call(messages, { token: third.token }), []);
  await call(messages, { token: customer.token, body: { body: 'New directions', expectedAssignment: `${replacement.driverId}:${replacement.assignedAt}` } });
  assert.deepEqual((await call(messages, { token: third.token })).map(m => m.body), ['New directions']);
  await call(`/orders/${other.id}/release`, { token: third.token, body: {} });
  await call(`/orders/${other.id}/cancel`, { token: customer.token, body: {} });

  // Admin reassign A -> B -> A isolates each assignment epoch's thread even when the same captain returns.
  let roundTrip = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  roundTrip = await call(`/jobs/${roundTrip.id}/accept`, { token: driver.token, body: {} });
  const rtMessages = `/orders/${roundTrip.id}/messages`;
  const rtEpoch1Req = { body: 'Epoch 1 customer note', requestId: randomUUID(), expectedAssignment: `${roundTrip.driverId}:${roundTrip.assignedAt}` };
  await call(rtMessages, { token: customer.token, body: rtEpoch1Req });
  await call(rtMessages, { token: driver.token, body: { body: 'Epoch 1 note', expectedAssignment: `${roundTrip.driverId}:${roundTrip.assignedAt}` } });
  roundTrip = await call(`/admin/orders/${roundTrip.id}/assign`, { token: admin.token, body: {
    driverId: driver2.user.id, expectedStatus: roundTrip.status, expectedDriverId: driver.user.id, reason: 'Hand over to B', requestId: randomUUID(),
  } });
  assert.deepEqual(await call(rtMessages, { token: driver2.token }), []);
  await call(rtMessages, { token: driver2.token, body: { body: 'Epoch 2 note', expectedAssignment: `${roundTrip.driverId}:${roundTrip.assignedAt}` } });
  roundTrip = await call(`/admin/orders/${roundTrip.id}/assign`, { token: admin.token, body: {
    driverId: driver.user.id, expectedStatus: roundTrip.status, expectedDriverId: driver2.user.id, reason: 'Return to A', requestId: randomUUID(),
  } });
  assert.deepEqual(await call(rtMessages, { token: driver.token }), [], 'returning captain starts a fresh thread');
  assert.deepEqual(await call(rtMessages, { token: customer.token }), [], 'customer sees only the new assignment epoch');
  // Replaying epoch 1's requestId during epoch 3 never duplicates or leaks epoch 1's message.
  assert.deepEqual(await call(rtMessages, { token: customer.token, body: rtEpoch1Req }), []);
  await call(rtMessages, { token: driver.token, body: { body: 'Epoch 3 note', expectedAssignment: `${roundTrip.driverId}:${roundTrip.assignedAt}` } });
  assert.deepEqual((await call(rtMessages, { token: customer.token })).map(m => m.body), ['Epoch 3 note']);
  assert.deepEqual((await call(rtMessages, { token: admin.token })).map(m => m.body), ['Epoch 1 customer note', 'Epoch 1 note', 'Epoch 2 note', 'Epoch 3 note']);
  await call(`/orders/${roundTrip.id}/cancel`, { token: admin.token, body: {} });

  // Clock rollback (1500 -> 1100 -> 1200) must never leak an epoch-1 message with a future timestamp into epoch 3.
  const realDateNow = Date.now;
  try {
    let clock = 1000;
    Date.now = () => clock;
    let skewed = await call('/orders', { token: customer.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
    skewed = await call(`/jobs/${skewed.id}/accept`, { token: driver.token, body: {} });
    const skMessages = `/orders/${skewed.id}/messages`;
    clock = 1500;
    await call(skMessages, { token: driver.token, body: { body: 'Future-stamped epoch 1', expectedAssignment: `${skewed.driverId}:${skewed.assignedAt}` } });
    clock = 1100;
    skewed = await call(`/admin/orders/${skewed.id}/assign`, { token: admin.token, body: {
      driverId: driver2.user.id, expectedStatus: skewed.status, expectedDriverId: driver.user.id, reason: 'Hand over during rollback', requestId: randomUUID(),
    } });
    assert.ok(skewed.assignedAt > 1500, 'reassignment advances assigned_at past every prior message timestamp');
    assert.deepEqual(await call(skMessages, { token: driver2.token }), []);
    clock = 1200;
    skewed = await call(`/admin/orders/${skewed.id}/assign`, { token: admin.token, body: {
      driverId: driver.user.id, expectedStatus: skewed.status, expectedDriverId: driver2.user.id, reason: 'Return during rollback', requestId: randomUUID(),
    } });
    assert.ok(skewed.assignedAt > 1501, 'returning assignment remains strictly monotonic');
    assert.deepEqual(await call(skMessages, { token: driver.token }), [], 'epoch 1 future-stamped message stays hidden');
    assert.deepEqual(await call(skMessages, { token: customer.token }), [], 'customer sees empty epoch 3 thread');
    await call(skMessages, { token: driver.token, body: { body: 'Epoch 3 after rollback', expectedAssignment: `${skewed.driverId}:${skewed.assignedAt}` } });
    assert.deepEqual((await call(skMessages, { token: customer.token })).map(m => m.body), ['Epoch 3 after rollback']);
    assert.deepEqual((await call(skMessages, { token: admin.token })).map(m => m.body), ['Future-stamped epoch 1', 'Epoch 3 after rollback']);
    await call(`/orders/${skewed.id}/cancel`, { token: admin.token, body: {} });
  } finally {
    Date.now = realDateNow;
  }

  // Admin acting as customer sees only the active assignment's thread, not a previous captain's thread.
  let adminOrder = await call('/orders', { token: admin.token, body: { ...input, quotedPrice: quote(defaultSettings, input) } });
  adminOrder = await call(`/jobs/${adminOrder.id}/accept`, { token: driver.token, body: {} });
  await call(`/orders/${adminOrder.id}/messages`, { token: driver.token, body: { body: 'First driver msg' } });
  await call(`/orders/${adminOrder.id}/release`, { token: driver.token, body: {} });
  await call(`/jobs/${adminOrder.id}/accept`, { token: driver2.token, body: {} });
  assert.deepEqual(await call(`/orders/${adminOrder.id}/messages`, { token: admin.token }), [], 'admin-as-customer sees no prior driver thread');
  await call(`/orders/${adminOrder.id}/cancel`, { token: admin.token, body: {} });

  // Not on the public tracking view.
  const share = await call(`/orders/${order.id}/share`, { token: customer.token, body: {} });
  assert.ok(!JSON.stringify(await call(`/track/${share.token}`)).includes('blue gate'));

  // 30 per 10 minutes per person.
  for (let i = 0; i < 29; i++) await say(driver.token, `update ${i}`);
  assert.equal((await say(driver.token, 'one too many', 429)).error, 'too_many_attempts');

  // Closed when finished; readable for a day, then only to admins.
  order = await advance(driver.token, await advance(driver.token, order));
  const { handoverCode } = await call(`/orders/${order.id}`, { token: customer.token });
  await advance(driver.token, order, { code: handoverCode });
  assert.equal((await say(customer.token, 'Thanks!', 409)).error, 'chat_closed');
  assert.equal((await call(`/orders/${order.id}/messages`, { token: customer.token })).length, 32);
  assert.deepEqual(await call(`/orders/${order.id}/messages`, { token: customer.token, body: resend }), await call(`/orders/${order.id}/messages`, { token: customer.token }));
  db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(Date.now() - 25 * 3_600_000, order.id);
  await call(`/orders/${order.id}/messages`, { token: customer.token, expect: 409 });
  assert.equal((await call(`/orders/${order.id}/messages`, { token: admin.token })).length, 32);

  // Deleting an account replaces that person's words.
  await call('/me/delete', { token: customer.token, body: { password: 'secret1' } });
  assert.equal((await call(`/orders/${order.id}/messages`, { token: admin.token }))[0].body, '—');

  console.log('chat: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
