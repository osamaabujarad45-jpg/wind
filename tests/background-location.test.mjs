import assert from 'node:assert/strict';
import { clockProblem, deliverDriverFix, fixAge } from '../src/location-delivery.ts';
import { noteServerDate } from '../src/api-clock.ts';
const now = Date.now();
const fix = { timestamp: now, coords: { latitude: 32, longitude: 35, heading: -1, accuracy: 8000 } };
const original = { id: 'delivery', token: 'driver-token', actor: 2, orderId: 1 };
function harness() {
  let context = { ...original }, token = original.token, receipt = null;
  const posts = [], stops = [];
  const io = { context: async () => context, token: async () => token, receipt: async () => receipt,
    post: async (key, body) => { posts.push({ key, body }); return { status: 200, accepted: true }; },
    acknowledge: async value => { receipt = value; }, stop: async id => { stops.push(id); context = null; receipt = null; } };
  return { io, posts, stops, setContext: value => { context = value; }, setToken: value => { token = value; }, receipt: () => receipt };
}
{
  const h=harness();let monotonic=10_000;h.io.monotonic=()=>monotonic;
  await deliverDriverFix(fix,h.io,now);
  monotonic+=1_000;
  await deliverDriverFix({...fix,timestamp:now-60_000},h.io,now-60_000);
  assert.equal(h.posts.length,1,'rewinding the device clock cannot bypass the transport cadence');
  monotonic+=14_000;
  await deliverDriverFix({...fix,timestamp:now-46_000},h.io,now-46_000);
  assert.equal(h.posts.length,2,'fresh locations resume after a backward clock change');
  assert.equal(h.receipt().lastSentAt,now-46_000);
}
{
  const h = harness(); await deliverDriverFix(fix, h.io, now);
  assert.deepEqual(h.posts, [{ key: original.token, body: { latitude: 32, longitude: 35, age: 0 } }]);
  assert.equal(h.receipt().lastSentAt, now);
  await deliverDriverFix(fix, h.io, now + 1); assert.equal(h.posts.length, 1, 'duplicate cached fix cannot refresh freshness');
  await deliverDriverFix({ ...fix, timestamp: now + 20_000 }, h.io, now + 20_000);
  assert.equal(h.posts.length, 2, 'stationary but newly measured coordinates do refresh freshness');
}
{
  // Overlapping task callbacks: one upload per measurement, and an older fix never follows a newer one.
  const h = harness(); const late = { ...fix, timestamp: now + 1_000 };
  await Promise.all([deliverDriverFix(late, h.io, now + 1_000), deliverDriverFix(late, h.io, now + 1_000), deliverDriverFix(fix, h.io, now + 1_000)]);
  assert.equal(h.posts.length, 1); assert.equal(h.receipt().fixAt, now + 1_000);
}
{ // Moving fixes use five seconds; stationary fixes use fifteen, both above the two-second transport floor.
  const h = harness(),moving={...fix,coords:{...fix.coords,speed:3,accuracy:10}}; await deliverDriverFix(moving, h.io, now);
  await deliverDriverFix({ ...moving, timestamp: now + 1_500 }, h.io, now + 1_500); assert.equal(h.posts.length, 1, 'within 2 s: skipped');
  await deliverDriverFix({ ...moving, timestamp: now + 2_000 }, h.io, now + 2_000); assert.equal(h.posts.length, 1, 'moving cadence still applies after the floor');
  await deliverDriverFix({ ...moving, timestamp: now + 5_000 }, h.io, now + 5_000); assert.equal(h.posts.length, 2, 'moving fix after 5 s: sent');
  await deliverDriverFix({ ...fix, timestamp: now + 19_000 }, h.io, now + 19_000); assert.equal(h.posts.length, 2, 'stationary cadence waits 15 s');
  await deliverDriverFix({ ...fix, timestamp: now + 20_000 }, h.io, now + 20_000); assert.equal(h.posts.length, 3, 'stationary fix after 15 s: sent');
}
{ // Android reports bearing 0 and speed 0 when it has neither: a parked car sends no heading; a moving one does.
  const h = harness(); await deliverDriverFix({ ...fix, coords: { ...fix.coords, heading: 0, speed: 0 } }, h.io, now);
  await deliverDriverFix({ timestamp: now + 15_000, coords: { ...fix.coords, heading: 192, speed: 1.8, accuracy: 33 } }, h.io, now + 15_000); // indoor jitter
  await deliverDriverFix({ timestamp: now + 30_000, coords: { ...fix.coords, heading: 200, speed: 9, accuracy: 120 } }, h.io, now + 30_000); // coarse fix
  await deliverDriverFix({ timestamp: now + 35_000, coords: { ...fix.coords, heading: 200, speed: 9, accuracy: 10 } }, h.io, now + 35_000);
  assert.deepEqual(h.posts.map(p => p.body.heading), [undefined, undefined, undefined, 200]);
}
{
  const h = harness(); await deliverDriverFix({ ...fix, timestamp: now - 30_000 }, h.io, now);
  assert.equal(h.posts[0].body.age, 30_000, 'a late batch reports its real age so the API cannot treat it as current');
  await deliverDriverFix({ ...fix, timestamp: now + 15_000 }, h.io, now + 15_000); assert.equal(h.posts[1].body.age, 0);
}
for (const invalid of [{ ...fix, timestamp: now - 30_001 }, { ...fix, timestamp: now + 6_000 },
  { ...fix, coords: { latitude: NaN, longitude: 35 } }, { ...fix, coords: { latitude: 32, longitude: 181 } }]) {
  const h = harness(); await deliverDriverFix(invalid, h.io, now); assert.equal(h.posts.length, 0);
}
{
  const h = harness(); h.setContext(null); await deliverDriverFix(fix, h.io, now); assert.equal(h.posts.length, 0);
}
{
  const h = harness(); h.setToken('new-session'); await deliverDriverFix(fix, h.io, now);
  assert.equal(h.posts.length, 0); assert.deepEqual(h.stops, ['delivery']);
}
for (const status of [401, 403, 409]) {
  const h = harness(); h.io.post = async () => ({ status }); await deliverDriverFix(fix, h.io, now);
  assert.deepEqual(h.stops, ['delivery']); assert.equal(h.receipt(), null);
}
{
  const h = harness(); h.io.post = async () => { throw new Error('offline'); };
  await deliverDriverFix(fix, h.io, now); assert.equal(h.receipt().failed, true); assert.equal(h.receipt().lastSentAt, 0);
  h.io.post = async () => ({ status: 200 }); await deliverDriverFix({ ...fix, timestamp: now + 20_000 }, h.io, now + 20_000);
  assert.equal(h.receipt().failed, undefined);
}
{
  const h = harness(); h.io.post = async () => { h.setContext({ ...original, id: 'next-delivery' }); return { status: 200 }; };
  await deliverDriverFix(fix, h.io, now); assert.equal(h.receipt().lastSentAt, 0, 'late ACK cannot mark a replacement delivery as sharing');
}
{
  const h = harness(); h.io.post = async () => { h.setToken('new-session'); return { status: 200, accepted: true }; };
  await deliverDriverFix(fix, h.io, now);
  assert.deepEqual(h.stops, ['delivery']);assert.equal(h.receipt(),null,'late ACK after account change cannot preserve tracking authority');
}
{
  const h = harness(); h.io.post = async () => ({ status: 200, accepted: false });
  await deliverDriverFix(fix, h.io, now);
  assert.equal(h.receipt().lastSentAt, 0, 'ignored GPS must not falsely report sharing');
  h.io.post = async () => ({ status: 200, accepted: true });
  await deliverDriverFix(fix, h.io, now + 1_000);
  assert.equal(h.receipt().lastSentAt, 0, 'a rejected request still observes the transport floor');
  await deliverDriverFix({ ...fix, timestamp: now + 15_000 }, h.io, now + 15_000);
  assert.equal(h.receipt().fixAt, now + 15_000, 'a fresh sample after the cadence can be accepted');
  h.io.post = async () => ({ status: 200, accepted: false });
  await deliverDriverFix({ ...fix, timestamp: now + 30_000 }, h.io, now + 30_000);
  assert.equal(h.receipt().lastSentAt, now + 15_000, 'ignored GPS cannot refresh an older receipt');
}
{
  const h = harness(); let reads = 0;
  h.io.context = async () => ++reads === 1 ? original : null;
  await deliverDriverFix(fix, h.io, now); assert.equal(h.posts.length, 0, 'logout during secure-storage reads prevents upload');
}
// F9: a phone whose clock is wrong still shares, whichever clock its fixes carry; F8 and F10: a refused fix says why.
{
  const minutes = 60_000;
  for (const wrong of [-600, -60, -20, 20, 60, 600].map(s => s * 1_000)) {
    const phone = now + wrong, offset = -wrong;
    assert.equal(fixAge(now, phone, offset), 0, `satellite time, phone clock ${wrong / 1_000} s out`);
    assert.equal(fixAge(phone, phone, offset), 0, `phone time, phone clock ${wrong / 1_000} s out`);
  }
  assert.equal(fixAge(now - 20_000, now, 0), 20_000); assert.equal(fixAge(now - 30_001, now, 0), null); assert.equal(fixAge(now + 6_000, now, 0), null);
  assert.equal(fixAge(now - 3 * minutes, now + 10 * minutes, -10 * minutes), null, 'an old fix is old on both clocks');
  assert.equal(fixAge(NaN, now, 0), null);
  assert.equal(clockProblem(0), undefined); assert.equal(clockProblem(20_000), undefined); assert.equal(clockProblem(-10 * minutes), 'clock');
}
{
  const h = harness(), phone = now + 600_000; // the phone runs 10 minutes fast, and the server has said so
  noteServerDate(new Date(now).toUTCString(), phone);
  await deliverDriverFix(fix, h.io, phone); assert.equal(h.posts.length, 1); assert.ok(h.posts[0].body.age <= 1_000, 'satellite time is judged by the server clock');
  await deliverDriverFix({ ...fix, timestamp: now - 300_000 }, h.io, phone + 20_000);
  assert.equal(h.posts.length, 1); assert.equal(h.receipt().problem, 'clock');
  await deliverDriverFix({ ...fix, timestamp: now + 40_000 }, h.io, phone + 40_000);
  assert.equal(h.posts.length, 2); assert.equal(h.receipt().problem, undefined, 'the next accepted fix clears it');
  noteServerDate(new Date(now).toUTCString(), now);
}
{
  const h = harness(); let writes = 0; const save = h.io.acknowledge; h.io.acknowledge = async value => { writes++; await save(value); };
  for (let i = 0; i < 5; i++) await deliverDriverFix({ ...fix, mocked: true, timestamp: now + i * 3_000 }, h.io, now + i * 3_000);
  assert.equal(h.posts.length, 0); assert.equal(h.receipt().problem, 'mock'); assert.equal(writes, 1, 'written once, not for every refused fix');
  await deliverDriverFix({ ...fix, timestamp: now - 60_000 }, h.io, now); assert.equal(h.receipt().problem, 'mock', 'an old fix explains nothing new');
  h.io.post = async () => ({ status: 200, accepted: false, reason: 'outside_area' });
  await deliverDriverFix({ ...fix, timestamp: now + 20_000 }, h.io, now + 20_000); assert.equal(h.receipt().problem, 'gps');
  h.io.post = async () => ({ status: 200, accepted: false });
  await deliverDriverFix({ ...fix, timestamp: now + 40_000 }, h.io, now + 40_000); assert.equal(h.receipt().problem, 'gps', 'still nothing accepted');
  h.io.post = async () => { throw new Error('offline'); };
  await deliverDriverFix({ ...fix, timestamp: now + 60_000 }, h.io, now + 60_000); assert.equal(h.receipt().problem, undefined, 'the network is now the reason');
}
console.log('PASS background location authority, freshness, stationary updates, expiry, retry and late callbacks');
