// Horizon 1: Global Market Pack Engine, multi-currency formatting, international E.164 phone normalization,
// timezone-aware same-day cutoffs, geo-resolution, and live GET /api/markets discovery.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activeMarket,
  DEFAULT_MARKET_ID,
  fromMinorUnits,
  isMarketId,
  isValidMarketPhone,
  marketById,
  marketPacks,
  normalizeMarketPhone,
  publicMarketSummary,
  resolveMarketForPoint,
  resolveSessionMarket,
  sameDayOpenForMarket,
  toMinorUnits,
} from '../src/market-pack.ts';
import { formatMoney } from '../src/format-money.ts';
import { cities, serviceCities } from '../src/service-area.ts';
import { apiCaller } from './support/api.mjs';

// 1. Market registry & Palestine 100% parity with service-area.ts.
assert.equal(DEFAULT_MARKET_ID, 'ps');
assert.deepEqual(marketPacks.map(m => m.id), ['ps', 'jo', 'ae', 'sa']);
assert.equal(isMarketId('ps'), true);
assert.equal(isMarketId('jo'), true);
assert.equal(isMarketId('xx'), false);
assert.equal(activeMarket().id, 'ps');
assert.equal(activeMarket('unknown').id, 'ps');
assert.equal(activeMarket('JO').id, 'jo');
assert.equal(resolveSessionMarket(null).id, 'ps');
assert.equal(resolveSessionMarket({}).id, 'ps');
assert.equal(resolveSessionMarket({ activeMarket: { id: 'unknown' } }).id, 'ps');
assert.equal(resolveSessionMarket({ activeMarket: { id: 'jo' } }).id, 'jo');
assert.equal(resolveSessionMarket({ activeMarket: { id: 'AE' } }).id, 'ae');
assert.equal(resolveSessionMarket({ activeMarket: { id: 'sa' } }).id, 'sa');

const ps = marketById('ps');
assert.ok(ps);
assert.equal(ps.status, 'active');
assert.equal(ps.zones.length, cities.length, 'PS market pack keeps every city from service-area.ts');
assert.deepEqual(
  ps.zones.filter(z => z.active).map(z => z.id),
  serviceCities.map(c => c.id),
  'PS active zones match serviceCities exactly',
);

// 2. Multi-currency minor-unit math & formatMoney (0, 2, and 3 decimals + Arabic bidi isolation).
const jo = marketById('jo');
const ae = marketById('ae');
const sa = marketById('sa');
assert.ok(jo && ae && sa);
assert.equal(fromMinorUnits(2050, ps), 20.5);
assert.equal(toMinorUnits(20.5, ps), 2050);
assert.equal(toMinorUnits(1.005, ps), 101, '1.005 rounds decimal-safely without IEEE-754 float drift');
assert.equal(toMinorUnits(-1.005, ps), -101, '-1.005 rounds half away from zero');
assert.equal(toMinorUnits(2.675, ps), 268);
assert.equal(toMinorUnits(-0.004, ps), 0);
assert.equal(Object.is(toMinorUnits(-0.004, ps), -0), false, 'never returns -0');
assert.equal(toMinorUnits(-0.005, ps), -1);
assert.equal(fromMinorUnits(1250, jo), 1.25);
assert.equal(toMinorUnits(1.25, jo), 1250);
assert.equal(toMinorUnits(0.3, jo), 300);
assert.equal(toMinorUnits(1.0005, jo), 1001, '3-decimal JOD midpoint rounds decimal-safely');
assert.equal(toMinorUnits(-1.0005, jo), -1001);
assert.equal(toMinorUnits(500.5, { currency: { code: 'ILS', symbol: { ar: '₪', en: '₪' }, minorUnit: 1, exponent: 0 } }), 501);
assert.equal(Number.isNaN(toMinorUnits(Number.NaN, ps)), true);

// Existing 2-decimal ILS formatting remains byte-identical.
assert.equal(formatMoney(20, 'en', '₪'), '₪\u00a020');
assert.equal(formatMoney(20.5, 'en', '₪'), '₪\u00a020.50');
assert.equal(formatMoney(20, 'ar', '₪'), '\u206620\u00a0₪\u2069');
// 3-decimal JOD formatting (1000 fils) and 0-decimal formatting.
assert.equal(formatMoney(1.25, 'en', jo.currency.symbol.en, { exponent: jo.currency.exponent }), 'JOD\u00a01.250');
assert.equal(formatMoney(1.25, 'ar', jo.currency.symbol.ar, { exponent: jo.currency.exponent }), '\u20661.250\u00a0د.أ\u2069');
assert.equal(formatMoney(500, 'en', 'JPY', { exponent: 0 }), 'JPY\u00a0500');
assert.equal(formatMoney(Number.NaN, 'en', '₪'), '—');

// 3. International E.164 phone normalization across PS, JO, AE, SA (including Arabic-Indic digits).
assert.equal(normalizeMarketPhone('0599123456', 'ps'), '+970599123456');
assert.equal(normalizeMarketPhone('٠٥٩٩١٢٣٤٥٦', 'ps'), '+970599123456');
assert.equal(normalizeMarketPhone('+972599123456', 'ps'), '+972599123456');
assert.equal(normalizeMarketPhone('00970 599-123-456', 'ps'), '+970599123456');
assert.equal(normalizeMarketPhone('+970 (0)599-123-456', 'ps'), '+970599123456');
assert.equal(normalizeMarketPhone('\u200E+970 599 123 456\u200F', 'ps'), '+970599123456');
assert.equal(normalizeMarketPhone('0791234567', 'jo'), '+962791234567');
assert.equal(normalizeMarketPhone('+962 79 123 4567', 'jo'), '+962791234567');
assert.equal(normalizeMarketPhone('0501234567', 'ae'), '+971501234567');
assert.equal(normalizeMarketPhone('+966551234567', 'sa'), '+966551234567');
assert.equal(isValidMarketPhone('0599123456', 'ps'), true);
assert.equal(isValidMarketPhone('0791234567', 'ps'), false);
assert.equal(isValidMarketPhone('0599123456', 'jo'), false);
assert.equal(isValidMarketPhone('12345', 'ae'), false);
// Reject malformed grammar (garbage letters, duplicate/mid-string '+', invalid '00' prefix, unbalanced parens).
for (const bad of [
  'foo0599123456',
  '0599123456bar',
  '++970599123456',
  '+970+599123456',
  '00+970599123456',
  '+00970599123456',
  '0-0970599123456',
  '000970599123456',
  '(0599 123 456',
  '0599 () 123 456',
  '-0599123456',
  'tel:0599123456',
]) {
  assert.equal(normalizeMarketPhone(bad, 'ps'), null, `must reject malformed phone: ${bad}`);
}

// 4. Timezone-aware same-day cutoff check.
// 2026-06-15T10:30:00Z -> 13:30 Asia/Hebron (UTC+3, closed >=12), 13:30 Asia/Amman (UTC+3, open <14), 14:30 Asia/Dubai (UTC+4, open <16).
const summerMiddayUtc = Date.UTC(2026, 5, 15, 10, 30, 0);
assert.equal(sameDayOpenForMarket(summerMiddayUtc, ps), false);
assert.equal(sameDayOpenForMarket(summerMiddayUtc, jo), true);
assert.equal(sameDayOpenForMarket(summerMiddayUtc, ae), true);
assert.equal(sameDayOpenForMarket(summerMiddayUtc, sa), true);
assert.equal(sameDayOpenForMarket(Number.NaN, ps), false);

// 5. Geo-resolution across Palestine, Amman, Dubai, Riyadh, and out-of-area.
assert.equal(resolveMarketForPoint({ latitude: 31.9038, longitude: 35.2034 })?.market.id, 'ps');
assert.equal(resolveMarketForPoint({ latitude: 31.9539, longitude: 35.9106 })?.market.id, 'jo');
assert.equal(resolveMarketForPoint({ latitude: 31.9539, longitude: 35.9106 }, { activeOnly: true }), null);
assert.equal(resolveMarketForPoint({ latitude: 25.2048, longitude: 55.2708 })?.market.id, 'ae');
assert.equal(resolveMarketForPoint({ latitude: 24.7136, longitude: 46.6753 })?.market.id, 'sa');
assert.equal(resolveMarketForPoint({ latitude: 51.5074, longitude: -0.1278 }), null);

// 6. Live HTTP test for additive GET /api/markets & GET /api/markets/:id.
const dir = mkdtempSync(join(tmpdir(), 'wind-markets-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
delete process.env.WIND_MARKET;
const { server, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
try {
  const list = await call('/markets');
  assert.equal(list.activeMarket.id, 'ps');
  assert.equal(resolveSessionMarket(list).id, 'ps');
  assert.deepEqual(list.markets.map(m => m.id), ['ps', 'jo', 'ae', 'sa']);
  assert.deepEqual(list.activeMarket, publicMarketSummary(ps));
  const jordan = await call('/markets/jo');
  assert.equal(jordan.currency.code, 'JOD');
  assert.equal(jordan.currency.exponent, 3);
  await call('/markets/unknown', { expect: 404 });
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

console.log('market-pack: ok (4 markets, 0/2/3-decimal money, E.164 phones, timezone cutoffs, geo-resolution, GET /api/markets)');
