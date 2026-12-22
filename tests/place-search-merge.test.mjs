// Slice D: GET /api/places/search parallel smart-autocomplete merge, deduplication within 120 m, near ranking, and resilience.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mergeSearchHits, registerPlaceSearchRoutes } from '../server/domain/place-search.ts';
import { createPostcodeService } from '../server/domain/postcode.ts';

process.env.WIND_POSTCODE = 'on'; // off by default: only this suite's own stand-in service is asked

// 1. Pure merge helper: drops folded-name duplicates within 120 m, keeps namesakes > 120 m away and distinct neighbours, drops outside served area.
{
  const base = [{ name: 'صيدلية النور', detail: 'طولكرم', latitude: 32.3104, longitude: 35.0286 }];
  const extra = [
    { name: 'صيدليه النور', detail: 'طولكرم', latitude: 32.3108, longitude: 35.0289 }, // ~53 m, same folded name -> drop
    { name: 'صيدلية النور', detail: 'رام الله', latitude: 31.9038, longitude: 35.2034 }, // namesake in Ramallah -> keep
    { name: 'مخبز النور', detail: 'طولكرم', latitude: 32.3105, longitude: 35.0287 }, // ~15 m, different name -> keep
    { name: 'Tel Aviv Spot', detail: 'Tel Aviv', latitude: 32.0853, longitude: 34.7818 }, // outside served area -> drop
  ];
  const merged = mergeSearchHits(base, extra);
  assert.deepEqual(merged.map(h => h.name), ['صيدلية النور', 'صيدلية النور', 'مخبز النور']);
  assert.equal(merged[1].detail, 'رام الله');
}

// 2. HTTP integration with fake Nominatim + fake postcode smart-autocomplete.
let autoMode = 'normal';
const nominatim = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([
    { lat: '32.3104', lon: '35.0286', name: 'بنك فلسطين', address: { road: 'شارع باريس' } },
    { lat: '31.9038', lon: '35.2034', name: 'دوار المنارة', address: { road: 'وسط البلد' } },
  ]));
});
const postcodeUpstream = createServer((req, res) => {
  if (autoMode === 'error') {
    res.writeHead(500).end('error');
    return;
  }
  if (autoMode === 'timeout') {
    req.on('close', () => { if (!res.writableEnded) res.destroy(); });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
    status: 200,
    data: [
      { type: 'postal', nameAr: '3000233', latitude: null, longitude: null }, // postal row without coords -> skipped
      { type: 'place', nameAr: 'بنك فلسطين', nameEn: 'Bank of Palestine', localityAr: 'طولكرم', locality: 'Tulkarem', latitude: 32.3106, longitude: 35.0287 }, // ~24 m duplicate -> dropped
      { type: 'place', nameAr: 'مستشفى ثابت ثابت', nameEn: 'Thabet Thabet Hospital', localityAr: 'طولكرم', locality: 'Tulkarem', latitude: 32.3125, longitude: 35.0275 }, // unique served hit -> merged
      { type: 'place', nameAr: 'خارج الخدمة', nameEn: 'Outside', localityAr: 'تل أبيب', locality: 'Tel Aviv', latitude: 32.0853, longitude: 34.7818 }, // outside -> skipped
    ],
  }));
});

await new Promise(resolve => nominatim.listen(0, '127.0.0.1', resolve));
await new Promise(resolve => postcodeUpstream.listen(0, '127.0.0.1', resolve));

const nomUrl = `http://127.0.0.1:${nominatim.address().port}`;
const pcUrl = `http://127.0.0.1:${postcodeUpstream.address().port}/api/postalcode`;

try {
  const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
  const guards = { fail, limit: async () => {}, limitKey: id => `ps:${id}` };

  // Happy path: merged, deduplicated within 120 m, ranked by `near` (near Tulkarm puts Tulkarm hits before Ramallah).
  const handlers = new Map();
  const svc = createPostcodeService({ baseUrl: pcUrl, autocompleteTimeoutMs: 500 });
  registerPlaceSearchRoutes((m, p, h) => handlers.set(`${m} ${p}`, h), guards, nomUrl, svc.smartAutocomplete);
  const search = handlers.get('GET /api/places/search');

  const res = await search({
    user: { id: 1 },
    query: new URLSearchParams({ q: 'فلسطين', lang: 'ar', near: '32.3116,35.0279' }),
  });
  assert.deepEqual(res.hits.map(h => h.name), ['مستشفى ثابت ثابت', 'بنك فلسطين', 'دوار المنارة'],
    'duplicates within 120 m merged, postal/outside rows dropped, and results ranked by near');

  // Upstream smart-autocomplete failure leaves Nominatim hits completely untouched.
  for (const mode of ['error', 'timeout']) {
    autoMode = mode;
    const h2 = new Map();
    const failingSvc = createPostcodeService({ baseUrl: pcUrl, autocompleteTimeoutMs: 100 });
    registerPlaceSearchRoutes((m, p, h) => h2.set(`${m} ${p}`, h), guards, nomUrl, failingSvc.smartAutocomplete);
    const search2 = h2.get('GET /api/places/search');
    const fallback = await search2({
      user: { id: 2 },
      query: new URLSearchParams({ q: `test-${mode}`, lang: 'ar', near: '31.9038,35.2034' }),
    });
    assert.deepEqual(fallback.hits.map(h => h.name), ['دوار المنارة', 'بنك فلسطين'],
      `smart-autocomplete ${mode} leaves Nominatim hits untouched and ranked`);
  }

  console.log('Place search smart-autocomplete merge tests passed');
} finally {
  await Promise.all([
    new Promise(resolve => nominatim.close(resolve)),
    new Promise(resolve => postcodeUpstream.close(resolve)),
  ]);
}
