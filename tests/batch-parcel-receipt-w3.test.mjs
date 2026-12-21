// Wave 3 Step 3 (Phase 24 SME CSV Batch Parcel Dispatch + Phase 10 Receipt Truth Fixes):
// RFC-4180 Arabic CSV parsing, Palestinian phone & Arabizi city normalization, dryRun pricing,
// atomic batch submit + batchId replay, intake pause refusal, and completedAt / pieceCount receipt parity.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizePalestinianPhone, parseBatchParcelCsv, parseCsvRows, resolveBatchCity } from '../src/batch-parcel.ts';
import { apiCaller } from './support/api.mjs';

// 1. Phase 10 Receipt Truth static guarantees: completedAt stability & declared parcel pieces.
const receiptSrc = readFileSync(new URL('../src/app/receipt/[id].tsx', import.meta.url), 'utf8');
assert.match(receiptSrc, /time\(order\.completedAt \?\? order\.updatedAt\)/, 'receipt prints completedAt when present');
assert.match(receiptSrc, /parcelPieceCountText\(c\.parcelPiecesValue, order\.pieceCount\)/, 'receipt includes declared parcel piece count');
const orderSrc = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
assert.match(orderSrc, /order\.status === 'completed' \? \(order\.completedAt \?\? order\.updatedAt\) : order\.updatedAt/, 'order screen preserves completedAt on completed orders');

// 2. RFC-4180 CSV parser handles UTF-8 BOM, CRLF, Arabic commas inside quotes, and escaped double-quotes.
const parsedRows = parseCsvRows('\uFEFFمن,إلى,عنوان الاستلام,عنوان التسليم,الوصف,الحجم,القطع,هاتف المستلم\r\n"رام الله","الخليل","دوار المنارة, الطابق 2","باب الزاوية, ""المحل الأزرق""","ملابس شتوية","وسط","٣","٠٥٩٩١٢٣٤٥٦"\r\n');
assert.equal(parsedRows.length, 2);
assert.equal(parsedRows[1][2], 'دوار المنارة, الطابق 2');
assert.equal(parsedRows[1][3], 'باب الزاوية, "المحل الأزرق"');

// 3. Palestinian mobile phone normalization (+970, +972, 00970, Arabic-Indic, 9-digit local).
assert.equal(normalizePalestinianPhone('+970-599-123-456'), '0599123456');
assert.equal(normalizePalestinianPhone('+972 56 987 6543'), '0569876543');
assert.equal(normalizePalestinianPhone('00970599111222'), '0599111222');
assert.equal(normalizePalestinianPhone('٠٥٩٩٢٢٢٣٣٣'), '0599222333');
assert.equal(normalizePalestinianPhone('599333444'), '0599333444');
assert.equal(normalizePalestinianPhone('022951234'), null);

// 4. Arabizi + Arabic city resolution.
assert.equal(resolveBatchCity('khalil'), 'hebron');
assert.equal(resolveBatchCity('ariha'), 'jericho');
assert.equal(resolveBatchCity('tulkarem'), 'tulkarm');
assert.equal(resolveBatchCity('رام الله'), 'ramallah');

// 5. >20 row cap, UTF-8 Arabic byte limit (>32 KB), and >60-char recipientName are rejected deterministically.
const tooMany = ['from,to,pickup,dropoff,detail,phone', ...Array.from({ length: 21 }, (_, i) => `ramallah,nablus,Shop ${i},Gate ${i},Box ${i},05990000${String(i).padStart(2, '0')}`)].join('\n');
const overLimit = parseBatchParcelCsv(tooMany);
assert.equal(overLimit.ok, false);
assert.equal(overLimit.errors[0].code, 'batch_row_limit');
const hugeArabic = 'from,to,pickup,dropoff,detail,phone\nramallah,nablus,a,b,' + 'ش'.repeat(17_000) + ',0599123456';
assert.equal(hugeArabic.length < 32_768, true, 'UTF-16 length is under 32768 while UTF-8 byte length exceeds 32768');
assert.equal(parseBatchParcelCsv(hugeArabic).errors[0].code, 'csv_too_large');
const longName = `from,to,pickup,dropoff,detail,phone,name\nramallah,nablus,Shop,Gate,Box,0599123456,${'A'.repeat(61)}`;
assert.equal(parseBatchParcelCsv(longName).errors.some(e => e.code === 'invalid_recipient_name'), true);

// 6. Live SQLite API test: dryRun -> atomic submit -> batchId replay -> intake pause refusal.
const dir = mkdtempSync(join(tmpdir(), 'wind-batch-parcel-'));
process.env.DB_PATH = join(dir, 'batch.db');
process.env.WIND_LOCAL_TEST = '1';
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { server, db, promote, shutdown } = await import('../server/main.ts');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const call = apiCaller(() => `http://127.0.0.1:${port}/api`);
const raw = async (method, path, { token, body } = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

try {
  // Anonymous refused (401).
  assert.equal((await raw('POST', '/orders/batch', { body: { csv: 'from,to' } })).status, 401);

  const sme = await call('/auth/register', { body: { phone: '0599551101', name: 'SME Shop', email: 'sme@example.test', password: 'Password_123', consent: true } });
  const adminReg = await call('/auth/register', { body: { phone: '0599551100', name: 'Batch Admin', email: 'badmin@example.test', password: 'Password_123', consent: true } });
  await promote('0599551100');
  const admin = await call('/auth/login', { body: { identifier: '0599551100', password: 'Password_123' } });

  const csv = [
    'from,to,pickup,dropoff,detail,size,pieces,phone,cash_payer',
    'ramallah,nablus,"Manara Shop, Floor 1","Rafidia Gate","Electronics box",small,2,+970599111001,sender',
    'ramallah,khalil,"Manara Shop, Floor 1","Bab Al-Zawiya","Books carton",medium,3,0569111002,recipient',
    'ramallah,ariha,"Manara Shop, Floor 1","City Center","Clothing bag",large,1,٠٥٩٩١١١٠٠٣,sender',
  ].join('\n');

  // Dry run returns exact prices with zero DB writes.
  const preview = await call('/orders/batch', { token: sme.token, body: { csv, dryRun: true } });
  assert.equal(preview.dryRun, true);
  assert.equal(preview.count, 3);
  assert.equal(preview.valid, true);
  assert.ok(preview.totalPriceMinor > 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, 0);

  // Atomic live submit creates all 3 parcel orders cleanly.
  const batchId = randomUUID();
  const submitted = await call('/orders/batch', { token: sme.token, body: { csv, batchId } });
  assert.equal(submitted.replayed, false);
  assert.equal(submitted.createdCount, 3);
  assert.equal(submitted.orders.length, 3);
  assert.equal(submitted.totalPriceMinor, preview.totalPriceMinor);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, 3);

  // Exact batchId replay returns the same 3 orders without creating duplicates.
  const replayed = await call('/orders/batch', { token: sme.token, body: { csv, batchId } });
  assert.equal(replayed.replayed, true);
  assert.deepEqual(replayed.orders.map(o => o.id), submitted.orders.map(o => o.id));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, 3);

  // Shortened CSV replaying the same batchId is rejected with 409 idempotency_conflict (totalRows mismatch).
  const shortenedCsv = csv.split('\n').slice(0, 3).join('\n');
  const shortenedRes = await raw('POST', '/orders/batch', { token: sme.token, body: { csv: shortenedCsv, batchId } });
  assert.equal(shortenedRes.status, 409);
  assert.equal(shortenedRes.data.error, 'idempotency_conflict');

  // Tariff change AFTER commit does not break replay of the already-committed batch.
  await call('/admin/settings', { token: admin.token, body: { parcelPrice: 28 } });
  const afterTariffReplay = await call('/orders/batch', { token: sme.token, body: { csv, batchId } });
  assert.equal(afterTariffReplay.replayed, true);
  assert.deepEqual(afterTariffReplay.orders.map(o => o.id), submitted.orders.map(o => o.id));

  // Intake pause refuses NEW batch (503) while still allowing exact replay of committed batch!
  await call('/admin/intake', { token: admin.token, body: { action: 'pause', expectedPaused: false, reason: 'Batch intake test' } });
  const pausedNew = await raw('POST', '/orders/batch', { token: sme.token, body: { csv, batchId: randomUUID() } });
  assert.equal(pausedNew.status, 503);
  assert.equal(pausedNew.data.error, 'intake_paused');
  const pausedReplay = await call('/orders/batch', { token: sme.token, body: { csv, batchId } });
  assert.equal(pausedReplay.replayed, true);
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

console.log('batch-parcel-receipt-w3: ok');
