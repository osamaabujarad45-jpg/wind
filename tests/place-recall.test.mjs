// R4.3: West Bank 11-governorate locality crosswalk, Latin diacritic/sun-letter/Levantine search folding, and recall/latency gate.
import assert from 'node:assert/strict';
import { city, crowKm, foldPlace, servedCity } from '../src/model.ts';
import { nearbyPlaces, pinLabel, placeNameKeys, registerPlaceIndexRoutes, suggestPlaces } from '../server/domain/place-index.ts';
import { evaluateLocalityCrosswalk, parseCsv } from '../server/domain/locality-crosswalk.ts';
import { STREET_SAMPLE_STEP, sampleStreetLine } from '../scripts/build-places-index.mjs';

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

// 6. Ticket #48: Approved town examples — Arabic name, alternate spelling (including مشفى/مستشفى, ى/ي, ة/ه, دوار/ميدان/ساحة),
//    and English label all resolve to the intended entrance pin with zero wrong-town selections.
{
  const tulkarm = city('tulkarm');
  const ramallah = city('ramallah');
  const hebron = city('hebron');
  const nablus = city('nablus');
  const jerusalem = city('jerusalem');

  const entranceGroups = [
    {
      label: 'Thabet Thabet Hospital (Tulkarm)',
      expectedCity: 'tulkarm',
      entrance: { latitude: 32.31462, longitude: 35.03005 },
      maxKm: 0.25,
      near: tulkarm,
      queries: [
        ['مستشفى ثابت ثابت', 'ar'],
        ['مشفى ثابت ثابت', 'ar'],
        ['مستشفي ثابت ثابت', 'ar'],
        ['Thabet Thabet Hospital', 'en'],
        ['Thabet Thabet Governmental Hospital', 'en'],
      ],
    },
    {
      label: 'Al-Salam / Iyad Jallad Roundabout (Tulkarm)',
      expectedCity: 'tulkarm',
      entrance: { latitude: 32.30378, longitude: 35.02958 },
      maxKm: 0.25,
      near: tulkarm,
      exactKey: 'osm:w248303797',
      queries: [
        ['دوار السلام', 'ar'],
        ['ميدان السلام', 'ar'],
        ['دوار إياد جلاد', 'ar'],
        ['دوار اياد جلاد', 'ar'],
        ['Iyad Jallad Roundabout', 'en'],
        ['Peace Roundabout', 'en'],
      ],
    },
    {
      label: 'An-Najah Hospital (Nablus)',
      expectedCity: 'nablus',
      entrance: { latitude: 32.23926, longitude: 35.24559 },
      maxKm: 0.25,
      near: nablus,
      queries: [
        ['مستشفى النجاح', 'ar'],
        ['مشفى النجاح', 'ar'],
        ['An-Najah Hospital', 'en'],
        ['Al-Najah Hospital', 'en'],
      ],
    },
    {
      label: 'Queen Alia Hospital (Hebron)',
      expectedCity: 'hebron',
      entrance: { latitude: 31.53026, longitude: 35.09996 },
      maxKm: 0.25,
      near: hebron,
      queries: [
        ['مستشفى عالية', 'ar'],
        ['مشفى عالية', 'ar'],
        ['Queen Alia Hospital', 'en'],
      ],
    },
    {
      label: 'Damascus Gate (East Jerusalem)',
      expectedCity: 'jerusalem',
      entrance: { latitude: 31.7816, longitude: 35.2305 },
      maxKm: 0.25,
      near: jerusalem,
      queries: [
        ['باب العامود', 'ar'],
        ['باب العمود', 'ar'],
        ['Damascus Gate', 'en'],
        ['Bab al-Amoud', 'en'],
      ],
    },
  ];

  let totalQueries = 0, recalled = 0, wrongTown = 0;
  for (const group of entranceGroups) {
    let canonical = null;
    for (const [q, lang] of group.queries) {
      totalQueries++;
      const top = suggestPlaces(q, lang, group.near, 5)[0];
      assert.ok(top, `${group.label}: "${q}" (${lang}) returned no hit`);
      const resolvedCity = servedCity(top);
      if (resolvedCity !== group.expectedCity) wrongTown++;
      assert.equal(resolvedCity, group.expectedCity, `${group.label}: "${q}" selected wrong town ${resolvedCity}`);
      const km = crowKm(top, group.entrance);
      assert.ok(km <= group.maxKm, `${group.label}: "${q}" pin is ${(km * 1000).toFixed(0)} m from entrance`);
      if (group.exactKey) assert.equal(top.placeKey, group.exactKey, `${group.label}: "${q}" exact placeKey`);
      if (!canonical) canonical = top;
      else {
        assert.equal(top.placeKey, canonical.placeKey, `${group.label}: "${q}" resolves to the same pin identity as "${group.queries[0][0]}"`);
        assert.deepEqual([top.latitude, top.longitude], [canonical.latitude, canonical.longitude],
          `${group.label}: "${q}" resolves to the exact same pin coordinates`);
      }
      recalled++;
    }
  }
  assert.equal(recalled, totalQueries, '100% recall across approved town entrance variants');
  assert.equal(wrongTown, 0, 'zero wrong-town selections across approved town entrance variants');

  // Ambiguous names (Al-Manara Ramallah vs Hebron; Al-Ahli Hebron via local Latin alias Al-Khalil; Damascus Gate via Al-Quds; Jericho Hospital via Ariha).
  const manaraRam = suggestPlaces('دوار المنارة', 'ar', ramallah, 5)[0];
  const manaraHeb = suggestPlaces('دوار المنارة', 'ar', hebron, 5)[0];
  assert.equal(servedCity(manaraRam), 'ramallah', 'near Ramallah disambiguates Manara to Ramallah');
  assert.equal(servedCity(manaraHeb), 'hebron', 'near Hebron disambiguates Manara to Hebron');
  assert.notEqual(manaraRam.placeKey, manaraHeb.placeKey, 'Ramallah and Hebron Manara stay distinct pins');
  for (const [q, lang, near, expectedCity] of [
    ['دوار المنارة الخليل', 'ar', ramallah, 'hebron'],
    ['Manara Roundabout Al-Khalil', 'en', ramallah, 'hebron'],
    ['Al-Ahli Hospital Al-Khalil', 'en', ramallah, 'hebron'],
    ['Damascus Gate Al-Quds', 'en', ramallah, 'jerusalem'],
    ['Hospital Ariha', 'en', ramallah, 'jericho'],
  ]) {
    const top = suggestPlaces(q, lang, near, 5)[0];
    assert.ok(top && servedCity(top) === expectedCity,
      `local town qualifier "${q}" overrides near and selects ${expectedCity} (got ${JSON.stringify(top)})`);
  }

  // Out-of-area points return empty labels/nearby lists and never trigger DB overlay lookups on /api/places/reverse.
  const outsidePoints = [
    { name: 'Tel Aviv', latitude: 32.0853, longitude: 34.7818 },
    { name: 'Gaza', latitude: 31.5017, longitude: 34.4668 },
    { name: 'Amman', latitude: 31.9539, longitude: 35.9106 },
  ];
  let overlayReads = 0;
  const routes = new Map();
  registerPlaceIndexRoutes((method, path, handler) => routes.set(`${method} ${path}`, handler), {
    fail: (status, code) => { throw Object.assign(new Error(code), { status, code }); },
    limit: async () => {},
    limitKey: id => `u${id}`,
    all: async () => { overlayReads++; return []; },
  });
  for (const pt of outsidePoints) {
    assert.equal(servedCity(pt), null, `${pt.name} is outside served area`);
    assert.deepEqual(pinLabel(pt, 'ar'), { name: '', detail: '' }, `${pt.name} has empty Arabic pinLabel`);
    assert.deepEqual(pinLabel(pt, 'en'), { name: '', detail: '' }, `${pt.name} has empty English pinLabel`);
    assert.deepEqual(nearbyPlaces(pt, 'ar'), [], `${pt.name} has empty nearbyPlaces`);
    const rev = await routes.get('GET /api/places/reverse')({ user: { id: 1 }, query: new URLSearchParams({ at: `${pt.latitude},${pt.longitude}`, lang: 'ar' }) });
    assert.equal(rev.name, '', `${pt.name} /reverse returns empty name`);
    assert.equal(rev.detail, '', `${pt.name} /reverse returns empty detail`);
  }
  assert.equal(overlayReads, 0, 'out-of-area /reverse never queries the approved-place overlay table');

  // Withdrawn area disappears from pinLabel/suggest detail line (areaLine) and Arabic mode never leaks a Latin-only area.
  const ramPin = pinLabel(ramallah, 'ar');
  assert.ok(!/[A-Za-z]/.test(ramPin.detail), `Arabic pinLabel detail stays Arabic: "${ramPin.detail}"`);
  const areaHit = suggestPlaces('الطيرة', 'ar', ramallah, 5).find(h => h.kind === 'area' && servedCity(h) === 'ramallah');
  if (areaHit) {
    const withdrawnDetail = pinLabel({ latitude: areaHit.latitude, longitude: areaHit.longitude }, 'ar', [
      { id: 1, targetKey: areaHit.placeKey, foldedName: foldPlace(areaHit.name), latitude: areaHit.latitude, longitude: areaHit.longitude, scope: 'record', status: 'active', reason: 'test', createdBy: null, restoredBy: null, createdAt: 1, restoredAt: null, updatedAt: 1 },
    ]);
    assert.ok(!withdrawnDetail.detail.includes(areaHit.name) && withdrawnDetail.name !== areaHit.name,
      'withdrawn area does not leak into pinLabel name or detail');
  }
}

// 7. Street reverse-geocode sampling step (<= 0.0005 deg ~55 m) interpolates long straight OSM segments without mid-road gaps.
{
  assert.ok(STREET_SAMPLE_STEP <= 0.0005, `STREET_SAMPLE_STEP must be <= 0.0005 (got ${STREET_SAMPLE_STEP})`);
  const longRoad = [[32.31000, 35.02500], [32.31360, 35.02500]]; // ~400 m straight segment with only 2 OSM nodes
  const samples = sampleStreetLine(longRoad);
  assert.ok(samples.length >= 16, `expected >= 8 interpolated points along 400 m road (got ${samples.length / 2})`);
  for (let i = 2; i < samples.length; i += 2) {
    const km = crowKm(
      { latitude: samples[i - 2], longitude: samples[i - 1] },
      { latitude: samples[i], longitude: samples[i + 1] },
    );
    assert.ok(km <= 0.065, `adjacent street samples must stay <= 65 m apart (got ${(km * 1000).toFixed(1)} m)`);
  }
  assert.deepEqual(sampleStreetLine([]), [], 'negative control: empty road yields zero samples');
  assert.deepEqual(sampleStreetLine([[32.31, 35.02]]), [32.31, 35.02], 'single-node road keeps its point');
}

console.log(`West Bank locality crosswalk & recall passed: ${m.matchedExact} exact, ${(m.localityRecallAt5 * 100).toFixed(1)}% locality@5, ${(m.anyHitRecallAt5 * 100).toFixed(1)}% any@5, p50=${m.p50Ms}ms, p95=${m.p95Ms}ms`);
