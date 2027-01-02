import { saveAdminSettings } from './support/admin-settings.mjs';
// Referral (SPEC-referral.md): a friend's invite code discounts their first order; completion rewards the inviter.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings as standard, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';
import { applyReferralReward } from '../server/domain/referral-rewards.ts';
// Discount maths were written for a ₪49 parcel; the admin tariff is set to match (SPEC-parcel-standard.md).
const defaultSettings = { ...standard, parcelPrice: 49 };

const dir = mkdtempSync(join(tmpdir(), 'wind-referral-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { shutdown, server, promote, db, rewardReferral } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

const call = apiCaller(() => base);
const advance = (token, order, extra = {}) =>
  call(`/orders/${order.id}/advance`, { token, body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });
const register = (phone, name, extra = {}) => call('/auth/register', { body: { phone, name, password: 'secret1', ...extra } });

async function checkPrePaymentsPostgres() {
  const pending = { referee_id: 3, referrer_id: 2 };
  const queries = [
    [/r\.order_id = \?/, [41], pending],
    [/FOR NO KEY UPDATE/, [41], { id: 41 }],
    [/pg_advisory_xact_lock/, ['wind_referral:2'], {}],
    [/^SELECT to_regclass\('payment_intents'\) AS intents$/, [], { intents: null }],
    [/r\.order_id = \?/, [41], pending],
    [/SELECT COUNT\(\*\)/, [2, 1_000], { n: 0 }],
  ];
  const now = 30 * 24 * 60 * 60_000 + 1_000;
  const postgres = {
    backend: 'postgres',
    async one(sql, ...args) {
      const expected = queries.shift();
      assert.ok(expected, `Unexpected query: ${sql}`);
      assert.match(sql, expected[0]);
      assert.deepEqual(args, expected[1]);
      return expected[2];
    },
    async run(sql, ...args) {
      assert.equal(sql, 'UPDATE referrals SET reward_promo_id = ? WHERE referee_id = ?');
      writes.push(args);
    },
  };
  const writes = [];
  await applyReferralReward(postgres, { id: 41, now }, async (ownerId, at) => {
    assert.deepEqual([ownerId, at], [2, now]);
    return 7;
  });
  assert.deepEqual(queries, []);
  assert.deepEqual(writes, [[7, 3]]);
}

try {
  await checkPrePaymentsPostgres();
  const admin = await register('0599130001', 'Admin');
  await promote('0599130001');
  admin.token = (await call('/auth/login', { body: { phone: '0599130001', password: 'secret1' } })).token;
  await saveAdminSettings(call, admin.token, { parcelPrice: 49 });
  const inviter = await register('0599130002', 'Lina');
  const friend = await register('0599130003', 'Omar');
  const other = await register('0599130005', 'Huda');
  const driver = await register('0599130004', 'Driver', { role: 'driver', vehicle: 'car' });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599130003', detail: 'Box' };
  const price = quote(defaultSettings, input);
  const book = (token, extra = {}, expect) => call('/orders', { token, body: { ...input, quotedPrice: price, ...extra }, expect });
  const wallet = token => call('/me/wallet', { token });
  const deliver = async (order, replay = false) => {
    order = await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
    order = await advance(driver.token, await advance(driver.token, order));
    const { handoverCode } = await call(`/orders/${order.id}`, { token: friend.token });
    const proof = { code: handoverCode, requestId: randomUUID() };
    const done = await advance(driver.token, order, proof);
    if (replay) {
      assert.equal((await advance(driver.token, order, proof)).id, done.id);
      await call(`/orders/${order.id}/advance`, { token: driver.token, body: { ...proof, expectedStatus: 'in_transit', requestId: randomUUID() }, expect: 409 });
    }
    return done;
  };

  // A stable personal code; drivers and admins have none.
  const mine = await call('/me/referral', { token: inviter.token });
  assert.match(mine.code, /^W[A-Z0-9]{5}$/);
  assert.deepEqual(await call('/me/referral', { token: inviter.token }), { code: mine.code, reward: 10, joined: 0, earned: 0, credits: [] });
  await call('/me/referral', { token: driver.token, expect: 403 });

  // Own code refused; the friend's first order gets the discount.
  assert.equal((await call('/promos/check', { token: inviter.token, body: { code: mine.code, price } , expect: 400 })).error, 'invalid_promo');
  assert.deepEqual(await call('/promos/check', { token: friend.token, body: { code: mine.code.toLowerCase(), price } }), { code: mine.code, discount: 10 });
  assert.equal((await call('/promos/check', { token: friend.token, body: { code: mine.code, price, service: 'shop' }, expect: 409 })).error, 'promo_wrong_service');
  let order = await book(friend.token, { promoCode: mine.code, expectedDiscount: 10 });
  await rewardReferral(order.id, Date.now());
  assert.equal((await wallet(inviter.token)).availableMinor, 0, 'a searching order cannot issue a reward');
  assert.equal(order.discount, 10);
  assert.equal((await call('/me/referral', { token: inviter.token })).joined, 1);

  // Cancel frees it; a second order is not a first order.
  await call(`/orders/${order.id}/cancel`, { token: friend.token, body: {} });
  assert.equal((await call('/me/referral', { token: inviter.token })).joined, 0);
  await rewardReferral(order.id, Date.now());
  assert.equal((await wallet(inviter.token)).availableMinor, 0, 'a cancelled order cannot issue a reward');
  order = await book(friend.token, { promoCode: mine.code, expectedDiscount: 10 });
  assert.equal((await call('/promos/check', { token: friend.token, body: { code: mine.code, price }, expect: 409 })).error, 'invite_first_order_only');

  // An admin cannot create a promo that shadows an invite code.
  assert.equal((await call('/admin/promos', { token: admin.token, body: { code: mine.code, amount: 5, maxUses: 5, days: 5 }, expect: 409 })).error, 'promo_exists');

  // Reward only on completion, once, usable only by the inviter, once.
  assert.deepEqual((await call('/me/referral', { token: inviter.token })).credits, []);
  const completed = await deliver(order, true);
  assert.equal(Math.round(completed.price * 100) - Math.round(completed.discount * 100), 3900);
  await Promise.all([rewardReferral(order.id, Date.now()), rewardReferral(order.id, Date.now())]);
  const after = await call('/me/referral', { token: inviter.token });
  assert.deepEqual([after.joined, after.earned, after.credits.length, after.credits[0].amount], [1, 1, 1, 10]);
  const credit = after.credits[0].code;
  const earnedWallet = await wallet(inviter.token);
  assert.deepEqual([earnedWallet.availableMinor, earnedWallet.creditCount], [1000, 1]);
  assert.deepEqual(earnedWallet.credits.map(item => [item.code, item.kind, item.amountMinor]), [[credit, 'referral_reward', 1000]]);
  assert.equal((await wallet(friend.token)).availableMinor, 0);
  assert.equal((await call('/admin/promos', { token: admin.token })).some(p => p.code === credit), false); // personal codes stay out of the admin list
  const ledger = await call('/driver/cash', { token: driver.token });
  assert.equal(ledger.discountsCents, 1000); // Wind covered the friend's discount
  assert.equal((await call('/promos/check', { token: other.token, body: { code: credit, price }, expect: 400 })).error, 'invalid_promo');
  const own = await book(inviter.token, { promoCode: credit, expectedDiscount: 10, contact: '0599130002' });
  assert.equal(own.discount, 10);
  assert.deepEqual((await call('/me/referral', { token: inviter.token })).credits, []);
  assert.equal((await wallet(inviter.token)).availableMinor, 0);
  assert.equal((await call('/promos/check', { token: inviter.token, body: { code: credit, price }, expect: 409 })).error, 'promo_used');

  // The friend's referral order pays out once: a later completed order adds nothing.
  await deliver(await book(friend.token));
  assert.equal((await call('/me/referral', { token: inviter.token })).earned, 1);

  // Rewards are capped at five per 30 days per inviter.
  const extra = await register('0599130010', 'Capper');
  const capCode = (await call('/me/referral', { token: extra.token })).code;
  for (let i = 0; i < 6; i++) {
    const f = await register(`059913002${i}`, `F${i}`);
    const o = await book(f.token, { promoCode: capCode, expectedDiscount: 10, contact: `059913002${i}` });
    db.prepare("UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ?").run(Date.now(), o.id);
  }
  // Completion through the driver flow is what issues rewards; drive them directly here.
  for (const r of db.prepare('SELECT order_id FROM referrals WHERE referrer_id = ?').all(extra.user.id)) await rewardReferral(r.order_id, Date.now());
  assert.equal((await call('/me/referral', { token: extra.token })).earned, 5);

  // A friend's first order that ends returned pays the inviter nothing: a return is no completed trip (DRV-17; Haiku recheck, PR #117).
  const backInviter = await register('0599130040', 'Back inviter'), backFriend = await register('0599130041', 'Back friend');
  const backCode = (await call('/me/referral', { token: backInviter.token })).code;
  let back = await book(backFriend.token, { contact: '0599130041', promoCode: backCode, expectedDiscount: 10, cashPayer: 'sender' });
  back = await call(`/jobs/${back.id}/accept`, { token: driver.token, body: {} });
  back = await advance(driver.token, back);
  const { pickupCode } = await call(`/orders/${back.id}`, { token: backFriend.token });
  back = await advance(driver.token, back, { code: pickupCode, collectedCents: 3900 });
  await call(`/orders/${back.id}/exception`, { token: driver.token, body: { expectedStatus: 'in_transit', requestId: randomUUID(), reason: 'refused', note: 'Refused at door' } });
  back = await call(`/admin/orders/${back.id}/resolve`, { token: admin.token, body: { action: 'return', reason: 'Recipient refused parcel' } });
  const { returnCode } = await call(`/orders/${back.id}`, { token: backFriend.token });
  const returnProof = { code: returnCode, requestId: randomUUID() };
  assert.equal((await advance(driver.token, back, returnProof)).status, 'returned');
  assert.equal((await advance(driver.token, back, returnProof)).status, 'returned');
  assert.deepEqual((await call(`/orders/${back.id}`, { token: backFriend.token })).returnCash, { cents: 4900 - 1000, from: 'captain' });
  const cashReturns = db.prepare("SELECT detail FROM security_events WHERE order_id = ? AND action = 'RETURN_CASH'").all(back.id);
  assert.deepEqual(cashReturns.map(row => JSON.parse(row.detail).cents), [3900]);
  await rewardReferral(back.id, Date.now());
  assert.equal((await wallet(backInviter.token)).availableMinor, 0);
  assert.equal((await call('/me/referral', { token: backInviter.token })).earned, 0, 'a returned order rewards nobody');

  // A blocked inviter's code stops working.
  db.prepare("UPDATE users SET status = 'blocked' WHERE id = ?").run(extra.user.id);
  const late = await register('0599130030', 'Late');
  assert.equal((await call('/promos/check', { token: late.token, body: { code: capCode, price }, expect: 400 })).error, 'invalid_promo');

  // Deleting the inviter disables the code.
  await call(`/orders/${own.id}/cancel`, { token: inviter.token, body: {} });
  assert.equal((await wallet(inviter.token)).availableMinor, 1000, 'cancel restores the same unused credit');
  await call('/me/delete', { token: inviter.token, body: { password: 'secret1' } });
  assert.equal((await call('/promos/check', { token: other.token, body: { code: mine.code, price }, expect: 400 })).error, 'invalid_promo');

  console.log('referral: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
