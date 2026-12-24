import assert from 'node:assert/strict';

// GEO-03: shared locations. Plus Code vectors are from the Open Location Code test data
// (google/open-location-code test_data: decodingTests, encodingTests, shortCodeTests, validityTests).
const { parseSharedLocation, parseIncomingShareText, incomingShareBookPath, decodePlusCode, plusCodeArea, encodePlusCode, recoverPlusCode, isAllowedMapHost } = await import('../src/shared-location.ts');
const { LIVE_FIX_FRESH_MS, LIVE_FIX_STALE_MS, PUBLIC_FIX_RETENTION_MS, locationState, publicEtaRemainingMs, retainedPublicFix } = await import('../src/location-state.ts');
const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const pointOf = text => parseSharedLocation(text)?.point;
const TULKARM = { latitude: 32.3116, longitude: 35.0279 };
const RAMALLAH = { latitude: 31.9038, longitude: 35.2034 };

// Coordinates: decimal pairs, comma or space, Arabic-Indic digits and the Arabic decimal and comma marks.
for (const good of ['32.3116, 35.0279', '32.3116 35.0279', '32.3116,35.0279', '٣٢٫٣١١٦، ٣٥٫٠٢٧٩', '٣٢٫٣١١٦ ٣٥٫٠٢٧٩', '32.3116 , 35.0279']) {
  assert.deepEqual(pointOf(good), TULKARM, good);
  assert.equal(parseSharedLocation(good).source, 'coordinates', good);
}
// Out of range, and outside the one served area (Haifa is 50 km from Tulkarm and Qalqilya).
assert.deepEqual(parseSharedLocation('95.0, 35.0'), { error: 'out_of_range' });
assert.deepEqual(parseSharedLocation('32.3, 185.0'), { error: 'out_of_range' });
assert.deepEqual(parseSharedLocation('32.7940, 34.9896'), { error: 'outside_area' });
assert.deepEqual(parseSharedLocation('31.5017, 34.4668'), { error: 'outside_area' });
// Ordinary search text is not a location, and neither is a pair still being typed.
for (const text of ['', '   ', 'Ramallah', 'بيت لحم', '12 34', '32.3, 35', '+972597127547', '849VCWC8+R']) assert.equal(parseSharedLocation(text), null, text);

// Google Maps links: the @ path form and the q=, ll= and query= forms, on google.com, its regional hosts and maps.google.com.
assert.deepEqual(pointOf('https://www.google.com/maps/place/Ramallah/@31.9038,35.2034,17z/data=!3m1'), RAMALLAH);
assert.deepEqual(pointOf('https://maps.google.com/?q=32.3116,35.0279'), TULKARM);
assert.deepEqual(pointOf('https://www.google.ps/maps?ll=32.2211,35.2544'), { latitude: 32.2211, longitude: 35.2544 });
assert.deepEqual(pointOf('https://google.com.ps/maps/search/?api=1&query=31.9038,35.2034'), RAMALLAH);
assert.equal(parseSharedLocation('https://www.google.com/maps/@31.9038,35.2034,17z').source, 'map_link');
// Not a plain Maps link, so ordinary search text: other hosts, plain http, a Google page that is not a map, a port, credentials.
for (const text of ['https://evil.example/maps/@31.9038,35.2034,17z', 'http://www.google.com/maps/@31.9038,35.2034,17z', 'https://www.google.com/search?q=32.31,35.02', 'https://google.evil.example/maps/@31.9038,35.2034,17z', 'https://www.google.com:8443/maps/@31.9038,35.2034,17z', 'https://user@www.google.com/maps/@31.9038,35.2034,17z'])
  assert.equal(parseSharedLocation(text), null, text);
// A Maps link that names no point is reported; a point outside the served area is refused.
assert.deepEqual(parseSharedLocation('https://www.google.com/maps'), { error: 'bad_link' });
assert.deepEqual(parseSharedLocation('https://www.google.com/maps/@32.7940,34.9896,17z'), { error: 'outside_area' });
// Short links are not read here; the server follows them. A bare host still being typed is not a link yet.
assert.deepEqual(parseSharedLocation('https://maps.app.goo.gl/AbC123'), { shortLink: 'https://maps.app.goo.gl/AbC123' });
assert.deepEqual(parseSharedLocation('maps.app.goo.gl/AbC123'), { shortLink: 'https://maps.app.goo.gl/AbC123' });
assert.deepEqual(parseSharedLocation('https://goo.gl/maps/AbC123'), { shortLink: 'https://goo.gl/maps/AbC123' });
assert.equal(parseSharedLocation('https://maps.app.goo.gl/'), null);
assert.equal(parseSharedLocation('https://maps.app.goo.gl/AbC'), null); // a short code is six or more characters
assert.equal(parseSharedLocation('https://www.goog'), null);
assert.equal(parseSharedLocation('https://www.google.com/m'), null); // "/maps" still being typed
assert.equal(parseSharedLocation('Dr.Ahmed/clinic'), null);

// An explicit point is the target. The camera can be in another town; it must never override that target.
// The existing @/ll-only Google links above remain previewable and always require map confirmation.
for (const url of [
  'https://www.google.com/maps/@31.9038,35.2034,17z?api=1&query=32.3116%2C35.0279',
  'https://maps.google.com/?ll=31.9038,35.2034&q=32.3116,35.0279(Label)',
  'https://www.google.com/maps/dir/?api=1&origin=31.9038,35.2034&destination=32.3116%2C35.0279',
  'https://maps.apple.com/place?coordinate=32.3116,35.0279&name=Test',
  'https://maps.apple.com/directions?source=31.9038,35.2034&destination=32.3116,35.0279',
  'https://www.openstreetmap.org/?mlat=32.3116&mlon=35.0279#map=14/31.9038/35.2034',
  'openstreetmap.org/?mlon=35.0279&mlat=32.3116',
  'https://maps.apple.com/place?coordinate=' + encodeURIComponent('٣٢٫٣١١٦، ٣٥٫٠٢٧٩'),
]) assert.deepEqual(parseSharedLocation(url), { point: TULKARM, source: 'map_link' }, url);
for (const url of [
  'https://www.google.com/maps/@31.9038,35.2034,17z?query=32.7940,34.9896',
  'https://maps.apple.com/place?coordinate=32.7940,34.9896',
  'https://www.openstreetmap.org/?mlat=32.7940&mlon=34.9896',
]) assert.deepEqual(parseSharedLocation(url), { error: 'outside_area' }, url);
for (const url of [
  'https://maps.apple.com/frame?center=32.3116,35.0279',
  'https://maps.apple.com/place?coordinate=32.3116,35.0279oops',
  'https://maps.apple.com/place?coordinate=32.3116,35.0279&coordinate=31.9038,35.2034',
  'https://www.openstreetmap.org/?mlat=32.3116#map=14/31.9038/35.2034',
  'https://www.openstreetmap.org/?mlat=32.3116,35.0279&mlon=35.0279',
  'https://www.openstreetmap.org/?mlat=32.3116&mlon=35.0279&mlon=35.2034',
  'https://www.google.com/maps/dir/@32.3116,35.0279,15z?origin=31.9038,35.2034',
  'https://www.google.com/maps/@32.3116,35.0279,15z?query=not-a-coordinate',
  'https://maps.google.com/?q=32.3116,35.0279oops',
]) assert.deepEqual(parseSharedLocation(url), { error: 'bad_link' }, url);
// Recognising a locally pasted pin must not expand the network resolver's allowlist.
for (const host of ['maps.apple.com', 'openstreetmap.org', 'www.openstreetmap.org']) assert.equal(isAllowedMapHost(host), false);
for (const url of ['http://maps.apple.com/place?coordinate=32.3116,35.0279', 'https://user@maps.apple.com/place?coordinate=32.3116,35.0279',
  'https://maps.apple.com.example.org/place?coordinate=32.3116,35.0279', 'https://openstreetmap.org:8443/?mlat=32.3116&mlon=35.0279']) {
  assert.equal(parseSharedLocation(url), null);
}

// Allowlisted map hosts.
for (const host of ['google.com', 'www.google.com', 'google.ps', 'www.google.ps', 'google.co.il', 'google.com.ps', 'maps.google.com', 'maps.app.goo.gl', 'goo.gl'])
  assert.ok(isAllowedMapHost(host), host);
for (const host of ['google.com.evil.example', 'notgoogle.com', 'maps.google.evil.example', 'evil.example', 'www.google.com.au.evil.example', 'mail.google.com.evil.example'])
  assert.equal(isAllowedMapHost(host), false, host);
// Free-registration domains are not Google's, whatever the two letters say.
for (const host of ['google.tk', 'google.com.tk', 'google.ml', 'google.ga', 'google.cf', 'google.gq'])
  assert.equal(isAllowedMapHost(host), false, host);

// Full Plus Codes: the official cell bounds, padding, and the encoder back to the same code.
const cell = code => plusCodeArea(code);
const lo = [20.37, 2.782125], hi = [20.370125, 2.78225];
let area = cell('7FG49QCJ+2V');
near(area.latitudeLo, lo[0]); near(area.longitudeLo, lo[1]); near(area.latitudeHi, hi[0]); near(area.longitudeHi, hi[1]);
area = cell('7FG49QCJ+2VX'); // eleventh digit: the grid refines the cell
near(area.latitudeLo, 20.3701); near(area.longitudeLo, 2.78221875); near(area.latitudeHi, 20.370125); near(area.longitudeHi, 2.78225);
area = cell('7FG49Q00+'); // padded: the cell is 0.05 degrees
near(area.latitudeLo, 20.35); near(area.longitudeLo, 2.75); near(area.latitudeHi, 20.4); near(area.longitudeHi, 2.8);
// The Googleplex, Mountain View: 849VCWC8+R9 is 37.4220 N, 122.0841 W.
const plex = decodePlusCode('849VCWC8+R9');
near(plex.latitude, 37.422, 0.0002); near(plex.longitude, -122.0841, 0.0002);
assert.equal(encodePlusCode({ latitude: 37.422, longitude: -122.0841 }), '849VCWC8+R9');
assert.equal(encodePlusCode({ latitude: 0, longitude: 0 }), '6FG22222+22');
assert.equal(encodePlusCode({ latitude: 20.3700625, longitude: 2.7821875 }), '7FG49QCJ+2V');
// Full codes that are not codes: a letter outside the alphabet, a single trailing character, padding in the middle, out of range.
for (const bad of ['8FWC2345+G', '8FWC2300+G6', 'WC2345+G', '84900000+', 'FFFFFFFF+FF']) assert.equal(decodePlusCode(bad), null, bad);
// A Ramallah point, encoded to its full code, gives back the same cell.
const full = encodePlusCode(RAMALLAH);
assert.equal(full.length, 11);

// Short codes: the reference point supplies the leading characters (official shortCodeTests: 9C3W9QCJ+2VX from CJ+2VX).
const short = recoverPlusCode('CJ+2VX', { latitude: 51.3701125, longitude: -1.217765625 });
const wanted = decodePlusCode('9C3W9QCJ+2VX');
near(short.latitude, wanted.latitude); near(short.longitude, wanted.longitude);
// Official recovery edge: the nearest cell is off the earth, so the centre stays where it is (shortCodeTests: 2222+22 from CFX22222+22).
near(recoverPlusCode('2222+22', { latitude: 89.6, longitude: 0 }).latitude, 89.0000625);
// A short code is read against its town. Shortening the Ramallah code keeps the cell, so the town gives back the point.
const shortRamallah = full.slice(4); // four characters, the separator and two more
const recovered = pointOf(`${shortRamallah} Ramallah`);
near(recovered.latitude, decodePlusCode(full).latitude); near(recovered.longitude, decodePlusCode(full).longitude);
assert.deepEqual(pointOf(`${shortRamallah} رام الله`), recovered);
assert.equal(parseSharedLocation(`${shortRamallah} رام الله`).source, 'plus_code');
// A full code takes no town, and its locality is ignored.
assert.equal(parseSharedLocation(`${full} Ramallah`).source, 'plus_code');
// Refused: a short code with no town, with a town we do not serve, and a full code that names no place on the earth.
assert.deepEqual(parseSharedLocation('CWC8+R9'), { error: 'short_plus_code' });
// A bare separator is a phone number or a stray "+", not a place.
assert.equal(parseSharedLocation('+22 Ramallah'), null);
assert.equal(parseSharedLocation('+972 59 712 7547'), null);
// Town names match with spaces and hyphens dropped.
assert.equal(parseSharedLocation(`${shortRamallah} Ram Allah`).source, 'plus_code');
assert.deepEqual(parseSharedLocation(`${shortRamallah} Tel Aviv`), { error: 'short_plus_code' });
assert.deepEqual(parseSharedLocation(`${shortRamallah} Gaza`), { error: 'outside_area' });
assert.deepEqual(parseSharedLocation('FFFFFFFF+FF'), { error: 'bad_plus_code' });
// Full codes served by the app: a point on the Tulkarm side, and one outside the area.
assert.equal(parseSharedLocation(encodePlusCode(TULKARM)).source, 'plus_code');
assert.deepEqual(parseSharedLocation(encodePlusCode({ latitude: 32.794, longitude: 34.9896 })), { error: 'outside_area' });

assert.deepEqual([LIVE_FIX_FRESH_MS, LIVE_FIX_STALE_MS, PUBLIC_FIX_RETENTION_MS], [30_000, 60_000, 120_000]);
assert.deepEqual(locationState({ updatedAt: 1_000 }, 30_000), { ageSeconds: 29, stale: false, reconnecting: false });
assert.deepEqual(locationState({ updatedAt: 1_000 }, 61_000), { ageSeconds: 60, stale: true, reconnecting: false });
const fix = { updatedAt: 100_000 };
const route = { fixUpdatedAt: 100_000, eta: { serverTime: 100_000, validity: { expiresAt: 130_000 } } };
assert.equal(publicEtaRemainingMs(fix, undefined, route, 100_001, 0), 29_999, 'fresh public fix keeps ETA');
assert.equal(publicEtaRemainingMs(fix, undefined, route, 130_000, 0), 0, 'ETA expiry is strict');
assert.equal(retainedPublicFix(fix, 220_000), fix, 'public marker is retained through the retention window');
assert.equal(retainedPublicFix(fix, 220_001), null, 'public marker drops after retention');

// REA 07 (G-U-52): Android text/plain shares (bare links, coordinates, WhatsApp/Google Maps captions, unparseable text).
assert.deepEqual(parseIncomingShareText('31.9038, 35.2034'), { point: RAMALLAH, source: 'coordinates' });
assert.deepEqual(parseIncomingShareText('Dropped pin\nhttps://maps.app.goo.gl/AbC1234'), { shortLink: 'https://maps.app.goo.gl/AbC1234' });
assert.deepEqual(parseIncomingShareText('Al-Manara Square\nhttps://maps.google.com/?q=31.9038,35.2034'), { point: RAMALLAH, source: 'map_link' });
assert.deepEqual(parseIncomingShareText('Location: https://maps.google.com/?q=32.3116,35.0279.'), { point: TULKARM, source: 'map_link' });
assert.deepEqual(parseIncomingShareText('Hello from Ramallah, see you at 5'), { error: 'bad_link' });
assert.deepEqual(parseIncomingShareText('Two links https://maps.app.goo.gl/AbC1234 and https://maps.app.goo.gl/XyZ9876'), { error: 'bad_link' });
assert.deepEqual(parseIncomingShareText('https://www.google.com/maps/@31.9038,35.2034,17z https://www.google.com/maps/@32.3116,35.0279,17z'), { error: 'bad_link' });
assert.deepEqual(parseIncomingShareText('www.google.com/maps/@31.9038,35.2034,17z www.google.com/maps/@32.3116,35.0279,17z'), { error: 'bad_link' });
assert.deepEqual(parseIncomingShareText('https://maps.app.goo.gl/AbC1234 maps.app.goo.gl/XyZ9876'), { error: 'bad_link' });
assert.deepEqual(parseIncomingShareText('Pin (https://maps.app.goo.gl/AbC1234) maps.app.goo.gl/XyZ9876'), { error: 'bad_link' });
assert.deepEqual(parseIncomingShareText('Outside area\nhttps://maps.google.com/?q=32.7940,34.9896'), { error: 'outside_area' });
// Verify +native-intent.ts restricts getSharedPayloads to Android only (iOS throws without an app group in SDK 57).
const { readFileSync } = await import('node:fs');
const nativeIntentSrc = readFileSync(new URL('../src/app/+native-intent.ts', import.meta.url), 'utf8');
assert.match(nativeIntentSrc, /Platform\.OS === 'android'/, '+native-intent.ts must restrict incoming sharing to Android');
assert.equal(incomingShareBookPath('31.9038, 35.2034', 42), '/book?sharedLat=31.9038&sharedLng=35.2034&sharedSeq=42');
assert.equal(incomingShareBookPath('Dropped pin\nhttps://maps.app.goo.gl/AbC1234', 43), '/book?sharedLink=https%3A%2F%2Fmaps.app.goo.gl%2FAbC1234&sharedSeq=43');
assert.equal(incomingShareBookPath('not a location at all', 44), '/book?sharedError=bad_link&sharedSeq=44');

// Verify public app.config.js registers expo-sharing with Android text/plain SEND intent filter.
const { createRequire } = await import('node:module');
const req = createRequire(import.meta.url);
const baseExpo = req('../app.json').expo;
const prevApiUrl = process.env.EXPO_PUBLIC_API_URL;
const prevOwner = process.env.WIND_OWNER_APP;
delete process.env.WIND_OWNER_APP;
process.env.EXPO_PUBLIC_API_URL = 'https://windapp-ps.israelcentral.cloudapp.azure.com';
try {
  const publicCfg = req('../app.config.js')({ config: baseExpo });
  const sharingPlugin = publicCfg.plugins.find(p => Array.isArray(p) && p[0] === 'expo-sharing');
  assert.ok(sharingPlugin, 'public app.config.js enables expo-sharing');
  assert.deepEqual(sharingPlugin[1], { android: { enabled: true, singleShareMimeTypes: ['text/plain'] } });
  const { parseIntentFilters } = req('expo-sharing/plugin/build/android/parseIntentFilters');
  const filter = parseIntentFilters(sharingPlugin[1].android.singleShareMimeTypes, 'single');
  assert.equal(filter.action, 'android.intent.action.SEND');
  assert.equal(filter.category, 'android.intent.category.DEFAULT');
  assert.deepEqual(filter.data, [{ mimeType: 'text/plain' }]);
} finally {
  if (prevApiUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL; else process.env.EXPO_PUBLIC_API_URL = prevApiUrl;
  if (prevOwner === undefined) delete process.env.WIND_OWNER_APP; else process.env.WIND_OWNER_APP = prevOwner;
}

console.log('Shared location checks passed');
