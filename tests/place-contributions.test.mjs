// Moderated public place suggestions (WP18): who may submit, what is refused, admin-only moderation, takedown of a published
// place, the search and pin overlay, and account deletion detaching the author.
import assert from 'node:assert/strict';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { city } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-place-suggest-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
// Contact verification off (read once at import): production runs self-service with the flag unset, which has the same effect.
delete process.env.WIND_CONTACT_VERIFICATION_REQUIRED;
delete process.env.WIND_IDENTITY_MODE;
const { shutdown, server, db, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(() => base);

try {
  const tulkarm = city('tulkarm');
  const spot = { latitude: tulkarm.latitude + 0.001, longitude: tulkarm.longitude + 0.001 };
  const customer = await call('/auth/register', { body: { phone: '0599700001', name: 'Rana', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599700002', name: 'Driver', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call('/auth/register', { body: { phone: '0599700003', name: 'Admin', password: 'secret1' } });
  await promote('0599700003');
  const admin = (await call('/auth/login', { body: { phone: '0599700003', password: 'secret1' } })).token;
  const t = customer.token;
  const form = { city: 'tulkarm', ...spot, nameAr: 'مخبز الأمل', nameEn: 'Al-Amal Bakery', phone: '09 267 1234', website: 'amal-bakery.ps', hours: '06:00-22:00', consent: true };

  // Customers only. The contact rule is the server's own (WIND_CONTACT_VERIFICATION_REQUIRED, off in the pilot): a customer
  // without a verified phone may suggest a place, exactly as they may book.
  db.prepare('UPDATE users SET phone_verified_at = NULL WHERE id = ?').run(customer.user.id);
  assert.equal(db.prepare('SELECT phone_verified_at FROM users WHERE id = ?').get(customer.user.id).phone_verified_at, null);
  assert.equal((await call('/me/place-suggestions', { token: driver.token, body: form, expect: 403 })).error, 'forbidden');

  // Refused forms; none of them uses the hourly allowance.
  for (const bad of [{ consent: false }, { nameAr: '' }, { nameAr: 'اتصل 0599123456' }, { website: 'javascript:alert(1)' },
    { website: 'https://bank.ps@evil.example' }, { hours: '<b>9</b>' }, { phone: 'call me' }, { nameAr: 'Latin only' }, { hours: '9'.repeat(121) }, { website: `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(46)}.com` } /* 233 typed, 241 with https:// */,
    // WHATWG reads host bank.ps but Android's Uri reads evil.example; an e-mail and an IP address are not public web addresses.
    { website: 'https://bank.ps\\@evil.example' }, { website: 'info@eyecenter.ps' }, { website: 'http://212.14.238.196:81/LoginPage.aspx' }, { phone: '(((' },
    { nameAr: 'مخبز ０５９９１２３４５６' } /* fullwidth digits are a phone number too */])
    assert.equal((await call('/me/place-suggestions', { token: t, body: { ...form, ...bad }, expect: 400 })).error, bad.consent === false ? 'consent_required' : 'invalid_input');
  const far = city('jenin');
  assert.equal((await call('/me/place-suggestions', { token: t, body: { ...form, latitude: far.latitude, longitude: far.longitude }, expect: 400 })).error, 'invalid_location');

  // Hours with digit runs and a scheme-less website are accepted (the site becomes https).
  const sent = await call('/me/place-suggestions', { token: t, body: form });
  const arabicHours = await call('/me/place-suggestions', { token: t, body: { ...form, nameAr: 'مطعم السلام', nameEn: '', website: '', latitude: spot.latitude - 0.003,
    phone: '٠٩ ٢٦٧ ١٢٣٤', hours: '٠٨:٠٠ ص - ٠٦:٠٠ م، الجمعة مغلق' } });
  assert.equal(arabicHours.suggestion.hours, '٠٨:٠٠ ص - ٠٦:٠٠ م، الجمعة مغلق', 'Arabic punctuation in hours is accepted');
  assert.equal(arabicHours.suggestion.phone, '09 267 1234', 'Arabic-Indic phone digits are stored as ASCII for dialing');
  assert.equal(sent.duplicate, false);
  assert.equal(sent.suggestion.status, 'pending');
  assert.equal(sent.suggestion.website, 'https://amal-bakery.ps/', 'the parsed address is stored, so every reader opens the same host');
  assert.equal(sent.suggestion.hours, '06:00-22:00');
  assert.equal((await call('/me/place-suggestions', { token: t, body: form })).duplicate, true);
  // Invisible format characters (a zero-width space, a right-to-left override) cannot slip a duplicate past its key.
  assert.equal((await call('/me/place-suggestions', { token: t, body: { ...form, nameAr: 'مخبز\u200B \u202Eالأمل' } })).duplicate, true);
  // A spelling variant is the same place; another customer learns only that it is already proposed, not its details.
  const neighbour = await call('/auth/register', { body: { phone: '0599700004', name: 'Sami', password: 'secret1' } });
  db.prepare('UPDATE users SET phone_verified_at = ? WHERE id = ?').run(Date.now(), neighbour.user.id);
  assert.deepEqual(await call('/me/place-suggestions', { token: neighbour.token, body: { ...form, nameAr: 'مخبز الامل' } }), { duplicate: true });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM place_suggestions').get().n, 2);
  assert.deepEqual((await call('/me/place-suggestions', { token: t })).suggestions.map(s => s.id), [arabicHours.suggestion.id, sent.suggestion.id]);

  // Moderation is admin-only, and the author's phone is shown only to admins.
  await call('/admin/place-suggestions', { token: t, expect: 403 });
  await call(`/admin/place-suggestions/${sent.suggestion.id}/approve`, { token: t, body: {}, expect: 403 });
  const pending = await call('/admin/place-suggestions?status=pending', { token: admin });
  assert.equal(pending.suggestions.length, 2);
  assert.equal(pending.suggestions[0].authorPhone, '0599700001');

  // A failed audit insert must roll the decision back with the state update on SQLite.
  db.exec(`CREATE TRIGGER test_place_decision_failure BEFORE INSERT ON place_suggestion_audit
    WHEN NEW.action = 'approve' BEGIN SELECT RAISE(ABORT, 'test decision failure'); END`);
  await call(`/admin/place-suggestions/${sent.suggestion.id}/approve`, { token: admin, body: {}, expect: 500 });
  assert.equal(db.prepare('SELECT status FROM place_suggestions WHERE id = ?').get(sent.suggestion.id).status, 'pending');
  assert.deepEqual(db.prepare('SELECT action FROM place_suggestion_audit WHERE suggestion_id = ? ORDER BY id').all(sent.suggestion.id).map(r => r.action), ['submitted']);
  db.exec('DROP TRIGGER test_place_decision_failure');

  // Pending places are not public.
  const near = `${spot.latitude},${spot.longitude}`;
  const search = async () => (await call(`/places/suggest?q=${encodeURIComponent('Amal Bakery')}&lang=en&near=${near}`, { token: t })).hits;
  assert.ok(!(await search()).some(hit => hit.name === 'Al-Amal Bakery'));

  // A row approved before the website rule kept its typed address; it is served without it until it meets today's rule.
  db.prepare(`INSERT INTO place_suggestions (author_id, name_ar, name_en, city, note, lat, lng, phone, website, hours, dedupe_key, consent_at, consent_version,
    status, created_at, updated_at, approved_at) VALUES (NULL, 'مكتب قديم', 'Old Office', 'tulkarm', '', ?, ?, '', ?, '', ?, ?, 'public-place-v1', 'approved', ?, ?, ?)`)
    .run(spot.latitude - 0.006, spot.longitude, 'https://bank.ps\\@evil.example',
      `tulkarm|مكتب قديم|${(spot.latitude - 0.006).toFixed(4)}|${spot.longitude.toFixed(4)}`, Date.now(), Date.now(), Date.now(), Date.now());
  // Proposing the same place again answers with the published row, and its old address is not in that answer either.
  const again = await call('/me/place-suggestions', { token: neighbour.token, body: { ...form, nameAr: 'مكتب قديم', nameEn: '', website: '',
    latitude: spot.latitude - 0.006, longitude: spot.longitude } });
  assert.equal(again.duplicate, true);
  assert.equal(again.suggestion.status, 'approved');
  assert.equal(again.suggestion.website, '', 'a duplicate answer carries no address that fails the rule');

  await call(`/admin/place-suggestions/${sent.suggestion.id}/approve`, { token: admin, body: {} }); // the decision also clears the cached overlay
  const legacy = (await call(`/places/suggest?q=${encodeURIComponent('Old Office')}&lang=en&near=${near}`, { token: t })).hits.find(item => item.name === 'Old Office');
  assert.ok(legacy, 'the legacy approved place is still found');
  assert.equal(legacy.website, undefined, 'its typed address, which Android would open on another host, is not served');
  await call(`/admin/place-suggestions/${sent.suggestion.id}/approve`, { token: admin, body: {} }); // repeating a decision is harmless
  const hit = (await search()).find(item => item.name === 'Al-Amal Bakery');
  assert.ok(hit, 'an approved place is found by text search');
  assert.equal(hit.phone, '09 267 1234');
  assert.ok(!JSON.stringify(hit).includes('0599700001'), 'search never exposes the author');
  const pin = await call(`/places/reverse?at=${spot.latitude.toFixed(6)},${spot.longitude.toFixed(6)}&lang=en`, { token: t });
  assert.equal(pin.name, 'Al-Amal Bakery');
  assert.equal(pin.category, undefined, 'a suggestion never inherits the category of a nearby OSM place');
  // A pin 60 m away is not renamed after the suggestion, and the booked point stays where the pin is.
  const aside = { latitude: spot.latitude + 0.00054, longitude: spot.longitude };
  const asidePin = await call(`/places/reverse?at=${aside.latitude.toFixed(6)},${aside.longitude.toFixed(6)}&lang=en`, { token: t });
  assert.notEqual(asidePin.name, 'Al-Amal Bakery');
  assert.equal(asidePin.latitude, Number(aside.latitude.toFixed(6)));

  // A pin on a mapped OSM place keeps that name even with an approved suggestion 22 m away.
  const mosque = { latitude: 32.31255, longitude: 35.02867 };
  const nearMosque = await call('/me/place-suggestions', { token: neighbour.token, body: { ...form, nameAr: 'محل قريب', nameEn: 'Nearby Shop', website: '', latitude: 32.3126, longitude: 35.0289 } });
  await call(`/admin/place-suggestions/${nearMosque.suggestion.id}/approve`, { token: admin, body: {} });
  const after = await call(`/places/reverse?at=${mosque.latitude},${mosque.longitude}&lang=en`, { token: t });
  assert.ok(!['Al-Amal Bakery', 'Nearby Shop'].includes(after.name), 'a nearer mapped place is not renamed after a suggestion');
  assert.equal(after.category, 'place_of_worship', 'the mapped mosque under the pin keeps its own label');

  // Two approvals sent together both succeed with one approval row: the later one sees the committed approval. The
  // requests may or may not overlap here, so this guards the outcome; the rollback case above guards the transaction.
  const concurrentUser = await call('/auth/register', { body: { phone: '0599700006', name: 'Concurrent', password: 'secret1' } });
  const concurrent = await call('/me/place-suggestions', { token: concurrentUser.token, body: { ...form, nameAr: 'محل متزامن', nameEn: 'Concurrent Shop', website: '', latitude: spot.latitude + 0.006 } });
  const concurrentDecision = () => fetch(`${base}/admin/place-suggestions/${concurrent.suggestion.id}/approve`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` }, body: '{}',
  }).then(async response => ({ status: response.status, body: await response.json() }));
  const decisions = await Promise.all([concurrentDecision(), concurrentDecision()]);
  assert.deepEqual(decisions.map(result => result.status).sort(), [200, 200]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM place_suggestion_audit WHERE suggestion_id = ? AND action = 'approve'").get(concurrent.suggestion.id).n, 1);
  assert.equal(db.prepare('SELECT status FROM place_suggestions WHERE id = ?').get(concurrent.suggestion.id).status, 'approved');
  // A published place can be taken down; approving it again is a stale decision.
  await call(`/admin/place-suggestions/${sent.suggestion.id}/hide`, { token: admin, body: { reason: 'Not a public place' } });
  assert.ok(!(await search()).some(item => item.name === 'Al-Amal Bakery'), 'hiding clears the overlay at once');
  assert.equal((await call(`/admin/place-suggestions/${sent.suggestion.id}/approve`, { token: admin, body: {}, expect: 409 })).error, 'suggestion_changed');
  await call(`/admin/place-suggestions/${sent.suggestion.id}/hide`, { token: admin, body: { reason: 'x' }, expect: 400 }); // a reason is required
  assert.deepEqual(db.prepare('SELECT action FROM place_suggestion_audit WHERE suggestion_id = ? ORDER BY id').all(sent.suggestion.id).map(r => r.action),
    ['submitted', 'approve', 'hide']);

  // Public text is stored as people see it: no invisible format characters, a line break in the hours becomes a space, and the
  // website is kept in its parsed form.
  const tidy = await call('/me/place-suggestions', { token: t, body: { ...form, nameAr: 'مكتبة\u200F الشروق\u202E', nameEn: '', latitude: spot.latitude + 0.004,
    website: 'HTTPS://Shorouk.PS/books', hours: 'Su-Th 08:00-14:00\nSa 09:00-12:00' } });
  assert.equal(tidy.suggestion.nameAr, 'مكتبة الشروق');
  assert.equal(tidy.suggestion.website, 'https://shorouk.ps/books');
  assert.equal(tidy.suggestion.hours, 'Su-Th 08:00-14:00 Sa 09:00-12:00');

  // Deleting the account keeps the moderated record but detaches its author; an unreviewed proposal leaves the queue.
  // The account-lifecycle case starts with a fresh allowance; duplicate throttling has its own assertion below.
  db.prepare("DELETE FROM request_limits WHERE key LIKE 'place-contribution:%'").run();
  const second = await call('/me/place-suggestions', { token: t, body: { ...form, nameAr: 'صيدلية النور', nameEn: 'Al-Nour Pharmacy', latitude: spot.latitude + 0.002 } });
  assert.equal(second.suggestion.status, 'pending');
  await call('/me/delete', { token: t, body: { password: 'secret1' } });
  assert.equal(db.prepare('SELECT status FROM place_suggestions WHERE id = ?').get(second.suggestion.id).status, 'hidden');
  assert.deepEqual(db.prepare('SELECT action, reason, actor_id FROM place_suggestion_audit WHERE suggestion_id = ? ORDER BY id').all(second.suggestion.id).map(row => ({ ...row })),
    [{ action: 'submitted', reason: '', actor_id: null }, { action: 'hide', reason: 'account_deleted', actor_id: null }], 'the automatic hide is audited');
  assert.equal(db.prepare('SELECT author_id FROM place_suggestions WHERE id = ?').get(sent.suggestion.id).author_id, null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM place_suggestion_audit WHERE actor_id = ?').get(customer.user.id).n, 0);

  // Duplicate answers consume the same five-per-hour allowance: repeated existence checks cannot be used for unlimited reads.
  const rateUser = await call('/auth/register', { body: { phone: '0599700005', name: 'Rate', password: 'secret1' } });
  const duplicateForm = { ...form, nameAr: 'محل قريب', nameEn: 'Nearby Shop', website: '', latitude: 32.3126, longitude: 35.0289 };
  for (let attempt = 0; attempt < 5; attempt++) assert.equal((await call('/me/place-suggestions', { token: rateUser.token, body: duplicateForm })).duplicate, true);
  assert.equal((await call('/me/place-suggestions', { token: rateUser.token, body: duplicateForm, expect: 429 })).error, 'too_many_attempts');

  // With the contact rule on (unreachable over HTTP here: sessions apply it first), the route itself refuses.
  const { registerPlaceContributionRoutes } = await import('../server/domain/place-contributions.ts');
  const routes = new Map();
  const failWith = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
  for (const allowed of [false, true]) {
    routes.clear();
    registerPlaceContributionRoutes((method, path, handler) => routes.set(`${method} ${path}`, handler), {
      all: async () => [], one: async () => undefined, run: async () => ({ changes: 0 }), fail: failWith, need: () => {},
      limit: async () => {}, limitKey: id => `k${id}`, contactAllowed: async () => allowed });
    const attempt = routes.get('POST /api/me/place-suggestions')({ user: { id: 9, status: 'active', role: 'customer' }, body: form });
    // Allowed: the gate passes and the stub insert changes nothing, so the handler ends in its 409 race branch.
    if (allowed) await assert.rejects(attempt, error => error.code === 'suggestion_changed' && error.status === 409);
    else await assert.rejects(attempt, error => error.code === 'verification_required' && error.status === 403);
  }

  // A decision clears the cached overlay at once, and again after its transaction commits (persistence.defer): a read that saw the
  // database before the commit (another pooled PostgreSQL connection) cannot keep the old list for a minute.
  const { approvedPlaceSuggestions } = await import('../server/domain/place-contributions.ts');
  const row = { id: 7, author_id: null, name_ar: 'مخبز', name_en: '', city: 'tulkarm', note: '', lat: spot.latitude, lng: spot.longitude, phone: '', website: '',
    hours: '', status: 'pending', review_reason: '', reviewed_at: null, approved_at: null, created_at: 1, updated_at: 1 };
  const approvedRow = { ...row, status: 'approved' };
  // A legacy row's declared city must agree with its reusable coordinates, or it is not served at all.
  assert.deepEqual(await approvedPlaceSuggestions({ all: async () => [{ ...approvedRow, city: 'nablus' }] }, 'nablus'), []);
  assert.equal((await approvedPlaceSuggestions({ all: async () => [approvedRow] }, 'tulkarm')).length, 1);
  const effects = [];
  routes.clear();
  registerPlaceContributionRoutes((method, path, handler) => routes.set(`${method} ${path}`, handler), {
    all: async () => [], one: async () => row, run: async () => ({ changes: 1, lastInsertRowid: 0 }), fail: failWith, need: () => {},
    limit: async () => {}, limitKey: id => `k${id}`, contactAllowed: async () => true, defer: effect => effects.push(effect) });
  const approve = () => routes.get('POST /api/admin/place-suggestions/:id/approve')({ user: { id: 1, role: 'admin' }, params: ['7'], body: {} });
  await approve(); // starts from an empty cache (the server above left its last list in it)
  effects.length = 0;
  await approvedPlaceSuggestions({ all: async () => [approvedRow] });
  assert.equal((await approvedPlaceSuggestions({ all: async () => [] })).length, 1, 'the overlay is cached');
  await approve();
  assert.equal(effects.length, 1, 'the decision also clears the overlay after commit');
  assert.equal((await approvedPlaceSuggestions({ all: async () => [approvedRow] })).length, 1, 'a read before the commit sees the old list');
  for (const effect of effects) effect();
  assert.equal((await approvedPlaceSuggestions({ all: async () => [] })).length, 0, 'after the commit that list is gone');

  console.log('place contributions: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
