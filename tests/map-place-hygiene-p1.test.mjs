// Phases 8 & 10: map math hairpin guard, privacy-preserving local proximity rerank (Hebron Manara #1),
// 44px POI tap box, searchWider AbortController, guarded onLayout setters, and Arabic-first place hygiene.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { runInNewContext } from 'node:vm';
import { fromDriver } from '../src/map-math.ts';
import { city, foldPlace, servedCity } from '../src/model.ts';
import { rerankLocalHits } from '../src/place-search.ts';
import { pinLabel, registerPlaceIndexRoutes, suggestPlaces } from '../server/domain/place-index.ts';

// 1. Keep the entire approach on road geometry even while the GPS marker is off route.
{
  const route = [[35.20, 32.0], [35.205, 32.0], [35.21, 32.0]];
  assert.deepEqual(fromDriver(route, { latitude: 32.0005, longitude: 35.2055 }), [[35.2055, 32], [35.21, 32]]);
  const bend = [[35.20, 32.0], [35.2005, 32.0004], [35.21, 32.0004]];
  assert.deepEqual(fromDriver(bend, { latitude: 32.0009, longitude: 35.2012 }),
    [[35.2012, 32.0004], [35.21, 32.0004]], 'trim past the bend without adding a hairpin');
  assert.deepEqual(fromDriver(route, { latitude: 32.0, longitude: 35.199 }), route);
}

// 2. Privacy-preserving local proximity rerank (Hebron GPS user gets Hebron Manara #1 even when near=null on wire).
{
  const tripSrc = readFileSync(new URL('../src/trip-search.tsx', import.meta.url), 'utf8');
  assert.match(tripSrc, /rerankLocalHits\(shownHits, distanceOrigin\)/, 'TripSearch applies rerankLocalHits to shownHits');
  assert.match(tripSrc, /rerankLocalHits\(wideHits, distanceOrigin\)/, 'TripSearch applies rerankLocalHits to wideHits');
  assert.match(tripSrc, /widerAbort\.current = asking/, 'searchWider attaches AbortController');
  assert.match(tripSrc, /\/places\/search\?q=\$\{encodeURIComponent\(term\)\}&lang=\$\{language\}\$\{nearText\}`, undefined, 'GET', asking\.signal/);

  const hebron = city('hebron');
  const ramallah = city('ramallah');
  const hits = [
    { name: 'ميدان المنارة', latitude: ramallah.latitude, longitude: ramallah.longitude },
    { name: 'دوار المنارة', latitude: hebron.latitude, longitude: hebron.longitude },
  ];
  assert.equal(rerankLocalHits(hits, hebron)[0].name, 'دوار المنارة', 'Hebron GPS user gets Hebron Manara #1');
  assert.equal(rerankLocalHits(hits, null)[0].name, 'ميدان المنارة', 'null origin preserves server order');
  assert.equal(rerankLocalHits(hits, { latitude: Number.NaN, longitude: 35.1 })[0].name, 'ميدان المنارة', 'non-finite origin preserves order');
  const sameCity = [
    { name: 'First relevant', latitude: ramallah.latitude, longitude: ramallah.longitude },
    { name: 'Second relevant', latitude: ramallah.latitude + 0.001, longitude: ramallah.longitude },
  ];
  assert.equal(rerankLocalHits(sameCity, ramallah)[0].name, 'First relevant', 'same-city relevance order is preserved');
}

// 3. 44x44 px POI tap hit box and closest-POI selection in public/map.html.
{
  const html = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
  const start = html.indexOf('const HEBREW =');
  const end = html.indexOf('const followOffset =');
  assert.ok(start > 0 && end > start);
  let queriedBox = null;
  const sent = [];
  const features = [
    { properties: { 'name:ar': 'مقهى بعيد', class: 'cafe' }, geometry: { type: 'Point', coordinates: [35.202, 31.902] } },
    { properties: { 'name:ar': 'صيدلية قريبة', class: 'pharmacy' }, geometry: { type: 'Point', coordinates: [35.2001, 31.9001] } },
  ];
  const map = {
    getStyle: () => ({ layers: [{ id: 'poi_r1', type: 'symbol' }] }),
    queryRenderedFeatures: box => { queriedBox = box; return features; },
    project: ([lng]) => lng > 35.201 ? { x: 118, y: 118 } : { x: 101, y: 101 },
  };
  const ctx = { map, config: { language: 'ar' }, send: m => sent.push(m), validPoint: p => Number.isFinite(p.latitude) && Number.isFinite(p.longitude) };
  runInNewContext(`${html.slice(start, end)} globalThis.tap = placeTap;`, ctx);
  ctx.tap({ point: { x: 100, y: 100 }, lngLat: { lat: 31.9, lng: 35.2 } });
  assert.deepEqual(JSON.parse(JSON.stringify(queriedBox)), [[78, 78], [122, 122]], 'POI tap box is 44x44 px (+/- 22px)');
  assert.equal(sent[0]?.name, 'صيدلية قريبة', 'closest named POI inside the 44px box wins');
}

// 4. Arabic-first place hygiene & street segment deduplication.
{
  const ramallah = city('ramallah');
  const arPin = pinLabel(ramallah, 'ar');
  assert.ok(/[\u0600-\u06FF]/.test(arPin.name), `Arabic pin label must contain Arabic script: ${arPin.name}`);

  // Street segment dedupe: same-name streets within 3.5 km should not repeat in suggestions.
  const streetHits = suggestPlaces('شارع', 'ar', ramallah, 8);
  const seenStreetKeys = new Set();
  for (const h of streetHits) {
    if (h.kind !== 'street') continue;
    const k = foldPlace(h.name);
    assert.ok(!seenStreetKeys.has(k), `duplicate street segment returned in same town: ${h.name}`);
    seenStreetKeys.add(k);
  }
}

// A nearer OSM point without an Arabic name cannot suppress a usable Arabic contribution.
{
  const { places } = JSON.parse(gunzipSync(readFileSync(new URL('../server/data/places-ps.json.gz', import.meta.url))));
  const latin = places.find(([ar, en, latitude, longitude, kind, , , , , , , id]) => {
    if (!id || !en || /[\u0600-\u06FF]/.test(ar) || kind === 'town' || kind === 'area') return false;
    const point = { latitude, longitude };
    return servedCity(point) && servedCity(point) === servedCity({ latitude: latitude + 0.00001, longitude })
      && pinLabel(point, 'en').placeKey === 'osm:' + id && pinLabel(point, 'ar').placeKey !== 'osm:' + id;
  });
  assert.ok(latin, 'fixture has a served Latin-only point of interest');
  const [, , latitude, longitude] = latin;
  const approved = { id: 44, name_ar: 'مخبز الحي', name_en: 'Bakery', city: servedCity({ latitude, longitude }),
    lat: latitude + 0.00001, lng: longitude, phone: '', website: '', hours: '', note: '' };
  const routes = new Map();
  registerPlaceIndexRoutes((_, path, handler) => routes.set(path, handler), {
    limit: async () => {}, limitKey: String, all: async () => [approved],
    fail: (status, code) => { throw Object.assign(new Error(code), { status, code }); },
  });
  const reverse = (at, lang) => routes.get('/api/places/reverse')({ user: { id: 1 }, query: new URLSearchParams({ at, lang }) });
  for (const at of [',', '31.9,', ' ,35.2', '31.9,35.2,0', '31.9,Infinity'])
    await assert.rejects(reverse(at, 'ar'), { status: 400, code: 'invalid_location' });
  const at = latitude + ',' + longitude;
  assert.equal((await reverse(at, 'ar')).name, approved.name_ar);
  assert.equal((await reverse(at, 'en')).placeKey, 'osm:' + latin[11], 'the closer English label is still eligible');
}

// 5. Guarded onLayout setters avoid redundant state updates.
for (const [rel, pattern] of [
  ['src/pin-sheet.tsx', /setTopHeight\(prev => prev === h \? prev : h\)/],
  ['src/route-preview.tsx', /setBox\(prev => prev\.w === nw && prev\.h === nh \? prev : \{ w: nw, h: nh \}\)/],
  ['src/map-host.tsx', /setHostHeight\(prev => prev === h \? prev : h\)/],
  ['src/app/(customer)/index.tsx', /setSceneHeight\(prev => prev === e\.nativeEvent\.layout\.height \? prev : e\.nativeEvent\.layout\.height\)/],
  ['src/app/driver/index.tsx', /setTopBar\(prev => prev === h \? prev : h\)/],
  ['src/app/order/[id].tsx', /setTopBar\(prev => prev === h \? prev : h\)/],
]) {
  const src = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  assert.match(src, pattern, `${rel} guards onLayout state update`);
}

console.log('map-place-hygiene-p1: ok');
