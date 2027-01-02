import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { cancelReasonsFor } from '../src/cancel-reasons.ts';
import { copy } from '../src/copy.ts';
import * as model from '../src/model.ts';
import { apiCaller } from './support/api.mjs';
import { themeModules } from './theme-mock.mjs';

// 1. Pure helper unit tests
const flowSource = readFileSync(new URL('../src/flow-views.tsx', import.meta.url), 'utf8');
const formatMatch = flowSource.match(/export function formatMmSs\(seconds: number\): string \{([\s\S]*?)\n\}/);
assert.ok(formatMatch, 'formatMmSs helper exists in src/flow-views.tsx');
const formatMmSs = new Function('seconds', formatMatch[1]);

assert.equal(formatMmSs(300), '5:00');
assert.equal(formatMmSs(192), '3:12');
assert.equal(formatMmSs(65), '1:05');
assert.equal(formatMmSs(9), '0:09');
assert.equal(formatMmSs(0), '0:00');
assert.equal(formatMmSs(-15), '0:00');
assert.equal(formatMmSs(Number.NaN), '0:00');

// "Captain is too far" is offered only once a captain has the order; the card shows and sends nothing else.
assert.deepEqual(cancelReasonsFor({ driverId: null }), ['plans', 'other', 'mistake']);
assert.deepEqual(cancelReasonsFor({ driverId: 7 }), ['plans', 'far', 'other', 'mistake']);
assert.match(flowSource, /const reasons = cancelReasonsFor\(order\);/);
assert.match(flowSource, /\{reasons\.map\(key => \{\s+const label = c\[`cancelReason_\$\{key\}`\];/);

// A captain whose car breaks down on the way to a shop can hand the job on, as the server allows until the shop's bag is theirs
// (tests/shop-recovery.test.mjs); and at a shop there is no customer to look for.
{
  const ts = createRequire(import.meta.url)('typescript');
  const jsx = (type, props) => typeof type === 'function' ? type(props ?? {}) : { type, props: props ?? {} };
  const words = node => node == null || node === false || node === true ? [] : Array.isArray(node) ? node.flatMap(words) : typeof node !== 'object' ? [String(node)] : [...words(node.props.title), ...words(node.props.children)];
  const all = node => Array.isArray(node) ? node.flatMap(all) : node?.props ? [node, ...all(node.props.children)] : [];
  for (const language of ['ar', 'en']) {
    const c = copy[language], fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
    const modules = { 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' }, react: { useEffect() {}, useState: value => [value, () => {}] },
      'react-native': { ActivityIndicator: 'ActivityIndicator', Modal: 'Modal', Platform: { OS: 'android' }, StyleSheet: { create: x => x }, View: 'View' },
      '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' }, './cancel-reasons': {}, './model': model, './map-math': {}, './motion': {}, './wind-kit': { MoneyLine: 'MoneyLine', SafetyRow: 'SafetyRow' },
      './ui': { Avatar: 'Avatar', Button: 'Button', Card: 'Card', Press: 'Press', Row: 'Row', Txt: 'Txt', fill, useCopy: () => ({ c, money: n => `₪${n}`, row: 'row', rtl: language === 'ar' }) }, ...themeModules('./') };
    const sandbox = { exports: {}, require: name => { assert.ok(name in modules, `missing stub: ${name}`); return modules[name]; } };
    runInNewContext(ts.transpileModule(flowSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, sandbox);
    for (const shop of [undefined, { state: 'ready' }, { state: 'handed_over' }]) {
      const released = [], sheet = sandbox.exports.ProblemSheetCard({ order: { id: 5, customerName: 'Layla', service: shop ? 'shop' : 'ride', shop }, dueCents: 6000, waitingLeft: 0, hasWaitingClock: false, canNoShow: false, busy: false,
        onCantFind() {}, onNoShow() {}, onRoadClosed() {}, onRelease: reason => released.push(reason), onBack() {} });
      const said = words(sheet), looks = fill(c.problemCantFind, { name: model.isolate('Layla') });
      assert.ok(said.includes(c.problemRoadClosed));
      const canRelease = shop?.state !== 'handed_over';
      assert.equal(said.includes(c.problemCancelJob), canRelease);
      assert.equal(said.includes(c.problemCarBroke), canRelease);
      assert.equal(said.includes(looks), !shop, `${language}: a customer is looked for only where the customer is`);
      if (!canRelease) continue;
      all(sheet).find(n => n.type === 'Press' && words(n).includes(c.problemCarBroke)).props.onPress();
      assert.deepEqual(released, ['car_breakdown']);
    }
  }
  assert.match(readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8'), /person=\{order\.service === 'shop' && order\.status !== 'in_transit' \? undefined : order\.customerName\}/, 'the shop stop does not carry the customer\'s name');
}

const modelSource = readFileSync(new URL('../src/model.ts', import.meta.url), 'utf8');
const tripCountKey = new Function('n', modelSource.match(/export function tripCountKey\(n: number\):[^\{]+\{([\s\S]*?)\n\}/)[1]);
for (const [n, expected] of [[0, 'zero'], [1, 'one'], [2, 'two'], [3, 'few'], [10, 'few'], [11, 'many'], [100, 'many'], [103, 'few'], [111, 'many']]) assert.equal(tripCountKey(n), expected);

// 2. Copy parity across Arabic and English for all Group 6 keys
const group6Keys = [
  'problemButton', 'problemTitle', 'problemCantFind', 'problemCantFindSub',
  'problemNotHere', 'problemNotHereLocked', 'problemNotHereReady',
  'problemRoadClosed', 'problemRoadClosedSub', 'problemCarBroke', 'problemCarBrokeSub',
  'problemCancelJob', 'problemCancelJobSub',
  'releaseWhyTitle', 'releaseReason_traffic', 'releaseReason_emergency', 'releaseReason_too_far', 'releaseReason_other',
  'problemPriceSafe', 'problemBack',
  'noShowOver', 'noShowTitle', 'noShowBody', 'noShowCallsTried', 'noShowMessagesSent', 'noShowPays', 'noShowExtraWaiting', 'noShowCashRule', 'noShowLeave', 'noShowWaitMore',
  'cancelRideTitle', 'cancelOrderTitle', 'cancelFreeBody', 'cancelFreeOrderBody',
  'cancelCaptainOnWay', 'cancelCaptainKm', 'cancelWhyTitle',
  'cancelReason_plans', 'cancelReason_far', 'cancelReason_other', 'cancelReason_mistake',
  'cancelPolicyNote', 'keepMyRide', 'keepMyOrder', 'cancelRideFree', 'cancelOrderFree',
  'chatPrivacyNote', 'chatNew', 'chatMessagesOnlySub', 'chatMessagesOnlyShort', 'chatQuickReplies', 'qrHere', 'qrTwoMin', 'qrLandmark', 'qrCorner',
  'callThroughWind', 'callPrivacyNote', 'callNow', 'callNoAnswerMsg',
  'earningsAfterCut', 'earningsTrips_zero', 'earningsTrips_one', 'earningsTrips_two', 'earningsTrips_few', 'earningsTrips_many', 'earningsHandInOffice', 'earningsTipsNote',
];
for (const key of group6Keys) {
  assert.ok(copy.ar[key] && copy.ar[key].trim().length > 0, `ar.${key} present`);
  assert.ok(copy.en[key] && copy.en[key].trim().length > 0, `en.${key} present`);
}
// Truthful call copy: must not claim masked phone numbers while dialing direct tel: links.
assert.doesNotMatch(copy.en.callPrivacyNote, /sees the other's number/i);
assert.doesNotMatch(copy.ar.callPrivacyNote, /بشوف رقم الثاني/);

// 3. Month-plan removal, truthful earnings commission %, and Approvals badge parity
const earningsSource = readFileSync(new URL('../src/app/driver/earnings.tsx', import.meta.url), 'utf8');
const orderSource = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
const partsSource = readFileSync(new URL('../src/parts.tsx', import.meta.url), 'utf8');
const receiptSource = readFileSync(new URL('../src/app/receipt/[id].tsx', import.meta.url), 'utf8');
const adminLayout = readFileSync(new URL('../src/app/admin/_layout.tsx', import.meta.url), 'utf8');
const adminMore = readFileSync(new URL('../src/app/admin/more.tsx', import.meta.url), 'utf8');

assert.ok(!earningsSource.includes('PlanCard') && !earningsSource.includes('c.proTitle'), 'D-Earnings drops month-plan disclosure');
assert.ok(earningsSource.includes('c.earningsAfterCut') && earningsSource.includes('c.earningsHandInOffice') && earningsSource.includes('c.earningsTipsNote'), 'D-Earnings renders Wind 15% hero, Hand in at Wind office, and tips note');
assert.ok(earningsSource.includes('bucket.commission > 0 ? Math.round((bucket.commission / bucket.gross) * 100) : null'), 'D-Earnings never claims 15% when gross > 0 and commission <= 0');
assert.ok(partsSource.includes("profile?.mode !== 'shop' && user.role === 'customer'"), 'D-Account hides month-plan card for drivers');
assert.ok(!receiptSource.includes('proCommission'), 'D-Receipt shows the commission the order was charged');
assert.match(orderSource, /const rate = me\.plan === 'pro' \? me\.settings\.proCommission : me\.settings\.commission;/, 'a job opened from a notification promises the same earnings as the job board and the accept');
assert.match(adminLayout, /name="subscriptions".*href: null/, 'A-Subscriptions tab hidden in admin layout');
assert.ok(adminLayout.includes('(data?.pendingSubscriptions ?? 0)'), 'Approvals badge still counts legacy pending subscriptions while Approvals screen lists them');
assert.ok(!adminMore.includes('/admin/subscriptions'), 'A-Subscriptions link dropped from admin More');

assert.doesNotMatch(orderSource, /\(\) => router\.back\(\)/, 'a job opened from a link or a notification has no page behind it: giving it up goes home, not to "no longer available"');
assert.match(orderSource, /\{cancelled && <OrderEnded order=\{order\}/, 'a cancelled order says how it ended');

// 4. End-to-end API test: release reason & customer cancel reason validation and audit persistence
const dir = mkdtempSync(join(tmpdir(), 'wind-flow-views-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'ride,parcel';
delete process.env.OSRM_URL;
const { db, shutdown, server, promote, expireStaleDemand } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
try {
  const admin = await call('/auth/register', { body: { phone: '0599660000', name: 'Admin', password: 'password1234' } });
  await promote('0599660000');
  admin.token = (await call('/auth/login', { body: { phone: '0599660000', password: 'password1234' } })).token;
  const customer = await call('/auth/register', { body: { name: 'Nour', phone: '0599660001', password: 'password1234', consent: true } });
  const captain = await call('/auth/register', { body: { name: 'Ahmad', phone: '0599660002', password: 'password1234', consent: true, role: 'driver', vehicle: 'car', plate: '9-4410-91' } });
  await call(`/admin/users/${captain.user.id}/approve`, { token: admin.token, body: {} });

  const booking = { service: 'parcel', pickupCity: 'tulkarm', dropoffCity: 'nablus', option: 'small', shared: false, pickupNote: 'Gate', dropoffNote: 'University', contact: '0599660001', detail: 'Box', quotedPrice: 20 };
  const order = await call('/orders', { token: customer.token, body: booking });
  await call(`/jobs/${order.id}/accept`, { token: captain.token, body: {} });

  // Invalid release reason is rejected with 400
  const badRel = await call(`/orders/${order.id}/release`, { token: captain.token, body: { reason: 'bogus_reason' }, expect: 400 });
  assert.equal(badRel.error, 'invalid_input');

  // Valid breakdown release reason succeeds and persists audit event
  const released = await call(`/orders/${order.id}/release`, { token: captain.token, body: { reason: 'car_breakdown' } });
  assert.equal(released.ok, true);
  const relAudit = db.prepare("SELECT detail FROM security_events WHERE order_id = ? AND action = 'ORDER_RELEASED_BY_DRIVER'").get(order.id);
  assert.deepEqual(JSON.parse(relAudit.detail), { reason: 'car_breakdown' });

  // Invalid customer cancel reason is rejected with 400
  const badCancel = await call(`/orders/${order.id}/cancel`, { token: customer.token, body: { reason: 'not_valid' }, expect: 400 });
  assert.equal(badCancel.error, 'invalid_input');

  // Valid customer cancel reason succeeds and persists audit event
  const cancelled = await call(`/orders/${order.id}/cancel`, { token: customer.token, body: { reason: 'far' } });
  assert.equal(cancelled.status, 'cancelled');
  const cancelAudit = db.prepare("SELECT detail FROM security_events WHERE order_id = ? AND action = 'ORDER_CANCELLED_BY_CUSTOMER'").get(order.id);
  assert.deepEqual(JSON.parse(cancelAudit.detail), { reason: 'far' });

  // "The order was cancelled. Open Wind for details": the order names who ended it, with or without a reason, and never charged cash.
  const { endedLine, notCharged } = await import('../src/ended-line.ts');
  const book = () => call('/orders', { token: customer.token, body: booking });
  const seen = async (id, who, line) => {
    const read = await call(`/orders/${id}`, { token: who.token });
    assert.equal(read.status, 'cancelled');
    assert.equal(endedLine(read, who === customer), line);
    assert.equal(notCharged(read, who === customer), who === customer);
    if (line) for (const words of [copy.ar, copy.en]) assert.ok(words[line] && words.notCharged);
  };
  await seen(order.id, customer, 'endedByYou');
  const silent = await book();
  await call(`/orders/${silent.id}/cancel`, { token: customer.token, body: {} });
  await seen(silent.id, customer, 'endedByYou');
  const stopped = await book();
  await call(`/orders/${stopped.id}/cancel`, { token: admin.token, body: {} });
  await seen(stopped.id, customer, 'pickup_support_cancelled');
  await seen(silent.id, admin, 'pickup_customer_cancelled');
  const lapsed = await book();
  db.prepare('UPDATE orders SET created_at = created_at - 172800000, job_alerted_at = job_alerted_at - 172800000 WHERE id = ?').run(lapsed.id);
  await expireStaleDemand();
  await seen(lapsed.id, customer, 'endedNoCaptain');
  // An old cancelled order without an ORDER_EXPIRED event (e.g., partner cancel or legacy pre-audit cancel) stays unnamed rather than misreporting 'expired'.
  const legacyOld = await book();
  db.prepare("UPDATE orders SET status = 'cancelled', driver_id = NULL, created_at = created_at - 172800000, updated_at = ? WHERE id = ?").run(Date.now(), legacyOld.id);
  assert.equal((await call(`/orders/${legacyOld.id}`, { token: customer.token })).cancelledBy, undefined);
  // A failed pickup never reports cancelledBy even if driver_id is null on a historical row.
  const failedPickup = await book();
  db.prepare("UPDATE orders SET status = 'cancelled', driver_id = NULL, exception_reason = 'absent', created_at = created_at - 172800000, updated_at = ? WHERE id = ?").run(Date.now(), failedPickup.id);
  assert.equal((await call(`/orders/${failedPickup.id}`, { token: customer.token })).cancelledBy, undefined);
  assert.equal(endedLine({ cancelledBy: 'no_show' }, true), 'endedYouMissed');
  assert.equal(endedLine({ cancelledBy: 'no_show' }, false), 'endedRiderMissed');
  assert.equal(endedLine({}, true), null, 'an older cancel nobody recorded names nobody');
  assert.equal(notCharged({ paymentMethod: 'card', shop: undefined }, true), false, 'a paid rail is never called free here');
  assert.equal(notCharged({ paymentMethod: 'cash', cashPayer: 'sender', driverId: 4 }, true), false, 'the sender may already have paid at the door');
  assert.equal(notCharged({ paymentMethod: 'cash', cashPayer: 'sender', driverId: null, assignedAt: 1000 }, true), false, 'a previously assigned captain may have collected at pickup before releasing');
  assert.equal(notCharged({ paymentMethod: 'cash', cashPayer: 'sender', driverId: null, assignedAt: null }, true), true);

  console.log('flow views group 6: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
