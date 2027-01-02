import assert from 'node:assert/strict';

export async function verifyAdminEditConflicts({ call, other = call, admin, second, customer, driverId, subscriptionId, lastActor }) {
  const first = { token: admin.token }, rival = { token: second.token };
  const edit = (path, body, expect = 409) => other(path, { ...rival, body, expect });
  const { settings } = await call('/me?payroll=1', first);
  const expected = { parcelPrice: settings.parcelPrice };
  await call('/admin/settings', { ...first, body: { parcelPrice: 25, expected } });
  assert.equal((await edit('/admin/settings', { parcelPrice: 26, expected })).error, 'settings_changed');
  assert.equal((await other('/me?payroll=1', rival)).settings.parcelPrice, 25);

  const towns = await call('/admin/shop/towns', first);
  const town = towns.towns.find(row => row.city === 'ramallah');
  const view = { city: town.city, expectedEnabled: town.enabled, expectedUpdatedAt: town.updatedAt };
  await call('/admin/shop/towns', { ...first, body: { ...view, enabled: !town.enabled } });
  assert.equal((await edit('/admin/shop/towns', { ...view, enabled: town.enabled })).error, 'settings_changed');
  assert.equal((await other('/admin/shop/towns', rival)).towns.find(row => row.city === town.city).enabled, !town.enabled);

  const subscriptions = await call('/admin/subscriptions', first);
  assert.equal(subscriptions.find(row => row.id === subscriptionId).status, 'pending');
  const subPath = `/admin/subscriptions/${subscriptionId}`;
  await call(subPath, { ...first, body: { action: 'reject' } });
  assert.equal((await edit(subPath, { action: 'activate' })).error, 'subscription_decided');
  assert.equal((await other('/admin/subscriptions', rival)).find(row => row.id === subscriptionId).status, 'rejected');

  const drivers = await call('/admin/users?role=driver&review=captains', first);
  const expectedStatus = drivers.find(row => row.id === driverId).status;
  const approve = `/admin/users/${driverId}/approve`;
  await call(approve, { ...first, body: { expectedStatus } });
  assert.equal((await edit(approve, { expectedStatus })).error, 'user_changed');
  await other(`/admin/users/${driverId}`, { ...rival, body: { status: 'blocked' } });
  assert.equal((await edit(approve, { expectedStatus })).error, 'user_changed');
  const blocked = await other('/admin/users?role=driver&review=captains', rival);
  assert.equal(blocked.find(row => row.id === driverId).status, 'blocked');

  const { merchant } = await call('/admin/merchants', { ...first, body: {
    ownerPhone: customer.user.phone, phone: customer.user.phone, name: 'Synthetic Race Shop', kind: 'bakery', city: 'tulkarm',
    point: { latitude: 32.312, longitude: 35.029 }, licenceNo: 'Synthetic Licence', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 86_400_000,
  } });
  const merchantPath = `/admin/merchants/${merchant.id}`;
  const expectedUpdatedAt = merchant.updatedAt;
  await call(merchantPath + '/reject', { ...first, body: { reason: 'Requires review', expectedUpdatedAt } });
  assert.equal((await edit(merchantPath, { status: 'active', expectedUpdatedAt })).error, 'settings_changed');
  assert.ok((await other('/admin/merchants?status=rejected', rival)).merchants.some(row => row.id === merchant.id));

  for (const action of ['SETTINGS_UPDATED', 'SHOP_TOWN_UPDATED', 'SUBSCRIPTION_DECIDED', 'USER_APPROVED', 'MERCHANT_REJECTED'])
    assert.equal(await lastActor(action), admin.user.id, action);
}
