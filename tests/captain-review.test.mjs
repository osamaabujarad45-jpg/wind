// A captain's application from sending it to its decision, as production runs it: corrected, refused with a reason, sent again, approved.
// Then what the car details are for, who is still without papers, what the papers rule does once the owner switches it on, answers that
// were lost on the way, and messages nobody has answered.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { productionServer } from './support/production.mjs';

const wind = await productionServer('captain-review');
const { call, persistence: db, password } = wind;
const hebronNoon = (() => { const day = new Date(); day.setUTCHours(10, 0, 0, 0); return day.getTime(); })();
try {
  const admin = await wind.owner();
  const review = async id => (await call('/admin/users?role=driver', admin)).find(user => user.id === id);
  const decision = ({ applicationId, revision, state }) => ({ expectedApplicationId: applicationId, expectedRevision: revision, expectedState: state });
  const car = { make: 'Hyundai Accent', colour: 'Grey', year: 2016, seats: 3, sharedRides: true };

  // 1. The admin sees what the applicant wrote, and a correction makes an approval of the old details miss.
  const applicant = await wind.register('0599350001', 'Synthetic Applicant');
  assert.equal((await call('/captain/application', applicant)).declined, false, 'nobody has applied yet');
  const apply = (plate, extra = {}) => call('/captain/application', applicant, { vehicle: 'car', plate, carDetails: car, ...extra });
  await apply('1-1111-11', { documents: { licence: { kind: 'reference', label: 'L-778' } } });
  const first = await review(applicant.id);
  assert.deepEqual(first.captainCar, car);
  assert.deepEqual(first.captainApproval.papers, { licence: 'L-778' });
  await apply('1-1111-11', { documents: { licence: { kind: 'reference', label: 'L-778' } } }); // sent again after a lost reply
  assert.equal((await review(applicant.id)).captainApproval.revision, first.captainApproval.revision, 'the same application changes nothing');
  await apply('1-1111-12');
  const corrected = await review(applicant.id);
  assert.equal(corrected.plate, '1-1111-12', 'a corrected plate is saved, not dropped');
  await call(`/admin/users/${applicant.id}/approve`, admin, decision(first.captainApproval), { expect: 409, error: 'user_changed' });

  // 2. The admin fixes a plate on the waiting application, from the list that shows the applicant as a captain.
  await call(`/admin/users/${applicant.id}`, admin, { name: corrected.name, phone: corrected.phone, email: null, role: 'driver', expectedRole: corrected.role,
    vehicle: 'car', plate: '1-1111-13' }, { method: 'PATCH' });
  const fixed = await review(applicant.id);
  assert.equal(fixed.plate, '1-1111-13');
  assert.equal(fixed.captainApproval.state, 'under_review', 'an edit does not approve anyone');
  assert.equal((await db.one('SELECT role FROM users WHERE id = ?', applicant.id)).role, 'customer');

  // 3. A refusal needs a reason, reaches the applicant once, and leaves a question of theirs waiting.
  await call('/support/messages', applicant, { body: 'How long does it take?', requestId: randomUUID() });
  const decline = (approval, reason) => ({ ...decision(approval), reason });
  await call(`/admin/users/${applicant.id}/decline`, admin, decline(fixed.captainApproval, 'no'), { expect: 400, error: 'reason_required' });
  await call(`/admin/users/${applicant.id}/decline`, admin, decline(first.captainApproval, 'The plate does not match'), { expect: 409, error: 'user_changed' });
  await call(`/admin/users/${applicant.id}/decline`, applicant, decline(fixed.captainApproval, 'The plate does not match'), { expect: 403 });
  const refusal = decline(fixed.captainApproval, 'The plate does not match the car');
  const answers = await Promise.all([1, 2].map(() => call(`/admin/users/${applicant.id}/decline`, admin, refusal)));
  assert.deepEqual(answers, [{ ok: true }, { ok: true }], 'the same refusal twice is one refusal');
  // Without a push the applicant would find only the empty form again: the app can say there is an answer, and only to them.
  const answered = async who => (await call('/captain/application', who)).declined;
  assert.deepEqual([await answered(applicant), await answered(admin)], [true, false]);
  const changed = { expect: 409, error: 'user_changed' };
  const refuse = (who, body, options) => call(`/admin/users/${who.id}/decline`, admin, body, options);
  await refuse(applicant, { ...refusal, reason: 'Different reason for the same car' }, changed);
  await refuse(applicant, { ...refusal, expectedRevision: refusal.expectedRevision - 1 }, changed);

  // A lost answer still replays after a different applicant's decision. The app omits expectedState.
  const other = await wind.register('0599350006', 'Synthetic Other Applicant');
  const otherApplication = async plate => {
    await call('/captain/application', other, { vehicle: 'car', plate });
    const { applicationId, revision } = (await review(other.id)).captainApproval;
    return { expectedApplicationId: applicationId, expectedRevision: revision, reason: 'Please check your registration' };
  };
  const previous = await otherApplication('4-4444-44');
  await refuse(other, previous);
  assert.deepEqual(await refuse(applicant, refusal), { ok: true });
  await refuse(other, refusal, changed);
  const events = () => db.all("SELECT id, detail FROM security_events WHERE action = 'CAPTAIN_APPLICATION_DECLINED' ORDER BY id");
  const logged = await events();
  assert.equal(logged.length, 2, 'one audit event per refusal');
  for (const row of logged) assert.ok(!row.detail.includes(refusal.reason) && !row.detail.includes(previous.reason));

  // Same revision and same reason, but a new application. The earlier decision cannot delete it or replay once it is decided.
  assert.equal(await answered(other), true);
  const newer = await otherApplication('5-5555-55');
  assert.equal(await answered(other), false, 'a new application waits: the old answer is over');
  assert.equal(newer.expectedRevision, previous.expectedRevision);
  assert.notEqual(newer.expectedApplicationId, previous.expectedApplicationId);
  await refuse(other, previous, changed);
  assert.equal((await review(other.id)).captainApproval.applicationId, newer.expectedApplicationId);
  await refuse(other, newer);
  await refuse(other, previous, changed);
  assert.deepEqual(await refuse(other, newer), { ok: true });

  // An older server recorded only the target and application. Its acknowledgement still belongs to the original reviewer.
  const legacy = JSON.stringify({ targetId: applicant.id, applicationId: refusal.expectedApplicationId });
  await db.run('UPDATE security_events SET detail = ?, actor_id = ? WHERE id = ?', legacy, other.id, logged[0].id);
  await refuse(applicant, refusal, changed);
  await db.run('UPDATE security_events SET actor_id = ? WHERE id = ?', admin.id, logged[0].id);
  assert.deepEqual(await refuse(applicant, refusal), { ok: true });
  assert.equal((await events()).length, 3);
  assert.deepEqual((await call('/support/thread', other)).messages.map(m => m.body), [previous.reason, newer.reason]);
  const inbox = await call('/support/thread', applicant);
  assert.deepEqual(inbox.messages.map(m => [m.fromStaff, m.body]), [[false, 'How long does it take?'], [true, 'The plate does not match the car']]);
  assert.equal((await call('/admin/support', admin))[0].waiting, true, 'their own question still waits for an answer');
  assert.equal(await review(applicant.id), undefined);
  assert.equal((await call('/me', applicant)).accountProfile.captain, null, 'the app offers the application again');
  await call(`/admin/users/${applicant.id}/approve`, admin, decision(fixed.captainApproval), { expect: 409, error: 'user_changed' });

  // 4. They apply again and are approved; riders and support then see the car the captain described.
  await apply('2-2222-22');
  await refuse(applicant, refusal, changed);
  await call(`/admin/users/${applicant.id}/approve`, admin, decision((await review(applicant.id)).captainApproval));
  const captain = await wind.login(applicant.phone);
  captain.revision = (await call('/session/captain/availability', captain, { online: true, expectedRevision: captain.revision })).accountProfile.revision;
  const customer = await wind.register('0599350002', 'Synthetic Customer');
  const order = await wind.book(customer, 'parcel');
  await call(`/jobs/${order.id}/accept`, captain, {});
  assert.equal((await call(`/orders/${order.id}`, customer)).driverCar, 'Hyundai Accent · Grey');
  assert.equal((await call(`/orders/${order.id}`, admin)).driverCar, 'Hyundai Accent · Grey');
  await db.run("UPDATE users SET plate = '9-9999-99' WHERE id = ?", applicant.id);
  assert.equal((await call(`/orders/${order.id}`, customer)).driverCar, undefined, 'another car is never described with the old colour');
  await db.run("UPDATE users SET plate = '2-2222-22' WHERE id = ?", applicant.id);
  await call(`/orders/${order.id}/release`, captain, { expectedStatus: 'assigned', requestId: randomUUID() });
  await call(`/orders/${order.id}/cancel`, customer, {});

  // 5. Papers stay optional, and the dashboard counts who has none. A bicycle has no papers to record.
  assert.equal((await call('/me', captain)).accountProfile.papersRefusal, null);
  const second = await wind.captain(admin, '0599350003');
  const rider = await wind.captain(admin, '0599350004');
  await db.run("UPDATE users SET vehicle = 'bicycle', plate = NULL WHERE id = ?", rider.id);
  assert.equal((await call('/admin/stats', admin)).captainsWithoutPapers, 2);
  const missing = async () => (await call('/admin/users?role=driver&papers=missing', admin)).map(user => user.id).sort();
  assert.deepEqual(await missing(), [captain.id, second.id].sort());
  const year = Date.now() + 365 * 86_400_000, reason = 'Seen at the office';
  const papers = ['driver_license', 'vehicle_registration', 'vehicle_inspection'].map(kind => ({ kind, validFrom: Date.now() - 86_400_000, expiresAt: year }));
  await call(`/admin/driver-docs/${second.id}`, admin, { plate: '3-3333-33', vehicleClass: 'car', validUntil: year, evidenceRef: 'WIND-2026-1', reason, checks: papers });
  assert.deepEqual(await missing(), [captain.id], 'recorded papers take a captain off the list');
  assert.equal((await call('/admin/stats', admin)).captainsWithoutPapers, 1);

  // 6. The day the owner makes papers a rule: the captain without them is told why the board is empty, the others work on.
  process.env.WIND_SQLITE_DRIVER_DOCS = 'required';
  try {
    const waiting = await wind.book(customer, 'parcel');
    const board = async who => (await call('/jobs?page=1', who)).jobs.map(job => job.id);
    assert.deepEqual(await board(captain), []);
    assert.equal((await call('/me', captain)).accountProfile.papersRefusal, 'driver_document_invalid');
    assert.deepEqual(await board(second), [waiting.id]);
    assert.equal((await call('/me', second)).accountProfile.papersRefusal, null);
    assert.deepEqual(await board(rider), [waiting.id], 'a bicycle is not stopped by a rule about car papers');
    await call(`/admin/driver-docs/${captain.id}`, admin, { plate: '2-2222-22', vehicleClass: 'car', validUntil: year, evidenceRef: 'WIND-2026-2', reason, checks: papers });
    assert.deepEqual(await board(captain), [waiting.id], 'recording the papers opens the board');
    await call(`/orders/${waiting.id}/cancel`, customer, {});
  } finally { delete process.env.WIND_SQLITE_DRIVER_DOCS; }

  // 7. Support searches with the number as WhatsApp shows it, or in Arabic digits.
  for (const q of ['+970599350002', '970 599 350 002', '٠٥٩٩٣٥٠٠٠٢', '350002'])
    assert.deepEqual((await call(`/admin/users?q=${encodeURIComponent(q)}`, admin)).map(user => user.id), [customer.id], q);

  // 8. The same decision sent again after a lost reply is answered, once; a different one is refused.
  const delivered = await wind.book(customer, 'parcel');
  await wind.deliver(second, delivered);
  await call(`/orders/${delivered.id}/dispute`, customer, { reason: 'The box arrived broken and wet' });
  const [dispute] = await call('/admin/disputes', admin);
  assert.equal((await call('/admin/stats', admin)).openDisputes, 1, 'the dashboard says a report waits');
  const settled = { resolution: 'Credit for the next order', creditShekels: 10 };
  for (let i = 0; i < 2; i++) assert.deepEqual(await call(`/admin/disputes/${dispute.id}/resolve`, admin, settled), { ok: true });
  assert.equal((await db.one('SELECT COUNT(*) AS n FROM promo_codes')).n, 1, 'one credit');
  await call(`/admin/disputes/${dispute.id}/resolve`, admin, { resolution: settled.resolution }, { expect: 409, error: 'cannot_resolve' });
  const ride = await wind.book(customer, 'ride', { contact: customer.phone });
  await call(`/jobs/${ride.id}/accept`, second, {});
  await call(`/orders/${ride.id}/sos`, customer, { kind: 'other', note: '' });
  const [incident] = await call('/admin/incidents', admin);
  for (let i = 0; i < 2; i++) assert.deepEqual(await call(`/admin/incidents/${incident.id}/resolve`, admin, { resolution: 'Spoke to both sides' }), { ok: true });
  await call(`/admin/incidents/${incident.id}/resolve`, admin, { resolution: 'Something else' }, { expect: 409, error: 'cannot_resolve' });

  // 9. A message nobody answered rings the duty phone again, by day, and stops once it is answered.
  const duty = await wind.register('0599350005', 'Synthetic Duty');
  const alert = await call('/admin/alert-account', admin);
  await call('/admin/alert-account', admin, { phone: duty.phone, expectedAccountId: alert.accountId, expectedSource: alert.source });
  const { p256dh, auth } = { p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') };
  await db.run('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, lang, created_at) VALUES (?, ?, ?, ?, ?, ?)', duty.id, 'https://fcm.googleapis.com/fcm/send/duty', p256dh, auth, 'ar', Date.now());
  const rings = async () => Number((await db.one("SELECT COUNT(*) AS n FROM push_outbox WHERE user_id = ? AND kind = 'attention'", duty.id)).n);
  const age = ms => db.run("UPDATE support_threads SET waiting_since = ? WHERE status = 'open' AND last_from = 'user'", hebronNoon - ms);
  const before = await rings();
  await age(30 * 60_000);
  assert.equal(await wind.remindSupport(hebronNoon), false, 'half an hour is not late');
  await age(2 * 3_600_000);
  assert.equal(await wind.remindSupport(hebronNoon + 13 * 3_600_000), false, 'nobody is woken at night');
  assert.equal(await wind.remindSupport(hebronNoon), true);
  assert.equal(await rings(), before + 1);
  assert.equal(await wind.remindSupport(hebronNoon + 60_000), false, 'not again within three hours');
  const [open] = await call('/admin/support', admin);
  await call(`/admin/support/${open.id}/reply`, admin, { body: 'Usually one day', requestId: randomUUID() });
  await db.run("DELETE FROM request_limits WHERE key LIKE 'support-reminder%'");
  assert.equal(await wind.remindSupport(hebronNoon), false, 'an answered message rings nobody');

  // 10. Someone signed out finds a way to reach Wind even when the app was built without a contact.
  assert.equal((await call('/auth/options', null)).supportUrl, 'mailto:help@wind-qa.invalid');

  // 11. Deleting the account takes the plate, the car and the paper numbers out of the log.
  await call('/me/delete', { ...captain }, { password });
  const log = await db.all("SELECT detail FROM security_events WHERE actor_id = ?", applicant.id);
  assert.ok(log.length > 2 && !log.some(row => /1111|2222|Hyundai|L-778/.test(row.detail)), JSON.stringify(log));
  console.log('captain review: corrections, refusals, papers, lost replies and waiting messages');
} finally { await wind.close(); }
