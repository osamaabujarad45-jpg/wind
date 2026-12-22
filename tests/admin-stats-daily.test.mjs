// Daily revenue follows local calendar days even when the clock crosses DST.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-stats-days-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.TZ = 'America/New_York';
const RealDate = Date;
const fixedNow = RealDate.parse('2026-11-04T17:00:00Z');
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [fixedNow])); }
  static now() { return fixedNow; }
};
const { shutdown, server, db, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
try {
  const admin = await call('/auth/register', { body: { phone: '0599700201', name: 'Admin', password: 'secret1' } });
  await promote('0599700201');
  admin.token = (await call('/auth/login', { body: { phone: '0599700201', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599700202', name: 'Customer', password: 'secret1' } });
  const gone = await call('/auth/register', { body: { phone: '0599700203', name: 'Gone', password: 'secret1' } });
  await call('/me/delete', { token: gone.token, body: { password: 'secret1' } });
  assert.equal(db.prepare('SELECT phone FROM users WHERE id = ?').get(gone.user.id).phone, `deleted-${gone.user.id}`);
  await call('/auth/register', { body: { phone: '0599700204', name: 'Partner', password: 'secret1' } });
  db.prepare("UPDATE users SET phone = 'partner:souq' WHERE phone = '0599700204'").run();
  const order = db.prepare(`INSERT INTO orders(customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,commission,status,created_at,updated_at,completed_at)
    VALUES(?,'parcel',0,'ramallah','nablus','Shop','Home','0599700202','Box','small',0,20,?,'completed',?,?,?)`);
  const addOrder = (time, commission) => order.run(customer.user.id, commission, fixedNow, fixedNow, RealDate.parse(time));
  addOrder('2026-11-01T04:30:00Z', 5); // 00:30 before the clock change
  addOrder('2026-11-01T05:30:00Z', 7); // 01:30 before the clock change
  addOrder('2026-11-01T06:30:00Z', 11); // 01:30 after the clock change
  addOrder('2026-11-02T05:00:00Z', 13); // next local midnight
  addOrder('2026-10-22T03:59:59Z', 17); // before the first local day
  addOrder('2026-11-05T05:00:00Z', 19); // after the last local day
  const subscription = db.prepare("INSERT INTO subscriptions(user_id,plan,status,price,activated_at,created_at) VALUES(?,'plus','active',?,?,?)");
  subscription.run(customer.user.id, 2, RealDate.parse('2026-11-01T05:30:00Z'), fixedNow);
  subscription.run(customer.user.id, 3, RealDate.parse('2026-11-01T06:30:00Z'), fixedNow);
  subscription.run(customer.user.id, 7, RealDate.parse('2026-11-02T05:00:00Z'), fixedNow);
  subscription.run(customer.user.id, 9, RealDate.parse('2026-11-05T05:00:00Z'), fixedNow);

  await call('/admin/stats', { token: customer.token, expect: 403 });
  const stats = await call('/admin/stats', { token: admin.token });
  assert.deepEqual(stats.users, { admin: 1, customer: 1 }, 'deleted and partner accounts are not users');
  assert.equal(stats.daily.length, 14);
  const dateLabel = time => new RealDate(time).toLocaleDateString('en-CA');
  const find = time => stats.daily.find(day => day.date === dateLabel(time));
  assert.deepEqual(find('2026-11-01T17:00:00Z'), { date: dateLabel('2026-11-01T17:00:00Z'), commission: 23, subscriptions: 5 });
  assert.deepEqual(find('2026-11-02T17:00:00Z'), { date: dateLabel('2026-11-02T17:00:00Z'), commission: 13, subscriptions: 7 });
  assert.equal(stats.daily.reduce((sum, day) => sum + day.commission, 0), 36);
  assert.equal(stats.daily.reduce((sum, day) => sum + day.subscriptions, 0), 12);
  assert.equal(stats.commission, 72, 'all-time totals still include rows outside the daily chart');
  assert.equal(stats.subscriptions, 21);
  // Arrivals against the quoted range: 30 days, solo trips, the destination that was quoted.
  assert.deepEqual(stats.arrivals, { onTime: 0, total: 0 }, 'orders without a quote are not judged');
  const quoteRow = db.prepare(`INSERT INTO quotes(id,customer_id,service,pickup_city,dropoff_city,dropoff_lat,dropoff_lng,pickup_note,dropoff_note,contact,detail,option,loading_help,shared,
    price_minor,tariff_snapshot,tariff_basis_points,tariff_version,eta_min_seconds,eta_max_seconds,feasibility,reasons,disclosures,lines,itinerary_hash,expires_at,created_at)
    VALUES(?,?,'parcel','ramallah','nablus',32.22,35.26,'Shop','Home','0599700202','Box','small',0,0,2000,'{}','{}','v1',1800,2100,'uncertain','[]','[]','[]','h',?,?)`);
  const trip = db.prepare(`INSERT INTO orders(customer_id,service,shared,pickup_city,dropoff_city,dropoff_lat,dropoff_lng,pickup_note,dropoff_note,contact,detail,option,loading_help,price,commission,status,created_at,updated_at,picked_up_at,completed_at,quote_id)
    VALUES(?,'parcel',?,'ramallah',?,?,35.26,'Shop','Home','0599700202','Box','small',0,20,0,?,?,?,?,?,?)`);
  const day = 86_400_000;
  const arrive = (id, seconds, { shared = 0, city = 'nablus', lat = 32.22, status = 'completed', ago = day } = {}) => {
    quoteRow.run(id, customer.user.id, fixedNow, fixedNow);
    trip.run(customer.user.id, shared, city, lat, status, fixedNow, fixedNow, fixedNow - ago - seconds * 1000, fixedNow - ago, id);
  };
  arrive('early', 1200); arrive('last-second', 2100); arrive('late', 2101); arrive('one-side-erased', 1200, { lat: null });
  arrive('shared', 1200, { shared: 1 }); arrive('other-city', 1200, { city: 'jenin' }); arrive('moved', 1200, { lat: 32.3 });
  quoteRow.run('no-pins', customer.user.id, fixedNow, fixedNow);
  db.prepare("UPDATE quotes SET dropoff_lat = NULL, dropoff_lng = NULL WHERE id = 'no-pins'").run();
  trip.run(customer.user.id, 0, 'nablus', null, 'completed', fixedNow, fixedNow, fixedNow - day - 1_200_000, fixedNow - day, 'no-pins');
  arrive('returned', 1200, { status: 'returned' }); arrive('old', 1200, { ago: 31 * day });
  assert.deepEqual((await call('/admin/stats', { token: admin.token })).arrivals, { onTime: 3, total: 4 });
  assert.deepEqual((await call('/admin/stats', { token: admin.token })).arrivals, { onTime: 3, total: 4 }, 'the cached read agrees');
  // Warm-cache invalidation: direct SQLite UPDATE on orders (same row count and max id) must immediately refresh /admin/stats.
  db.prepare("UPDATE orders SET commission = commission + 10 WHERE id = (SELECT MAX(id) FROM orders)").run();
  const afterDirectUpdate = await call('/admin/stats', { token: admin.token });
  assert.equal(afterDirectUpdate.commission, 82, 'direct SQLite UPDATE invalidates /admin/stats immediately');
  console.log('Admin statistics: local-day boundaries, DST, empty days, totals and access passed');
} finally {
  await shutdown();
  globalThis.Date = RealDate;
  rmSync(dir, { recursive: true, force: true });
}
