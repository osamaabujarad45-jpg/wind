// Wind 4 Cash Pricing Group 7 (Captain sign-up): Q-CaptainCar, Q-CaptainPapers, Q-DocCamera.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CAPTAIN_VEHICLE_ORDER,
  carStepReady,
  clampSeats,
  evaluatePaperImage,
  missingCaptainPapers,
  CAPTAIN_PAPERS_AT_SIGNUP,
  captainSignupSteps,
  REQUIRED_CAPTAIN_PAPERS,
  seatBounds,
  supportsSharedRides,
  validCarYear,
} from '../src/captain-signup.ts';
import { copy } from '../src/copy.ts';

// 1. Pure Q-CaptainCar & Q-CaptainPapers logic tests
assert.deepEqual(CAPTAIN_VEHICLE_ORDER, ['car', 'van', 'truck'], 'Q-CaptainCar offers Car, Van, Small truck');
assert.deepEqual(seatBounds('car'), [1, 4]);
assert.deepEqual(seatBounds('van'), [1, 7]);
assert.deepEqual(seatBounds('truck'), [0, 0]);
assert.equal(supportsSharedRides('car'), true);
assert.equal(supportsSharedRides('van'), true);
assert.equal(supportsSharedRides('truck'), false);
assert.equal(clampSeats('car', 9), 4);
assert.equal(clampSeats('car', 0), 1);
assert.equal(clampSeats('truck', 4), 0);

assert.equal(validCarYear('2016', 2026), true);
assert.equal(validCarYear('1979', 2026), false);
assert.equal(validCarYear('2028', 2026), false);
assert.equal(validCarYear('20a6', 2026), false);

assert.equal(carStepReady({ vehicle: 'car', make: 'Hyundai Accent', colour: 'Grey', year: '2016', plate: '9-4410-91', seats: 4, sharedRides: true }, 2026), true);
assert.equal(carStepReady({ vehicle: 'car', make: '', colour: 'Grey', year: '2016', plate: '9-4410-91', seats: 4, sharedRides: true }, 2026), false);
assert.equal(carStepReady({ vehicle: 'car', make: 'Hyundai', colour: 'Grey', year: '2016', plate: '9', seats: 4, sharedRides: true }, 2026), false);

// Owner decision, 22 Dec 2026: captains join without papers until papers become a rule.
assert.equal(CAPTAIN_PAPERS_AT_SIGNUP, false, 'sign-up asks for no papers');
assert.deepEqual(captainSignupSteps(), ['you', 'car', 'review']);
assert.deepEqual(captainSignupSteps(true), ['you', 'car', 'papers', 'review']);
for (const language of ['ar', 'en'])
  for (const key of ['captainReviewBody', 'a_driver'])
    assert.doesNotMatch(copy[language][key], /أوراق|paper/i, `${language}.${key} promises no papers check`);

// Insurance is NEVER required
assert.deepEqual(REQUIRED_CAPTAIN_PAPERS, ['licence', 'registration', 'selfie']);
assert.equal(missingCaptainPapers({}).length, 3);
assert.equal(missingCaptainPapers({
  licence: { kind: 'file', label: 'licence.jpg', capturedAt: 1 },
}).length, 2);
assert.equal(missingCaptainPapers({
  licence: { kind: 'file', label: 'licence.jpg', capturedAt: 1 },
  registration: { kind: 'file', label: 'reg.jpg', capturedAt: 2 },
  selfie: { kind: 'file', label: 'face.jpg', capturedAt: 3 },
}).length, 0);

// Q-DocCamera framing + measured brightness checks
assert.deepEqual(evaluatePaperImage({ byteSize: 500_000, width: 1200, height: 900, avgLuma: 140 }), { ok: true, cornersOk: true, tooDark: false });
assert.deepEqual(evaluatePaperImage({ byteSize: 500_000, width: 1200, height: 900, avgLuma: 40 }), { ok: true, cornersOk: true, tooDark: true });
assert.deepEqual(evaluatePaperImage({ byteSize: 50_000, width: 320, height: 240, avgLuma: 120 }), { ok: true, cornersOk: false, tooDark: false });
assert.deepEqual(evaluatePaperImage({ byteSize: 0, width: 1200, height: 900, avgLuma: 140 }), { ok: false, cornersOk: false, tooDark: false });

// Copy parity across AR and EN
const keys = [
  'captainSignupTitle', 'captainStepYou', 'captainStepCar', 'captainStepPapers', 'captainStepReview',
  'captainCarTitle', 'captainSmallTruck', 'captainMakeModel', 'captainMakeHint', 'captainColour', 'captainColourHint', 'captainYear',
  'captainSeatsLabel', 'captainSharedTitle', 'captainSharedSub', 'captainCarVisibleNote', 'captainNextPapers', 'captainCarIncomplete',
  'captainPapersTitle', 'captainPapersBody', 'captainPapersBodyNative', 'captainPaperLicence', 'captainPaperLicenceSub',
  'captainPaperRegistration', 'captainPaperRegistrationSub', 'captainPaperSelfie', 'captainPaperSelfieSub',
  'captainPaperInsurance', 'captainInsuranceNotNeeded', 'captainLater',
  'captainPaperAdd', 'captainPaperAdded', 'captainPaperRetake', 'captainPapersPrivacy',
  'captainAddMoreToContinue', 'captainSubmitForReview', 'captainReviewTitle', 'captainReviewBody', 'captainBackToProfiles',
  'docCameraFrameHint', 'docCameraNoFlashHint', 'docCameraTakePhoto', 'docCameraReadyTag', 'docCameraTooDarkTag', 'docCameraLowResTag',
  'docCameraConfirm', 'docCameraRetake', 'docCameraNativeNote', 'docCameraRefLabel', 'docCameraRefHint', 'docCameraConfirmRef',
];
for (const key of keys) {
  assert.ok(copy.ar[key] && copy.ar[key].trim().length > 0, `ar.${key} present`);
  assert.ok(copy.en[key] && copy.en[key].trim().length > 0, `en.${key} present`);
}
assert.equal(copy.en.captainSmallTruck, 'Small truck');
assert.equal(copy.en.captainInsuranceNotNeeded, 'Not needed for now');
assert.equal(copy.en.captainLater, 'Later');
assert.equal(copy.en.docCameraReadyTag, 'Corners in frame');
assert.equal(copy.en.docCameraTooDarkTag, 'A bit dark');

// Screen wiring checks
const applyScreen = readFileSync(new URL('../src/app/captain-apply.tsx', import.meta.url), 'utf8');
const viewsScreen = readFileSync(new URL('../src/captain-signup-views.tsx', import.meta.url), 'utf8');
const authScreen = readFileSync(new URL('../src/app/auth.tsx', import.meta.url), 'utf8');
assert.match(authScreen, /if \(Platform\.OS !== 'android' \|\| !focused \|\| mode === 'in'\) return;\s+const sub = BackHandler\.addEventListener\('hardwareBackPress', \(\) => \{ changeMode\('in'\); return true; \}\);\s+return \(\) => sub\.remove\(\);/, 'Android Back on sign-up and reset returns to sign-in instead of leaving Wind');
const layoutScreen = readFileSync(new URL('../src/app/_layout.tsx', import.meta.url), 'utf8');
const profilesScreen = readFileSync(new URL('../src/app/profiles.tsx', import.meta.url), 'utf8');
assert.ok(applyScreen.includes('<CaptainCarStep') && applyScreen.includes('<CaptainPapersStep') && applyScreen.includes('<DocCameraModal') && applyScreen.includes('item.dataUrl'), 'captain-apply wires Q-CaptainCar, Q-CaptainPapers, Q-DocCamera, and forwards dataUrl');
assert.ok(applyScreen.includes('if (!CAPTAIN_PAPERS_AT_SIGNUP) { void submitApplication(); return; }') && viewsScreen.includes('CAPTAIN_PAPERS_AT_SIGNUP ? c.captainNextPapers : c.captainSubmitForReview'), 'the car step sends the application while papers are off');
assert.ok(viewsScreen.includes('captureGen') && viewsScreen.includes('revokePending') && viewsScreen.includes('nightPrimaryBtn') && viewsScreen.includes('nightInput'), 'DocCameraModal guards stale async decodes, cleans up object URLs, and uses Night tokens');
assert.ok(layoutScreen.includes('name="captain-apply"'), '_layout registers protected captain-apply route');
assert.ok(profilesScreen.includes("router.push('/captain-apply')"), 'profiles navigates to /captain-apply');

// 2. End-to-end API test for POST /api/captain/application (both full + legacy callers)
const dir = mkdtempSync(join(tmpdir(), 'wind-captain-signup-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_PROFILE_SWITCHING = '1';
delete process.env.OSRM_URL;
const { db, shutdown, server, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const call = async (path, { token, body, revision, expect = 200 } = {}) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(revision !== undefined ? { 'X-Wind-Mode-Revision': String(revision) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  assert.equal(res.status, expect, `${path}: ${text}`);
  return text ? JSON.parse(text) : null;
};
const sampleBase64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const sampleDataUrl = `data:image/jpeg;base64,${sampleBase64}`;
const sampleBytes = Buffer.from(sampleBase64, 'base64');
const sampleSha256 = createHash('sha256').update(sampleBytes).digest('hex');
try {
  const applicant = await call('/auth/register', { body: { name: 'Sami', phone: '0599770001', password: 'password1234', consent: true } });
  const rev = applicant.accountProfile.revision;

  // Rejects invalid plate, non-string make/colour, missing dataUrl for kind='file', and unknown doc key
  assert.equal((await call('/captain/application', { token: applicant.token, revision: rev, body: { vehicle: 'car', plate: '1' }, expect: 400 })).error, 'invalid_plate');
  assert.equal((await call('/captain/application', { token: applicant.token, revision: rev, body: { vehicle: 'car', plate: '9-4410-91', carDetails: { make: 123 } }, expect: 400 })).error, 'invalid_input');
  assert.equal((await call('/captain/application', { token: applicant.token, revision: rev, body: { vehicle: 'car', plate: '9-4410-91', documents: { licence: { kind: 'file', label: 'x.jpg' } } }, expect: 400 })).error, 'invalid_input');
  assert.equal((await call('/captain/application', { token: applicant.token, revision: rev, body: { vehicle: 'car', plate: '9-4410-91', documents: { unknown_doc: { kind: 'reference', label: '123' } } }, expect: 400 })).error, 'invalid_input');

  // Succeeds with carDetails and real image dataUrls + reference (NO insurance required)
  const applied = await call('/captain/application', {
    token: applicant.token,
    revision: rev,
    body: {
      vehicle: 'car',
      plate: '9-4410-91',
      carDetails: { make: 'Hyundai Accent', colour: 'Grey', year: 2016, seats: 4, sharedRides: true },
      documents: {
        licence: { kind: 'file', label: 'licence.jpg', dataUrl: sampleDataUrl },
        registration: { kind: 'file', label: 'reg.jpg', dataUrl: sampleDataUrl },
        selfie: { kind: 'reference', label: 'ID-9941' },
      },
    },
  });
  assert.equal(applied.accountProfile.captain.state, 'under_review');
  const audit = db.prepare("SELECT detail FROM security_events WHERE actor_id = ? AND action = 'CAPTAIN_APPLICATION_SUBMITTED'").get(applicant.user.id);
  const parsed = JSON.parse(audit.detail);
  assert.equal(parsed.carDetails.make, 'Hyundai Accent');
  assert.equal(parsed.documents.licence.kind, 'file');
  assert.equal(parsed.documents.licence.sha256, sampleSha256, 'file document hashes decoded image bytes');
  assert.equal(parsed.documents.licence.bytes, sampleBytes.length, 'file document records decoded byte length');
  assert.equal(parsed.documents.selfie.label, 'ID-9941');

  // Legacy vehicle+plate-only caller also writes CAPTAIN_APPLICATION_SUBMITTED audit event
  const legacyUser = await call('/auth/register', { body: { name: 'Rami', phone: '0599770002', password: 'password1234', consent: true } });
  const legacyApplied = await call('/captain/application', {
    token: legacyUser.token,
    revision: legacyUser.accountProfile.revision,
    body: { vehicle: 'van', plate: '5-1122-33' },
  });
  assert.equal(legacyApplied.accountProfile.captain.state, 'under_review');
  const legacyAudit = db.prepare("SELECT detail FROM security_events WHERE actor_id = ? AND action = 'CAPTAIN_APPLICATION_SUBMITTED'").get(legacyUser.user.id);
  assert.deepEqual(JSON.parse(legacyAudit.detail), {}, 'legacy caller still records CAPTAIN_APPLICATION_SUBMITTED');

  // A captain who sent no papers is approved, switches to Captain and goes online.
  const chief = await call('/auth/register', { body: { name: 'Admin', phone: '0599770009', password: 'password1234', consent: true } });
  await promote('0599770009');
  const admin = await call('/auth/login', { body: { identifier: '0599770009', password: 'password1234' } });
  assert.equal(admin.user.id, chief.user.id);
  const waiting = db.prepare('SELECT state, revision, application_id FROM captain_profiles WHERE user_id = ?').get(legacyUser.user.id);
  await call(`/admin/users/${legacyUser.user.id}/approve`, { token: admin.token, body: {
    expectedApplicationId: waiting.application_id, expectedRevision: waiting.revision, expectedState: waiting.state } });
  const me = await call('/me', { token: legacyUser.token });
  const switched = await call('/session/mode', { token: legacyUser.token, revision: me.accountProfile.revision,
    body: { mode: 'captain', expectedRevision: me.accountProfile.revision } });
  const online = await call('/session/captain/availability', { token: legacyUser.token, revision: switched.accountProfile.revision,
    body: { online: true, expectedRevision: switched.accountProfile.revision } });
  assert.equal(online.accountProfile.captainOnline, true, 'no papers, approved, online');

  console.log('captain signup group 7: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
