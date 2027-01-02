// The app's own client modules talking to the production-mode server over the mobile network real users have: connections that die
// before or after the server acted, answers cut half way, edge pages, latency, a phone an hour off, an app killed mid-command.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import { after, before, test } from 'node:test';
import { badNetwork, phone } from './support/bad-network.mjs';
import { productionServer } from './support/production.mjs';

let kit, net, admin;
const captains = [];
const pin = { latitude: 32.3104, longitude: 35.0286 }, moved = { latitude: 32.3114, longitude: 35.0296 }, far = { latitude: 32.2211, longitude: 35.2544 };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const detail = id => `/orders/${id}?capacityProtocol=1&recoveryProtocol=1&liveProtocol=1`;
const rows = (sql, ...args) => kit.persistence.all(sql, ...args);
let people = 10;
const customer = () => kit.register(`05996900${people++}`, 'Synthetic Customer');

before(async () => {
  kit = await productionServer('weak-network');
  net = await badNetwork(kit.origin);
  admin = await kit.owner();
  for (let i = 0; i < 6; i++) captains.push(await kit.captain(admin, `059969005${i}`));
});
after(async () => { net.close(); await kit.close(); });

/** Everything a write can leave behind, without the clock columns a harmless resend may touch. */
async function world() {
  const all = {};
  for (const table of ['orders', 'order_offers', 'order_messages', 'order_releases', 'order_disputes', 'safety_incidents', 'pickup_changes',
    'destination_changes', 'order_actions', 'order_commands', 'push_outbox', 'security_events', 'ledger_entries', 'user_places']) {
    const found = await rows(`SELECT * FROM ${table}`).catch(() => null);
    if (found) all[table] = found.map(row => { for (const key of ['updated_at', 'version', 'created_at', 'revision', 'job_alerted_at']) delete row[key];
      if (table === 'push_outbox') return `${row.kind}:${row.user_id}:${row.order_id}`; return row; });
  }
  return JSON.parse(JSON.stringify(all));
}
const faults = ['drop-reply', 'cut-body', { kind: 'page-after', status: 502 }, { kind: 'page-after', status: 504 }];
let turn = 0;
/** The server acts, the phone never hears it, the person taps again. Nothing happens twice and the second answer is a success. */
async function lostReply(who, what, path, body, method) {
  const fault = faults[turn++ % faults.length], label = `${what} (${fault.kind ?? fault})`;
  net.next(fault, path.replace(/[?].*/, ''), 2); // two: a request the app repeats by itself loses both answers
  const first = await who.say(() => who.api(path, body, method));
  assert.ok(first.error === 'network' || first.status >= 500, `${label}: an unheard answer is never reported as a refusal, got ${first.error} ${first.status}`);
  net.heal();
  const done = await world();
  const again = await who.say(() => who.api(path, body, method));
  assert.equal(again.error, undefined, `${label}: the same tap again must not be refused`);
  assert.deepEqual(await world(), done, `${label}: the second one changes nothing and rings nobody`);
  return again.reply;
}

for (const service of ['parcel', 'ride']) test(`${service}: every step survives a lost answer and happens once`, async () => {
  const me = await customer(), rider = await phone(net.origin, me);
  const first = await phone(net.origin, captains[0]), second = await phone(net.origin, captains[1]);
  for (const [who, token] of [[rider, 'a'], [first, 'b'], [second, 'c']])
    await lostReply(who, 'push registration', '/push/native/register', { expoPushToken: `ExponentPushToken[${token.repeat(22)}]`, deviceId: randomUUID(), platform: 'android', lang: 'ar' });
  const form = kit.booking(service, { contact: me.phone, pickupPoint: pin, dropoffPoint: far, pricing: 'smart' });
  const { price } = await kit.call('/price', me, form);
  const before = await world();
  const order = await lostReply(rider, 'booking', '/orders', { ...form, quotedPrice: price });
  assert.equal((await world()).orders.length, before.orders.length + 1, 'one booking');
  const at = `/orders/${order.id}`;
  await lostReply(rider, 'pickup pin while searching', `${at}/pickup`, { point: moved });
  await lostReply(rider, 'search again', `${at}/search-again`, {});
  await lostReply(first, 'offer', `/jobs/${order.id}/offer`, { price: price + 1 });
  await lostReply(first, 'withdrawn offer', `/jobs/${order.id}/offer`, undefined, 'DELETE');
  await first.api(`/jobs/${order.id}/offer`, { price: price + 1 });
  await lostReply(rider, 'declined offer', `${at}/offers/${captains[0].id}/decline`, {});

  // The captain's offer lands, its answer does not, and the customer takes it before the captain taps again.
  net.next('drop-reply', `/jobs/${order.id}/offer`);
  assert.equal((await first.say(() => first.api(`/jobs/${order.id}/offer`, { price: price + 1 }))).error, 'network');
  const [offer] = (await rider.api(at)).offers;
  await lostReply(rider, 'accepted offer', `${at}/offers/${captains[0].id}/accept`, { expectedPrice: offer.price, expectedRevision: offer.revision });
  const won = await first.api(`/jobs/${order.id}/offer`, { price: price + 1 });
  assert.deepEqual([won.driverId, won.status], [captains[0].id, 'assigned'], 'the captain is given their job, not told someone else took it');
  assert.equal((await first.say(() => first.api(`/jobs/${order.id}/offer`, undefined, 'DELETE'))).error, 'order_changed', 'nor told so when they withdraw too late');
  assert.equal((await second.say(() => second.api(`/jobs/${order.id}/offer`, { price }))).status, 404, 'another captain still learns nothing about it');

  await lostReply(first, 'release', `${at}/release`, { reason: 'traffic' });
  await lostReply(second, 'accepted job', `/jobs/${order.id}/accept`, {});
  // The captain answers a change before the customer's resend arrives.
  await lostReply(rider, 'pickup pin with a captain', `${at}/pickup`, { point: pin });
  const { pendingPickup } = await rider.api(at);
  await lostReply(second, 'pickup answer', `${at}/pickup/decision`, { id: pendingPickup.id, decision: 'accept' });
  assert.equal((await rider.api(`${at}/pickup`, { point: pin })).pickupPoint.latitude, pin.latitude, 'the accepted pin is a success, not "unchanged"');
  assert.equal((await rider.say(() => rider.api(`${at}/pickup`, { point: { ...pin, latitude: pin.latitude + 1 } }))).error !== undefined, true);
  const quote = await rider.api(`${at}/destination/quote`, { city: 'ramallah', note: 'Clock square', point: null });
  await lostReply(rider, 'destination request', `${at}/destination/propose`, { id: quote.id });
  await lostReply(second, 'destination answer', `${at}/destination/decision`, { id: quote.id, decision: 'accept' });
  assert.equal((await rider.api(`${at}/destination/propose`, { id: quote.id })).dropoffCity, 'ramallah', 'the accepted destination is a success, not "expired"');
  if (service === 'parcel') await lostReply(rider, 'recipient', `${at}/recipient`, { recipientName: 'Synthetic Neighbour', recipientPhone: '0599690099' });
  const activeAssignment = await rider.api(at);
  const expectedAssignment = `${activeAssignment.driverId}:${activeAssignment.assignedAt}`;
  await lostReply(rider, 'message', `${at}/messages`, { body: 'I am at the west door', requestId: randomUUID(), expectedAssignment });
  await lostReply(second, 'message back', `${at}/messages`, { body: 'Two minutes', requestId: randomUUID(), expectedAssignment });
  net.next('drop-reply', '/share');
  await rider.say(() => rider.api(`${at}/share`, {}));
  assert.match((await rider.api(`${at}/share`, {})).path, /^\/track\//, 'a link nobody received is replaced by one that works');
  assert.equal((await second.api('/location', { ...pin, age: 0, accuracy: 5 })).accepted, true);
  let mine = await second.api(detail(order.id));
  const assignment = { expectedAssignmentEpoch: mine.recovery.assignmentEpoch };
  if (service === 'ride') {
    await lostReply(second, 'arrival', `${at}/arrive`, assignment);
    await lostReply(rider, 'extra waiting time', `${at}/ride/grace-extension`, assignment);
  }
  await lostReply(second, 'arrived step', `${at}/advance`, { expectedStatus: 'assigned', requestId: randomUUID() });
  let seen = await rider.api(at);
  const code = seen.pickupCode ?? seen.ride?.boardingCode;
  await lostReply(second, 'pickup step', `${at}/advance`, { expectedStatus: 'at_pickup', requestId: randomUUID(), ...(code && { code }) });
  await lostReply(rider, 'safety report', `${at}/sos`, { kind: 'other', note: '' });
  assert.equal((await rows('SELECT 1 FROM safety_incidents WHERE order_id = ?', order.id)).length, 1);
  const [incident] = await rows('SELECT id FROM safety_incidents WHERE order_id = ?', order.id);
  await kit.call(`/admin/incidents/${incident.id}/resolve`, admin, { resolution: 'Synthetic check closed' });
  mine = await second.api(detail(order.id)); seen = await rider.api(at);
  const finished = await lostReply(second, 'delivery step', `${at}/advance`, { expectedStatus: 'in_transit', requestId: randomUUID(),
    expectedProofVersion: mine.proofVersion, code: seen.handoverCode, ...(service === 'parcel' && { collectedCents: Math.round((seen.price - seen.discount) * 100) }) });
  assert.equal(finished.status, 'completed');
  await lostReply(rider, 'rating', `${at}/rate`, { rating: 5 });
  await lostReply(second, 'customer rating', `${at}/rate`, { customerRating: 4 });
  await lostReply(rider, 'problem report', `${at}/dispute`, { reason: 'It came later than agreed' });

  const next = await kit.book(me, service, { contact: me.phone });
  await lostReply(rider, 'cancellation', `/orders/${next.id}/cancel`, { reason: 'plans' });
  if (service !== 'parcel') return;
  const failed = await kit.book(me, 'parcel', { contact: me.phone });
  await kit.drive(captains[2], failed, ['assigned']);
  const third = await phone(net.origin, captains[2]);
  assert.equal((await lostReply(third, 'failed pickup', `/orders/${failed.id}/exception`,
    { reason: 'absent', note: '', requestId: randomUUID(), expectedStatus: 'at_pickup', expectedProofVersion: null })).status, 'cancelled');
});

test('one drop is not the end: what is safe to repeat gets through by itself, anything else asks the person', async () => {
  const me = await customer(), rider = await phone(net.origin, me);
  const booked = await kit.book(me, 'parcel', { contact: me.phone });
  await kit.drive(captains[3], booked, ['assigned']);
  for (const fault of ['drop-request', 'drop-reply', 'cut-body']) {
    net.next(fault, '/messages');
    const requestId = randomUUID();
    await rider.api(`/orders/${booked.id}/messages`, { body: `Said over ${fault}`, requestId });
    assert.equal((await rows('SELECT 1 FROM order_messages WHERE request_id = ?', requestId)).length, 1);
  }
  net.next('drop-request', '/sos');
  assert.equal((await rider.api(`/orders/${booked.id}/sos`, { kind: 'accident', note: '' })).safetyHold, true, 'a safety report is not lost to one dropped connection');
  net.next('cut-body', `/orders/${booked.id}`);
  assert.equal((await rider.api(`/orders/${booked.id}`)).id, booked.id, 'a half answer is read again');
  net.seen.length = 0;
  net.next('drop-request', '/rate');
  assert.equal((await rider.say(() => rider.api(`/orders/${booked.id}/rate`, { rating: 5 }))).error, 'network');
  assert.equal(net.seen.length, 1, 'a write without its own id is sent once per tap');
});

test('a page from a proxy decides nothing: a saved command survives it', async () => {
  const me = await customer(), captain = captains[3];
  await clear(captain);
  const booked = await kit.book(me, 'parcel', { contact: me.phone });
  await kit.call(`/jobs/${booked.id}/accept`, captain, {});
  const device = await phone(net.origin, captain), { recoverDriverAction } = await device.use('driver-recovery.ts');
  for (const status of [403, 404, 502]) {
    const seen = await device.api(detail(booked.id));
    net.next({ kind: 'page-before', status }, '/advance');
    const told = await device.say(() => recoverDriverAction(captain.id, seen, 'advance', {}));
    assert.deepEqual([told.error, told.status], ['server_error', 502], `an edge ${status} is not Wind's refusal`);
    assert.ok([...device.disk.keys()].some(key => key.endsWith('.command')), `the step is still saved after an edge ${status}`);
  }
  const seen = await device.api(detail(booked.id));
  assert.equal((await recoverDriverAction(captain.id, seen, 'advance', {})).state, 'applied', 'the next tap finishes that very step');
  assert.equal((await rows('SELECT 1 FROM order_actions WHERE order_id = ?', booked.id)).length, 1);
});

/** Ends whatever a captain still carries from an earlier part of this file. */
async function clear(captain) {
  for (const { id } of await rows("SELECT id FROM orders WHERE driver_id = ? AND status IN ('assigned','at_pickup','in_transit','on_hold','returning')", captain.id))
    await kit.persistence.run("UPDATE orders SET status = 'completed', completed_at = updated_at WHERE id = ?", id);
}

test('captain step: tapped again after a lost answer it is the same step, and it survives the app being killed', async () => {
  const me = await customer(), captain = captains[3];
  await clear(captain);
  const booked = await kit.book(me, 'parcel', { contact: me.phone });
  await kit.call(`/jobs/${booked.id}/accept`, captain, {});
  const device = await phone(net.origin, captain), { recoverDriverAction } = await device.use('driver-recovery.ts');
  let seen = await device.api(detail(booked.id));
  net.seen.length = 0;
  net.next('drop-reply', '/advance', 2);
  assert.equal((await device.say(() => recoverDriverAction(captain.id, seen, 'advance', {}))).error, 'network');
  assert.equal(net.seen.filter(line => line.includes('/actions/')).length, 0, 'a command that never left the phone has no receipt to wait for');
  net.heal();
  const again = await recoverDriverAction(captain.id, seen, 'advance', {});
  assert.equal(again.state, 'applied', 'not "your earlier action went first, repeat this one": repeating it would be the next step');
  assert.equal((await rows('SELECT status FROM orders WHERE id = ?', booked.id))[0].status, 'at_pickup');

  // The next step is lost on the way in, the app is killed, and the phone opens the order again.
  seen = await device.api(detail(booked.id));
  const { pickupCode: code } = await kit.call(`/orders/${booked.id}`, me);
  net.next('drop-request', '/advance', 2);
  assert.equal((await device.say(() => recoverDriverAction(captain.id, seen, 'advance', code ? { code } : {}))).error, 'network');
  net.heal();
  const reopened = await phone(net.origin, captain, { disk: device.disk });
  const recovered = await (await reopened.use('driver-recovery.ts')).recoverDriverAction(captain.id, await reopened.api(detail(booked.id)));
  assert.equal(recovered.state, 'applied');
  assert.equal((await rows('SELECT status FROM orders WHERE id = ?', booked.id))[0].status, 'in_transit');
  assert.equal((await rows('SELECT 1 FROM order_actions WHERE order_id = ?', booked.id)).length, 2, 'two steps, two actions');

  // Lost, applied, and the screen has already moved on: the same button now means the next step, so the earlier one is named.
  net.next('drop-reply', '/exception', 2);
  seen = await reopened.api(detail(booked.id));
  const report = { reason: 'absent', note: '' };
  assert.equal((await reopened.say(async () => (await reopened.use('driver-recovery.ts')).recoverDriverAction(captain.id, seen, 'exception', report))).error, 'network');
  net.heal();
  const later = await (await reopened.use('driver-recovery.ts')).recoverDriverAction(captain.id, await reopened.api(detail(booked.id)), 'exception', report);
  assert.equal(later.state, 'previous');
});

test('two phones at once end in one state', async () => {
  const me = await customer(), here = await phone(net.origin, me), tablet = await phone(net.origin, me);
  const [one, two] = [captains[4], captains[5]], a = await phone(net.origin, one), b = await phone(net.origin, two);
  net.fault = () => ({ kind: 'slow', up: 120 + Math.round(Math.random() * 120), down: 80 });
  // A double tap on Request: the same command twice in flight.
  const form = kit.booking('parcel', { contact: me.phone }), { price } = await kit.call('/price', me, form);
  const twice = await Promise.all([here, here, tablet].map(who => who.api('/orders', { ...form, quotedPrice: price })));
  assert.equal(new Set(twice.map(order => order.id)).size, 1);
  const { id } = twice[0];
  // Two captains take one job.
  const taken = await Promise.all([a, b].map(who => who.say(() => who.api(`/jobs/${id}/accept`, {}))));
  assert.equal(taken.filter(answer => answer.reply).length, 1);
  assert.ok(['already_taken', 'not_found'].includes(taken.find(answer => answer.error).error));
  const winner = taken[0].reply ? a : b, order = await winner.api(detail(id));
  assert.equal(order.driverId, winner.person.id);
  // The captain steps forward while the customer cancels: either the step or the cancellation, never both.
  const [step, cancelled] = await Promise.all([winner.say(() => winner.api(`/orders/${id}/advance`, { expectedStatus: 'assigned', requestId: randomUUID() })),
    here.say(() => here.api(`/orders/${id}/cancel`, {}))]);
  const [{ status, driver_id: held }] = await rows('SELECT status, driver_id FROM orders WHERE id = ?', id);
  assert.ok(step.reply || cancelled.reply);
  assert.equal(status, cancelled.reply ? 'cancelled' : 'at_pickup');
  const [forCustomer, forCaptain] = [await here.api(`/orders/${id}`), await winner.say(() => winner.api(`/orders/${id}`))];
  assert.equal(forCustomer.status, status);
  if (held) assert.equal(forCaptain.reply.status, status);

  // A captain signed in on two devices presses the same step with two different ids.
  await clear(one);
  const other = await kit.book(me, 'parcel', { contact: me.phone });
  await kit.call(`/jobs/${other.id}/accept`, one, {});
  const a2 = await phone(net.origin, one);
  const steps = await Promise.all([a, a2].map(who => who.say(() => who.api(`/orders/${other.id}/advance`, { expectedStatus: 'assigned', requestId: randomUUID() }))));
  assert.deepEqual(steps.map(answer => answer.error ?? answer.reply.status).sort(), ['at_pickup', 'order_changed']);
  // The customer accepts two captains' offers from two devices.
  await clear(one); await clear(two);
  const ride = kit.booking('ride', { contact: me.phone, pricing: 'smart' });
  const open = await kit.call('/orders', me, { ...ride, quotedPrice: (await kit.call('/price', me, ride)).price });
  for (const who of [a, b]) await who.api(`/jobs/${open.id}/offer`, { price: open.price });
  const picks = await Promise.all([[here, one], [tablet, two]].map(([who, captain]) => who.say(() => who.api(`/orders/${open.id}/offers/${captain.id}/accept`, { expectedPrice: open.price }))));
  assert.equal(picks.filter(answer => answer.reply).length, 1);
  assert.equal((await rows("SELECT 1 FROM orders WHERE id = ? AND status = 'assigned'", open.id)).length, 1);
  net.heal();
});

test('screens catch up when the network returns, and show the last known order until then', async t => {
  const me = await customer(), rider = await phone(net.origin, me);
  const booked = await kit.book(me, 'parcel', { contact: me.phone });
  await rider.api('/orders');
  const screen = (path, pollMs) => {
    const view = rider.state.react = { slots: [], cursor: 0, focus: null };
    const render = () => { rider.state.react = view; view.cursor = 0; return rider.useApi(path, pollMs); };
    render();
    const close = view.focus();
    t.after(close);
    return { render, close };
  };
  net.fault = () => 'drop-request';
  const order = screen(detail(booked.id), 4_000);
  await pause(1_000); // the first try and its one repeat
  let shown = order.render();
  assert.equal(shown.error, 'network', 'the screen says it is not updating');
  assert.equal(shown.data?.id, booked.id, 'and shows the order as this phone last knew it');
  assert.equal(shown.data.handoverCode, booked.handoverCode, 'with the code the captain will ask for');
  const foreign = screen(detail(booked.id + 999), 4_000);
  await pause(1_000);
  assert.equal(foreign.render().data, undefined, 'an order this phone never read is not invented');
  foreign.close();

  await kit.call(`/orders/${booked.id}/cancel`, me, {});
  net.heal(); net.seen.length = 0;
  const from = Date.now();
  await rider.api('/me'); // any request that gets through, as the account read or another screen
  await pause(300);
  shown = order.render();
  assert.equal(shown.data.status, 'cancelled', `caught up ${Date.now() - from} ms after the network came back, not at the end of the back-off`);
  assert.equal(shown.error, undefined);
  order.close();
  assert.equal(rider.nextPollDelayMs(4_000, 6, undefined, 20_000), 20_000);

  // Another session on this phone never sees it.
  rider.configureApi(captains[0].token, () => {});
  net.fault = () => 'drop-request';
  const next = screen(detail(booked.id), 4_000);
  await pause(1_000);
  assert.equal(next.render().data, undefined);
  next.close(); net.heal();
});

test('a phone whose clock is an hour off books, steps and keeps its records across an offline launch', async () => {
  for (const clockMs of [-3_600_000, 3_600_000]) {
    const me = await customer(), rider = await phone(net.origin, me, { clockMs });
    const { newBooking, orderRequest } = await rider.use('booking.ts');
    await rider.api('/me');
    assert.ok(Math.abs(rider.serverOffset() + clockMs) < 5_000);
    const { requestId: _unused, ...form } = kit.booking('parcel', { contact: me.phone, pickupPoint: null });
    const order = await rider.api('/orders', orderRequest(newBooking({ ...form, quotedPrice: (await rider.api('/price', form)).price })));
    assert.equal(order.status, 'searching');
    const offline = await rider.use('offline-recovery.ts');
    offline.configureRecoveryActor({ id: me.id, role: 'customer', status: 'active' });
    await rider.api('/orders'); await offline.cacheOrderSummaries([order]);
    net.fault = () => 'drop-request';
    const relaunched = await phone(net.origin, me, { disk: rider.disk, clockMs });
    const summary = await (await relaunched.use('offline-recovery.ts')).savedOfflineSummary();
    assert.deepEqual(summary?.orders.map(saved => saved.id), [order.id], `clock ${clockMs}: the offline launch still knows the order`);
    net.heal();
  }
  const captain = captains[4];
  await clear(captain);
  const me = await customer(), booked = await kit.book(me, 'parcel', { contact: me.phone });
  await kit.call(`/jobs/${booked.id}/accept`, captain, {});
  const fast = await phone(net.origin, captain, { clockMs: 3_600_000 }), { recoverDriverAction } = await fast.use('driver-recovery.ts');
  assert.equal((await recoverDriverAction(captain.id, await fast.api(detail(booked.id)), 'advance', {})).order.status, 'at_pickup');
});

test('a profile switch whose answer was lost is noticed at the first refused write', async () => {
  const captain = captains[5];
  await clear(captain);
  const device = await phone(net.origin, captain), signals = await device.use('api-signals.ts');
  let told = 0;
  signals.subscribeModeChanged(() => told++);
  net.next('drop-reply', '/session/mode');
  assert.equal((await device.say(() => device.api('/session/mode', { mode: 'personal', expectedRevision: captain.revision }))).error, 'network');
  assert.equal((await device.say(() => device.api('/driver/heading', { city: null }))).error, 'mode_changed');
  assert.equal(told, 1, 'the session reads its account now instead of refusing every tap until the next minute');
});

test('answers are small enough for slow data, and a restart does not freeze the screens', async () => {
  const me = await customer();
  for (let i = 0; i < 8; i++) await kit.call(`/orders/${(await kit.book(me, 'parcel', { contact: me.phone })).id}/cancel`, me, {});
  const raw = headers => new Promise((resolve, reject) => {
    const socket = connect(new URL(kit.origin).port, '127.0.0.1'), parts = [];
    socket.on('data', part => parts.push(part)).on('close', () => resolve(Buffer.concat(parts))).on('error', reject);
    socket.write(`GET /api/orders HTTP/1.1\r\nHost: x\r\nConnection: close\r\nX-Wind-Client: 10120\r\nAuthorization: Bearer ${me.token}\r\n${headers}\r\n`);
  });
  const plain = await raw(''), packed = await raw('Accept-Encoding: gzip\r\n');
  assert.ok(!/content-encoding/i.test(plain.toString('latin1')), 'a client that cannot unpack gets plain JSON');
  for (const encoding of ['gzip;q=0', 'br, gzip; q=0.000, *;q=1', 'other-gzip']) {
    const refused = await raw('Accept-Encoding: ' + encoding + '\r\n');
    assert.doesNotMatch(refused.toString('latin1'), /Content-Encoding:/i, encoding);
  }
  assert.match(plain.toString('latin1'), /Vary: Accept-Encoding\r\n/i);
  const mixed = await raw('Accept-Encoding: br, GZip; q=0.8\r\n');
  assert.match(mixed.toString('latin1'), /Content-Encoding: gzip\r\n/i);
  assert.match(packed.toString('latin1'), /Content-Encoding: gzip\r\n/);
  assert.ok(packed.length < plain.length / 3, `${packed.length} of ${plain.length} bytes`);
  assert.ok(kit.server.keepAliveTimeout > 120_000, "longer than a reverse proxy's two idle minutes, or a write meets a closing connection");
  assert.ok(kit.server.requestTimeout > 60_000, 'a photo has the time the app gives it');

  // A request that was already on its way when the server began to stop.
  const socket = connect(new URL(kit.origin).port, '127.0.0.1');
  socket.write('GET /api/ping HTTP/1.1\r\nHost: x\r\n');
  await pause(50);
  const answer = new Promise(resolve => { let text = ''; socket.on('data', part => { text += part; }).on('close', () => resolve(text)); });
  const stopping = kit.shutdown();
  socket.write('\r\n');
  const text = await answer;
  assert.match(text, /^HTTP\/1\.1 503 /);
  assert.match(text, /Retry-After: 5\r\n/i, 'phones come back in seconds, not after a minute');
  await stopping;
  kit.shutdown = async () => {};
});
