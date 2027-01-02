// T16 local place search: the model's towns and the customer's saved places are searchable in Arabic and
// English, empty/offline/out-of-area are answered, and choosing a hit only proposes it — a confirmed pin
// survives until an explicit confirmation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { cities, city, crowKm, samePlace, servedCity } from '../src/model.ts';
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
test('same-name entrances on opposite sides of a town boundary stay distinct offline', () => {
  const ramallah = city('ramallah'), bireh = city('bireh');
  const nearBoundary = (fraction) => ({
    latitude: ramallah.latitude + fraction * (bireh.latitude - ramallah.latitude),
    longitude: ramallah.longitude + fraction * (bireh.longitude - ramallah.longitude),
  });
  const west = nearBoundary(0.49), east = nearBoundary(0.51);
  assert.equal(servedCity(west), 'ramallah');
  assert.equal(servedCity(east), 'bireh');
  assert.ok(crowKm(west, east) < 0.3);
  assert.equal(samePlace({ ...west, name: 'بوابة النّور' }, { ...east, name: 'بوابه النور' }), false);
  const saved = [
    { id: 91, label: 'other', city: 'ramallah', note: 'بوابة النّور', point: west },
    { id: 92, label: 'other', city: 'bireh', note: 'بوابه النور', point: east },
  ];
  assert.deepEqual(searchPlaces('بوابة، النور', saved, false).choices.map(hit => hit.saved?.point), [west, east]);
});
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
test('revisiting an approved entrance reads its current reverse label', async () => {
  const source = readFileSync(new URL('../src/reverse-place.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  const active = { ...pin, name: 'East Entrance', detail: '', placeKey: 'coord:poi:east entrance:31.9038,35.2034', source: 'wind_verified' };
  const fallback = { ...pin, name: 'Ramallah', detail: '' };
  let response = active;
  runInNewContext(outputText, { exports, require(id) {
    assert.equal(id, './api');
    return { api: async () => response };
  } });
  assert.equal(await exports.reversePlace(pin, 'en'), active);
  response = fallback;
  assert.equal(await exports.reversePlace(pin, 'en'), fallback);
});
// MAP-3: the pin panel keeps one height, so the caption always holds its one line (empty when
// nothing is known) instead of appearing, wrapping and moving the pin.
assert.ok(book.includes('const pinLine = pinCaption(pinLabel, pinNote, language);') && book.includes('<Txt variant="caption" numberOfLines={1}>{pinLine}</Txt>')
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
    AbortController, locationRequest: { current: null }, pickupTouched: { current: false }, pinPointRef: { current: null }, cancelIncomingShare() {}, step: 'pin', pinFor: 'dropoff', localityPin: false,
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
    locationRequest: { current: null }, pickupTouched: { current: false }, pinPointRef: { current: null }, cancelIncomingShare() {}, setLocating() {},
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

import test from 'node:test';
// Ordinary offline saved search must agree with the canonical model's identity spelling rules.
{
  const { placeMatchesQuery } = await import('../src/place-normalize.ts');
  const ram = { latitude: 31.9038, longitude: 35.2034 };
  const entries = [
    { id: 401, label: 'other', city: 'ramallah', note: 'مكتبة نور', point: ram },
    { id: 402, label: 'other', city: 'ramallah', note: 'مكتبة\u200f الهدى', point: ram },
    { id: 403, label: 'other', city: 'ramallah', note: 'École Qaisārīa', point: ram },
    { id: 404, label: 'other', city: 'ramallah', note: 'مؤسسة رؤيا', point: ram },
    { id: 405, label: 'other', city: 'ramallah', note: 'Constructor Hall', point: ram },
    { id: 406, label: 'other', city: 'gaza', note: 'مكتبة نور', point: { latitude: 31.5017, longitude: 34.4668 } },
  ];
  for (const [query, id] of [
    ['مكتبة النور', 401], ['مكتبة الهدى', 402], ['ecole qaisaria', 403],
    ['موسسه رويا', 404], ['constructor', 405],
  ]) test(`offline saved recall preserves visible identity: ${query}`, () => {
    const result = searchPlaces(query, entries, false);
    assert.deepEqual(result.choices.map(hit => hit.key), [`saved:${id}`], `offline recall: ${query}`);
    assert.deepEqual(result.choices[0].saved.point, ram, 'saved identity retains its exact original point');
    assert.equal(result.offline, true);
    assert.equal(result.feedback, null);
  });
  test('offline controls preserve empty/unserved and unrelated result behavior', () => {
  assert.deepEqual(searchPlaces('مكتبة الصفا', entries, false), { choices: [], feedback: 'offline', offline: true });
  assert.deepEqual(searchPlaces('مكتبة النور', [entries[5]], false), { choices: [], feedback: 'offline', offline: true });
  assert.ok(placeMatchesQuery('ملعب قمر', 'ملعب القمر'), 'optional Arabic article is handled at a word boundary');
  assert.ok(!placeMatchesQuery('مكتب الباص', 'مكتب القمر'), 'same category is not a match for a different name');
  });
}

// Deterministic transpiled-component harness: real PlaceSuggestionForm code, mock React hooks and
// network responses. This is not native/device or external-provider evidence.
{
  const [model, rules, { copy }] = await Promise.all([
    import('../src/model.ts'), import('../src/place-rules.ts'), import('../src/copy.ts'),
  ]);
  const source = readFileSync(new URL('../src/place-suggestion.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const drain = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const old = { id: 101, nameAr: 'مكتبة سابقة', nameEn: 'Previous library', status: 'approved' };
  const added = { id: 102, nameAr: 'مكتبة جديدة', nameEn: 'New library', status: 'pending' };
  const point = { latitude: 31.9038, longitude: 35.2034 };
  function fixture(language) {
    const states = [], refs = [];
    let stateCursor = 0, refCursor = 0, effectRan = false, effect;
    const get = deferred(), post = deferred(), requests = [];
    const element = (type, props) => ({ type, props });
    const walk = (node, out = []) => {
      if (Array.isArray(node)) { for (const child of node) walk(child, out); return out; }
      if (!node || typeof node !== 'object') return out;
      out.push(node); walk(node.props?.children, out); return out;
    };
    const mocks = {
      react: {
        useState(initial) {
          const n = stateCursor++;
          if (!(n in states)) states[n] = typeof initial === 'function' ? initial() : initial;
          return [states[n], next => { states[n] = typeof next === 'function' ? next(states[n]) : next; }];
        },
        useRef(initial) {
          const n = refCursor++;
          if (!(n in refs)) refs[n] = { current: initial };
          return refs[n];
        },
        useEffect(fn) { if (!effectRan) { effectRan = true; effect = fn; } },
      },
      'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
      'react-native': { Keyboard: { dismiss() {} }, StyleSheet: { create: s => s }, View: 'View' },
      './api': { apiSessionRevision: () => 1, api(path, payload) {
        assert.equal(path, '/me/place-suggestions');
        requests.push({ path, payload });
        return payload === undefined ? get.promise : post.promise;
      }, errorCode: () => '' },
      './model': model, './place-rules': rules, './pin-sheet': { __esModule: true, default: 'PinSheet' },
      './scene-map': { BaselinePin: 'BaselinePin' },
      './ui': { Button: 'Button', Card: 'Card', Check: 'Check', ErrorText: 'ErrorText', Field: 'Field',
        Header: 'Header', Screen: 'Screen', Txt: 'Txt', useCopy: () => ({ c: copy[language], language, err: String }) },
      './theme': { radius: {}, space: [] },
      './theme-context': { themedStyles: fn => () => fn(), useTheme: () => ({ palette: {} }) },
    };
    const mod = { exports: {} };
    runInNewContext(compiled, { module: mod, exports: mod.exports, require(id) {
      assert.ok(id in mocks, `unexpected PlaceSuggestionForm require: ${id}`);
      return mocks[id];
    } });
    const props = { draft: { city: 'ramallah', point, nameAr: added.nameAr, nameEn: added.nameEn } };
    function render() {
      stateCursor = refCursor = 0;
      const tree = mod.exports.PlaceSuggestionForm(props);
      if (effect) { const fn = effect; effect = undefined; fn(); }
      return tree;
    }
    function submit() {
      let tree = render();
      const pin = walk(tree).find(n => n.type === 'BaselinePin');
      pin.props.onGesture(); pin.props.onChange(point);
      tree = render();
      walk(tree).find(n => n.type === 'Check').props.onChange(true);
      tree = render();
      assert.equal(tree.props.footer.props.disabled, false);
      tree.props.footer.props.onPress();
      assert.equal(requests.filter(r => r.payload).length, 1);
      assert.equal(requests.find(r => r.payload).payload.latitude, point.latitude);
      assert.equal(requests.find(r => r.payload).payload.longitude, point.longitude);
    }
    const captions = () => walk(render()).filter(n => n.type === 'Txt' && n.props.variant === 'caption').map(n => String(n.props.children));
    return { render, submit, captions, get, post };
  }
  const includes = (rows, item, language) => rows.some(s => s.includes(language === 'ar' ? item.nameAr : item.nameEn));
  for (const language of ['en', 'ar']) test(`suggestion late initial list preserves newer receipt (${language})`, async () => {
    const h = fixture(language);
    h.render(); h.submit(); h.post.resolve({ suggestion: added }); await drain();
    assert.ok(includes(h.captions(), added, language), 'successful addition is visible before the initial list returns');
    h.get.resolve({ suggestions: [old] }); await drain();
    const rows = h.captions();
    assert.ok(includes(rows, added, language), 'late initial response must not erase a successful newer submission');
    assert.ok(includes(rows, old, language), 'late initial response still fills the existing history');
    assert.ok(rows[0].includes(language === 'ar' ? added.nameAr : added.nameEn), 'new submission remains first');
  });
  // Normal ordering retains both records, and an overlapping initial list does not duplicate a newer receipt.
  test('suggestion initial list first preserves history and new receipt', async () => {
    const h = fixture('en'); h.render(); h.get.resolve({ suggestions: [old] }); await drain();
    h.submit(); h.post.resolve({ suggestion: added }); await drain();
    assert.ok(includes(h.captions(), added, 'en') && includes(h.captions(), old, 'en'));
  });
  test('suggestion late same-id list does not replace newer receipt', async () => {
    const h = fixture('ar'); h.render(); h.submit(); h.post.resolve({ suggestion: added }); await drain();
    h.get.resolve({ suggestions: [{ ...added, status: 'approved' }, old] }); await drain();
    const rows = h.captions();
    assert.equal(rows.filter(row => row.includes(added.nameAr)).length, 1);
    assert.ok(rows[0].includes(copy.ar.placeSuggestPending), 'newer submission receipt wins over the stale same-id list row');
  });
}

// Ticket #48: place-suggest.tsx draft guard (inactive city, out-of-area point, wrong-town alignment, bidi cleanup)
// and places.tsx add/denied-GPS/out-of-area/offline recovery without silent wrong-town pins.
{
  const [model, rules, { copy, fill }] = await Promise.all([
    import('../src/model.ts'), import('../src/place-rules.ts'), import('../src/copy.ts'),
  ]);
  const compile = rel => ts.transpileModule(readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const walk = (node, out = []) => {
    if (Array.isArray(node)) { for (const child of node) walk(child, out); return out; }
    if (!node || typeof node !== 'object') return out;
    out.push(node); walk(node.props?.children, out); return out;
  };
  const element = (type, props) => ({ type, props });
  const plain = value => JSON.parse(JSON.stringify(value)); // route and event payloads originate in a VM realm

  const suggestMod = { exports: {} };
  runInNewContext(compile('app/place-suggest.tsx'), {
    module: suggestMod, exports: suggestMod.exports,
    require(id) {
      if (id === 'react/jsx-runtime') return { jsx: element, jsxs: element, Fragment: 'Fragment' };
      if (id === 'expo-router') return { useLocalSearchParams: () => ({}) };
      if (id === '../model') return model;
      if (id === '../place-rules') return rules;
      if (id === '../place-suggestion') return { PlaceSuggestionForm: 'PlaceSuggestionForm' };
      throw new Error(`unexpected place-suggest require: ${id}`);
    },
  });
  const { buildPlaceSuggestionDraft } = suggestMod.exports;

  test('place-suggest rejects inactive cities and out-of-area points and aligns city with served pin', () => {
    const tulkarmEntrance = { latitude: 32.31462, longitude: 35.03005 };
    const aligned = buildPlaceSuggestionDraft({
      city: 'ramallah',
      latitude: String(tulkarmEntrance.latitude),
      longitude: String(tulkarmEntrance.longitude),
      name: ' \u200Fمدخل المستشفى\u202E ',
    });
    assert.deepEqual(plain(aligned), { city: 'tulkarm', point: tulkarmEntrance, nameAr: 'مدخل المستشفى' },
      'valid served pin aligns city to its actual town and strips invisible bidi marks');

    const inactive = buildPlaceSuggestionDraft({ city: 'gaza', latitude: '31.5017', longitude: '34.4668', name: 'Old Gate' });
    assert.deepEqual(plain(inactive), { city: 'ramallah', point: null, nameEn: 'Old Gate' },
      'inactive city and Gaza coordinates are rejected instead of opening outside the served area');

    const outside = buildPlaceSuggestionDraft({ city: 'nablus', latitude: '32.0853', longitude: '34.7818', name: ['Al-Najah Gate', 'Ignored'] });
    assert.deepEqual(plain(outside), { city: 'nablus', point: null, nameEn: 'Al-Najah Gate' },
      'out-of-area Tel Aviv coordinates drop the pin while keeping the valid served city and first param');

    const emptyCoords = buildPlaceSuggestionDraft({ city: 'hebron', latitude: '', longitude: '', name: '' });
    assert.deepEqual(plain(emptyCoords), { city: 'hebron', point: null, nameEn: '' },
      'empty coordinate strings do not parse to 0,0');
    const hexadecimal = buildPlaceSuggestionDraft({ city: 'hebron', latitude: '0x20', longitude: '35.3' });
    assert.equal(hexadecimal.point, null, 'a non-decimal route value cannot seed an entrance pin');
  });

  const depsChanged = (prev, deps) => !prev || !deps || deps.some((v, idx) => !Object.is(v, prev.deps?.[idx]));

  function mountSavedPlaces({ language = 'ar', add, data, error, remembered = null } = {}) {
    const states = [], effects = [], timers = [], calls = [];
    let cursor = 0, currentData = data;
    const setParams = [];
    const ui = Object.fromEntries('Button Choices Empty ErrorText Field Header ListGroup ListRow Loading Screen Txt'.split(' ').map(k => [k, k]));
    const mod = { exports: {} };
    const mocks = {
      react: {
        useState(init) {
          const i = cursor++;
          if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
          return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
        },
        useEffect(fn, deps) {
          const i = cursor++, prev = effects[i];
          if (depsChanged(prev, deps)) {
            prev?.cleanup?.();
            effects[i] = { deps, cleanup: fn() };
          }
        },
      },
      'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
      'react-native': { BackHandler: { addEventListener: () => ({ remove() {} }) }, View: 'View', AccessibilityInfo: { announceForAccessibility() {} } },
      'expo-router': { Redirect: 'Redirect', router: { setParams: p => setParams.push(p), replace() {} }, useLocalSearchParams: () => (add ? { add } : {}) },
      '../model': model,
      '../pin-sheet': { __esModule: true, default: 'PinSheet' },
      '../api': {
        api: async (...args) => { calls.push(args); return currentData ?? { saved: [], recent: [] }; },
        useApi: () => ({ data: currentData, error, reload() {}, setData: next => { currentData = next; } }),
      },
      '../pickup-location': { pickupLocation: async () => { throw new Error('permission'); }, rememberedHere: () => remembered },
      '../ui': { ...ui, useCopy: () => ({ c: copy[language], language, err: code => `err:${code}` }), haptic: { success() {}, error() {} }, fill, confirm: () => {} },
      '../session': { useSession: () => ({ me: { user: { id: 7, role: 'customer' } } }) },
      '../wind-kit': { SkeletonList: 'SkeletonList' },
      '../theme': { space: [0, 4, 8, 12, 16] },
    };
    runInNewContext(compile('app/places.tsx'), {
      module: mod, exports: mod.exports, setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {},
      require(id) {
        assert.ok(id in mocks, `unexpected places.tsx require: ${id}`);
        return mocks[id];
      },
    });
    const render = () => { cursor = 0; return mod.exports.default(); };
    const flushTimers = () => { while (timers.length) timers.shift()(); };
    return { render, flushTimers, calls, setParams, replaceData: next => { currentData = next; } };
  }

  test('places.tsx add flow with denied GPS never fabricates a Ramallah pin and blocks out-of-area points', async () => {
    const tulkarmEntrance = { latitude: 32.31462, longitude: 35.03005 };
    const h = mountSavedPlaces({ language: 'ar', add: 'home', data: { saved: [], recent: [] }, remembered: null });
    h.render();
    h.flushTimers();
    let tree = h.render();
    let pinSheet = walk(tree).find(n => n.type === 'PinSheet');
    assert.ok(pinSheet, 'add=home opens the map pin sheet');
    await assert.rejects(pinSheet.props.onLocate(new AbortController().signal, true), /permission/);
    // Closing the map sheet without confirming (e.g. after denied GPS) must NOT leave an unconfirmed Ramallah pin.
    pinSheet.props.onClose();
    tree = h.render();
    const field = walk(tree).find(n => n.type === 'Field');
    field.props.onChangeText('باب مستشفى ثابت ثابت');
    tree = h.render();
    const saveBtn = walk(tree).find(n => n.type === 'Button' && n.props.title === copy.ar.save);
    assert.equal(saveBtn.props.disabled, true, 'Save stays disabled until a real pin is confirmed on the map');
    assert.equal(saveBtn.props.hint, copy.ar.placeSuggestLocation, 'disabled Save states the pin requirement');
    saveBtn.props.onPress();
    assert.equal(h.calls.length, 0, 'cancelled pin never submits a silent Ramallah city-centre pin');

    // Reopen map, reject an out-of-area point, then confirm the real Tulkarm entrance pin.
    walk(tree).find(n => n.type === 'Button' && n.props.title === copy.ar.setOnMap).props.onPress();
    tree = h.render();
    pinSheet = walk(tree).find(n => n.type === 'PinSheet');
    assert.equal(pinSheet.props.pointIssue({ latitude: 32.0853, longitude: 34.7818 }), copy.ar.placeOutsideArea);
    pinSheet.props.onConfirm({ latitude: 32.0853, longitude: 34.7818 });
    tree = h.render();
    assert.ok(walk(tree).find(n => n.type === 'PinSheet'), 'out-of-area point is refused and keeps PinSheet open');
    assert.equal(walk(tree).find(n => n.type === 'ErrorText').props.children, copy.ar.placeOutsideArea);

    pinSheet.props.onConfirm(tulkarmEntrance);
    tree = h.render();
    assert.equal(walk(tree).find(n => n.type === 'PinSheet'), undefined);
    const enabledSave = walk(tree).find(n => n.type === 'Button' && n.props.title === copy.ar.save);
    assert.equal(enabledSave.props.disabled, false);
    enabledSave.props.onPress();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    assert.equal(h.calls.length, 1);
    assert.deepEqual(plain(h.calls[0]), ['/me/places', { label: 'home', city: 'tulkarm', note: 'باب مستشفى ثابت ثابت', point: tulkarmEntrance }]);
  });

  test('a refreshed list cannot turn a deleted saved-place draft into an add', () => {
    const place = { id: 9, label: 'work', city: 'tulkarm', note: 'East gate', point: { latitude: 32.30378, longitude: 35.02958 } };
    const h = mountSavedPlaces({ add: 'home', data: { saved: [place], recent: [] } });
    walk(h.render()).find(node => node.type === 'ListRow').props.onPress();
    assert.ok(walk(h.render()).some(node => node.type === 'Field'));
    h.replaceData({ saved: [], recent: [] });
    assert.ok(!walk(h.render()).some(node => node.type === 'Field'), 'the obsolete draft is no longer actionable');
    assert.equal(h.calls.length, 0);
  });

  test('places.tsx uses an existing served saved place as camera start under denied GPS and preserves list on offline error', () => {
    const tulkarmWork = { id: 9, label: 'work', city: 'tulkarm', note: 'دوار السلام', point: { latitude: 32.30378, longitude: 35.02958 }, pinSaved: true };
    const withSaved = mountSavedPlaces({ language: 'en', add: 'home', data: { saved: [tulkarmWork], recent: [] }, remembered: null });
    withSaved.render();
    withSaved.flushTimers();
    const pinSheet = walk(withSaved.render()).find(n => n.type === 'PinSheet');
    assert.deepEqual(pinSheet.props.start, tulkarmWork.point, 'denied GPS centers map on an existing served saved place instead of wrong town');

    const offlineInitial = mountSavedPlaces({ language: 'en', data: undefined, error: 'network' });
    const loading = walk(offlineInitial.render()).find(n => n.type === 'Loading');
    assert.equal(loading?.props.failed, true, 'offline initial load shows retryable failure state');

    const offlineStale = mountSavedPlaces({ language: 'en', data: { saved: [tulkarmWork], recent: [] }, error: 'network' });
    const staleTree = offlineStale.render();
    assert.ok(walk(staleTree).find(n => n.type === 'ListRow'), 'offline refresh error keeps previously loaded saved places visible');
    assert.equal(walk(staleTree).find(n => n.type === 'ErrorText').props.children, 'err:network');
  });
}
