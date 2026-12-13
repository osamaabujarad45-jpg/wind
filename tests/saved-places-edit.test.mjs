import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const directory = mkdtempSync(join(tmpdir(), 'wind-saved-place-edit-'));
process.env.DB_PATH = join(directory, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
const postgres = process.argv.includes('--postgres') ? await import('./pg-support.mjs') : null;
const target = postgres && await postgres.freshPostgres('savedplaceedit');
if (target) postgres.selectRuntime(target.schema);
else delete process.env.WIND_DATABASE_URL;
const { shutdown, server, db, persistence } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(() => base);
const one = async (sql, ...params) => target ? persistence.one(sql, ...params) : db.prepare(sql).get(...params);

try {
  const owner = await call('/auth/register', { body: { phone: '0599600101', name: 'Owner', password: 'secret1' } });
  const other = await call('/auth/register', { body: { phone: '0599600102', name: 'Other', password: 'secret1' } });
  const oldHome = await call('/me/places', { token: owner.token, body: {
    label: 'home', city: 'ramallah', note: 'Old home', point: { latitude: 31.9038, longitude: 35.2034 },
  } });
  const created = await call('/me/places', { token: owner.token, body: {
    label: 'other', city: 'ramallah', note: 'Order gate', point: { latitude: 31.9041, longitude: 35.2041 },
  } });
  const place = created.saved.find(item => item.note === 'Order gate');
  assert.ok(place);
  const orderInput = { service: 'parcel', option: 'small', shared: false, contact: '0599600101', detail: 'Box',
    pickupCity: 'ramallah', pickupNote: 'Pickup gate', pickupPoint: { latitude: 31.9038, longitude: 35.2034 },
    dropoffCity: 'ramallah', dropoffNote: 'Order gate', dropoffPoint: { latitude: 31.9041, longitude: 35.2041 } };
  const order = await call('/orders', { token: owner.token, body: { ...orderInput, quotedPrice: quote(defaultSettings, orderInput) } });
  const moved = { latitude: 31.9045, longitude: 35.2045 };

  let places = await call(`/me/places/${place.id}`, { token: owner.token, method: 'PATCH', body: {
    label: 'work', note: 'Edited gate', point: moved,
  } });
  let edited = places.saved.find(item => item.id === place.id);
  assert.deepEqual({ label: edited.label, note: edited.note, point: edited.point }, { label: 'work', note: 'Edited gate', point: moved });

  await call('/me/places', { token: owner.token, body: {
    label: 'other', city: 'ramallah', note: 'Taken gate', point: { latitude: 31.9042, longitude: 35.2042 },
  } });
  await call(`/me/places/${place.id}`, { token: owner.token, method: 'PATCH', body: { note: 'Taken gate' }, expect: 409 });
  places = await call('/me/places', { token: owner.token });
  assert.equal(places.saved.find(item => item.id === place.id).note, 'Edited gate', 'duplicate landmark is rejected without changing the place');

  places = await call(`/me/places/${place.id}`, { token: owner.token, method: 'PATCH', body: { note: 'Renamed gate' } });
  edited = places.saved.find(item => item.id === place.id);
  assert.deepEqual(edited.point, moved, 'omitting point keeps the saved pin');
  assert.equal(edited.note, 'Renamed gate');
  assert.equal((await one('SELECT dropoff_note FROM orders WHERE id = ?', order.id)).dropoff_note, 'Order gate', 'orders keep their note snapshot');

  await call(`/me/places/${place.id}`, { token: other.token, method: 'PATCH', body: { note: 'Stolen edit' }, expect: 404 });
  places = await call(`/me/places/${place.id}`, { token: owner.token, method: 'PATCH', body: { label: 'home' } });
  assert.deepEqual(places.saved.filter(item => item.label === 'home').map(item => item.id), [place.id], 'relabeling Home replaces the previous Home');
  assert.equal((await one('SELECT COUNT(*) n FROM saved_places WHERE id = ?', oldHome.saved[0].id)).n, 0);

  for (const [path, body] of [[`/me/places/not-an-id`, { note: 'bad' }], [`/me/places/${place.id}`, { unknown: true }], [`/me/places/${place.id}`, { note: 'x'.repeat(201) }], [`/me/places/${place.id}`, { point: { latitude: Infinity, longitude: 35.2 } }]])
    await call(path, { token: owner.token, method: 'PATCH', body, expect: 400 });

  // Concurrent POST and PATCH targeting the same unique label ('work') must never leave two Work places.
  await Promise.all([
    call('/me/places', { token: owner.token, body: { label: 'work', city: 'ramallah', note: 'Racing office', point: moved } }),
    call(`/me/places/${place.id}`, { token: owner.token, method: 'PATCH', body: { label: 'work' } }),
  ]);
  const afterRace = await call('/me/places', { token: owner.token });
  assert.equal(afterRace.saved.filter(item => item.label === 'work').length, 1, 'concurrent POST and PATCH keep at most one Work place');

  console.log('saved places edit: ok');
} finally {
  await shutdown();
  await target?.database.close();
  rmSync(directory, { recursive: true, force: true });
}
