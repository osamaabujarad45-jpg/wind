import { callReviewedMerchantForAccount } from './admin-merchants.mjs';
// The server as it runs for real users: production mode on SQLite, sign-in profiles on, administration only over the owner's
// private channel. Synthetic people only. Call it before anything imports server/main.ts.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateControlProxy } from './control-proxy.mjs';

const password = 'Synthetic-journey-pass-123';

export async function productionServer(name, env = {}) {
  const directory = mkdtempSync(join(tmpdir(), `wind-${name}-`));
  Object.assign(process.env, { NODE_ENV: 'production', DB_PATH: join(directory, 'journey.db'), WIND_IDENTITY_MODE: 'self-service',
    WIND_ENABLED_SERVICES: 'parcel,ride,shop', WIND_PROFILE_SWITCHING: '1', WIND_MIN_CLIENT_BUILD: '10107', WIND_DRIVER_PRESENCE: 'off',
    WIND_CONTACT_VERIFICATION_REQUIRED: 'false', WIND_TRUST_PROXY: '0', SUPPORT_CONTACT: 'help@wind-qa.invalid',
    WIND_PUSH_SUBJECT: 'mailto:help@wind-qa.invalid', ...env });
  for (const key of ['WIND_DATABASE_URL', 'DATABASE_URL', 'WIND_CONTROL_OWNER_ID', 'WIND_ALERT_USER_ID', 'WIND_EMAIL_FROM'])
    if (!(key in env)) delete process.env[key];
  const main = await import('../../server/main.ts');
  await new Promise(resolve => main.server.listen(0, '127.0.0.1', resolve));
  const proxy = await privateControlProxy(main.server.address().port);
  const origin = `http://127.0.0.1:${main.server.address().port}`;
  const http = globalThis.fetch;

  /** `who` is a person from register() or login(); their mode revision is sent on writes. Answers the body, or checks a refusal. */
  async function call(path, who, body, { expect = 200, error, method, client = '10120', admin = who?.admin } = {}) {
    const response = await http(`${admin ? proxy.origin : origin}/api${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'), signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', 'X-Wind-Client': client, ...(who?.token && { Authorization: `Bearer ${who.token}` }),
        ...(body !== undefined && who?.revision !== undefined && { 'X-Wind-Mode-Revision': String(who.revision) }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const value = await response.json();
    assert.equal(response.status, expect, `${path}: ${JSON.stringify(value).slice(0, 300)}`);
    if (error) assert.equal(value.error, error, path);
    return value;
  }
  const person = (result, phone) => ({ id: result.user.id, phone, token: result.token, revision: result.accountProfile?.revision });
  const register = async (phone, name, extra = {}) => person(await call('/auth/register', null, { phone, name, password, consent: true, ...extra }), phone);
  const login = async phone => person(await call('/auth/login', null, { identifier: phone, password }), phone);
  async function owner(phone = '0599690001') {
    const { id } = await register(phone, 'Synthetic Owner');
    await main.persistence.run('UPDATE users SET phone_verified_at = ? WHERE id = ?', Date.now(), id);
    await main.promote(phone);
    process.env.WIND_CONTROL_OWNER_ID = String(id);
    const { token } = await call('/auth/login', null, { identifier: phone, password }, { admin: true });
    return { id, phone, token, admin: true };
  }
  async function captain(admin, phone, vehicle = 'car') {
    const { id } = await register(phone, `Synthetic Captain ${phone.slice(-2)}`, { role: 'driver', vehicle });
    const { captainApproval: review } = (await call('/admin/users?role=driver', admin)).find(user => user.id === id);
    await call(`/admin/users/${id}/approve`, admin, { expectedApplicationId: review.applicationId, expectedRevision: review.revision, expectedState: review.state });
    const signedIn = await login(phone);
    const { accountProfile } = await call('/session/captain/availability', signedIn, { online: true, expectedRevision: signedIn.revision });
    return { ...signedIn, revision: accountProfile.revision };
  }
  const shopDoor = { latitude: 32.315, longitude: 35.025 };
  /** A published shop with a stocked shelf. `owner` is its session in shop mode; terms are what the admin sets at approval. */
  async function shop(admin, phone, terms = {}, category = 'grocery') {
    const applicant = await register(phone, `Synthetic Shop ${phone.slice(-2)}`);
    const { merchant } = await call('/merchant/apply', applicant, { name: `Shop ${phone.slice(-2)}`, category, city: 'tulkarm', point: { latitude: 32.312, longitude: 35.029 }, phone,
      licenceNo: 'TL-1', payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000, hours: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: 0, closeMinute: 1440 })) });
    const { accountProfile } = await call('/session/mode', applicant, { mode: 'shop', expectedRevision: applicant.revision });
    const seller = { ...applicant, revision: accountProfile.revision }, items = [];
    for (const [nameEn, priceAgorot, byWeight] of [['Bread', 500], ['Cheese', 2500], ['Labneh', 1990], ['Tomatoes', 790, true], ['Meat', 5500, true]])
      items.push(await call('/merchant/items', seller, { section: 'Food', nameAr: nameEn, nameEn, priceAgorot, byWeight: !!byWeight, requestId: randomUUID() }));
    const approved = await callReviewedMerchantForAccount(call, `/admin/merchants/${merchant.id}`, admin, { status: 'active', ...terms });
    assert.equal(approved.payoutChannel, 'office_cash');
    assert.ok(approved.payoutTermsVerifiedAt);
    await call('/merchant/settings', seller, { paused: false });
    return { ...approved, owner: seller, items };
  }
  const booking = (service, extra = {}) => ({ service, pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupNote: 'West door', dropoffNote: 'East door',
    detail: service === 'ride' ? '' : 'Small box', option: service === 'ride' ? '1' : 'small', shared: false, contact: '0599690009', requestId: randomUUID(), ...extra });
  async function book(customer, service, extra) {
    const body = booking(service, extra);
    return call('/orders', customer, { ...body, quotedPrice: (await call('/price', customer, body)).price });
  }
  /** Takes a job from the offer to the last step before it ends. */
  async function drive(driver, order, steps = ['assigned', 'at_pickup']) {
    await call(`/jobs/${order.id}/accept`, driver, {});
    let current;
    for (const expectedStatus of steps) current = await call(`/orders/${order.id}/advance`, driver, { expectedStatus, requestId: randomUUID() });
    return current;
  }
  async function deliver(driver, order) {
    await drive(driver, order);
    return call(`/orders/${order.id}/advance`, driver, { expectedStatus: 'in_transit', requestId: randomUUID(), code: order.handoverCode,
      ...(order.service !== 'ride' && { collectedCents: Math.round(order.price * 100) }) });
  }
  async function close() {
    proxy.close();
    await main.shutdown();
    rmSync(directory, { recursive: true, force: true });
  }
  return { ...main, call, register, login, owner, captain, shop, shopDoor, booking, book, drive, deliver, close, origin, password };
}
