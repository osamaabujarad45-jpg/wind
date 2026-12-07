// Wind 4 Cash Pricing Group 7 (Captain sign-up): Q-CaptainCar, Q-CaptainPapers, Q-DocCamera.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  carStepReady,
  clampSeats,
  missingCaptainPapers,
  REQUIRED_CAPTAIN_PAPERS,
  seatBounds,
  supportsSharedRides,
  validatePaperUpload,
  validCarYear,
} from '../src/captain-signup.ts';
import { copy } from '../src/copy.ts';

// 1. Pure Q-CaptainCar & Q-CaptainPapers logic tests
assert.deepEqual(seatBounds('car'), [1, 4]);
assert.deepEqual(seatBounds('van'), [1, 7]);
assert.deepEqual(seatBounds('truck'), [0, 0]);
assert.deepEqual(seatBounds('bicycle'), [0, 0]);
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
assert.equal(carStepReady({ vehicle: 'bicycle', make: '', colour: '', year: '', plate: '', seats: 0, sharedRides: false }, 2026), true);
assert.equal(carStepReady({ vehicle: 'motorcycle', make: '', colour: '', year: '', plate: '12-345', seats: 0, sharedRides: false }, 2026), true);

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

// Q-DocCamera quality checks
assert.deepEqual(validatePaperUpload({ byteSize: 500_000, width: 1200, height: 900 }), { ok: true, lowRes: false });
assert.deepEqual(validatePaperUpload({ byteSize: 50_000, width: 320, height: 240 }), { ok: true, lowRes: true });
assert.deepEqual(validatePaperUpload({ byteSize: 0, width: 1200, height: 900 }), { ok: false, lowRes: false });

// Copy parity across AR and EN
const keys = [
  'captainSignupTitle', 'captainStepYou', 'captainStepCar', 'captainStepPapers', 'captainStepReview',
  'captainCarTitle', 'captainMakeModel', 'captainMakeHint', 'captainColour', 'captainColourHint', 'captainYear',
  'captainSeatsLabel', 'captainSharedTitle', 'captainSharedSub', 'captainCarVisibleNote', 'captainNextPapers', 'captainCarIncomplete',
  'captainPapersTitle', 'captainPapersBody', 'captainPaperLicence', 'captainPaperLicenceSub',
  'captainPaperRegistration', 'captainPaperRegistrationSub', 'captainPaperSelfie', 'captainPaperSelfieSub',
  'captainPaperInsurance', 'captainInsuranceNotNeeded', 'captainLater',
  'captainPaperAdd', 'captainPaperAdded', 'captainPaperRetake', 'captainPapersPrivacy',
  'captainAddMoreToContinue', 'captainSubmitForReview', 'captainReviewTitle', 'captainReviewBody', 'captainBackToProfiles',
  'docCameraFrameHint', 'docCameraNoFlashHint', 'docCameraTakePhoto', 'docCameraReadyTag', 'docCameraLowResTag',
  'docCameraConfirm', 'docCameraRetake', 'docCameraNativeNote', 'docCameraRefLabel', 'docCameraRefHint', 'docCameraConfirmRef',
];
for (const key of keys) {
  assert.ok(copy.ar[key] && copy.ar[key].trim().length > 0, `ar.${key} present`);
  assert.ok(copy.en[key] && copy.en[key].trim().length > 0, `en.${key} present`);
}
assert.equal(copy.en.captainInsuranceNotNeeded, 'Not needed for now');
assert.equal(copy.en.captainLater, 'Later');

// Screen wiring checks
const applyScreen = readFileSync(new URL('../src/app/captain-apply.tsx', import.meta.url), 'utf8');
const layoutScreen = readFileSync(new URL('../src/app/_layout.tsx', import.meta.url), 'utf8');
const profilesScreen = readFileSync(new URL('../src/app/profiles.tsx', import.meta.url), 'utf8');
assert.ok(applyScreen.includes('<CaptainCarStep') && applyScreen.includes('<CaptainPapersStep') && applyScreen.includes('<DocCameraModal'), 'captain-apply wires Q-CaptainCar, Q-CaptainPapers, and Q-DocCamera');
assert.ok(layoutScreen.includes('name="captain-apply"'), '_layout registers protected captain-apply route');
assert.ok(profilesScreen.includes("router.push('/captain-apply')"), 'profiles navigates to /captain-apply');

// 2. End-to-end API test for POST /api/captain/application with carDetails & documents (accountModes=true)
const dir = mkdtempSync(join(tmpdir(), 'wind-captain-signup-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_PROFILE_SWITCHING = '1';
delete process.env.OSRM_URL;
const { db, shutdown, server } = await import('../server/main.ts');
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
try {
  const applicant = await call('/auth/register', { body: { name: 'Sami', phone: '0599770001', password: 'password1234', consent: true } });
  const rev = applicant.accountProfile.revision;

  // Rejects invalid document keys (e.g. unknown or malformed) and missing plate for car
  const badPlate = await call('/captain/application', {
    token: applicant.token,
    revision: rev,
    body: { vehicle: 'car', plate: '1' },
    expect: 400,
  });
  assert.equal(badPlate.error, 'invalid_plate');

  const badDoc = await call('/captain/application', {
    token: applicant.token,
    revision: rev,
    body: { vehicle: 'car', plate: '9-4410-91', documents: { unknown_doc: { kind: 'file', label: 'x.jpg' } } },
    expect: 400,
  });
  assert.equal(badDoc.error, 'invalid_input');

  // Succeeds with carDetails and 3 required papers (NO insurance required)
  const applied = await call('/captain/application', {
    token: applicant.token,
    revision: rev,
    body: {
      vehicle: 'car',
      plate: '9-4410-91',
      carDetails: { make: 'Hyundai Accent', colour: 'Grey', year: 2016, seats: 4, sharedRides: true },
      documents: {
        licence: { kind: 'file', label: 'licence.jpg' },
        registration: { kind: 'file', label: 'reg.jpg' },
        selfie: { kind: 'file', label: 'selfie.jpg' },
      },
    },
  });
  assert.equal(applied.accountProfile.captain.state, 'under_review');
  const audit = db.prepare("SELECT detail FROM security_events WHERE actor_id = ? AND action = 'CAPTAIN_APPLICATION_SUBMITTED'").get(applicant.user.id);
  const parsed = JSON.parse(audit.detail);
  assert.equal(parsed.carDetails.make, 'Hyundai Accent');
  assert.equal(parsed.carDetails.seats, 4);
  assert.equal(parsed.carDetails.sharedRides, true);
  assert.equal(parsed.documents.licence.label, 'licence.jpg');
  assert.equal(parsed.documents.registration.label, 'reg.jpg');
  assert.equal(parsed.documents.selfie.label, 'selfie.jpg');

  console.log('captain signup group 7: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
