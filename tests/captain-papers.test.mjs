// The admin's view of a captain's papers: the newest record decides, a paper for an earlier car no longer counts, and the
// form sends exactly what the server accepts and enforces.
import assert from 'node:assert/strict';
import { paperDay, paperEnd, paperReason, paperRefOk, paperStates, unexplainedRefusal } from '../src/captain-papers.ts';
import { licenceExpiryFromText } from '../src/model.ts';

const DAY = 86_400_000, now = Date.UTC(2026, 11, 22, 9);
const check = (kind, expires_at, extra = {}) => ({ kind, outcome: 'approved', valid_from: now - DAY, expires_at, vehicle_revision: kind === 'driver_license' ? null : 2, ...extra });
const doc = (checks, extra = {}) => ({ driverId: 1, latest: checks, refusal: null,
  vehicle: { class: 'car', plate: '1-2345-A', revision: 2, state: 'approved', valid_until: now + 400 * DAY }, eligibility: { state: 'approved', valid_until: now + 400 * DAY }, ...extra });
const states = (...args) => paperStates(doc(...args), 'car', now).map(p => p.state);

assert.deepEqual(paperStates({ driverId: 1, latest: [], refusal: null, vehicle: null, eligibility: null }, 'car', now).map(p => p.state), ['missing', 'missing', 'missing']);
assert.deepEqual(states([check('driver_license', now + 90 * DAY), check('vehicle_registration', now + 30 * DAY), check('vehicle_inspection', now)]),
  ['valid', 'soon', 'expired'], 'thirty days is the warning; the last moment is over');
assert.equal(states([check('driver_license', now + 1, { outcome: 'suspended' })])[0], 'stopped');
const all = ['driver_license', 'vehicle_registration', 'vehicle_inspection'].map(kind => check(kind, now + 90 * DAY));
assert.deepEqual(paperStates(doc(all), 'van', now).map(p => p.state), ['valid', 'missing', 'missing'], 'papers of a car do not cover the van the account now has');
assert.deepEqual(states(all, { vehicle: { class: 'car', plate: '1', revision: 2, state: 'approved', valid_until: now } }), ['valid', 'expired', 'expired'], 'the approval itself can end before the papers');
assert.equal(states([], { eligibility: { state: 'suspended', valid_until: now + DAY } })[0], 'stopped', 'a stop shows even with no check to read');
assert.deepEqual(states([check('vehicle_registration', now + 90 * DAY, { vehicle_revision: 1 })])[1], 'missing', 'papers of the previous car do not cover this one');
assert.equal(states([check('driver_license', now + 90 * DAY)], { eligibility: { state: 'suspended', valid_until: now + DAY } })[0], 'stopped');
assert.equal(states([check('driver_license', now + 90 * DAY, { valid_from: now + 1 })])[0], 'missing', 'a paper not in force yet does not count');
assert.equal(unexplainedRefusal(paperStates(doc(all), 'car', now), 'driver_document_invalid'), 'driver_document_invalid', 'every paper reads valid, yet the server refuses: say so');
assert.equal(unexplainedRefusal(paperStates(doc([]), 'car', now), 'driver_document_invalid'), null, 'a missing paper already explains it');

const typed = licenceExpiryFromText('2026-12-22');
assert.ok(paperEnd(typed) > now, 'a paper is good through the day printed on it');
assert.ok(paperEnd(licenceExpiryFromText('2026-12-21')) < now);
assert.equal(paperDay(paperEnd(typed)), '2026-12-22', 'the saved date reads back as it was typed');
assert.ok(paperRefOk('WIND-2027-014') && paperRefOk(' ref/1 '));
for (const bad of ['', 'ab', 'مرجع-1', 'a b c', '-abc']) assert.ok(!paperRefOk(bad), bad);
assert.equal(paperReason(' seen\n\tat office '), 'seen at office');
console.log('Captain papers: newest record, vehicle revision, 30-day warning, whole expiry day and reference format');
