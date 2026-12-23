// T16 local place search: the model's towns and the customer's saved places are searchable in Arabic and
// English, empty/offline/out-of-area are answered, and choosing a hit only proposes it — a confirmed pin
// survives until an explicit confirmation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { cities, samePlace } from '../src/model.ts';
import { confirmPlace, mapChoices, pinCaption, placeAt, proposePlace, searchPlaces } from '../src/place-search.ts';

const places = [
  { id: 1, label: 'home', city: 'ramallah', note: 'Al-Manara' },
  { id: 2, label: 'work', city: 'nablus', note: 'Near Al-Najah gate' },
];

const excluded = new Set(['gaza', 'deir_albalah', 'khan_younis', 'rafah']);
// Historical towns retain their labels, and only active towns appear in booking search.
for (const item of cities) {
  if (excluded.has(item.id)) {
    assert.ok(item.ar && item.en);
    const saved = [{ id: 3, label: 'other', city: item.id, note: 'Old landmark', point: item }];
    for (const term of [item.en, item.ar, 'Old landmark']) assert.deepEqual(searchPlaces(term, saved, false).choices, []);
    assert.deepEqual(placeAt(item), { error: 'outside' });
    assert.deepEqual(mapChoices([{ ...item, name: item.en, detail: '' }]), []);
    continue;
  }
  assert.ok(searchPlaces(item.en).choices.some(c => c.key === `city:${item.id}`), `English: ${item.en}`);
  assert.ok(searchPlaces(item.ar).choices.some(c => c.key === `city:${item.id}`), `Arabic: ${item.ar}`);
}
assert.equal(cities.length, 16);
assert.deepEqual(searchPlaces('طولكرم').choices.map(c => c.key), ['city:tulkarm']);
// Arabic keyboard forms fold together: bare alef for hamza, ha for ta marbuta.
assert.deepEqual(searchPlaces('اريحا').choices.map(c => c.key), ['city:jericho']);
assert.deepEqual(searchPlaces('البيره').choices.map(c => c.key), ['city:bireh']);
// Saved places match on their landmark and their city, and lead the list.
assert.deepEqual(searchPlaces('manara', places).choices.map(c => c.key), ['saved:1']);
assert.deepEqual(searchPlaces('najah', places).choices.map(c => c.key), ['saved:2']);
assert.deepEqual(searchPlaces('NABL', places).choices.map(c => c.key), ['saved:2', 'city:nablus']);

// Empty query, no match, and offline are distinct answers.
assert.deepEqual(searchPlaces('   ', places), { choices: [], feedback: 'empty', offline: false });
assert.deepEqual(searchPlaces('atlantis', places), { choices: [], feedback: 'no_match', offline: false });
assert.deepEqual(searchPlaces('atlantis', places, false), { choices: [], feedback: 'offline', offline: true });
const offline = searchPlaces('hebron', places, false);
assert.deepEqual(offline.choices.map(c => c.key), ['city:hebron']);
assert.equal(offline.feedback, null, 'an offline hit is still a hit');
assert.equal(offline.offline, true);

// A pin is accepted only inside the served area; the note travels with it.
const pin = { latitude: 31.9038, longitude: 35.2034 };
assert.deepEqual(placeAt(pin, 'Gate'), { city: 'ramallah', note: 'Gate', point: pin });
assert.equal(placeAt({ latitude: 31.9038, longitude: 35.0734 }).city, 'ramallah'); // 12 km out, inside 20
assert.deepEqual(placeAt({ latitude: 30.5, longitude: 34.4 }), { error: 'outside' });
assert.deepEqual(placeAt({ latitude: NaN, longitude: NaN }), { error: 'outside' });

// Choosing a hit proposes it: the accepted place and its pin are untouched.
const accepted = { city: 'ramallah', note: 'Al-Manara', point: pin };
const snapshot = { ...accepted, point: { ...pin } };
const sameCity = proposePlace(accepted, searchPlaces('manara', places).choices[0]);
assert.equal(sameCity.keptPin, true);
assert.deepEqual(sameCity.point, pin, 'a saved place in the same city keeps the confirmed pin');
assert.deepEqual(accepted, snapshot, 'a proposal never mutates the accepted place');
assert.deepEqual(confirmPlace(sameCity), { city: 'ramallah', note: 'Al-Manara', point: pin });

const otherCity = proposePlace(accepted, searchPlaces('najah', places).choices[0]);
assert.equal(otherCity.city, 'nablus');
assert.equal(otherCity.keptPin, false);
assert.equal(otherCity.point, null, 'another city drops the pin only as a proposal');
assert.deepEqual(accepted, snapshot);

// A town hit is its centre, not a pin, and a pin candidate carries its own point.
const town = proposePlace(null, searchPlaces('hebron').choices[0]);
assert.equal(town.point, null);
assert.equal(town.keptPin, false);
const pinned = proposePlace(accepted, placeAt(pin));
assert.equal(pinned.keptPin, false);
assert.deepEqual(pinned.point, pin);
assert.deepEqual(confirmPlace(pinned), { city: 'ramallah', note: '', point: pin });

// Map search hits carry their exact point (it becomes the pin) and the place name as the landmark; outside is dropped.
const hits = mapChoices([{ name: 'Birzeit University', detail: 'Birzeit', latitude: 31.9605, longitude: 35.183 }, { name: 'Tel Aviv', detail: '', latitude: 32.0853, longitude: 34.7818 }]);
assert.deepEqual(hits.map(h => [h.city, h.note, h.detail]), [['bireh', 'Birzeit University', 'Birzeit']]);
assert.deepEqual(confirmPlace(proposePlace(accepted, hits[0])), { city: 'bireh', note: 'Birzeit University', point: { latitude: 31.9605, longitude: 35.183 } });

// The wider map search drops only its copy of a place already listed: the same folded name within a few hundred metres.
// A namesake in another town and a different place next door both stay (full project review 2 Dec, M2).
const nour = { name: 'صيدلية النور', latitude: 32.3104, longitude: 35.0286 };
assert.equal(samePlace(nour, { name: 'صيدليه النور', latitude: 32.311, longitude: 35.029 }), true, 'the same pharmacy, spelled with a plain ha, is one place');
assert.equal(samePlace(nour, { ...nour, latitude: 31.9038, longitude: 35.2034 }), false, 'its namesake in Ramallah is another place');
assert.equal(samePlace(nour, { name: 'مخبز الأمل', latitude: 32.3105, longitude: 35.0287 }), false, 'a different place next door stays');
const sheet = readFileSync(new URL('../src/trip-search.tsx', import.meta.url), 'utf8');
const filterSource = sheet.slice(sheet.indexOf('  const shownHits ='), sheet.indexOf('  const searchWider ='));
assert.ok(filterSource && /wideHits\)\?\.map\(|\{wideHits\?\.map\(/.test(sheet), 'the search sheet renders filtered wider hits');
const nearby = { name: 'مخبز الأمل', latitude: 32.3105, longitude: 35.0287 };
const namesake = { ...nour, latitude: 31.9038, longitude: 35.2034 };
const savedPoint = { latitude: 32.313, longitude: 35.032 };
const savedHit = { ...savedPoint, name: 'Library' };
const filtered = runInNewContext(filterSource + '\n({ shownHits, wideHits })', {
  shown: { hits: [nour, savedHit] },
  wide: { hits: [{ ...nour, name: 'صيدليه النور' }, nearby, namesake, savedHit] },
  saved: [{ note: 'Library', saved: { point: savedPoint } }],
  samePlace,
});
assert.deepEqual([...filtered.shownHits], [nour], 'suggestions do not duplicate a saved point');
assert.deepEqual([...filtered.wideHits], [nearby, namesake], 'only copies of suggestions and saved points are skipped');

// The pin's caption keeps the mapped place's facts whenever there are any (full project review 2 Dec, L8).
const bare = text => text.replace(/[⁦-⁩‎‏]/g, '');
const pharmacy = { name: 'صيدلية النور', detail: '', latitude: 32.3104, longitude: 35.0286, category: 'pharmacy', phone: '+970 9 267 1234' };
assert.equal(pinCaption(null, '', 'ar'), '', 'nothing known yet: no caption');
assert.equal(pinCaption(null, 'Near the clock', 'en'), '', 'a typed landmark alone leaves no empty caption line');
assert.equal(pinCaption({ ...pharmacy, category: '', phone: '' }, '', 'ar'), '', 'a name with no facts leaves no caption');
const facts = bare(pinCaption(pharmacy, '', 'en'));
assert.ok(facts.includes('Pharmacy') && facts.includes('+970 9 267 1234'), `a place with no area line still shows its category and phone: ${facts}`);
assert.equal(bare(pinCaption(pharmacy, 'صيدليه النور', 'en')), facts, 'a landmark that is the mapped place is not named twice');
const other = bare(pinCaption(pharmacy, 'Near the clock', 'en'));
assert.ok(other.startsWith('صيدلية النور · ') && other.endsWith(facts), `another landmark: the caption names the mapped place, then its facts: ${other}`);
const book = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8');
// MAP-3: the pin panel keeps one height, so the caption always holds its one line (empty when
// nothing is known) instead of appearing, wrapping and moving the pin.
assert.ok(book.includes('const pinLine = pinCaption(pinLabel, pinNote, language);') && book.includes('<Txt variant="caption" numberOfLines={1} clamp={webClamp(1)}>{pinLine}</Txt>')
  && !book.includes('{!!pinLine && <Txt'),
  'Book keeps the pin caption on one fixed line, so the panel height never changes');
assert.ok(/!!pinPhone && <IconButton icon="call-outline"[^\n]*tel:\$\{pinPhone\}/.test(book) && /!!pinWebsite && <IconButton icon="globe-outline"[^\n]*openLink\(pinWebsite/.test(book),
  'the pin offers the mapped place\'s call and website buttons, as its search row does');
// Programmatic pin moves (locate and typed coordinates) clear the previous place label immediately,
// so stale caption/phone/website actions and stale place names cannot survive while reverse-geocode runs.
const bookLf = book.replace(/\r\n/g, '\n');
const locateSrc = bookLf.slice(bookLf.indexOf('  async function locate() {'), bookLf.indexOf('  // Opening the screen reuses consent'));
{
  let label = pharmacy, movedTo = null;
  const ctx = {
    AbortController, locationRequest: { current: null }, pickupTouched: { current: false }, cancelIncomingShare() {}, step: 'pin', pinFor: 'dropoff', localityPin: false,
    pickupLocation: async () => ({ city: 'ramallah', point: { latitude: 31.9038, longitude: 35.2034 }, accuracy: 12 }),
    accountId: 7, setLocating() {}, setLocationError() {}, setHere() {}, rememberHere: async () => {},
    setPinCenter() {}, setPinPoint(p) { movedTo = p; }, setPinLabel(v) { label = v; }, setPinMoved() {}, setPinMoving() {},
    setPickupNote() {}, adoptFix() {}, setField() {}, setStep() {}, dropoffChosen: false, c: {}, pickupErrorKey(error) { throw error; },
  };
  runInNewContext(locateSrc + '\nglobalThis.locate = locate;', ctx);
  await ctx.locate();
  assert.deepEqual(movedTo, { latitude: 31.9038, longitude: 35.2034 }, 'locate moves the pin point');
  assert.equal(label, null, 'locate clears the previous place label immediately');
}
// MAP-3 moved typed coordinates, map links and Plus Codes out of the pin into Search (GEO-03), which
// opens the pin at that point through openPin; it too clears the previous place label at once.
assert.ok(!bookLf.includes('async function movePinTo('), 'the pin has no coordinates field of its own');
const openPinSrc = bookLf.slice(bookLf.indexOf('  const openPin = ('), bookLf.indexOf('  const pinServed ='));
{
  let label = pharmacy, movedTo = null, step = 'search', moving = true, localityPreview = true;
  const ctx = {
    locationRequest: { current: null }, pickupTouched: { current: false }, cancelIncomingShare() {}, setLocating() {},
    pickupChosen: false, pickupPoint: null, dropoffChosen: false, dropoffPoint: null, here: null, previewFrom: null,
    city: () => ({ latitude: 31.9, longitude: 35.2 }), pickupCity: 'ramallah', dropoffCity: 'ramallah',
    setPinFor() {}, setPinNote() {}, setPinCenter() {}, setPinPoint(p) { movedTo = p; }, setPinLabel(v) { label = v; }, setPinMoving(v) { moving = v; },
    setLocationError() {}, setStep(v) { step = v; }, setLocalityPreview(v) { localityPreview = v; }, setPinMoved() {},
  };
  const openPin = ts.transpileModule(openPinSrc, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(openPin + '\nglobalThis.openPin = openPin;', ctx);
  ctx.openPin('dropoff', { latitude: 31.9045, longitude: 35.2041 });
  assert.deepEqual({ ...movedTo }, { latitude: 31.9045, longitude: 35.2041 }, 'a shared point opens the pin there');
  assert.equal(label, null, 'opening the pin clears the previous place label immediately');
  assert.equal(moving, false, 'a drag left unfinished on an earlier pin never disables this one');
  assert.equal(localityPreview, false, 'opening legacy shared coordinates is not a locality preview');
  assert.equal(step, 'pin');
}
console.log('Place search: map hits, Arabic/English matching, empty/offline/outside feedback and pin safety passed');
