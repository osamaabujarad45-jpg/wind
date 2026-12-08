// R4.3: West Bank 11-governorate locality crosswalk, Latin diacritic/sun-letter/Levantine search folding, and recall/latency gate.
import assert from 'node:assert/strict';
import { foldPlace } from '../src/model.ts';
import { placeNameKeys, suggestPlaces } from '../server/domain/place-index.ts';
import { evaluateLocalityCrosswalk, parseCsv } from '../server/domain/locality-crosswalk.ts';

// 1. Latin diacritic and ayin/hamza folding in foldPlace (while preserving Arabic folding).
assert.equal(foldPlace('Ţūlkarm'), 'tulkarm');
assert.equal(foldPlace('Ţūbās'), 'tubas');
assert.equal(foldPlace('An-Najāḥ'), 'an najah');
assert.equal(foldPlace('Ya‘bad'), 'yabad');
assert.equal(foldPlace('‘Ūrīf'), 'urif');
assert.equal(foldPlace('ʿŪrīf'), 'urif');
assert.equal(foldPlace('Şūr Bāhir'), 'sur bahir');
assert.equal(foldPlace('Café'), 'cafe');
assert.equal(foldPlace('أَريحا'), 'اريحا');
assert.equal(foldPlace('مدرسة ٣'), 'مدرسه 3');
assert.equal(foldPlace('کافيه ۱۴۰۵'), 'كافيه 1405');

// 2. Sun-letter assimilated Latin articles and Levantine toponym keys fold deterministically.
for (const [a, b] of [
  ['Az Zāwiyah', 'Al-Zawiyah'],
  ['An-Najāḥ', 'Al-Najah'],
  ['At-Taybeh', 'Al-Tayba'],
  ['Ar-Ram', 'Al-Ram'],
  ['Ash-Shuyukh', 'Al-Shuyukh'],
  ['As-Samu', 'Al-Samu'],
  ['Ad-Dhahiriya', 'Al-Dhahiriya'],
  ['Adh-Dhahiriya', 'Al-Dhahiriya'],
  ['Dayr Niz̧ām', 'Deir Nidham'],
  ['Bayt ‘Ūr al Fawqā', 'Beit Ur al-Fauqa'],
  ['Abū Qashsh', 'Abu Qash'],
  ['Azun Atme', 'Azun Atma'],
  ['Janīn', 'Jenin'],
]) {
  const ka = new Set(placeNameKeys(a));
  const kb = placeNameKeys(b);
  assert.ok(kb.some(k => ka.has(k)), `expected placeNameKeys overlap for ${a} vs ${b}`);
}

// Non-assimilated English prepositions/articles ("as is", "as/at/an qalqilya", "at clinic", "an bank") must NOT be stripped as Arabic sun-letter articles.
const asIsHits = suggestPlaces('as is', 'en', null, 5);
assert.ok(!asIsHits.some(h => foldPlace(h.name) === 'road is closed'), '"as is" must not drop "as" and match "road is closed"');
assert.ok(!suggestPlaces('as qalqilya', 'en', null, 5).some(h => foldPlace(h.name) === 'qalqilya'), '"as qalqilya" must not drop "as" before non-s word');
assert.ok(!suggestPlaces('at qalqilya', 'en', null, 5).some(h => foldPlace(h.name) === 'qalqilya'), '"at qalqilya" must not drop "at" before non-t word');
assert.ok(!suggestPlaces('an qalqilya', 'en', null, 5).some(h => foldPlace(h.name) === 'qalqilya'), '"an qalqilya" must not drop "an" before non-n word');
assert.ok(!placeNameKeys('as is').includes('is'), '"as is" must not fold to "is"');
assert.ok(!placeNameKeys('at clinic').includes('clinic'), '"at clinic" must not drop "at"');
assert.ok(!placeNameKeys('an bank').includes('bank'), '"an bank" must not drop "an"');

// 3. Canonical-row exactLatinWhole scoring and non-swallowing town dedupe:
//    a clinic/fuel/mosque/street with the same name must never swallow the town/area itself.
for (const [query, expectedTown] of [
  ['Ţūlkarm', 'tulkarm'],
  ['Ţūbās', 'tubas'],
  ['Janīn', 'jenin'],
  ['‘Attīl', 'atil'],
  ['‘Azzūn', 'azzoun'],
  ['Baytūnyā', 'bitunia'],
  ['‘Illār', 'ilar'],
  ['Quşrah', 'qusra'],
  ['Shūfah', 'shufa'],
  ['Rummanah', 'rumanah'],
  ['Az Zāwiyah', 'zawiya'],
  ['Ar Rām', 'ram'],
  ['Aţ Ţayyibah', 'taybeh'],
  ['Ash Shuyūkh', 'shuyukh'],
  ['As Samū‘', 'samu'],
  ['Dayr Niz̧ām', 'deir nidham'],
  ['Abū Qashsh', 'abu qash'],
  ['Azun Atme', 'azun atma'],
  ['Bayt ‘Ūr al Fawqā', 'beit ur'],
]) {
  const hits = suggestPlaces(query, 'en', null, 5);
  const town = hits.find(h => (h.kind === 'town' || h.kind === 'area') && foldPlace(h.name).includes(expectedTown));
  assert.ok(town, `expected town/area matching "${expectedTown}" in top-5 for "${query}", got: ${hits.map(h => `${h.name}[${h.kind}]`).join(', ')}`);
}

// Town + same-name street still dedupes (town wins; street does not duplicate the town),
// even when the street sorts first due to proximity to `near` (and even with limit=1).
const yabadHits = suggestPlaces('يعبد', 'ar', null, 8);
assert.equal(yabadHits.filter(h => foldPlace(h.name) === 'يعبد').length, 1, 'town and same-name street collapse to one hit');
assert.equal(yabadHits.find(h => foldPlace(h.name) === 'يعبد')?.kind, 'town', 'town wins over same-name street');

const abuDaeefHits = suggestPlaces("Abu Da'eef", 'en', { latitude: 32.4509, longitude: 35.3669 }, 8);
const abuDaeefMatches = abuDaeefHits.filter(h => foldPlace(h.name) === foldPlace("Abu Da'eef"));
assert.equal(abuDaeefMatches.length, 1, 'locality replaces earlier same-name street without leaving a duplicate');
assert.equal(abuDaeefMatches[0]?.kind, 'area', 'locality (area) replaces the earlier street');
const abuDaeefTop1 = suggestPlaces("Abu Da'eef", 'en', { latitude: 32.4509, longitude: 35.3669 }, 1);
assert.equal(abuDaeefTop1.length, 1);
assert.equal(abuDaeefTop1[0]?.kind, 'area', 'locality supersedes earlier same-name street even when limit=1');

// 4. CSV parser handles quotes, escaped quotes, CRLF, and malformed rows (column mismatch, unterminated/stray quotes) with 1-based line numbers.
const parsed = parseCsv('a,b\r\n"x,y","z""w"\r\nbad\r\n1,2\r\n');
assert.deepEqual(parsed.rows, [{ a: 'x,y', b: 'z"w' }, { a: '1', b: '2' }]);
assert.deepEqual(parsed.malformed, [3]);

const unterminated = parseCsv('a\n"x');
assert.deepEqual(unterminated.rows, []);
assert.deepEqual(unterminated.malformed, [2]);

const trailingAfterClose = parseCsv('a,b\n"x"oops,y\n1,2\n');
assert.deepEqual(trailingAfterClose.rows, [{ a: '1', b: '2' }]);
assert.deepEqual(trailingAfterClose.malformed, [2]);

const strayMidFieldQuote = parseCsv('a,b\nx"y,z\n1,2\n');
assert.deepEqual(strayMidFieldQuote.rows, [{ a: '1', b: '2' }]);
assert.deepEqual(strayMidFieldQuote.malformed, [2]);

const malformedHeader = parseCsv('"a,b\n1,2');
assert.deepEqual(malformedHeader.rows, []);
assert.deepEqual(malformedHeader.malformed, [1]);

const emptyQuotedEof = parseCsv('a\n""');
assert.deepEqual(emptyQuotedEof.rows, [{ a: '' }]);
assert.deepEqual(emptyQuotedEof.malformed, []);

// 5. 11-governorate West Bank locality crosswalk & recall@5 benchmark (Phase 2).
const report = evaluateLocalityCrosswalk();
assert.equal(report.denominator.malformedRows.length, 0, 'zero malformed checklist rows');
assert.equal(report.denominator.total, 507, 'exact 507-row GeoNames PS.txt checklist denominator');
assert.equal(report.denominator.nonStlmt, 467, '467 non-STLMT Palestinian localities');
assert.equal(report.denominator.stlmt, 40, '40 STLMT rows kept strictly separate from non-STLMT');
assert.equal(report.denominator.governorateCount, 11, 'all 11 OCHA West Bank governorates represented');

const expectedGovernorates = ['PS0101', 'PS0105', 'PS0110', 'PS0115', 'PS0120', 'PS0125', 'PS0130', 'PS0135', 'PS0140', 'PS0145', 'PS0150'];
assert.deepEqual(Object.keys(report.byGovernorate), expectedGovernorates, 'all 11 OCHA governorate codes present in order');

const m = report.nonStlmtMetrics;
assert.equal(m.matchedExact + m.matchedLocalityCandidate + m.matchedPoiOnly + m.unmatched, report.denominator.nonStlmt, 'crosswalk counts partition non-STLMT denominator');
assert.equal(report.unmatchedSample.length, m.unmatched, 'unmatched sample matches unmatched count');
assert.ok(m.unmatched > 0, 'real OSM locality gaps remain honestly reported');
assert.ok(m.matchedExact >= 340, `expected >= 340 exact locality matches, got ${m.matchedExact}`);
assert.ok(m.localityRecallAt5 >= 0.80, `expected locality recall@5 >= 0.80, got ${m.localityRecallAt5}`);
assert.ok(m.anyHitRecallAt5 >= 0.88, `expected any-hit recall@5 >= 0.88, got ${m.anyHitRecallAt5}`);
assert.ok(report.byGovernorate.PS0110.localityRecallAt5 >= 0.90, `expected Tulkarm (PS0110) locality recall@5 >= 0.90, got ${report.byGovernorate.PS0110.localityRecallAt5}`);
assert.ok(m.p95Ms < 150, `expected local query p95 < 150 ms, got ${m.p95Ms} ms`);

console.log(`West Bank locality crosswalk & recall passed: ${m.matchedExact} exact, ${(m.localityRecallAt5 * 100).toFixed(1)}% locality@5, ${(m.anyHitRecallAt5 * 100).toFixed(1)}% any@5, p50=${m.p50Ms}ms, p95=${m.p95Ms}ms`);
