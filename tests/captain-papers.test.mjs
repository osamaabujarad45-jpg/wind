// The admin's view of a captain's papers: the newest record decides, a paper for an earlier car no longer counts, and the
// form sends exactly what the server accepts and enforces.
import assert from 'node:assert/strict';
import { paperDay, paperEnd, paperRefOk, paperStates } from '../src/captain-papers.ts';
import { licenceExpiryFromText } from '../src/model.ts';

const DAY = 86_400_000, now = Date.UTC(2026, 11, 22, 9);
const check = (kind, expires_at, extra = {}) => ({ kind, outcome: 'approved', expires_at, vehicle_revision: kind === 'driver_license' ? null : 2, ...extra });
const doc = (checks, extra = {}) => ({ driverId: 1, checks, refusal: null,
  vehicle: { class: 'car', plate: '1-2345-A', revision: 2, state: 'approved', evidence_ref: 'ref-1' }, eligibility: { state: 'approved', evidence_ref: 'ref-1' }, ...extra });
const states = (...args) => paperStates(doc(...args), now).map(p => p.state);

assert.deepEqual(paperStates({ driverId: 1, checks: [], refusal: null, vehicle: null, eligibility: null }, now).map(p => p.state), ['missing', 'missing', 'missing']);
assert.deepEqual(states([check('driver_license', now + 90 * DAY), check('vehicle_registration', now + 30 * DAY), check('vehicle_inspection', now)]),
  ['valid', 'soon', 'expired'], 'thirty days is the warning; the last moment is over');
assert.deepEqual(states([check('driver_license', now + 1, { outcome: 'suspended' }), check('driver_license', now + 90 * DAY)])[0], 'stopped', 'the newest record wins over an older approval');
assert.deepEqual(states([check('vehicle_registration', now + 90 * DAY, { vehicle_revision: 1 })])[1], 'missing', 'papers of the previous car do not cover this one');
assert.equal(states([check('driver_license', now + 90 * DAY)], { eligibility: { state: 'suspended', evidence_ref: 'r' } })[0], 'stopped');

const typed = licenceExpiryFromText('2026-12-22');
assert.ok(paperEnd(typed) > now, 'a paper is good through the day printed on it');
assert.ok(paperEnd(licenceExpiryFromText('2026-12-21')) < now);
assert.equal(paperDay(paperEnd(typed)), '2026-12-22', 'the saved date reads back as it was typed');
assert.ok(paperRefOk('WIND-2027-014') && paperRefOk(' ref/1 '));
for (const bad of ['', 'ab', 'مرجع-1', 'a b c', '-abc']) assert.ok(!paperRefOk(bad), bad);
console.log('Captain papers: newest record, vehicle revision, 30-day warning, whole expiry day and reference format');
