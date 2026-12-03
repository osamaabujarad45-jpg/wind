// The place index: instant, per-keystroke, limited to the service area. Runs against the real data file, so a rebuild that loses a
// town shows up here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { foldPlace, nearbyPlaces, pinLabel, registerPlaceIndexRoutes, streetName, suggestPlaces } from '../server/domain/place-index.ts';
import { publicWebsite } from '../server/domain/public-url.ts';
import { city, servedCity } from '../src/model.ts';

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
for (const hit of suggestPlaces('شارع', 'ar', tulkarm)) assert.equal(hit.kind, 'street');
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
assert.ok(payload.places.every(row => row.length === 10 || row.length === 6), 'old and enriched tuples have supported lengths');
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
// OSM websites meet the rule a customer's suggestion meets (public-url.ts). The shipped index has e-mails and an IP-address
// login page in its website tags; none of them is offered, and a good one is offered in its parsed form.
const badWebsite = servedRow(row => row[7] && row[7].length !== 90 && !publicWebsite(row[7]));
assert.ok(badWebsite, 'the shipped index still has a website the public rule refuses (the check below has something to test)');
assert.equal(hitFor(badWebsite).website, undefined, `${badWebsite[7]} is not offered`);
const goodWebsite = servedRow(row => row[7] && row[7].length !== 90 && publicWebsite(row[7]));
assert.equal(hitFor(goodWebsite).website, publicWebsite(goodWebsite[7]), 'an OSM website is offered in its parsed form');
const ninetyWebsite = servedRow(row => row[7]?.length === 90 && publicWebsite(row[7]));
assert.ok(ninetyWebsite, 'the shipped index has a valid 90-character website');
assert.equal(hitFor(ninetyWebsite).website, publicWebsite(ninetyWebsite[7]), 'a valid website is not discarded just for being 90 characters');
for (const value of ['http://info@eyecenter.ps', 'http://212.14.238.196:81/LoginPage.aspx', 'http://facebook/AbuAbdallah/.com', 'https://bank.ps\\@evil.example', 'javascript:alert(1)'])
  assert.equal(publicWebsite(value), '', `${value} is refused`);
assert.equal(publicWebsite('Shorouk.PS/books'), 'https://shorouk.ps/books');
assert.equal(publicWebsite('example.com:8080/x'), 'https://example.com:8080/x', 'a port on a named host is fine');
assert.equal(publicWebsite('https://xn--mgbh0fb.xn--ygbi2ammx/'), 'https://xn--mgbh0fb.xn--ygbi2ammx/', 'an Arabic domain (punycode .فلسطين) is fine');
const named = suggestPlaces('شارع السكة', 'ar', tulkarm)[0]?.name;
assert.ok(named, 'a Tulkarm street is in the index');
assert.equal(streetName(named, 'ar'), named);
const started = performance.now();
for (let i = 0; i < 20; i++) suggestPlaces('مستشفى الزكاة', 'ar', tulkarm);
assert.ok((performance.now() - started) / 20 < 60, 'fast enough for every keystroke');
console.log('Place index: Arabic folding, service area, closest-first, Tulkarm places and pin labels passed');
