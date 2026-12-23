// Slice D: Palestinian national postcode parser, landmark cleaner, and server proxy against a local fake upstream.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cleanPostcodeLandmark, formatPostcode, parsePostcode, postcodeDigits, spokenPostcode } from '../src/postcode.ts';
import { createPostcodeService, registerPostcodeRoutes } from '../server/domain/postcode.ts';

process.env.WIND_POSTCODE = 'on'; // off by default: only this suite's own stand-in service is asked

// 1. Pure parser / formatter / spoken reader (ASCII, Arabic-Indic, Extended Arabic-Indic, spaces, dashes, lowercase p).
assert.equal(parsePostcode('P3000233'), 'P3000233');
assert.equal(parsePostcode('p3000233'), 'P3000233');
assert.equal(parsePostcode('  p 300-0233 '), 'P3000233');
assert.equal(parsePostcode('P-300 02 33'), 'P3000233');
assert.equal(parsePostcode('P٣٠٠٠٢٣٣'), 'P3000233');
assert.equal(parsePostcode('p ٣٠٠-٠٢٣٣'), 'P3000233');
assert.equal(parsePostcode('P۳۰۰-۰۲۳۳'), 'P3000233');
assert.equal(parsePostcode('\u2066P3000233\u2069'), 'P3000233');
assert.equal(formatPostcode('p 600-8102'), 'P6008102');
assert.equal(postcodeDigits('p ٦٠٠-٨١٠٢'), '6008102');
assert.equal(spokenPostcode('p300-0233'), 'P 3 0 0 0 2 3 3');
for (const bad of ['', '   ', '3000233', 'P300023', 'P30002334', 'Q3000233', 'P300023A', null, undefined, 3000233]) {
  assert.equal(parsePostcode(bad), null, `invalid postcode must return null: ${String(bad)}`);
}

// 2. Landmark cleaner: useful tail after governorate & town, doubled spaces & "Square Street" cleaned, <= 90 chars, '' on town-only.
assert.equal(
  cleanPostcodeLandmark('رام الله والبيرة, رام الله, بالقرب من بنك فلسطين - دوار المنارة'),
  'بالقرب من بنك فلسطين - دوار المنارة',
);
assert.equal(
  cleanPostcodeLandmark('Ramallah and AlBireh, Ramallah, near Bank of Palestine - Al-Manara Square  Street'),
  'near Bank of Palestine - Al-Manara Square',
);
assert.equal(cleanPostcodeLandmark('Tulkarem, Tulkarem'), '');
assert.equal(cleanPostcodeLandmark('Ramallah and AlBireh, Ramallah, Ramallah', { townEn: 'Ramallah' }), '');
assert.equal(cleanPostcodeLandmark('طولكرم، طولكرم، طولكرم', { townAr: 'طولكرم' }), '');
const longTail = cleanPostcodeLandmark(`Ramallah and AlBireh, Ramallah, ${'near Central Hospital '.repeat(8)}`);
assert.ok(longTail.length > 0 && longTail.length <= 90, `landmark capped at 90 chars, got ${longTail.length}`);

// 3. Rejects non-HTTPS non-loopback POSTCODE_URL.
assert.throws(() => createPostcodeService({ baseUrl: 'http://postcode.palestine.ps/api/postalcode' }), /https/);

// 4. Local fake upstream server for server/domain/postcode.ts.
let mode = 'normal';
let hits = [];
let slowHold = null;
const upstream = createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  hits.push({ path: u.pathname, query: u.searchParams.toString(), headers: { ...req.headers } });

  if (mode === 'redirect') {
    res.writeHead(302, { Location: 'http://127.0.0.1/elsewhere' }).end();
    return;
  }
  if (mode === 'garbage') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{not valid json!!!');
    return;
  }
  if (mode === 'oversized') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 200, data: 'x'.repeat(40_000) }));
    return;
  }
  if (mode === 'timeout') {
    // Deliberately never respond until aborted.
    req.on('close', () => { if (!res.writableEnded) res.destroy(); });
    return;
  }
  if (mode === 'error500') {
    res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'boom' }));
    return;
  }
  if (mode === 'hold') {
    const finish = () => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          status: 200,
          data: { governorate: 'Tulkarem', locality: 'Tulkarem', localityAr: 'طولكرم', location: [32.310249, 35.028572], postal: '3000233' },
          distance: 16,
        }));
      }
    };
    const prev = slowHold;
    slowHold = () => { prev?.(); finish(); };
    req.on('close', () => { if (!res.writableEnded) res.destroy(); });
    return;
  }

  if (u.pathname === '/api/postalcode/reverse-geocode/postal') {
    const lat = Number(u.searchParams.get('latitude'));
    if (Math.abs(lat - 32.3104) < 0.001) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        status: 200, message: 'Success',
        data: { governorate: 'Tulkarem', governorateAr: 'طولكرم', id: '139048', locality: 'Tulkarem', localityAr: 'طولكرم', location: [32.310249, 35.028572], postal: '3000233' },
        distance: 16,
      }));
      return;
    }
    if (Math.abs(lat - 32.315) < 0.001) {
      // > 60 m away: must be rejected as null.
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        status: 200, message: 'Success',
        data: { governorate: 'Tulkarem', locality: 'Tulkarem', localityAr: 'طولكرم', location: [32.315, 35.0286], postal: '3000999' },
        distance: 75,
      }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 200, data: null }));
    return;
  }
  if (u.pathname === '/api/postalcode/reverse-geocode/place') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      status: 200,
      data: {
        ar: 'طولكرم, طولكرم, بالقرب من دوار جمال عبد الناصر',
        en: 'Tulkarem, Tulkarem, near Jamal Abdel Nasser Square  Street',
      },
    }));
    return;
  }
  if (u.pathname === '/api/postalcode/search') {
    const key = u.searchParams.get('key');
    if (key === '6008102') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        status: 200,
        data: [{ governorate: 'Ramallah and AlBireh', locality: 'Ramallah', localityAr: 'رام الله', location: [31.905023, 35.203974], postal: '6008102' }],
      }));
      return;
    }
    if (key === '9999999') {
      // Fuzzy upstream reply for unknown code: must NOT be accepted.
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        status: 200,
        data: [{ governorate: 'Ramallah and AlBireh', locality: 'Ramallah', localityAr: 'رام الله', location: [31.905023, 35.203974], postal: '9999989' }],
      }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 200, data: [] }));
    return;
  }
  res.writeHead(404).end();
});

await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
const upstreamBase = `http://127.0.0.1:${upstream.address().port}/api/postalcode`;

try {
  let clock = 1_700_000_000_000;
  let enabled = true;
  const svc = createPostcodeService({
    baseUrl: upstreamBase,
    enabled: () => enabled,
    timeoutMs: 200,
    now: () => clock,
  });

  // Reverse hit + header hygiene + landmark cleaning.
  hits = [];
  const revAr = await svc.reverse({ latitude: 32.3104, longitude: 35.0286 }, 'ar');
  assert.deepEqual(revAr, { postcode: 'P3000233', landmark: 'بالقرب من دوار جمال عبد الناصر', metres: 16 });
  assert.equal(hits.length, 2);
  assert.equal(hits[0].headers['user-agent'], 'Wind/1.0 (delivery app; small pilot)');
  assert.equal(hits[0].headers.authorization, undefined);
  assert.equal(hits[0].headers.cookie, undefined);

  // Cached hit serves without calling upstream (even at 5-decimal match).
  hits = [];
  assert.deepEqual(await svc.reverse({ latitude: 32.310401, longitude: 35.028601 }, 'ar'), revAr);
  assert.equal(hits.length, 0, 'cached reverse hit makes no upstream call');

  // English landmark cleaned of "Square  Street".
  const revEn = await svc.reverse({ latitude: 32.3104, longitude: 35.0286 }, 'en');
  assert.deepEqual(revEn, { postcode: 'P3000233', landmark: 'near Jamal Abdel Nasser Square', metres: 16 });

  // > 60 m rejected -> null.
  assert.deepEqual(await svc.reverse({ latitude: 32.315, longitude: 35.0286 }, 'ar'), { postcode: null, landmark: '', metres: null });

  // Upstream null -> cached for 1 day.
  hits = [];
  assert.deepEqual(await svc.reverse({ latitude: 32.311, longitude: 35.028 }, 'ar'), { postcode: null, landmark: '', metres: null });
  assert.equal(hits.length, 1);
  assert.deepEqual(await svc.reverse({ latitude: 32.311, longitude: 35.028 }, 'ar'), { postcode: null, landmark: '', metres: null });
  assert.equal(hits.length, 1, 'null answer is cached for 1 day');

  // Outside served area makes ZERO upstream calls (Tel Aviv, Taybeh Israel, desert).
  hits = [];
  for (const outside of [{ latitude: 32.0853, longitude: 34.7818 }, { latitude: 30.8, longitude: 35.1 }, { latitude: 31.5017, longitude: 34.4668 }]) {
    assert.deepEqual(await svc.reverse(outside, 'ar'), { postcode: null, landmark: '', metres: null });
  }
  assert.equal(hits.length, 0, 'outside served area never calls upstream');

  // Exact match vs fuzzy match in by-postcode.
  assert.deepEqual(await svc.lookup('p ٦٠٠-٨١٠٢', 'ar'), {
    postcode: 'P6008102', latitude: 31.905023, longitude: 35.203974, town: 'رام الله',
  });
  assert.deepEqual(await svc.lookup('P6008102', 'en'), {
    postcode: 'P6008102', latitude: 31.905023, longitude: 35.203974, town: 'Ramallah',
  });
  assert.equal(await svc.lookup('P9999999', 'ar'), null, 'fuzzy upstream match 9999989 must be rejected');

  // Switched off.
  enabled = false;
  hits = [];
  assert.deepEqual(await svc.reverse({ latitude: 32.3108, longitude: 35.028 }, 'ar'), { postcode: null, landmark: '', metres: null });
  await assert.rejects(() => svc.lookup('P6008103', 'ar'), /postcode_unavailable/);
  assert.equal(hits.length, 0, 'kill switch prevents upstream calls');
  enabled = true;

  // Timeout, oversized body, garbage JSON, redirect refused — each on fresh service so breaker counts cleanly.
  for (const [label, badMode] of [['timeout', 'timeout'], ['oversized', 'oversized'], ['garbage', 'garbage'], ['redirect', 'redirect']]) {
    const fresh = createPostcodeService({ baseUrl: upstreamBase, timeoutMs: 120, now: () => clock });
    mode = badMode;
    assert.deepEqual(await fresh.reverse({ latitude: 32.3104, longitude: 35.0286 }, 'ar'), { postcode: null, landmark: '', metres: null }, `${label} reverse returns null`);
    await assert.rejects(() => fresh.lookup('P6008102', 'ar'), /postcode_unavailable/, `${label} lookup fails with 503`);
  }

  // Circuit breaker: 5 consecutive failures open breaker for 2 min, then closes on success after 2 min.
  mode = 'error500';
  let breakerClock = 2_000_000_000_000;
  const breakerSvc = createPostcodeService({ baseUrl: upstreamBase, timeoutMs: 200, now: () => breakerClock });
  hits = [];
  for (let i = 0; i < 5; i++) {
    await breakerSvc.reverse({ latitude: 32.3104 + i * 0.001, longitude: 35.0286 }, 'ar');
  }
  assert.equal(hits.length, 5, '5 distinct failures hit upstream');
  // 6th distinct point must not call upstream while breaker is open.
  await breakerSvc.reverse({ latitude: 32.319, longitude: 35.0286 }, 'ar');
  assert.equal(hits.length, 5, 'open circuit breaker stops upstream calls');
  // Advance 2 minutes + 1 ms and restore upstream -> half-open succeeds and closes breaker.
  breakerClock += 2 * 60_000 + 1;
  mode = 'normal';
  const recovered = await breakerSvc.reverse({ latitude: 32.3104, longitude: 35.0286 }, 'ar');
  assert.equal(recovered.postcode, 'P3000233', 'breaker closes after 2 minutes when upstream recovers');
  assert.equal(hits.length, 7, 'half-open called postal + place');

  // Single-flight: 3 concurrent identical lookups trigger only 1 upstream call.
  mode = 'hold';
  slowHold = null;
  const sfSvc = createPostcodeService({ baseUrl: upstreamBase, timeoutMs: 2000, now: () => clock });
  hits = [];
  const p1 = sfSvc.reverse({ latitude: 32.3104, longitude: 35.0286 }, 'ar');
  const p2 = sfSvc.reverse({ latitude: 32.3104, longitude: 35.0286 }, 'ar');
  const p3 = sfSvc.reverse({ latitude: 32.3104, longitude: 35.0286 }, 'ar');
  await new Promise(r => setTimeout(r, 40));
  assert.equal(hits.length, 1, 'single-flight collapses concurrent identical keys to 1 upstream request');
  mode = 'normal';
  slowHold?.();
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(r1.postcode, 'P3000233');
  assert.deepEqual(r2, r1);
  assert.deepEqual(r3, r1);

  // Max 4 in flight across the server: 5th distinct call fails fast without calling upstream.
  mode = 'hold';
  slowHold = null;
  const capSvc = createPostcodeService({ baseUrl: upstreamBase, timeoutMs: 2000, now: () => clock });
  hits = [];
  const four = [0, 1, 2, 3].map(i => capSvc.reverse({ latitude: 32.3104 + i * 0.001, longitude: 35.0286 }, 'ar'));
  await new Promise(r => setTimeout(r, 40));
  assert.equal(hits.length, 4);
  const fifth = await capSvc.reverse({ latitude: 32.315, longitude: 35.0286 }, 'ar');
  assert.equal(fifth.postcode, null);
  assert.equal(hits.length, 4, '5th distinct call rejected at maxInFlight=4 without hitting upstream');
  mode = 'normal';
  slowHold?.();
  await Promise.all(four);

  // Route handlers: validation + 404 + rate limit hook.
  const handlers = new Map();
  let limited = 0;
  const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
  registerPostcodeRoutes((m, p, h) => handlers.set(`${m} ${p}`, h), {
    fail,
    limit: async () => { limited += 1; },
    limitKey: id => `postcode:${id}`,
  }, svc);
  const revHandler = handlers.get('GET /api/places/postcode');
  const byHandler = handlers.get('GET /api/places/by-postcode');
  await assert.rejects(() => revHandler({ user: { id: 1 }, query: new URLSearchParams({ at: 'bad' }) }), e => e.status === 400);
  await assert.rejects(() => byHandler({ user: { id: 1 }, query: new URLSearchParams({ code: '1234567' }) }), e => e.status === 400);
  await assert.rejects(() => byHandler({ user: { id: 1 }, query: new URLSearchParams({ code: 'P9999999' }) }), e => e.status === 404 && e.code === 'not_found');
  const okHit = await byHandler({ user: { id: 1 }, query: new URLSearchParams({ code: 'P6008102', lang: 'en' }) });
  assert.equal(okHit.town, 'Ramallah');
  assert.ok(limited >= 2, 'rate limit guard invoked on postcode endpoints');

  console.log('Postcode parser, landmark cleaner and proxy tests passed');
} finally {
  await new Promise(resolve => upstream.close(resolve));
}
