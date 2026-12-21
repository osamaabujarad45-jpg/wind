// Wave 3 (Phases 10 & 20): Palestinian Arabic + Levantine Arabizi place normalization,
// web receipt share/clipboard/print fallback, and Tier 2 --orders=N load soak CLI guard.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arabiziWordToArabic, expandPlaceQuery, normalizeArabicDigits, normalizePlaceText, placeMatchesQuery } from '../src/place-normalize.ts';
import { searchPlaces } from '../src/place-search.ts';

// 1. Arabic-Indic and Persian digits normalize cleanly to ASCII.
assert.equal(normalizeArabicDigits('٠٥٩٩١٢٣٤٥٦'), '0599123456');
assert.equal(normalizeArabicDigits('شارع ١٢'), 'شارع 12');

// 2. Arabic diacritics, hamza, ta-marbuta, and punctuation fold deterministically.
assert.equal(normalizePlaceText('أَرِيحَا — البيرة'), 'اريحا البيره');
assert.equal(normalizePlaceText('  الإِرسَال  '), 'الارسال');

// 3. Levantine Arabizi tokens convert only when mixed Latin + Arabizi numeral (plain numbers untouched).
assert.equal(arabiziWordToArabic('123'), null);
assert.equal(arabiziWordToArabic('ramallah'), null);
assert.ok(arabiziWordToArabic('3ein')?.startsWith('ع'), '3ein starts with ع');
assert.ok(arabiziWordToArabic('7ara')?.startsWith('ح'), '7ara starts with ح');

// 4. Palestinian town aliases & Arabizi match offline towns and saved places via searchPlaces().
const khalil = searchPlaces('khalil', [], false);
assert.ok(khalil.choices.some(c => c.city === 'hebron'), 'khalil resolves to Hebron offline');

const ariha = searchPlaces('ariha', [], false);
assert.ok(ariha.choices.some(c => c.city === 'jericho'), 'ariha resolves to Jericho offline');

const tulkarem = searchPlaces('tulkarem', [], false);
assert.ok(tulkarem.choices.some(c => c.city === 'tulkarm'), 'tulkarem resolves to Tulkarm offline');

const qalqilia = searchPlaces('qalqilia', [], false);
assert.ok(qalqilia.choices.some(c => c.city === 'qalqilya'), 'qalqilia resolves to Qalqilya offline');

const saved = [{ id: 1, label: 'work', city: 'ramallah', note: 'دوار المنارة عين مصباح', point: null, updatedAt: 1 }];
assert.equal(searchPlaces('manara', saved, false).choices[0]?.key, 'saved:1', 'manara finds saved المنارة');
assert.equal(searchPlaces('3ein', saved, false).choices[0]?.key, 'saved:1', '3ein Arabizi finds saved عين');
assert.ok(placeMatchesQuery('ميدان المنارة رام الله', 'almanara'), 'almanara matches المنارة');
assert.ok(expandPlaceQuery('ramalla').includes('ramallah'), 'ramalla expands to ramallah');

// 5. Receipt web fallback preserves native Share, renders shareReceipt on web, and handles web share -> clipboard -> print cleanly.
const receiptSrc = readFileSync(new URL('../src/app/receipt/[id].tsx', import.meta.url), 'utf8');
assert.match(receiptSrc, /Platform\.OS === 'web'/, 'receipt checks web platform in share()');
assert.doesNotMatch(receiptSrc, /Platform\.OS !== 'web' && <Button title=\{c\.shareReceipt\}/, 'shareReceipt button is also rendered on web');
assert.match(receiptSrc, /clipboard\?\.writeText/, 'receipt supports web clipboard fallback');
assert.match(receiptSrc, /window\.print/, 'receipt supports web print fallback');

// 6. Tier 2 configurable soak flag (--orders=<N>) exists and validates bounds in scripts/check-load.mjs.
const loadSrc = readFileSync(new URL('../scripts/check-load.mjs', import.meta.url), 'utf8');
assert.match(loadSrc, /startsWith\('--orders='\)/, 'check-load accepts --orders=<N>');
assert.match(loadSrc, /soakOrders < 10 \|\| soakOrders > 5000/, 'check-load bounds --orders safely');
assert.match(loadSrc, /Tier 2 soak must have zero unexpected errors/, 'check-load asserts zero errors on Tier 2 soak');

console.log('place-normalize-soak-w3: ok');
