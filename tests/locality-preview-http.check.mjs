// Standalone PR #291 HTTP gate: node tests/locality-preview-http.check.mjs (Node 24, isolated test runner).
// Same real API process and build, two synthetic customers. Do not point this at an external server.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { suggestPlaces } from '../server/domain/place-index.ts';
import { city, servedCity } from '../src/model.ts';
import { startApiProcess } from './support/api-process.mjs';
import { apiCaller } from './support/api.mjs';

// Reviewed identities from place-index.test.mjs. Service city, not governorate, determines the tariff.
const localities = [
  ['osm:n432262247', 'خرائب أم اللحم', 'Kharayib Umm Al Lahim', 'town', 31.83822, 35.09553, 'ramallah',
    'محافظة القدس', 'Jerusalem Governorate', ['Kharayib Umm al Lahm']],
  ['osm:n333120212', 'جلجيليا', 'Gelgillia', 'town', 32.02801, 35.2293, 'salfit',
    'محافظة رام الله والبيرة', 'Ramallah and Al-Bireh Governorate', ['Jiljiliya']],
  ['osm:n4240608097', 'خربة الدير', 'Khirbat a-Dar', 'area', 31.6556, 35.02599, 'hebron',
    'محافظة الخليل', 'Hebron Governorate', ['Khirbat ad Dayr', 'Khirbet ad Deir']],
  ['osm:n5455425186', 'خشم الدرج', 'Khashem al Daraj', 'town', 31.41824, 35.23814, 'hebron',
    'محافظة الخليل', 'Hebron Governorate', ['Khashm ad Daraj']],
  // 15 Dec: reviewed bilingual label for the generic archive English label "Wadi" (PCBS Jenin 010400, CEC 2023).
  ['osm:n8261457551', 'وادي دعوق', 'Wadi', 'area', 32.39324, 35.22191, 'jenin',
    'محافظة جنين', 'Jenin Governorate', ["Wadi Du'uq", 'Wadi Duuq', "Wadi Du'oq", 'Wadi Duoq'], { ar: 'وادي دعوق', en: "Wadi Du'uq" }],
];
const invalidFlags = [['0'], [''], ['true'], ['01'], ['1 '], ['1', '0'], ['0', '1'], ['1', '1']];
const point = ({ latitude, longitude }) => ({ latitude, longitude });

// The process harness binds only loopback, clears inherited database/OSRM settings and closes registration.
// Seed synthetic customers on its disposable SQLite database just as in commands-sqlite.mjs.
function customers(path) {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=2000');
    return ['0599700011', '0599700012'].map(phone => {
      const id = db.prepare("INSERT INTO users(phone,name,password,role,status,created_at) VALUES(?,'Synthetic','','customer','active',?)")
        .run(phone, Date.now()).lastInsertRowid;
      const token = randomBytes(32).toString('hex');
      db.prepare('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)')
        .run(createHash('sha256').update(token).digest('hex'), id, Date.now());
      return token;
    });
  } finally { db.close(); }
}

const dir = mkdtempSync(join(tmpdir(), 'wind-locality-preview-'));
const path = join(dir, 'synthetic.sqlite');
let api;
try {
  api = await startApiProcess({ DB_PATH: path, WIND_PROFILE_SWITCHING: '0', WIND_MIN_CLIENT_BUILD: '', WIND_SQLITE_QUOTES: '0' });
  const [legacyToken, previewToken] = customers(path);
  const noBuild = apiCaller(() => api.base);
  const call = apiCaller(() => api.base, (url, init) => fetch(url, {
    ...init, headers: { ...init.headers, 'X-Wind-Client': '10117' }, redirect: 'error', signal: AbortSignal.timeout(30_000),
  }));
  const suggest = (q, lang, token, flags = [], client = call) => {
    const query = new URLSearchParams({ q, lang });
    for (const flag of flags) query.append('localityPreview', flag);
    return client('/places/suggest?' + query, { token });
  };

  for (const [key, ar, en, kind, lat, lng, service, detailAr, detailEn, aliases, reviewed] of localities) {
    for (const lang of ['ar', 'en']) {
      const label = key + ' / ' + lang;
      let canonical, aliasHit;
      // A row with a reviewed label keeps its archive English name out of the query list: it is generic.
      for (const q of [ar, ...(reviewed ? [] : [en]), ...aliases]) {
        // Independent unflagged reader in the parent process. Empty DB: no approved overlays or withdrawals.
        const expected = { hits: suggestPlaces(q, lang, null, 64).slice(0, 8) };
        const [legacy, opted, headerless, ...malformed] = await Promise.all([
          suggest(q, lang, legacyToken), suggest(q, lang, previewToken, ['1']),
          suggest(q, lang, legacyToken, [], noBuild),
          ...invalidFlags.map(flags => suggest(q, lang, previewToken, flags)),
        ]);
        assert.deepEqual(legacy, expected, label + ' legacy ordered response for ' + q);
        assert.deepEqual(headerless, expected, label + ' legacy without build header for ' + q);
        malformed.forEach((body, i) => assert.deepEqual(body, expected, label + ' ' + q + ' rejects ' + JSON.stringify(invalidFlags[i])));
        if (q === ar) {
          canonical = legacy.hits[0];
          assert.deepEqual([canonical.placeKey, canonical.source, canonical.kind, canonical.name, canonical.detail, point(canonical), servedCity(canonical)],
            [key, 'osm', kind, lang === 'ar' ? ar : en, city(service)[lang], { latitude: lat, longitude: lng }, service], label);
        }
        if (aliases.includes(q)) {
          assert.ok(!legacy.hits.some(hit => hit.placeKey === key), label + ' legacy must not gain ' + q);
          aliasHit = opted.hits[0];
        }
        assert.deepEqual(Object.keys(opted), ['hits']);
        assert.ok(opted.hits.length <= 8);
        assert.equal(opted.hits.filter(hit => hit.placeKey === key).length, 1, label + ' canonical identity for ' + q);
        assert.deepEqual(opted.hits[0], { ...canonical, ...(reviewed ? { name: reviewed[lang] } : {}), detail: lang === 'ar' ? detailAr : detailEn },
          label + (reviewed ? ' only detail and the reviewed label change for ' : ' only detail changes for ') + q);
        assert.equal(servedCity(opted.hits[0]), service, label + ' service boundary for ' + q);
        // Even the client that just opted in reverts to legacy on its next request.
        assert.deepEqual(await suggest(q, lang, previewToken), expected, label + ' no sticky opt-in for ' + q);
      }

      // Synthetic confirmed points only. Test the standard small-parcel estimate, never an order or live routing.
      for (const [pickupCity, price] of [[service, 10], ['tulkarm', 20]]) {
        for (const [token, hit] of [[legacyToken, canonical], [previewToken, aliasHit]]) {
          const quote = await call('/price', { token, body: { service: 'parcel', option: 'small', shared: false,
            pickupCity, pickupPoint: point(city(pickupCity)), dropoffCity: servedCity(hit), dropoffPoint: point(hit) } });
          assert.deepEqual([quote.standard, quote.estimated, quote.price], [true, true, price], label + ' fare from ' + pickupCity);
        }
      }
      console.log(label + ': legacy, preview, ambiguous flags, service and local/inter-town parcel estimates passed');
    }
  }
} finally {
  try { await api?.stop(); } finally { rmSync(dir, { recursive: true, force: true }); }
}
