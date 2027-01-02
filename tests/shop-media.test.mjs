import { callReviewedMerchant } from './support/admin-merchants.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MEDIA_MAX_BYTES, collectOrphanMedia, mediaPath, parseMedia, writeMediaFile } from '../server/domain/shop-media.ts';
import { MediaError } from '../server/domain/shop-image.ts';
import { shopKinds, shopKindForCategory } from '../src/shop-kinds.ts';
import { apiCaller } from './support/api.mjs';

// A 64 × 64 grey image. Each block encodes DC zero and EOB with one-bit Huffman codes.
const marker = (code, bytes = []) => Buffer.from([255, code, (bytes.length + 2) >> 8, (bytes.length + 2) & 255, ...bytes]);
function jpeg({ progressive = false, restart = false, quant = 1, size = 64, extra = [] } = {}) {
  const table = [1, ...Array(16).fill(0)];
  const header = [Buffer.from([255, 216]), ...extra, marker(0xdb, [0, ...Array(64).fill(quant)]),
    marker(progressive ? 0xc2 : 0xc0, [8, 0, 64, size >> 8, size & 255, 1, 1, 17, 0]),
    marker(0xc4, [0, ...table, 16, ...table])];
  const scan = (first, last) => marker(0xda, [1, 1, 0, first, last, 0]);
  const body = progressive
    ? [scan(0, 0), Buffer.alloc(8), marker(0xe1, [1, 2, 3]), scan(1, 63), Buffer.alloc(8)]
    : restart ? [marker(0xdd, [0, 32]), scan(0, 63), Buffer.alloc(8), Buffer.from([255, 208]), Buffer.alloc(8)]
      : [scan(0, 63), Buffer.alloc(16)];
  return Buffer.concat([...header, ...body, Buffer.from([255, 217])]);
}
const image = jpeg();
const tagged = jpeg({ extra: [marker(0xe1, Buffer.from('Exif\0\0GPS')), marker(0xe2, Buffer.from('ICC_PROFILE')),
  marker(0xfe, Buffer.from('private notes')), marker(0xe1, Buffer.from('XMP'))] });
assert.deepEqual(parseMedia(tagged).bytes, image);
assert.deepEqual(parseMedia(image).bytes, image);
const progressive = parseMedia(jpeg({ progressive: true }));
assert.deepEqual(parseMedia(progressive.bytes).bytes, progressive.bytes);
assert.deepEqual(parseMedia(jpeg({ restart: true })).bytes, jpeg({ restart: true }));
const reject = input => assert.throws(() => parseMedia(input), MediaError);
for (const bad of [jpeg({ size: 63 }), jpeg({ size: 2049 }), Buffer.alloc(MEDIA_MAX_BYTES + 1),
  Buffer.concat([image, Buffer.from('<html>')]), Buffer.concat([image.subarray(0, 2), Buffer.from('ffe1ffff', 'hex'), image.subarray(2)]),
  Buffer.concat([image.subarray(0, -18), image.subarray(-2)])]) reject(bad);
assert.throws(() => parseMedia(image, 'image/webp'), MediaError);
{
  // Photos stop before the disk they share with the database is full.
  const before = process.env.WIND_MEDIA_DIR, spare = mkdtempSync(join(tmpdir(), 'wind-media-full-'));
  process.env.WIND_MEDIA_DIR = spare;
  try {
    assert.throws(() => writeMediaFile(parseMedia(image), Number.MAX_SAFE_INTEGER), { code: 'ENOSPC' });
    assert.deepEqual(readdirSync(spare), [], 'nothing is written');
    writeMediaFile(parseMedia(image), 0); assert.equal(readdirSync(spare).length, 1);
  } finally { if (before === undefined) delete process.env.WIND_MEDIA_DIR; else process.env.WIND_MEDIA_DIR = before; rmSync(spare, { recursive: true, force: true }); }
}

// Chromium canvas export, 64 × 64 solid red.
const webp = Buffer.from('524946465600000057454250565038204a0000001004009d012a400040003e6d369849242322a1220800800d8969007600fc0000206ea6a00af10b720000fef09b43fffe4172c2eb91affffc80ff901ff203ffe3df16e3a3c71080000000', 'hex');
const riff = (...chunks) => {
  const bytes = Buffer.concat([webp.subarray(0, 12), ...chunks]);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  return bytes;
};
function chunk(id, data) {
  const bytes = Buffer.alloc(8 + data.length + (data.length & 1));
  bytes.write(id);
  bytes.writeUInt32LE(data.length, 4);
  data.copy(bytes, 8);
  return bytes;
}
const canvas = (flags, width = 64) => chunk('VP8X', Buffer.from([flags, 0, 0, 0, width - 1, 0, 0, 63, 0, 0]));
const vp8 = webp.subarray(12);
const privateData = Buffer.from('private');
const withMetadata = riff(canvas(44), chunk('ICCP', privateData), vp8, chunk('EXIF', privateData), chunk('XMP ', privateData));
assert.deepEqual(parseMedia(withMetadata).bytes, riff(canvas(0), vp8));
assert.deepEqual(parseMedia(webp).bytes, webp);
for (const bad of [riff(canvas(2), vp8), riff(canvas(0)), riff(canvas(0, 65), vp8), riff(vp8, vp8),
  riff(vp8, chunk('JUNK', privateData)), riff(canvas(0), chunk('ANIM', privateData), vp8),
  riff(Buffer.from('56503820ffffffff', 'hex')), Buffer.concat([webp, Buffer.from('junk')])]) reject(bad);
for (const valid of [image, jpeg({ progressive: true }), webp, withMetadata])
  for (let end = 0; end < valid.length; end++) reject(valid.subarray(0, end));

assert.equal(new Set(shopKinds.map(k => k.key)).size, 15);
assert.equal(shopKindForCategory('goods').key, 'other');
for (const kind of shopKinds) {
  assert.ok(kind.starterItems.length >= 8 && kind.starterItems.length <= 14);
  assert.equal(kind.sections.ar.length, kind.sections.en.length);
  for (const entry of [kind, ...kind.starterItems]) {
    assert.ok(entry.nameAr && entry.nameEn && !Object.keys(entry).some(key => /price/i.test(key)));
    assert.ok(existsSync(new URL(`../assets/art/${entry.art}.webp`, import.meta.url)));
    if (entry !== kind) {
      const index = kind.sections.ar.indexOf(entry.sectionAr);
      assert.ok(index >= 0 && kind.sections.en[index] === entry.sectionEn);
      assert.equal(typeof (entry.byWeight ?? false), 'boolean');
    }
  }
}

if (process.argv.includes('--postgres')) {
  const { freshPostgres, selectRuntime } = await import('./pg-support.mjs');
  const pg = await freshPostgres('photos');
  await pg.database.close();
  selectRuntime(pg.schema);
}
const dir = mkdtempSync(join(tmpdir(), 'wind-media-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,shop';
process.env.WIND_PROFILE_SWITCHING = '0';
delete process.env.WIND_MEDIA_DIR;
delete process.env.WIND_SHOP_TOWN;
const { persistence: db, shutdown, server, promote, shopSweep } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const call = apiCaller(() => origin + '/api');
const upload = async (token, body, status = 200, type = 'image/jpeg') => {
  const response = await fetch(origin + '/api/merchant/photos', { method: 'POST', body, duplex: 'half',
    headers: { 'Content-Type': type, ...(token && { Authorization: `Bearer ${token}` }) } });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
};
const day = 86_400_000;
const hours = Array.from({ length: 7 }, (_, weekday) => ({ weekday, openMinute: 0, closeMinute: 1440 }));
const register = async (phone, name) => call('/auth/register', { body: { phone, name, password: 'secret1' } });
const catalogue = async token => (await call('/merchant/catalogue', { token })).items;
const removeItem = (token, id) => call(`/merchant/items/${id}/delete`, { token, method: 'POST' });
const photoStatus = async photo => (await fetch(origin + photo.url, { method: 'HEAD' })).status;

async function seedPhotoClaims(merchantId, start, count, createdAt) {
  for (let offset = 0; offset < count; offset += 100) {
    const ids = Array.from({ length: Math.min(100, count - offset) }, (_, i) => (start + offset + i).toString(16).padStart(64, '0'));
    await db.run(`INSERT INTO merchant_media (merchant_id, sha256, extension, byte_length, created_at) VALUES
      ${ids.map(() => "(?, ?, 'jpg', 1, ?)").join(',')}`, ...ids.flatMap(hash => [merchantId, hash, createdAt]));
  }
}

async function deletedPhotoRetention(shop, item) {
  const { token } = shop;
  const photo = await upload(token, jpeg({ quant: 3 }));
  const add = () => call('/merchant/items', { token, body: { ...item, photo: photo.photo } });
  const first = await add(), second = await add();
  await removeItem(token, first.id);
  await shopSweep(Date.now() + 2 * day);
  assert.equal(await photoStatus(photo), 200, 'another catalogue item still uses the file');

  // The final item outlived the original upload grace period.
  await db.run('UPDATE merchant_media SET created_at = ? WHERE merchant_id = ?', Date.now() - 2 * day, shop.id);
  await removeItem(token, second.id);
  await shopSweep(Date.now() + day / 2);
  assert.equal(await photoStatus(photo), 200, 'grace runs from the last deletion');
  await shopSweep(Date.now() + 2 * day);
  assert.equal(await photoStatus(photo), 404, 'deleted items without orders release the photo');
  await call('/merchant/items', { token, body: { ...item, photo: photo.photo }, expect: 403 });
}

async function orderPhotoRetention(shop, other, customer, item) {
  const { token } = shop;
  const original = await upload(token, jpeg({ quant: 4 }));
  assert.deepEqual(await upload(other.token, jpeg({ quant: 4 })), original);
  const added = await call('/merchant/items', { token, body: { ...item, priceAgorot: 3500, photo: original.photo } });
  const placed = await call('/orders', { token: customer, body: {
    service: 'shop', requestId: randomUUID(), merchantId: shop.id,
    lines: [{ itemId: added.id, qtyMilli: 1000, policy: 'remove' }],
    dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.313, longitude: 35.03 }, dropoffNote: 'Blue gate', contact: '0599518002',
  } });
  assert.equal(placed.shop.lines[0].photo, original.url);
  await call(`/orders/${placed.id}/cancel`, { token: customer, body: {} });

  const replace = photo => call(`/merchant/items/${added.id}`, { token, body: { ...item, photo: photo.photo } });
  const middle = await upload(token, jpeg({ quant: 5 }));
  const last = await upload(token, jpeg({ quant: 6 }));
  await replace(middle);
  await db.run('UPDATE merchant_media SET created_at = ? WHERE merchant_id = ? AND sha256 = ?',
    Date.now() - 2 * day, shop.id, middle.photo.split('.')[0]);
  await replace(last);
  await removeItem(token, added.id);
  await shopSweep(Date.now() + day / 2);
  assert.equal(await photoStatus(middle), 200, 'replacement starts a new grace period');
  await shopSweep(Date.now() + 2 * day);
  assert.equal(await photoStatus(middle), 404, 'unused replacement expires');
  assert.equal(await photoStatus(original), 200, 'the placement snapshot URL survives replacement');
  await call('/merchant/settings', { token: other.token, body: { cover: original.photo }, expect: 403 });
  const history = await call(`/orders/${placed.id}`, { token: customer });
  assert.equal(history.shop.lines[0].photo, last.url, 'history still reads the deleted item');
  assert.equal(await photoStatus(last), 200, 'history URL still resolves');
  return [original.photo, last.photo];
}

try {
  await register('0599518001', 'Admin');
  await promote('0599518001');
  const admin = (await call('/auth/login', { body: { phone: '0599518001', password: 'secret1' } })).token;
  const customer = (await register('0599518002', 'Lina')).token;
  const search = (q, suffix = '') => call('/shop/search?q=' + encodeURIComponent(q) + suffix, { token: customer });
  const openShop = async (phone, name, kind) => {
    const { token } = await register(phone, name);
    const { merchant } = await call('/merchant/apply', { token, body: { name, category: 'grocery', kind, city: 'tulkarm',
      point: { latitude: 32.312, longitude: 35.029 }, phone, licenceNo: 'TL-' + phone, payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * day, hours } });
    assert.equal((await search(name)).merchants.length, 0);
    await upload(token, image, 403);
    await callReviewedMerchant(call, `/admin/merchants/${merchant.id}`, { token: admin, body: { status: 'active' } });
    return { id: merchant.id, token, merchant };
  };
  const a = await openShop('0599518003', 'مخبز الأمل', 'bakery');
  const b = await openShop('0599518004', 'My shop');
  assert.equal(a.merchant.kind, 'bakery');
  assert.equal(a.merchant.category, 'bakery');
  assert.equal(b.merchant.kind, 'grocery');
  await upload(null, image, 401);
  await upload(customer, image, 403);
  await upload(a.token, image.subarray(0, -1), 400);
  await upload(a.token, image, 415, 'image/webp');
  await upload(a.token, Buffer.alloc(MEDIA_MAX_BYTES + 1), 413);
  await upload(a.token, (async function* () {
    yield Buffer.alloc(MEDIA_MAX_BYTES);
    yield Buffer.of(1);
  })(), 413);
  const first = await upload(a.token, tagged);
  const file = join(dir, 'media', first.photo);
  assert.equal(first.url, '/media/' + first.photo);
  assert.deepEqual(readFileSync(file), image);
  assert.deepEqual(await upload(a.token, image), first);
  const get = (options = {}) => fetch(origin + first.url, options);
  const response = await get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), image);
  const head = await get({ method: 'HEAD' });
  assert.equal(head.headers.get('content-length'), String(image.length));
  assert.equal(await head.text(), '');
  const etag = head.headers.get('etag');
  for (const headers of [{ 'If-None-Match': 'W/' + etag }, { 'If-None-Match': '*' }, { 'If-Modified-Since': head.headers.get('last-modified') }])
    assert.equal((await get({ headers })).status, 304);
  assert.equal((await get({ headers: { 'If-None-Match': '"other"', 'If-Modified-Since': head.headers.get('last-modified') } })).status, 200);
  assert.equal((await fetch(origin + '/media/%2e%2e%2ftest.db')).status, 404);
  assert.throws(() => mediaPath('../test', 'jpg'));
  unlinkSync(file);
  assert.equal((await get()).status, 404);
  await upload(a.token, image);
  assert.ok(existsSync(file));

  const settings = (token, body, expect) => call('/merchant/settings', { token, body, expect });
  const item = { section: 'خبز', nameAr: 'خُبْز', nameEn: 'Bread', priceAgorot: 500, photo: first.photo };
  await settings(a.token, { cover: first.url });
  await settings(a.token, { cover: first.photo.replace('.jpg', '.webp') }, 403);
  await settings(b.token, { cover: first.photo }, 403);
  await call('/merchant/items', { token: b.token, body: item, expect: 403 });
  const batch = (body, expect = 200, token = a.token) => call('/merchant/items/batch', { token, body, expect });
  const request = { requestId: randomUUID(), items: [item, { ...item, nameAr: 'كعك', nameEn: '', available: false }] };
  await batch(request, 403, b.token);
  for (const invalid of [[], [null], [item, { ...item, priceAgorot: 0 }], Array(41).fill(item)])
    await batch({ ...request, items: invalid }, 400);
  assert.equal((await catalogue(a.token)).length, 0);
  const [initial, concurrent] = await Promise.all([batch(request), batch(request)]);
  assert.deepEqual(concurrent, initial);
  assert.equal(initial.items[1].nameEn, 'كعك');
  assert.equal(initial.items[0].photo, first.url);
  await batch({ ...request, items: [item] }, 409);
  assert.equal((await catalogue(a.token)).length, 2);
  const { id } = initial.items[0];
  const edit = (token, body, expect) => call('/merchant/items/' + id, { token, body, expect });
  await edit(b.token, item, 404);
  await edit(a.token, { ...item, priceAgorot: 650, photo: undefined });
  assert.deepEqual(await batch(request), initial);
  assert.equal((await search('الامل')).merchants[0].cover, first.url);
  assert.equal((await search('خبز')).items[0].priceAgorot, 650);
  assert.equal((await search('BREAD')).items[0].merchantId, a.id);
  assert.equal((await search('كعك')).items.length, 0);
  assert.equal((await search('خبز', '&city=qalqilya')).items.length, 0);
  process.env.WIND_SHOP_TOWN = 'qalqilya';
  assert.equal((await search('خبز')).items.length, 0);
  delete process.env.WIND_SHOP_TOWN;
  // Each search reads the names of every open shop, so one account cannot ask without end. Others are not affected.
  const eager = (await register('0599518009', 'Rami')).token;
  const asks = await Promise.all(Array.from({ length: 241 }, () => fetch(origin + '/api/shop/search?q=%D8%AE%D8%A8%D8%B2', { headers: { Authorization: `Bearer ${eager}` } })));
  assert.deepEqual([200, 429].map(status => asks.filter(answer => answer.status === status).length), [240, 1]);
  assert.equal((await search('خبز')).items.length, 1);
  await settings(a.token, { paused: true });
  assert.equal((await search('الامل')).merchants.length, 0);
  assert.equal((await search('خبز')).items.length, 0);
  assert.equal((await call('/shop/merchants/' + a.id, { token: customer })).merchant.open, false);
  await settings(a.token, { paused: false });

  const same = await upload(b.token, image);
  assert.deepEqual(same, first);
  await settings(b.token, { cover: same.photo });
  const { updated_at: revision } = await db.one('SELECT updated_at FROM merchants WHERE id = ?', a.id);
  const adminRemove = (token, expectedUpdatedAt, expect = 200) =>
    call(`/admin/merchants/${a.id}/photos/remove`, { token, body: { photo: first.url, expectedUpdatedAt }, expect });
  await adminRemove(a.token, revision, 403);
  assert.equal((await adminRemove(admin, revision - 1, 409)).error, 'settings_changed');
  assert.equal((await search('الامل')).merchants[0].cover, first.url, 'stale removal keeps the current cover');
  await adminRemove(admin, revision);
  assert.equal((await adminRemove(admin, revision, 409)).error, 'settings_changed');
  assert.equal((await catalogue(a.token)).filter(row => row.photo).length, 0);
  assert.equal((await search('الامل')).merchants[0].cover, undefined);
  assert.equal((await search('my shop')).merchants[0].cover, same.url);
  assert.equal((await get()).status, 200);
  const audit = await db.one("SELECT actor_id, detail FROM security_events WHERE action = 'MERCHANT_PHOTO_REMOVED'");
  assert.equal(audit.actor_id, (await db.one("SELECT id FROM users WHERE role = 'admin'")).id);
  assert.equal(JSON.parse(audit.detail).merchantId, a.id);
  await settings(a.token, { cover: first.photo }, 403);
  await call('/me/delete', { token: b.token, body: { password: 'secret1' } });
  assert.equal((await get()).status, 404);
  assert.ok(!existsSync(file));

  const spare = await upload(a.token, webp, 200, 'image/webp');
  const web = await fetch(origin + spare.url);
  assert.equal(web.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await web.arrayBuffer()), webp);
  await db.run('UPDATE merchant_media SET created_at = ? WHERE merchant_id = ?', Date.now() - 2 * day, a.id);
  await upload(a.token, webp, 200, 'image/webp');
  await shopSweep();
  assert.equal((await fetch(origin + spare.url)).status, 200, 're-upload renews grace');
  await settings(a.token, { cover: spare.photo });
  await shopSweep(Date.now() + 2 * day);
  assert.equal((await fetch(origin + spare.url)).status, 200, 'an old cover stays');
  await db.run('UPDATE merchant_media SET created_at = ? WHERE merchant_id = ?', Date.now() - 2 * day, a.id);
  await settings(a.token, { cover: null });
  await shopSweep(Date.now() + day / 2);
  assert.equal(await photoStatus(spare), 200, 'removing an old cover starts a new grace period');
  const temp = join(dir, 'media', '.' + randomUUID() + '.tmp');
  writeFileSync(temp, 'interrupted');
  utimesSync(temp, 1, 1);
  await shopSweep(Date.now() + 3 * day);
  assert.equal((await fetch(origin + spare.url)).status, 404);
  assert.ok(!existsSync(temp));
  assert.ok(!existsSync(join(dir, 'media', spare.photo)));

  // An unwritable media root must never create a claim, including after a storage failure.
  process.env.WIND_MEDIA_DIR = join(dir, 'test-file', 'media');
  writeFileSync(join(dir, 'test-file'), '');
  await upload(a.token, image, 503);
  delete process.env.WIND_MEDIA_DIR;
  assert.equal((await db.one('SELECT COUNT(*) n FROM merchant_media WHERE merchant_id = ?', a.id)).n, 0);
  assert.deepEqual(readdirSync(join(dir, 'media')), []);

  await deletedPhotoRetention(a, item);
  const c = await openShop('0599518005', 'Order history');
  const retained = await orderPhotoRetention(c, a, customer, item);
  const now = Date.now();
  await seedPhotoClaims(a.id, 0, 101, now - day / 2);
  await seedPhotoClaims(a.id, 101, 598, now);
  const racing = await Promise.all([image, jpeg({ quant: 2 })].map(body => fetch(origin + '/api/merchant/photos',
    { method: 'POST', body, headers: { 'Content-Type': 'image/jpeg', Authorization: 'Bearer ' + a.token } })));
  assert.deepEqual(racing.map(r => r.status).sort(), [200, 409]);
  const winner = await racing.find(r => r.ok).json();
  assert.equal((await racing.find(r => !r.ok).json()).error, 'photo_quota');
  assert.deepEqual(await upload(a.token, readFileSync(join(dir, 'media', winner.photo))), winner);
  assert.deepEqual(readdirSync(join(dir, 'media')).sort(), [...retained, winner.photo].sort());

  // Only the first 101 claims have expired. Drain two bounded passes and
  // refill exactly those slots, with real uploads on either side of the cap.
  const drainAt = now + 18 * 3_600_000;
  assert.equal(await shopSweep(drainAt), 100);
  assert.equal(await shopSweep(drainAt), 1);
  assert.equal(await shopSweep(drainAt), 0);
  assert.equal(await photoStatus(winner), 200);
  await seedPhotoClaims(a.id, 699, 100, now);
  assert.equal(await photoStatus(await upload(a.token, jpeg({ quant: 7 }))), 200);
  assert.equal((await upload(a.token, jpeg({ quant: 8 }), 409)).error, 'photo_quota');

  // Repeated replacement/deletion + shared cross-merchant quota recovery.
  const quotaCount = async merchantId => Number((await db.one('SELECT COUNT(*) AS n FROM merchant_media WHERE merchant_id = ?', merchantId)).n);
  const d = await openShop('0599518006', 'Shared recovery');
  const sharedSource = jpeg({ quant: 9 });
  const sharedOnC = await upload(c.token, sharedSource);
  const sharedOnD = await upload(d.token, sharedSource);
  const altOnD = await upload(d.token, jpeg({ quant: 10 }));
  assert.deepEqual(sharedOnD, sharedOnC);
  assert.equal(await quotaCount(d.id), 2);
  const sharedHash = sharedOnC.photo.split('.')[0];
  const cItem = await call('/merchant/items', { token: c.token, body: { ...item, photo: sharedOnC.photo } });
  const dItem = await call('/merchant/items', { token: d.token, body: { ...item, photo: sharedOnD.photo } });
  for (const next of [altOnD, sharedOnD, altOnD]) {
    const swapped = await call(`/merchant/items/${dItem.id}`, { token: d.token, body: { ...item, photo: next.photo } });
    assert.equal(swapped.photo, next.url);
  }
  assert.equal(await quotaCount(d.id), 2, 'repeated replacement does not duplicate quota claims');
  await removeItem(d.token, dItem.id);
  // Age only merchant d's claim for the shared photo past retention; c still references it.
  await db.run('UPDATE merchant_media SET created_at = ? WHERE merchant_id = ? AND sha256 = ?', now - 2 * day, d.id, sharedHash);
  await shopSweep(now + 2 * day);
  assert.equal(await db.one('SELECT 1 FROM merchant_media WHERE merchant_id = ? AND sha256 = ?', d.id, sharedHash), undefined,
    'unreferenced merchant releases its own claim oldest-first');
  assert.equal(await photoStatus(sharedOnC), 200, 'shared blob stays live for the other merchant');
  assert.ok(existsSync(join(dir, 'media', sharedOnC.photo)), 'shared file remains on disk');
  // Once the other merchant removes its item and retention passes, the blob is purged and returns 404.
  await removeItem(c.token, cItem.id);
  await db.run('UPDATE merchant_media SET created_at = ? WHERE merchant_id = ? AND sha256 = ?', now - 2 * day, c.id, sharedHash);
  await shopSweep(now + 4 * day);
  assert.equal(await photoStatus(sharedOnC), 404, 'last unreferenced owner purges the shared blob');
  assert.ok(!existsSync(join(dir, 'media', sharedOnC.photo)), 'shared file deleted after final owner expires');
  for (const photo of retained) assert.equal(await photoStatus({ url: '/media/' + photo }), 200, 'order history photos survive purge');

  // Partial storage/DB failure isolation and retry idempotency on orphan disk scan.
  {
    const before = process.env.WIND_MEDIA_DIR, spare = mkdtempSync(join(tmpdir(), 'wind-media-scan-'));
    process.env.WIND_MEDIA_DIR = spare;
    try {
      const failHash = '1'.repeat(64), okHash = '2'.repeat(64), goneHash = '3'.repeat(64);
      const staleTmp = `.${randomUUID()}.tmp`;
      for (const name of [`${failHash}.jpg`, `${okHash}.jpg`, staleTmp]) {
        const target = join(spare, name);
        writeFileSync(target, 'orphan');
        utimesSync(target, 1, 1);
      }
      let shouldFail = true, goneUnlinked = 0;
      const goneTarget = join(spare, `${goneHash}.jpg`);
      const fakeDb = {
        backend: 'sqlite',
        all: async () => [],
        one: async (_sql, hash) => {
          if (shouldFail && hash === failHash) throw new Error('simulated_storage_check_failure');
          if (hash === goneHash && existsSync(goneTarget)) {
            unlinkSync(goneTarget);
            goneUnlinked++;
          }
          return undefined;
        },
        transaction: async work => work('media-cleanup'),
      };
      await collectOrphanMedia(fakeDb, now);
      assert.ok(existsSync(join(spare, `${failHash}.jpg`)), 'failing entry is preserved for retry');
      assert.ok(!existsSync(join(spare, `${okHash}.jpg`)), 'healthy orphan is cleaned despite sibling failure');
      assert.ok(!existsSync(join(spare, staleTmp)), 'stale temp file is cleaned despite sibling failure');
      // Blob vanishes after lstat and before unlinkUnowned unlinks it; retry must swallow ENOENT and clean remaining files.
      shouldFail = false;
      writeFileSync(goneTarget, 'gone');
      utimesSync(goneTarget, 1, 1);
      await collectOrphanMedia(fakeDb, now + 2 * 3_600_000);
      assert.equal(goneUnlinked, 1, 'gone blob was enumerated, lstat-checked, and removed before unlinkUnowned');
      assert.ok(!existsSync(join(spare, `${failHash}.jpg`)), 'retry cleans previously failed orphan');
      assert.deepEqual(readdirSync(spare), []);
    } finally {
      if (before === undefined) delete process.env.WIND_MEDIA_DIR; else process.env.WIND_MEDIA_DIR = before;
      rmSync(spare, { recursive: true, force: true });
    }
  }

  const plain = { ...item, photo: null };
  for (let added = 2; added < 499; added += 40)
    await batch({ requestId: randomUUID(), items: Array(Math.min(40, 499 - added)).fill(plain) });
  assert.equal((await search('bread')).items.length, 50);
  await batch({ requestId: randomUUID(), items: [plain, plain] }, 409);
  const last = { ...plain, nameAr: 'زعتر', nameEn: 'Zaatar' };
  const finalBatch = { requestId: randomUUID(), items: [last] };
  const writes = await Promise.all(['/merchant/items/batch', '/merchant/items'].map(path => fetch(origin + '/api' + path,
    { method: 'POST', body: JSON.stringify(path.endsWith('batch') ? finalBatch : last),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + a.token } })));
  assert.deepEqual(writes.map(r => r.status).sort(), [200, 409]);
  assert.equal((await catalogue(a.token)).length, 500);
  assert.equal((await search('zaatar')).items.length, 1, 'result beyond the first 100 items');
  assert.deepEqual(await batch(request), initial, 'an acknowledgement replays at quota');
  console.log(`Shop media, quota races, moderation, expiry, batches and visible search passed (${db.backend})`);
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
