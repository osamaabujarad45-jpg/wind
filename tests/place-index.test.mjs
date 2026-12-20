// The place index: instant, per-keystroke, limited to the service area. Runs against the real data file, so a rebuild that loses a
// town shows up here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { foldPlace, nearbyPlaces, pinLabel, registerPlaceIndexRoutes, streetName, suggestPlaces } from '../server/domain/place-index.ts';
import { publicWebsite } from '../server/domain/public-url.ts';
import { buildArchivePayload, classify as buildClassify, dedupePlaces, detail as buildDetail, names as buildNames, resolveBuiltDate } from '../scripts/build-places-index.mjs';
import { auditPlaces, parseCsv } from '../scripts/places-audit.mjs';
import { city, isServiceStop, servedCity, WEST_BANK_BORDER_POCKETS, withinCityRange } from '../src/model.ts';

const tulkarm = { latitude: 32.3116, longitude: 35.0279 }, ramallah = { latitude: 31.9038, longitude: 35.2034 };
assert.equal(foldPlace('أَريحا'), 'اريحا', 'hamza and vowel signs fold');
assert.equal(foldPlace('مدرسة ٣'), 'مدرسه 3', 'ta marbuta and Arabic-Indic digits fold');

const names = (q, near, lang = 'ar') => suggestPlaces(q, lang, near).map(h => h.name);
assert.ok(names('طولكرم', null)[0].includes('طولكرم'), 'the town name finds the town');
assert.ok(names('tulk', tulkarm, 'en').some(n => /tulk/i.test(n)), 'an English prefix matches while typing');
assert.ok(names('خضوري', tulkarm).some(n => n.includes('خضوري')), 'Kadoorie university in Tulkarm');
assert.ok(names('ارتاح', tulkarm).length, 'a Tulkarm suburb, typed without hamza');
assert.ok(names('المستشفى', tulkarm).length >= 3 || names('مستشفى', tulkarm).length >= 3, 'hospitals, with or without ال');
const nearby = nearbyPlaces(tulkarm, 'ar');
assert.ok(nearby.length > 0 && nearby.length <= 6, 'nearby discovery returns a compact local list');
assert.ok(nearby.every(hit => servedCity(hit) === 'tulkarm'), 'nearby discovery stays inside the served West Bank city');
assert.ok(new Set(nearby.map(hit => hit.category).filter(Boolean)).size >= 2, 'nearby discovery avoids one-category walls');

// An approved place just inside a town's 20 km bound must not make the overlay answer just outside it.
const placeRoutes = new Map();
const edge = { latitude: tulkarm.latitude + 0.176, longitude: tulkarm.longitude };
const outside = { latitude: tulkarm.latitude + 0.185, longitude: tulkarm.longitude };
assert.equal(servedCity(edge), 'tulkarm');
assert.equal(servedCity(outside), null);
const approvedOutside = { id: 99, name_ar: 'مخبز الحافة', name_en: 'Edge Bakery', city: 'tulkarm', note: '', lat: edge.latitude, lng: edge.longitude,
  phone: '', website: '', hours: '' };
let overlayReads = 0;
registerPlaceIndexRoutes((method, path, handler) => placeRoutes.set(`${method} ${path}`, handler), {
  fail: (status, code) => { throw Object.assign(new Error(code), { status, code }); }, limit: async () => {}, limitKey: id => `user${id}`,
  all: async () => { overlayReads++; return [approvedOutside]; } });
const outsideAnswer = await placeRoutes.get('GET /api/places/nearby')({ user: { id: 7 }, query: new URLSearchParams({ near: `${outside.latitude},${outside.longitude}` }) });
assert.deepEqual(outsideAnswer, { hits: [] });
assert.equal(overlayReads, 0, 'an unserved point never triggers an all-city approved-place query');

// Each place endpoint has its own allowance: nearby discovery cannot lower the search/reverse budgets through their shared key.
const allowances = [];
registerPlaceIndexRoutes((method, path, handler) => placeRoutes.set(`${method} ${path}`, handler), {
  fail: (status, code) => { throw Object.assign(new Error(code), { status, code }); },
  limit: async (key, maximum) => { allowances.push({ key, maximum }); }, limitKey: id => `user${id}` });
await placeRoutes.get('GET /api/places/nearby')({ user: { id: 7 }, query: new URLSearchParams({ near: `${tulkarm.latitude},${tulkarm.longitude}` }) });
await placeRoutes.get('GET /api/places/suggest')({ user: { id: 7 }, query: new URLSearchParams({ q: 'طولكرم' }) });
await placeRoutes.get('GET /api/places/reverse')({ user: { id: 7 }, query: new URLSearchParams({ at: `${tulkarm.latitude},${tulkarm.longitude}` }) });
assert.deepEqual(allowances.map(item => item.key), ['user7:nearby', 'user7:suggest', 'user7:reverse']);

// An approved place keeps a visible slot even when the canonical list already has six rows.
const approvedNearby = { id: 100, name_ar: 'مخبز الحي الجديد', name_en: 'New Neighbourhood Bakery', city: 'tulkarm', note: '',
  lat: tulkarm.latitude + 0.001, lng: tulkarm.longitude + 0.001, phone: '', website: '', hours: '' };
registerPlaceIndexRoutes((method, path, handler) => placeRoutes.set(`${method} ${path}`, handler), {
  fail: (status, code) => { throw Object.assign(new Error(code), { status, code }); }, limit: async () => {}, limitKey: id => `user${id}`,
  all: async () => [approvedNearby] });
assert.equal(nearbyPlaces(tulkarm, 'ar').length, 6, 'this fixture has a full canonical list');
const fullNearby = await placeRoutes.get('GET /api/places/nearby')({ user: { id: 7 }, query: new URLSearchParams({ near: `${tulkarm.latitude},${tulkarm.longitude}`, lang: 'en' }) });
assert.equal(fullNearby.hits.length, 6);
assert.ok(fullNearby.hits.some(hit => hit.name === 'New Neighbourhood Bakery'), 'the approved place is not sliced out');

for (const q of ['نابلس', 'جنين', 'الخليل', 'قلقيلية', 'طوباس', 'بيت لحم', 'رام الله'])
  assert.ok(names(q, null).some(n => n.includes(q)), `${q} is searchable`);
for (const id of ['gaza', 'khan_younis', 'deir_albalah', 'rafah']) {
  const town = city(id);
  for (const lang of ['ar', 'en']) {
    const hits = suggestPlaces(town[lang], lang, town);
    assert.ok(hits.every(hit => servedCity(hit)), `${town[lang]} only returns hits in the service area`);
    assert.ok(!hits.some(hit => hit.kind === 'town' && hit.name === town[lang]), `${town[lang]} is excluded as a town`);
  }
  assert.deepEqual(pinLabel(town, 'ar'), { name: '', detail: '' });
}
assert.ok(suggestPlaces('غزة', 'ar', ramallah).some(hit => hit.kind === 'street' && hit.name === 'غزة' && servedCity(hit) === 'ramallah'),
  'an in-area street named Gaza still appears in Ramallah');

// OSM spells the city "Albireh", one word; a village near Hebron is "al Bireh". Every common English spelling must find the
// city first, from anywhere outside the Hebron hills (13 Nov handoff, Batch 5.2).
for (const q of ['bireh', 'al bireh', 'albireh', 'Al-Bireh', 'el bireh']) {
  for (const near of [null, ramallah, tulkarm]) {
    const hit = suggestPlaces(q, 'en', near)[0];
    assert.ok(hit && hit.kind === 'town' && Math.abs(hit.latitude - 31.90) < 0.05 && Math.abs(hit.longitude - 35.21) < 0.05,
      `"${q}" from ${near ? `${near.latitude},${near.longitude}` : 'nowhere'} finds Al-Bireh city first: ${JSON.stringify(hit)}`);
  }
}
// While typing, the city stays on top (review of PR #32): partial words with an article, and short English prefixes.
const isBireh = hit => hit?.kind === 'town' && Math.abs(hit.latitude - 31.90) < 0.05 && Math.abs(hit.longitude - 35.21) < 0.05;
for (const [q, lang] of [['alb', 'en'], ['albi', 'en'], ['البي', 'ar'], ['البيرة', 'ar']])
  for (const near of [null, tulkarm, ramallah]) assert.ok(isBireh(suggestPlaces(q, lang, near)[0]), `"${q}" keeps Al-Bireh first: ${JSON.stringify(suggestPlaces(q, lang, near)[0])}`);
assert.equal(suggestPlaces('ram', 'en', ramallah)[0]?.name, 'Ramallah', '"ram" near Ramallah is the town, not Al Ram street');
assert.ok(!/^Alpha/.test(suggestPlaces('pha', 'en', null)[0]?.name ?? ''), 'a short word does not become a fake word ("alpha" → "pha")');
const arabicBireh = suggestPlaces('البيرة', 'ar', null)[0];
assert.ok(arabicBireh.kind === 'town' && Math.abs(arabicBireh.latitude - 31.90) < 0.05, 'Arabic still finds the city first');
assert.ok(names('خليل', null)[0]?.includes('الخليل'), 'a whole town name typed without ال is still a whole-name match');

const first = (q, near) => suggestPlaces(q, 'ar', near)[0];
const fromTulkarm = first('مسجد', tulkarm), fromRamallah = first('مسجد', ramallah);
assert.notDeepEqual([fromTulkarm.latitude, fromTulkarm.longitude], [fromRamallah.latitude, fromRamallah.longitude], 'closest first');
assert.ok(Math.abs(fromTulkarm.latitude - tulkarm.latitude) < 0.2, 'a mosque near Tulkarm for a Tulkarm user');
assert.equal(suggestPlaces('طولكرم', 'ar', tulkarm).every(h => h.detail !== h.name), true, 'the detail line never repeats the name');
const streetHits = suggestPlaces('شارع', 'ar', tulkarm);
assert.ok(streetHits.some(hit => hit.kind === 'street'), 'searching شارع returns streets');
for (const hit of streetHits) assert.ok(hit.kind === 'street' || hit.kind === 'transit', `شارع hit is a street or named transit stop: ${hit.kind} (${hit.name})`);
assert.doesNotMatch(JSON.stringify(suggestPlaces('حي', 'ar', ramallah)), /[֐-׿]/, 'no Hebrew-only places');
assert.deepEqual(suggestPlaces('   ', 'ar', null), [], 'nothing typed, nothing found');
assert.deepEqual(suggestPlaces('qqqqzzzz', 'en', tulkarm), []);

const pin = pinLabel(tulkarm, 'ar');
assert.ok(pin.name, 'a pin in central Tulkarm has a name');
assert.ok(`${pin.name} ${pin.detail}`.includes('طولكرم'), `the label ends in the served town: ${pin.name} / ${pin.detail}`);
const english = pinLabel(tulkarm, 'en');
assert.ok(`${english.name} ${english.detail}`.includes('Tulkarm') || /[؀-ۿ]/.test(english.name), 'English label');
assert.deepEqual(pinLabel({ latitude: 29.5, longitude: 34.9 }, 'ar'), { name: '', detail: '' }, 'outside the service area there is nothing to say');
const bethlehemBoundary = { latitude: 31.720991298408865, longitude: 35.282465513972 };
assert.equal(servedCity(bethlehemBoundary), 'bethlehem');
assert.notEqual(pinLabel(bethlehemBoundary, 'en').name, 'Monastery of Saint Theodosius',
  'a Bethlehem pin never inherits a Jerusalem POI, its contacts or its hours');
const ramallahBoundary = { latitude: 31.920, longitude: 35.200 };
assert.equal(servedCity(ramallahBoundary), 'ramallah');
assert.doesNotMatch(pinLabel(ramallahBoundary, 'en').detail, /Al Masayef/, 'a Ramallah pin never inherits Bireh’s area');
assert.ok(nearbyPlaces(ramallahBoundary, 'en').every(hit => !hit.detail.includes('Al Masayef')), 'nearby details stay in Ramallah');
assert.equal(streetName('No Such Street 123', 'ar'), 'No Such Street 123', 'an unknown street keeps the router\'s name');

const payload = JSON.parse(gunzipSync(readFileSync(new URL('../server/data/places-ps.json.gz', import.meta.url))).toString('utf8'));
assert.ok(payload.places.every(row => row.length === 12 || row.length === 11 || row.length === 10 || row.length === 6), 'old and enriched tuples have supported lengths');
assert.equal(payload.manifest?.schemaVersion, 2, 'shipped archive carries v2 provenance manifest');
assert.equal(payload.manifest?.licence, 'ODbL-1.0');
for (const row of payload.places) for (const value of row.slice(6)) assert.doesNotMatch(value ?? '', /[<>\"]/,
  'place details cannot carry markup delimiters');
const detailRow = payload.places.find(row => row[6]);
assert.ok(detailRow, 'the rebuilt index has at least one phone');
const detailQuery = detailRow[1] || detailRow[0];
const detailHit = suggestPlaces(detailQuery, detailRow[1] ? 'en' : 'ar', { latitude: detailRow[2], longitude: detailRow[3] })
  .find(hit => Math.abs(hit.latitude - detailRow[2]) < 0.01 && Math.abs(hit.longitude - detailRow[3]) < 0.01);
assert.ok(detailHit?.phone && /^[+0-9()\s./-]+$/.test(detailHit.phone.replace(/ · /g, '')), 'phone details are normalised');
// Rows outside the pilot geography (Gaza is in the extract) never surface, so each check takes the first served row.
const hitFor = row => suggestPlaces(row[1] || row[0], row[1] ? 'en' : 'ar', { latitude: row[2], longitude: row[3] })
  .find(hit => Math.abs(hit.latitude - row[2]) < 0.01 && Math.abs(hit.longitude - row[3]) < 0.01);
const servedRow = test => payload.places.find(row => test(row) && hitFor(row));
const categoryRow = servedRow(row => row[9]);
assert.ok(categoryRow, 'a served place carries a category');
assert.equal(hitFor(categoryRow).category, categoryRow[9], 'category survives the index');
const hoursRow = servedRow(row => row[8]);
assert.ok(hoursRow, 'a served place carries opening hours');
assert.equal(hitFor(hoursRow).hours, hoursRow[8], 'opening hours stay raw');
const twoPhone = servedRow(row => row[6]?.includes(' · '));
if (twoPhone) assert.ok(hitFor(twoPhone).phone?.includes(' · '), 'multiple phone numbers stay visible');
const websiteRow = payload.places.find(row => row[7] && !/^https?:\/\//i.test(row[7]));
if (websiteRow) assert.fail('scheme-less websites must be normalised in the built payload');
assert.ok(payload.places.some(row => row[7]?.startsWith('https://')), 'the rebuilt index has a normalised website');
// OSM websites meet the rule a customer's suggestion meets (public-url.ts): the rebuilt archive emits zero invalid websites,
// and every offered website is returned in its parsed public form.
assert.equal(payload.places.filter(row => row[7] && !publicWebsite(row[7])).length, 0, 'the rebuilt index carries zero invalid websites');
const goodWebsite = servedRow(row => row[7] && row[7].length !== 90 && publicWebsite(row[7]));
assert.equal(hitFor(goodWebsite).website, publicWebsite(goodWebsite[7]), 'an OSM website is offered in its parsed form');
const ninetyWebsite = servedRow(row => row[7]?.length === 90 && publicWebsite(row[7]));
if (ninetyWebsite) assert.equal(hitFor(ninetyWebsite).website, publicWebsite(ninetyWebsite[7]), 'a valid website is not discarded just for being 90 characters');
for (const value of ['http://info@eyecenter.ps', 'http://212.14.238.196:81/LoginPage.aspx', 'http://facebook/AbuAbdallah/.com', 'https://bank.ps\\@evil.example', 'javascript:alert(1)'])
  assert.equal(publicWebsite(value), '', `${value} is refused`);
assert.equal(publicWebsite('Shorouk.PS/books'), 'https://shorouk.ps/books');
assert.equal(publicWebsite('example.com:8080/x'), 'https://example.com:8080/x', 'a port on a named host is fine');
assert.equal(publicWebsite('https://xn--mgbh0fb.xn--ygbi2ammx/'), 'https://xn--mgbh0fb.xn--ygbi2ammx/', 'an Arabic domain (punycode .فلسطين) is fine');
const named = suggestPlaces('شارع السكة', 'ar', tulkarm)[0]?.name;
assert.ok(named, 'a Tulkarm street is in the index');
assert.equal(streetName(named, 'ar'), named);

// ---- Wave 1A: Complete West Bank coverage, bilingual/transliteration/city-qualified search & speed ----

// All 12 West Bank governorates (AR + EN), including East Jerusalem and Bethlehem.
for (const [ar, en] of [
  ['القدس', 'East Jerusalem'], ['رام الله', 'Ramallah'], ['البيرة', 'Al-Bireh'], ['نابلس', 'Nablus'],
  ['الخليل', 'Hebron'], ['بيت لحم', 'Bethlehem'], ['جنين', 'Jenin'], ['طولكرم', 'Tulkarm'],
  ['قلقيلية', 'Qalqilya'], ['أريحا', 'Jericho'], ['سلفيت', 'Salfit'], ['طوباس', 'Tubas'],
]) {
  const arHit = suggestPlaces(ar, 'ar', null)[0];
  assert.ok(arHit && arHit.kind === 'town', `AR governorate "${ar}" resolves as town: ${JSON.stringify(arHit)}`);
  const enHit = suggestPlaces(en, 'en', null)[0];
  assert.ok(enHit && enHit.kind === 'town', `EN governorate "${en}" resolves as town: ${JSON.stringify(enHit)}`);
}
assert.equal(suggestPlaces('Jerusalem', 'en', null)[0]?.kind, 'town', 'Jerusalem alias resolves East Jerusalem');

// East Jerusalem neighbourhoods and landmarks.
for (const [q, lang, allowedCities] of [
  ['الرام', 'ar', ['jerusalem', 'ramallah', 'bireh']], ['كفر عقب', 'ar', ['jerusalem', 'ramallah', 'bireh']],
  ['شعفاط', 'ar', ['jerusalem']], ['بيت حنينا', 'ar', ['jerusalem']], ['سلوان', 'ar', ['jerusalem']],
  ['الطور', 'ar', ['jerusalem']], ['الشيخ جراح', 'ar', ['jerusalem']], ['وادي الجوز', 'ar', ['jerusalem']],
  ['صور باهر', 'ar', ['jerusalem', 'bethlehem']], ['العيسوية', 'ar', ['jerusalem']],
  ['باب العامود', 'ar', ['jerusalem']], ['Damascus Gate', 'en', ['jerusalem']],
  ['مستشفى المطلع', 'ar', ['jerusalem']], ['Augusta Victoria Hospital', 'en', ['jerusalem']],
  ['مستشفى المقاصد', 'ar', ['jerusalem']], ['Al-Makassed Hospital', 'en', ['jerusalem']],
]) {
  const hits = suggestPlaces(q, lang, null);
  assert.ok(hits.length > 0 && allowedCities.includes(servedCity(hits[0])), `East Jerusalem anchor "${q}" (${lang}) found: ${JSON.stringify(hits[0])}`);
}

// Major hospitals across all West Bank governorates (AR + EN + aliases).
for (const [q, lang, expectedCity] of [
  ['مستشفى ثابت ثابت', 'ar', 'tulkarm'], ['Thabet Thabet', 'en', 'tulkarm'],
  ['An-Najah Hospital', 'en', 'nablus'], ['مستشفى النجاح الوطني الجامعي', 'ar', 'nablus'],
  ['مجمع فلسطين الطبي', 'ar', 'ramallah'], ['Palestine Medical Complex', 'en', 'ramallah'],
  ['Istishari Arab Hospital', 'en', 'ramallah'],
  ['مستشفى عالية', 'ar', 'hebron'], ['Queen Alia Hospital', 'en', 'hebron'],
  ['المستشفى الأهلي', 'ar', 'hebron'], ['Al-Ahli Hospital', 'en', 'hebron'],
  ['Al-Mezan Hospital', 'en', 'hebron'],
  ['مستشفى الحسين', 'ar', 'bethlehem'], ['Beit Jala Hospital', 'en', 'bethlehem'],
  ['Khalil Suleiman', 'en', 'jenin'],
  ['Darwish Nazzal', 'en', 'qalqilya'],
  ['مستشفى أريحا الحكومي', 'ar', 'jericho'],
  ['مستشفى الشهيد ياسر عرفات', 'ar', 'salfit'],
  ['مستشفى طوباس التركي', 'ar', 'tubas'],
]) {
  const hits = suggestPlaces(q, lang, null);
  assert.ok(hits.some(h => h.kind === 'health' && servedCity(h) === expectedCity),
    `Hospital "${q}" (${lang}) found in ${expectedCity}: ${JSON.stringify(hits.slice(0, 2))}`);
}

// Major universities and abbreviations.
for (const [q, lang, expectedCity] of [
  ['PTUK', 'en', 'tulkarm'], ['خضوري', 'ar', 'tulkarm'],
  ['AAUP', 'en', 'jenin'], ['الجامعة العربية الأمريكية', 'ar', 'jenin'],
  ['BZU', 'en', 'ramallah'], ['جامعة بيرزيت', 'ar', 'ramallah'],
  ['NNU', 'en', 'nablus'], ['جامعة النجاح', 'ar', 'nablus'],
  ['PPU', 'en', 'hebron'], ['جامعة بوليتكنك فلسطين', 'ar', 'hebron'],
  ['Hebron University', 'en', 'hebron'],
  ['Bethlehem University', 'en', 'bethlehem'],
  ['Al-Quds University', 'en', 'jerusalem'],
]) {
  const hits = suggestPlaces(q, lang, null);
  assert.ok(hits[0]?.kind === 'education' && servedCity(hits[0]) === expectedCity,
    `University "${q}" (${lang}) resolves top hit in ${expectedCity}: ${JSON.stringify(hits[0])}`);
}

// Major roundabouts, Arabic roundabout synonyms (دوار/ميدان/ساحة), transit hubs and Al-Karama crossing.
for (const [q, near, expectedCity] of [
  ['دوار جمال عبد الناصر', tulkarm, 'tulkarm'],
  ['دوار شويكة', tulkarm, 'tulkarm'],
  ['دوار الشهداء', city('nablus'), 'nablus'],
  ['دوار المنارة', ramallah, 'ramallah'],
  ['ساحة المنارة', ramallah, 'ramallah'],
  ['دوار الساعة', ramallah, 'ramallah'],
  ['دوار ابن رشد', city('hebron'), 'hebron'],
  ['ميدان ابن رشد', city('hebron'), 'hebron'],
  ['دوار السينما', city('jenin'), 'jenin'],
]) {
  const hits = suggestPlaces(q, 'ar', near);
  assert.ok(hits.length > 0 && servedCity(hits[0]) === expectedCity,
    `Roundabout "${q}" resolves in ${expectedCity}: ${JSON.stringify(hits[0])}`);
}
for (const [q, lang] of [['معبر الكرامة', 'ar'], ['جسر الملك حسين', 'ar'], ['Allenby Bridge', 'en'], ['King Hussein Bridge', 'en']]) {
  const hits = suggestPlaces(q, lang, null);
  assert.ok(hits[0]?.kind === 'transit' && servedCity(hits[0]) === 'jericho', `Crossing "${q}" resolves in Jericho: ${JSON.stringify(hits[0])}`);
}
for (const [q, expectedCity] of [['كراج رام الله', 'ramallah'], ['كراج نابلس', 'nablus'], ['كراج الخليل', 'hebron'], ['كراج جنين المركزي', 'jenin']]) {
  const hits = suggestPlaces(q, 'ar', null);
  assert.ok(hits.some(h => h.kind === 'transit' && servedCity(h) === expectedCity), `Transit hub "${q}" in ${expectedCity}`);
}

// Border villages (Jordan Valley, West Ramallah/Salfit, South Hebron Hills) are served without admitting non-WB points.
for (const [q, lang, expectedCity] of [
  ['Al-Jiftlik', 'en', 'tubas'], ['الجفتلك', 'ar', 'tubas'],
  ["Marj Na'ja", 'en', 'tubas'], ['Az-Zubaidat', 'en', 'tubas'], ['Marj Al-Ghazal', 'en', 'tubas'],
  ['Jisr Damia', 'en', 'jericho'],
  ['Budrus', 'en', 'ramallah'], ['بدرس', 'ar', 'ramallah'],
  ['Qibya', 'en', 'salfit'], ['قبيا', 'ar', 'salfit'],
  ['Al-Burj', 'en', 'hebron'], ['Somara', 'en', 'hebron'], ['عناب الكبير', 'ar', 'hebron'],
  ['Dkaika', 'en', 'hebron'], ['Ramadin', 'en', 'hebron'],
]) {
  const hits = suggestPlaces(q, lang, null);
  assert.ok(hits.length > 0 && servedCity(hits[0]) === expectedCity && isServiceStop(expectedCity, hits[0]) && withinCityRange(expectedCity, hits[0]),
    `Border village "${q}" (${lang}) is served and bookable under ${expectedCity}: ${JSON.stringify(hits[0])}`);
}
// Non-West-Bank / Israeli interior & Jordan points (including east of the Jordan River and south of Green Line) stay unserved.
for (const [name, pt] of [
  ['Tel Aviv', { latitude: 32.0853, longitude: 34.7818 }],
  ['Beer Sheva', { latitude: 31.252, longitude: 34.7915 }],
  ['Ein Gedi', { latitude: 31.4528, longitude: 35.3853 }],
  ['Arad', { latitude: 31.2588, longitude: 35.2128 }],
  ['Haifa', { latitude: 32.794, longitude: 34.9896 }],
  ['Amman', { latitude: 31.9539, longitude: 35.9106 }],
  ['Jordan east of Damia', { latitude: 32.10, longitude: 35.55 }],
  ['Jordan valley east bank', { latitude: 32.16579, longitude: 35.56636 }],
  ['South of Green Line Hebron', { latitude: 31.365, longitude: 35.245 }],
]) {
  assert.equal(servedCity(pt), null, `${name} stays outside served West Bank bounds`);
}
// Curated anchors never merge onto unrelated neighboring gardens/hostels/cinemas/gates.
for (const [q, lang, expectedKind, expectedPattern] of [
  ['المسجد الأقصى', 'ar', 'worship', /المسجد الأقصى/],
  ['الحرم الإبراهيمي', 'ar', 'worship', /الحرم الإبراهيمي/],
  ['مجمع أريحا المركزي', 'ar', 'transit', /مجمع أريحا/],
  ['دوار أريحا', 'ar', 'junction', /دوار أريحا/],
  ['دوار السينما', 'ar', 'junction', /دوار السينما/],
  ['مخيم الأمعري', 'ar', 'area', /الأمعري/],
]) {
  const hit = suggestPlaces(q, lang, null)[0];
  assert.ok(hit && hit.kind === expectedKind && expectedPattern.test(hit.name),
    `Curated anchor "${q}" keeps its true name & kind (${expectedKind}): ${JSON.stringify(hit)}`);
}
// Prefix index recall on city + 1-char primary queries and multi-word compound queries.
assert.ok(suggestPlaces('Nablus h', 'en', null).some(h => h.kind === 'health' && servedCity(h) === 'nablus'),
  '"Nablus h" still recalls Nablus hospitals via city-qualified scan');
assert.ok(suggestPlaces('bir zeit museum', 'en', null).length > 0,
  '"bir zeit museum" matches compound "Birzeit Museum"');

// City-qualified queries return accurate top hits in the requested city.
assert.equal(servedCity(suggestPlaces('مستشفى رام الله', 'ar', null)[0]), 'ramallah', '"مستشفى رام الله" returns a Ramallah hospital first');
assert.equal(suggestPlaces('مستشفى رام الله', 'ar', null)[0]?.kind, 'health');
const nablusHosp = suggestPlaces('Nablus hospital', 'en', null);
assert.ok(nablusHosp.length >= 2 && nablusHosp.slice(0, 2).every(h => h.kind === 'health' && servedCity(h) === 'nablus'),
  `"Nablus hospital" returns Nablus hospitals at top: ${JSON.stringify(nablusHosp.slice(0, 3))}`);
const ahliHebron = suggestPlaces('المستشفى الأهلي الخليل', 'ar', null)[0];
assert.ok(ahliHebron?.kind === 'health' && servedCity(ahliHebron) === 'hebron', `"المستشفى الأهلي الخليل" returns Hebron's Al-Ahli Hospital first`);
const saaRamallah = suggestPlaces('دوار الساعة رام الله', 'ar', city('nablus'))[0];
assert.ok(saaRamallah && servedCity(saaRamallah) === 'ramallah', `"دوار الساعة رام الله" returns Ramallah even when near Nablus: ${JSON.stringify(saaRamallah)}`);

// Apostrophe handling, space-insensitive compound matching & Levantine Latin transliteration.
assert.equal(foldPlace("Ya'bad"), 'yabad', 'apostrophe joins transliterated syllables');
assert.ok(suggestPlaces('Yabad', 'en', null)[0]?.kind === 'town', '"Yabad" finds Ya\'bad town');
assert.ok(suggestPlaces('Birzeit', 'en', null)[0]?.kind === 'town', '"Birzeit" matches OSM "Bir Zeit"');
assert.ok(suggestPlaces('Bir Zeit', 'en', null)[0]?.kind === 'town', '"Bir Zeit" matches Birzeit');
for (const [q, expectedCity] of [
  ['Bidya', 'salfit'], ['Dheisha', 'bethlehem'], ['Khadouri', 'tulkarm'],
  ['Shweika', 'tulkarm'], ['Tulkarem', 'tulkarm'], ['Qalqilia', 'qalqilya'], ['Beit Sahour', 'bethlehem'],
]) {
  const hit = suggestPlaces(q, 'en', null)[0];
  assert.ok(hit && servedCity(hit) === expectedCity, `Transliteration "${q}" finds place in ${expectedCity}: ${JSON.stringify(hit)}`);
}

// Proximity-bounded deduplication: nearby duplicates collapse (Al-Bireh near Ramallah, East Jerusalem town+area,
// يعبد town+street, القدس town+street), while distinct same-named villages in other governorates stay searchable.
const birehHits = suggestPlaces('bireh', 'en', ramallah);
assert.equal(birehHits.filter(h => h.kind === 'town' && /bireh/i.test(h.name) && servedCity(h) !== 'hebron').length, 1,
  'Al-Bireh does not duplicate locally');
assert.ok(suggestPlaces('al bireh', 'en', city('hebron')).some(h => servedCity(h) === 'hebron'),
  'Distinct Hebron village al Bireh stays searchable');
const ejHits = suggestPlaces('east jerusalem', 'en', null);
assert.equal(ejHits.filter(h => foldPlace(h.name) === 'east jerusalem').length, 1,
  'East Jerusalem [town] and [area] dedupe cleanly');
const yabadHits = suggestPlaces('يعبد', 'ar', null);
assert.equal(yabadHits.filter(h => foldPlace(h.name) === 'يعبد').length, 1, 'يعبد [town] and [street] do not duplicate');
const qudsHits = suggestPlaces('القدس', 'ar', city('jerusalem'));
assert.equal(qudsHits.filter(h => foldPlace(h.name) === 'القدس' && servedCity(h) === 'jerusalem').length, 1, 'القدس [town] and [street] do not duplicate in Jerusalem');

// Distinct nearby curated landmarks never merge into each other (Hebron Al-Manara Roundabout vs Ibn Rushd Roundabout).
const hebronManaraAr = suggestPlaces('دوار المنارة', 'ar', city('hebron'))[0];
assert.ok(hebronManaraAr && /المنار/.test(hebronManaraAr.name) && !/ابن رشد/.test(hebronManaraAr.name),
  `Hebron دوار المنارة stays distinct from دوار ابن رشد: ${JSON.stringify(hebronManaraAr)}`);
const hebronManaraEn = suggestPlaces('Manara Roundabout Hebron', 'en', city('hebron'))[0];
assert.ok(hebronManaraEn && /manara/i.test(hebronManaraEn.name) && !/ibn rushd/i.test(hebronManaraEn.name),
  `Hebron Al-Manara Roundabout stays distinct from Ibn Rushd Roundabout: ${JSON.stringify(hebronManaraEn)}`);

// Every vertex and sampled edge point of all West Bank border pockets sits strictly inside infra/osrm/west-bank.geojson.
{
  const wbGeo = JSON.parse(readFileSync(new URL('../infra/osrm/west-bank.geojson', import.meta.url), 'utf8'));
  const wbPolys = [];
  const collectPolys = g => {
    if (!g) return;
    if (g.type === 'FeatureCollection') g.features.forEach(f => collectPolys(f.geometry));
    else if (g.type === 'Feature') collectPolys(g.geometry);
    else if (g.type === 'Polygon') wbPolys.push(g.coordinates);
    else if (g.type === 'MultiPolygon') g.coordinates.forEach(p => wbPolys.push(p));
  };
  collectPolys(wbGeo);
  const inRing = ([x, y], ring) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };
  const inWestBank = pt => wbPolys.some(poly => inRing(pt, poly[0]) && !poly.slice(1).some(hole => inRing(pt, hole)));
  for (let p = 0; p < WEST_BANK_BORDER_POCKETS.length; p++) {
    const ring = WEST_BANK_BORDER_POCKETS[p];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      for (let s = 0; s <= 20; s++) {
        const pt = [a[0] + (b[0] - a[0]) * (s / 20), a[1] + (b[1] - a[1]) * (s / 20)];
        assert.ok(inWestBank(pt), `Border pocket ${p} edge ${i} sample ${s} (${pt.join(',')}) must lie inside west-bank.geojson`);
      }
    }
  }
  assert.equal(servedCity({ latitude: 31.454, longitude: 34.903 }), null, 'Point west of Green Line near South Hebron is excluded');
  assert.equal(servedCity({ latitude: 32.188, longitude: 35.56 }), null, 'Point east of Jordan River boundary is excluded');
}

// Zero checkpoint noise & zero 1-char/pure-numeric garbage rows.
for (const [q, lang] of [['حاجز', 'ar'], ['checkpoint', 'en'], ['Shoufa blocker', 'en'], ['معبر ترقوميا', 'ar'], ['معبر ايال', 'ar'], ['123', 'ar'], ['1868', 'en']]) {
  assert.deepEqual(suggestPlaces(q, lang, null), [], `Noise query "${q}" returns zero hits`);
}

// Future PBF rebuild rules in scripts/build-places-index.mjs.
assert.deepEqual(buildNames({ name: 'ירושלים', 'name:ar': 'القدس', 'name:en': 'Jerusalem', alt_name: 'Al-Quds' }),
  { ar: 'القدس', en: 'Jerusalem', aliases: 'Al-Quds' }, 'name:ar/name:en extracted before rejecting Hebrew default name');
assert.equal(buildNames({ name: 'ירושלים' }), null, 'Hebrew-only rows stay excluded');
assert.equal(buildNames({ name: '1234' }), null, 'pure numeric names stay excluded');
assert.equal(buildNames({ name: 'a' }), null, '1-char names stay excluded');
assert.equal(buildNames({ name: 'حاجز شوفة' }), null, 'checkpoint names stay excluded');
assert.ok(buildNames({ name: 'معبر الكرامة', 'name:en': 'King Hussein Bridge' }), 'lawful civilian crossing stays included');
assert.deepEqual(buildClassify({ junction: 'roundabout' }), { rank: 2, kind: 'junction' }, 'roundabouts promoted');
assert.deepEqual(buildClassify({ place: 'square' }), { rank: 2, kind: 'junction' }, 'squares promoted');
assert.deepEqual(buildClassify({ highway: 'bus_stop' }), { rank: 2, kind: 'transit' }, 'bus stops promoted');
assert.deepEqual(buildClassify({ public_transport: 'station' }), { rank: 2, kind: 'transit' }, 'transit stations promoted');
assert.equal(buildClassify({ barrier: 'checkpoint' }), null, 'barrier=checkpoint excluded');
assert.equal(buildClassify({ barrier: 'border_control' }), null, 'barrier=border_control excluded');
assert.equal(buildClassify({ military: 'base' }), null, 'military=* excluded');
assert.equal(buildDetail({ building: 'yes' }, 'category'), '', 'raw "yes" category excluded');

// Map Completeness Foundations: NFKC/Persian/Eastern-Arabic folding, deterministic builder provenance & branch preservation, and audit CLI.
assert.equal(foldPlace('کافيه ۱۴۰۵'), 'كافيه 1405', 'Persian kaf/yeh and Eastern Arabic-Indic digits fold');
assert.equal(foldPlace('\uFB50\u0645\u062F\u0631\u0633\u0629 \uFF11\uFF12'), 'امدرسه 12', 'NFKC compatibility Arabic/fullwidth digits fold');
const dupInput = [
  ['صيدلية النور', 'Al-Noor Pharmacy', 31.90311, 35.20311, 'health', 2, '02 295 1111', '', '', 'pharmacy', '', 'w20'],
  ['صيدلية النور', 'Al-Noor Pharmacy', 31.90314, 35.20312, 'health', 2, '', '', '', 'pharmacy', '', 'n10'], // building+node < 50 m -> collapse
  ['صيدلية النور', 'Al-Noor Pharmacy', 31.90750, 35.20550, 'health', 2, '02 295 2222', '', '', 'pharmacy', '', 'n30'], // distinct branch ~540 m away -> keep
];
const dedupedA = dedupePlaces(dupInput);
const dedupedB = dedupePlaces([...dupInput].reverse());
assert.deepEqual(dedupedA, dedupedB, 'dedupePlaces is deterministic regardless of input order');
assert.equal(dedupedA.length, 2, 'distinct same-name branches 540 m apart stay separate while building+node < 50 m collapses');
const archivePayload = buildArchivePayload({ places: dedupedA, streets: [], points: [], built: '2026-12-07', sourceFile: '/tmp/israel-and-palestine.osm.pbf', sourceSha256: 'abc123' });
assert.equal(archivePayload.manifest.licence, 'ODbL-1.0');
assert.equal(archivePayload.manifest.sourceFile, 'israel-and-palestine.osm.pbf');
assert.equal(archivePayload.manifest.sourceSha256, 'abc123');
assert.equal(archivePayload.manifest.counts.places, 2);
assert.equal(resolveBuiltDate(new URL('../server/data/places-ps.json.gz', import.meta.url), '2026-12-07'), '2026-12-07', 'explicit WIND_PLACES_BUILT override is deterministic');
assert.match(resolveBuiltDate(new URL('../server/data/places-ps.json.gz', import.meta.url), ''), /^\d{4}-\d{2}-\d{2}$/, 'fallback uses input file mtime deterministically');
const csvCheck = parseCsv('a,b\n1,2\nbad_row\n3,4\n');
assert.equal(csvCheck.rows.length, 2);
assert.deepEqual(csvCheck.malformed, [3], 'parseCsv reports 1-based line numbers for malformed rows');

const osmWithContact = suggestPlaces('مستشفى', 'ar', ramallah, 20).find(h => h.phone || h.website || h.hours);
assert.ok(osmWithContact, 'OSM search returns a contact-bearing row');
assert.equal(osmWithContact.source, 'osm');
assert.equal(osmWithContact.contactStatus, 'source_only', 'unverified OSM contacts are explicitly tagged source_only');
assert.ok(osmWithContact.placeKey && osmWithContact.dataBuilt, 'OSM hits carry stable placeKey and dataBuilt provenance');

const audit = auditPlaces();
assert.equal(audit.archive.hasManifest, true, 'shipped archive carries ODbL provenance manifest');
assert.equal(audit.archive.manifest.licence, 'ODbL-1.0');
assert.ok(audit.archive.rawPlaces >= 30000, `rebuilt archive retains full West Bank places (got ${audit.archive.rawPlaces})`);
assert.equal(audit.activeWestBank.withOsmId, audit.activeWestBank.loadedPlaces, 'all active West Bank rows carry real OSM IDs');
assert.equal(audit.checklist.total, 507);
assert.deepEqual(audit.checklist.malformedRows, []);
assert.equal(audit.checklist.nonStlmt + audit.checklist.stlmt, 507);
assert.ok(audit.checklist.stlmt > 0 && audit.checklist.missingLocalityNonStlmt < audit.checklist.missingLocalityAll, 'audit separates STLMT settlements from Palestinian locality gaps');

// Reviewed canonical-identity bilingual aliases: exact top result name, kind='town', and untouched OSM coordinates.
const rawByOsmId = new Map(payload.places.filter(row => row[11]).map(row => [`osm:${row[11]}`, row]));
for (const expected of [
  { query: 'إسكاكة', lang: 'ar', name: 'إسكاكا', kind: 'town', placeKey: 'osm:n333123598' },
  { query: 'Bidya', lang: 'en', name: 'Bidya', kind: 'town', placeKey: 'osm:n2269185342' },
  { query: 'مردا', lang: 'ar', name: 'مردة', kind: 'town', placeKey: 'osm:n257449054' },
  { query: 'بروقين', lang: 'ar', name: 'إبروقين', kind: 'town', placeKey: 'osm:n332789626' },
]) {
  const top = suggestPlaces(expected.query, expected.lang, null, 5)[0];
  const raw = rawByOsmId.get(expected.placeKey);
  assert.ok(raw, `canonical OSM row ${expected.placeKey} exists in places-ps.json.gz`);
  assert.ok(top, `"${expected.query}" returns a top hit`);
  assert.equal(top.name, expected.name, `"${expected.query}" exact top result name`);
  assert.equal(top.kind, expected.kind, `"${expected.query}" exact top result kind`);
  assert.equal(top.placeKey, expected.placeKey, `"${expected.query}" matches canonical place identity`);
  assert.equal(top.latitude, raw[2], `"${expected.query}" preserves canonical OSM latitude`);
  assert.equal(top.longitude, raw[3], `"${expected.query}" preserves canonical OSM longitude`);
}

// The eponym, its keyboard spelling and English search forms find the existing Tulkarm junction, not another pin.
const salamKey = 'osm:w248303797';
const salamRaw = rawByOsmId.get(salamKey);
assert.ok(salamRaw, 'the pinned index contains the canonical Al-Salam junction');
for (const [query, lang] of [
  ['دوار السلام', 'ar'], ['دوار إياد جلاد', 'ar'], ['دوار اياد جلاد', 'ar'],
  ['Iyad Jallad Roundabout', 'en'], ['Peace Roundabout', 'en'],
]) {
  const hits = suggestPlaces(query, lang, tulkarm);
  const top = hits[0];
  assert.equal(top?.placeKey, salamKey, query);
  assert.equal(hits.filter(hit => hit.placeKey === salamKey).length, 1, query);
  assert.deepEqual([top.latitude, top.longitude, top.kind], [salamRaw[2], salamRaw[3], 'junction'], query);
}
const shweikeh = suggestPlaces('دوار شويكة', 'ar', tulkarm)[0];
assert.equal(shweikeh?.kind, 'junction');
assert.notEqual(shweikeh.placeKey, salamKey, 'Shweikeh is a separate junction');

// Two distinct same-name branches inside one 0.01° rounded cell survive live suggestPlaces() dedupe.
const ramallahArabBank = suggestPlaces('Arab Bank', 'en', ramallah, 10)
  .filter(h => h.name === 'Arab Bank' && Math.round(h.latitude * 100) === 3191 && Math.round(h.longitude * 100) === 3521);
assert.ok(ramallahArabBank.length >= 2, `two same-name Arab Bank branches in one 0.01° rounded cell survive (got ${ramallahArabBank.length})`);
assert.ok(new Set(ramallahArabBank.map(h => h.placeKey)).size >= 2, 'surviving same-cell branches have distinct canonical place identities');

// Every new spelling must find its intended locality, not a nearby POI or similarly named town.
// Keep the original display identity, coordinates and kind. The Arabic-name check also catches a
// reused/incorrect element ID when a later extract is introduced.
for (const [id, arabic, ...queries] of [
  ['n332786533', 'زبدة', 'Zabda', 'Zabdah'],
  ['w265587474', 'تعنك', 'Tiinnik', 'تيعنك'],
  ['n431784599', 'الطرم', 'At Tarm', 'At Tarem'],
  ['n332784993', 'برقين', 'Birqin'],
  ['n332785860', 'مسلية', 'Misliya', 'Misliyah'],
  ['n431787354', 'عنزة', 'Anza', 'Anzah'],
  ['n8257548825', 'ظهر العبد', 'Zahr al Abd'],
  ['n332962120', 'ذنابة', 'Dhannaba', 'Dhannabah'],
  ['n334218985', 'ياصيد', 'Yasid', 'Yaseed'],
  ['n432112066', 'نصف جبيل', 'Nisf Jubeil', 'Nisf Jubayl'],
  ['n431940001', 'عصيرة القبلية', 'Asira al Qibliya', 'Asirah al Qibliyah'],
  ['n3514582257', 'النبي الياس', 'An Nabi Ilyas', 'An Nabi Elyas'],
  ['n257449554', 'حارس', 'Haris'],
  ['n432356295', 'كفل حارث', 'Kifl Haris', 'كفل حارس'],
  ['w612000771', 'شبتين', 'Shabtin'],
  ['w331073797', 'دورا القرع', 'Dura al Qar'],
  ['n333120139', 'عبوين', 'Ibwayn', 'Ibwein'],
  ['n8239864763', 'النبي صموئيل', 'An Nabi Samuil', 'An Nabi Samuel'],
  ['n4234615273', 'ام سلمونة', 'Umm Salmuna', 'Umm Salamuna'],
  ['n4240592837', 'المعصرة', 'Al Masara', 'Al Masarah'],
  ['n5832910787', 'بيت الروش التحتا', 'Beit ar Rush at Tahta', 'Bayt ar Rush at Tahta'],
]) {
  const key = 'osm:' + id;
  const raw = rawByOsmId.get(key);
  assert.equal(raw?.[0], arabic, key + ' has the reviewed local identity');
  for (const q of queries) {
    for (const lang of ['ar', 'en']) {
      const top = suggestPlaces(q, lang, null, 5)[0];
      assert.equal(top?.placeKey, key, q + ' resolves to ' + arabic + ' in ' + lang);
      assert.equal(top.kind, 'town', q);
      assert.equal(top.name, lang === 'ar' ? arabic : raw[1] || arabic, q + ' keeps its source display name');
      assert.deepEqual([top.latitude, top.longitude], [raw[2], raw[3]], q + ' never moves the pin');
    }
  }
}

// 14 Dec locality batch: GeoNames roster and ordinary transliterations, with stable public OSM rows and display labels.
for (const [key, ar, en, kind, lat, lng, ...queries] of [
  ['osm:n3535939784', 'عسلة', 'Essla', 'town', 32.1728, 35.03411, '‘Aslah', 'Aslah', 'Isla'],
  ['osm:n5616270718', 'عناب الكبير', 'Anab al-Kabir', 'town', 31.39704, 34.92776, '‘Innāb al Kabīr', 'Innab al Kabir'],
  ['osm:n5832945685', 'دير العسل التحتا', 'دير العسل التحتا', 'town', 31.47319, 34.94511, 'Dayr al ‘Asal at Taḩtā', 'Dayr al Asal at Tahta'],
  ['osm:n8356330264', 'حتا', 'Hitta', 'town', 31.62019, 35.02126, 'Ḩattā', 'Hatta'],
  ['osm:n8356754411', 'الصرة', 'Al-Sura', 'town', 31.47145, 35.00224, 'As Surrah Hebron', 'As Surrah الخليل', 'الصرة الخليل'],
  ['osm:n8261054235', 'ظهر المالح', 'Dhaher Al-Malih', 'area', 32.47322, 35.15984, 'Z̧ahr al Māliḩ', 'Zahr al Malih'],
]) {
  assert.equal(rawByOsmId.get(key)?.[0], ar, 'unchanged OSM Arabic identity');
  for (const query of [ar, ...queries]) for (const lang of ['ar', 'en']) {
    const hit = suggestPlaces(query, lang, null, 5)[0];
    assert.deepEqual([hit?.placeKey, hit?.name, hit?.kind, hit?.latitude, hit?.longitude],
      [key, lang === 'ar' ? ar : en, kind, lat, lng], query + ' keeps the locality’s canonical result for ' + lang);
  }
}

for (const lang of ['ar', 'en']) {
  // Unqualified Surrah is ambiguous. It now includes Al-Sura, Hebron without hiding the existing Nablus results.
  const hits = suggestPlaces('Aş Şūrrah', lang, null, 5);
  assert.equal(hits[0]?.placeKey, 'osm:n432125270', 'the existing Nablus shop still ranks first unqualified');
  const surrah = hits.find(h => h.placeKey === 'osm:n8356754411');
  assert.deepEqual([surrah?.name, surrah?.detail, surrah?.kind, surrah?.latitude, surrah?.longitude],
    [lang === 'ar' ? 'الصرة' : 'Al-Sura', lang === 'ar' ? 'الخليل' : 'Hebron', 'town', 31.47145, 35.00224]);
  assert.equal(suggestPlaces('Sarra Nablus', lang, null, 5)[0]?.placeKey, 'osm:n334217329', 'Nablus namesake stays separate');
  assert.equal(suggestPlaces('ام عسلة', lang, null, 5)[0]?.placeKey, 'osm:n5621325186', 'Umm Asla, Bethlehem, stays separate');
  assert.ok(!suggestPlaces('دير العسل الفوقا', lang, null, 5).some(h => h.placeKey === 'osm:n5832945685'));
  assert.ok(!suggestPlaces('عناب الصغير', lang, null, 5).some(h => h.placeKey === 'osm:n5616270718'));
}

// Batch 2 is a capability of GET /suggest only. The server may see an old page and a
// preview-capable page with the same client build, or no build header at all.
function localitySuggest(withdrawals = [], approved) {
  const routes = new Map();
  registerPlaceIndexRoutes((method, path, handler) => routes.set(method + ' ' + path, handler), {
    fail: (status, code) => { throw Object.assign(new Error(code), { status }); },
    limit: async () => {}, limitKey: id => String(id), withdrawals: async () => withdrawals,
    ...(approved ? { all: async () => approved } : {}),
  });
  return async (q, lang, flags = ['1'], headers = {}, near = null) => {
    const query = new URLSearchParams({ q, lang });
    if (near) query.set('near', near.latitude + ',' + near.longitude);
    for (const value of flags) query.append('localityPreview', value);
    const result = await routes.get('GET /api/places/suggest')({ user: { id: 7 }, query, req: { headers } });
    return result.hits;
  };
}
const localityHits = localitySuggest();
const sameBuild = { 'x-wind-client': '10117' };
const batch2 = [
  ['osm:n432262247', 'خرائب أم اللحم', 'Kharayib Umm Al Lahim', 'town', 31.83822, 35.09553, 'ramallah',
    'محافظة القدس', 'Jerusalem Governorate', ['Kharayib Umm al Lahm'], ['Kharā’ib Umm al Laḩm', 'Kharayib Umm al Lahm Jerusalem', 'خرائب أم اللحم القدس']],
  ['osm:n333120212', 'جلجيليا', 'Gelgillia', 'town', 32.02801, 35.2293, 'salfit',
    'محافظة رام الله والبيرة', 'Ramallah and Al-Bireh Governorate', ['Jiljiliya'], ['Jiljīlīyā', 'Jiljiliya Ramallah', 'جلجيليا رام الله', 'جلجيليا البيرة']],
  ['osm:n4240608097', 'خربة الدير', 'Khirbat a-Dar', 'area', 31.6556, 35.02599, 'hebron',
    'محافظة الخليل', 'Hebron Governorate', ['Khirbat ad Dayr', 'Khirbet ad Deir'], ['Khirbat ad Dayr Hebron', 'خربة الدير الخليل']],
  ['osm:n5455425186', 'خشم الدرج', 'Khashem al Daraj', 'town', 31.41824, 35.23814, 'hebron',
    'محافظة الخليل', 'Hebron Governorate', ['Khashm ad Daraj'], ['Khashm ad Daraj Hebron', 'خشم الدرج الخليل']],
];
for (const [key, ar, en, kind, lat, lng, service, detailAr, detailEn, aliases, qualified] of batch2) {
  assert.deepEqual(rawByOsmId.get(key)?.slice(0, 5), [ar, en, lat, lng, kind], key + ' reviewed archive identity');
  const withdrawn = localitySuggest([{ targetKey: key, scope: 'record' }]);
  for (const lang of ['ar', 'en']) {
    const legacy = suggestPlaces(ar, lang, null, 64)[0];
    assert.deepEqual([legacy?.placeKey, legacy?.name, legacy?.detail], [key, lang === 'ar' ? ar : en, city(service)[lang]]);
    for (const alias of aliases) {
      assert.ok(!suggestPlaces(alias, lang, null, 64).some(h => h.placeKey === key), alias + ' never enters the legacy index');
    }
    for (const q of [ar, en, ...aliases, ...qualified, ar + ' ' + detailAr, aliases[0] + ' ' + detailEn]) {
      const hits = await localityHits(q, lang);
      assert.deepEqual(hits[0], { ...legacy, detail: lang === 'ar' ? detailAr : detailEn }, q + ' keeps the original pin and metadata in ' + lang);
      assert.equal(servedCity(hits[0]), service, q + ' does not move the service boundary');
      assert.equal(hits.filter(h => h.placeKey === key).length, 1, q + ' has only one canonical result');
      assert.ok(hits.length <= 8);
    }
    assert.ok(!(await withdrawn(aliases[0], lang)).some(h => h.placeKey === key), key + ' stays withdrawn');
    assert.ok(!(await withdrawn(ar, lang)).some(h => h.placeKey === key), key + ' cannot return through the legacy row');
    // Check complete ordered responses after preview calls, not just the first alias hit.
    for (const q of [ar, ...aliases, ...qualified, ar + ' ' + city(service).ar, en + ' ' + city(service).en]) {
      const expected = suggestPlaces(q, lang, null, 64).slice(0, 8);
      for (const flags of [[], ['0'], [''], ['true'], ['01'], ['1', '0'], ['1', '1']]) {
        assert.deepEqual(await localityHits(q, lang, flags, sameBuild), expected, q + ' legacy order: ' + flags.join(','));
      }
      assert.deepEqual(await localityHits(q, lang, []), expected, q + ' without a header or flag');
    }
  }
}

for (const lang of ['ar', 'en']) {
  for (const [key, ...wrong] of [
    ['osm:n432262247', 'Kharayib Umm Al Lahim Ramallah', 'خرائب أم اللحم رام الله'],
    ['osm:n333120212', 'Gelgillia Salfit', 'جلجيليا سلفيت'],
    ['osm:n4240608097', 'Khirbat ad Dayr Bethlehem', 'خربة الدير بيت لحم'],
    ['osm:n5455425186', 'Umm ad Daraj', 'أم الدرج'],
  ]) for (const q of wrong) {
    assert.ok(!(await localityHits(q, lang)).some(h => h.placeKey === key), q + ' is not a qualifier or alias for ' + key);
  }
  for (const [q, key] of [
    ['عبوين', 'osm:n333120139'], ['مدرسة خرائب أم اللحم الاساسية المختلطة', 'osm:n432271221'],
    ['مسجد خرائب أم اللحم', 'osm:n8239864761'], ['Khirbat Deir Shabāb el Qibliya', 'osm:n13006170750'],
  ]) assert.equal((await localityHits(q, lang))[0]?.placeKey, key, q + ' is still independently searchable');
  for (const q of ['Kh', 'Jil', 'الدير', 'Ramallah', 'القدس']) {
    const legacy = suggestPlaces(q, lang, ramallah, 64).slice(0, 8);
    assert.deepEqual(await localityHits(q, lang, [], sameBuild, ramallah), legacy, q + ' legacy prefix ranking near Ramallah');
    assert.ok((await localityHits(q, lang, ['1'], sameBuild, ramallah)).length <= 8);
  }
}

// 15 Dec: Wadi Du‘ūq (PCBS Jenin 010400, CEC 2023) gets a reviewed bilingual label in the gated
// preview. The legacy index, archive label, pin, kind, service and ordering never change.
const wadiKey = 'osm:n8261457551';
assert.deepEqual(rawByOsmId.get(wadiKey)?.slice(0, 5), ['وادي دعوق', 'Wadi', 32.39324, 35.22191, 'area'], 'Wadi Du‘ūq keeps its archive identity');
for (const lang of ['ar', 'en']) {
  const legacyWadi = suggestPlaces('Wadi', lang, null, 64).slice(0, 8);
  for (const flags of [[], [''], ['0'], ['true'], ['01'], ['1', '0'], ['1', '1']]) {
    assert.deepEqual(await localityHits('Wadi', lang, flags, sameBuild), legacyWadi, 'legacy Wadi order is unchanged: ' + flags.join(','));
  }
  assert.deepEqual([legacyWadi[0]?.name, legacyWadi[0]?.detail], lang === 'ar' ? ['وادي دعوق', 'جنين'] : ['Wadi', 'Jenin'], 'legacy keeps the archive label and served city');
  assert.ok(!legacyWadi.some(h => h.detail === (lang === 'ar' ? 'محافظة جنين' : 'Jenin Governorate')), 'legacy never shows the governorate detail');
  for (const alias of ["Wadi Du'uq", 'Wadi Duuq', "Wadi Du'oq", 'Wadi Duoq'])
    assert.ok(!suggestPlaces(alias, lang, null, 64).some(h => h.placeKey === wadiKey), alias + ' never enters the legacy index');
  for (const q of ['Wadi', "Wadi Du'uq", 'Wadi Duuq', "Wadi Du'oq", 'Wadi Duoq', 'وادي دعوق']) {
    const hits = await localityHits(q, lang);
    const hit = hits.find(h => h.placeKey === wadiKey);
    assert.deepEqual([hit?.name, hit?.detail, hit?.kind, hit?.latitude, hit?.longitude],
      [lang === 'ar' ? 'وادي دعوق' : "Wadi Du'uq", lang === 'ar' ? 'محافظة جنين' : 'Jenin Governorate', 'area', 32.39324, 35.22191],
      q + ' shows the reviewed label and governorate in ' + lang);
    assert.equal(hits.filter(h => h.placeKey === wadiKey).length, 1, q + ' has one canonical result');
    assert.equal(servedCity(hit), 'jenin', q + ' keeps the served city');
  }
  for (const other of ['Wadi al-Amayir', 'Wadi Ubayd', 'Wadi ash Shajinah'])
    assert.ok(!(await localityHits(other, lang)).some(h => h.placeKey === wadiKey), other + ' does not false-match Wadi Du‘ūq');
}
const wadiWithdrawn = localitySuggest([{ targetKey: wadiKey, scope: 'record' }]);
for (const lang of ['ar', 'en']) for (const q of ['Wadi', "Wadi Du'uq", 'وادي دعوق'])
  assert.ok(!(await wadiWithdrawn(q, lang)).some(h => h.placeKey === wadiKey), 'a withdrawn Wadi Du‘ūq never returns for ' + q);

const localityOverlay = localitySuggest([], [
  { ...approvedNearby, name_ar: 'جلجيليا', name_en: 'Gelgillia', city: 'salfit', lat: 32.02801, lng: 35.2293 },
  { ...approvedNearby, id: 101, name_en: 'Khirbat Sample Bakery' },
]);
const mergedTown = await localityOverlay('Gelgillia', 'en', ['1'], sameBuild);
assert.equal(mergedTown[0]?.placeKey, 'osm:n333120212');
assert.equal(mergedTown[0]?.detail, 'Ramallah and Al-Bireh Governorate');
assert.equal(mergedTown.filter(h => h.name === 'Gelgillia').length, 1, 'the approved duplicate keeps no extra slot');
const fullPreview = await localityOverlay('Kh', 'en');
assert.equal(fullPreview.length, 8);
assert.ok(fullPreview.some(h => h.source === 'wind_verified' && h.name === 'Khirbat Sample Bakery'), 'approved overlay keeps its slot at the cap');

// Unverified locality candidate Qira / قيرة (PCBS 251290) stays separate until viewport point & reuse rights are cleared.
assert.notEqual(suggestPlaces('قيرة', 'ar', null, 5)[0]?.kind, 'town', 'قيرة is not published as an unverified town');
assert.equal(suggestPlaces('Qira', 'en', null, 5).some(h => h.kind === 'town'), false, 'Qira is not published as an unverified town');
assert.equal(suggestPlaces('Qirah', 'en', null, 5).some(h => h.kind === 'town'), false, 'Qirah is not published as an unverified town');

// Warm search performance: average across mixed queries stays well under 10 ms (typically < 0.5 ms).
const benchQueries = [
  ['مستشفى الزكاة', 'ar', tulkarm], ['مستشفى رام الله', 'ar', ramallah], ['Nablus hospital', 'en', null],
  ['دوار المنارة', 'ar', ramallah], ['PTUK', 'en', null], ['Bidya', 'en', null],
  ['مستشفى المطلع', 'ar', null], ['Al-Jiftlik', 'en', null], ['المستشفى الأهلي الخليل', 'ar', null],
  ['Birzeit', 'en', null],
];
for (const [q, lang, near] of benchQueries) suggestPlaces(q, lang, near); // warmup
const started = performance.now();
for (let r = 0; r < 5; r++) for (const [q, lang, near] of benchQueries) suggestPlaces(q, lang, near);
const avgMs = (performance.now() - started) / (benchQueries.length * 5);
assert.ok(avgMs < 10, `warm suggestPlaces average must be < 10 ms (got ${avgMs.toFixed(2)} ms)`);
console.log(`Place index: all West Bank coverage, bilingual/city-qualified/transliteration, dedupe, noise-free and speed (${avgMs.toFixed(2)} ms) checks passed`);
