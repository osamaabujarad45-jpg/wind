// Merchant design-takeover regression tests (K7, K8, K12 from docs/design/AUDIT-2026-12-06.md; K10 deferred per confirmation-layout).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assessWeight, licenceExpiryError, licenceExpiryText, MAX_WEIGHT_GRAMS } from '../src/merchant-input.ts';
import { shiftMinute, readWeek, toDays } from '../src/merchant-hours-draft.ts';
import { copy } from '../src/copy.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('Merchant hours accept a number pad or pasted local times without silently reusing a previous shift', () => {
  for (const input of ['08:30', '8:30', '0830', '٠٨:٣٠', '٠٨٣٠', '۰۸۳۰']) {
    assert.equal(shiftMinute(input, 'open'), 510, input);
  }
  assert.equal(shiftMinute('۰۰۰۰', 'open'), 0);
  assert.equal(shiftMinute('٢٤٠٠', 'close'), 1440);
  assert.equal(shiftMinute('24:00', 'close'), 1440);
  for (const input of ['', '8', '08:', '08:3', '830', '8x30', '12:60', '12345', '24:01', '٢٥٠٠']) {
    assert.ok(Number.isNaN(shiftMinute(input, 'close')), input);
  }
  assert.ok(Number.isNaN(shiftMinute('٢٤:٠٠', 'open')));
});

test('Split and overnight shifts keep their clock order across the end of the week', () => {
  const hours = [
    { weekday: 0, openMinute: 60, closeMinute: 120 },
    { weekday: 5, openMinute: 420, closeMinute: 720 },
    { weekday: 5, openMinute: 900, closeMinute: 1140 },
    { weekday: 6, openMinute: 1380, closeMinute: 60 },
  ];
  const days = toDays(hours);
  assert.deepEqual(readWeek(days), { hours, issue: undefined });
  days[0][0].open = '٠٠٥٩';
  assert.equal(readWeek(days).issue, 'merchantOverlap');
  days[0][0].open = '00:';
  assert.equal(readWeek(days).issue, 'merchantHoursBad');
  assert.equal(readWeek(toDays([])).issue, 'merchantHoursBad');
});

test('K7: licenceExpiryText formats Latin and Arabic-Indic digits as YYYY-MM-DD and backspaces cleanly', () => {
  assert.equal(licenceExpiryText(''), '');
  assert.equal(licenceExpiryText('2027'), '2027');
  assert.equal(licenceExpiryText('20271'), '2027-1');
  assert.equal(licenceExpiryText('202712'), '2027-12');
  assert.equal(licenceExpiryText('2027123'), '2027-12-3');
  assert.equal(licenceExpiryText('20271231'), '2027-12-31');
  assert.equal(licenceExpiryText('2027-12-31'), '2027-12-31');
  assert.equal(licenceExpiryText('٢٠٢٧١٢٣١'), '2027-12-31');
  assert.equal(licenceExpiryText('20271231999'), '2027-12-31');
  // Backspace across hyphens never gets stuck
  assert.equal(licenceExpiryText('2027-12-'), '2027-12');
  assert.equal(licenceExpiryText('2027-'), '2027');
});

test('K7: licenceExpiryError stays quiet mid-typing and flags invalid or past dates after blur or 8 digits', () => {
  const today = Date.parse('2026-12-06T12:00:00Z');
  assert.equal(licenceExpiryError('', today, false), false);
  assert.equal(licenceExpiryError('', today, true), false);
  assert.equal(licenceExpiryError('2027-1', today, false), false);
  assert.equal(licenceExpiryError('2027-1', today, true), true);
  // 8 digits entered: past date or rolled-over calendar date fails immediately even before blur
  assert.equal(licenceExpiryError('2026-12-06', today, false), true);
  assert.equal(licenceExpiryError('2025-01-01', today, false), true);
  assert.equal(licenceExpiryError('2027-02-30', today, false), true);
  // Valid future date passes both before and after blur
  assert.equal(licenceExpiryError('2027-12-31', today, false), false);
  assert.equal(licenceExpiryError('2027-12-31', today, true), false);
  assert.equal(licenceExpiryError('٢٠٢٧-١٢-٣١', today, true), false);
});

test('K8: assessWeight enforces server bounds (1..50,000 g) and flags unit-slip outliers like "2" for 1.5 kg', () => {
  assert.deepEqual(assessWeight('', 1500, 800), { state: 'empty' });
  assert.deepEqual(assessWeight('0', 1500, 800), { state: 'invalid', grams: 0 });
  assert.deepEqual(assessWeight('000', 1500, 800), { state: 'invalid', grams: 0 });
  assert.deepEqual(assessWeight(String(MAX_WEIGHT_GRAMS + 1), 1500, 800), { state: 'invalid', grams: 50_001 });
  for (const input of ['100000', '٥٠٠٠٠٠', '1.5', '١٫٥', '-250', '12kg', '1 500', '1e3']) {
    assert.equal(assessWeight(input, 1500, 800).state, 'invalid', `never turn ${input} into a different weight`);
  }
  assert.equal(assessWeight(' ۵۰۰۰۰ ', 1500, 800).grams, 50_000);
  assert.equal(assessWeight('1', 1500, 800).state, 'valid');

  // Typical weight within 0.5x..2x ordered is valid and not an outlier
  assert.deepEqual(assessWeight('1600', 1500, 800), { state: 'valid', grams: 1600, priceAgorot: 1280, outlier: false });
  assert.deepEqual(assessWeight('١٥٠٠', 1500, 800), { state: 'valid', grams: 1500, priceAgorot: 1200, outlier: false });

  // Typing "2" (meant 2 kg, entered 2 g) is flagged as an outlier with exact price preview
  assert.deepEqual(assessWeight('2', 1500, 800), { state: 'valid', grams: 2, priceAgorot: 2, outlier: true });
  // Typing an extra zero ("15000" = 15 kg for 1.5 kg ordered) is also flagged as an outlier
  assert.deepEqual(assessWeight('15000', 1500, 800), { state: 'valid', grams: 15_000, priceAgorot: 12_000, outlier: true });
  // Small ordered weight (250 g): 125..500 g normal, 100 g or 600 g outlier
  assert.equal(assessWeight('250', 250, 2000).outlier, false);
  assert.equal(assessWeight('500', 250, 2000).outlier, false);
  assert.equal(assessWeight('100', 250, 2000).outlier, true);
  assert.equal(assessWeight('600', 250, 2000).outlier, true);
});

test('K7/K8/K12 source wiring & Arabic/English copy parity', () => {
  for (const key of ['merchantGramsUnit', 'merchantWeightOrdered', 'merchantWeightActual', 'merchantWeightOutlier', 'merchantWeightRange']) {
    assert.equal(typeof copy.ar[key], 'string', `missing ar.${key}`);
    assert.equal(typeof copy.en[key], 'string', `missing en.${key}`);
  }

  // K7: Apply licence expiry uses licenceExpiryText + inline Field error
  const merchantIndex = read('src/merchant-application.tsx');
  assert.match(merchantIndex, /licenceExpiryText\(v\)/);
  assert.match(merchantIndex, /licenceExpiryError\(expiry,\s*today,\s*expiryTouched\)/);
  assert.match(merchantIndex, /<Field label=\{c\.merchantExpiry\}[\s\S]*?error=\{expiryError\}/);

  // K8: Order screen shows ordered weight + price hint, validates range, and confirms outlier weights
  const merchantOrder = read('src/app/merchant/order/[id].tsx');
  assert.match(merchantOrder, /onChangeText=\{setGrams\}/, 'preserve the entire entry until it is validated');
  assert.match(merchantOrder, /assessWeight\(grams,\s*l\.qtyMilli,\s*l\.unitAgorot\)/);
  assert.match(merchantOrder, /if \(weight\.outlier \|\| ending\) confirm\(/);
  assert.match(merchantOrder, /hint=\{orderedHint\}/);
  assert.match(merchantOrder, /title=\{c\.merchantRemovePackage\}[\s\S]*?title=\{c\.merchantReady\}/);

  // K12: Catalogue toggle uses useOnce and renders errors inside the failing item row
  const catalogue = read('src/app/merchant/catalogue.tsx');
  assert.match(catalogue, /useOnce\(\)/);
  assert.doesNotMatch(catalogue, /actionError/);
  assert.match(catalogue, /rowError\?\.id === i\.id && <ErrorText>\{rowError\.message\}<\/ErrorText>/);
  assert.match(catalogue, /<Switch[\s\S]*?disabled=\{busy !== null\}/);
});

test('K14/K19/K20/K21/K22: captain/shop/phone/GPS design-takeover polish', () => {
  // K14: Pickup-code error binds directly to the Field when not reporting, and clears on edit/toggle
  const shopUi = read('src/shop-ui.tsx');
  assert.match(shopUi, /<Field label=\{c\.shopPickupCode\}[\s\S]*?if \(error\) setError\(''\);[\s\S]*?error=\{!reporting \? error \|\| undefined : undefined\}/);
  assert.match(shopUi, /<ErrorText>\{reporting \? error : ''\}<\/ErrorText>/);

  // K19: Heading-to FilterChips names its radiogroup
  const driverIndex = read('src/app/driver/index.tsx');
  assert.match(driverIndex, /<FilterChips label=\{c\.headingTo\}/);

  // K20: Offer price stays quiet mid-typing until blur or max-length digits
  assert.match(driverIndex, /blurred\?: boolean/);
  assert.match(driverIndex, /onBlur=\{\(\) => setOffering\(cur => cur \? \{ \.\.\.cur, blurred: true \} : cur\)\}/);
  assert.match(driverIndex, /\(priceForm\.blurred \|\| priceForm\.text\.length >= String\(hi\)\.length\)/);

  // K21: Phone code expiry announces politely without putting the ticking countdown in a live region
  const phoneCard = read('src/phone-card.tsx');
  assert.match(phoneCard, /\{!expired && <Txt variant="caption"[^>]*>\{fill\(c\.phone_code_recorded,/);
  assert.match(phoneCard, /<View accessibilityLiveRegion="polite">\s*\{expired && <Txt[^>]*>\{c\.phone_code_expired\}<\/Txt>\}\s*<\/View>/);

  // K22: DriverMap surfaces GPS read failures and driver/index announces them when idle without a fix
  const driverMap = read('src/driver-map.tsx');
  assert.match(driverMap, /onLocationError\?: \(failed: boolean\) => void/);
  assert.match(driverMap, /if \(!request\.signal\.aborted\) \{\s*setDot\(null\); report\.current\(null\); reportError\.current\?\.\(true\);/);
  assert.match(driverIndex, /<DriverMap[\s\S]*?onLocationError=\{setMapGpsFailed\}/);
  assert.match(driverIndex, /!here && !assigned && mapGpsFailed && !actionError/);
});
