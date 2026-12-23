// What comes back after a browser drops an open page: the words of the form that was cut off, checked again before they are shown.
import assert from 'node:assert/strict';
import { cutOff, readBookingDraft, readDeliveryDraft } from '../src/form-draft-state.ts';
import { city, optionsFor } from '../src/model.ts';
import { shouldReload } from '../src/release-reload.ts';

const now = Date.parse('2026-12-23T08:00:00Z');
const centre = id => ({ latitude: city(id).latitude, longitude: city(id).longitude });
const at = (id, note = '') => ({ city: id, chosen: true, point: centre(id), note });
const draft = { service: 'parcel', from: at('tulkarm', 'Blue door'), to: at('nablus', 'باب أخضر'), contact: '+970591234567', detail: 'Books', option: optionsFor('parcel')[0],
  recipientName: 'Sami', recipientPhone: '+970591112223', rider: null, when: 'later', slot: now + 3_600_000, pieces: 2, loadingHelp: true, payer: 'recipient' };
const services = ['parcel', 'ride', 'shop'];
const read = (changes = {}, open = services) => readBookingDraft(JSON.parse(JSON.stringify({ ...draft, ...changes })), open, now);

assert.deepEqual(read(), draft, 'an unchanged draft comes back whole');
assert.equal(read({ service: 'freight' }), null, 'a service that closed meanwhile starts a new form');
assert.equal(read({ service: 'shop' }), null, 'shop orders have their own form');
assert.equal(read({ to: { ...at('nablus'), city: 'atlantis' } }), null, 'a town that is not served');
assert.equal(read({ to: { ...at('nablus'), point: { latitude: 48.85, longitude: 2.35 } } }), null, 'a pin outside its town');
assert.deepEqual([read({ slot: now - 1 }).slot, read({ slot: now - 1 }).when], [null, 'later'], 'a time that passed is chosen again');
assert.equal(read({ when: 'now' }).slot, null);
assert.equal(read({ option: 'made-up' }).option, optionsFor('parcel')[0]);
assert.equal(read({ payer: 'nobody' }).payer, 'sender');
assert.ok(read({ pieces: 9999 }).pieces < 9999 && read({ pieces: 'x' }).pieces === 1, 'the piece count stays inside its limits');
assert.equal(read({ detail: 'x'.repeat(5000) }).detail.length, 300);
assert.equal(read({ contact: { evil: 1 } }).contact, '');
for (const raw of [null, undefined, 7, 'text', [], {}]) assert.equal(readBookingDraft(raw, services, now), null, `${JSON.stringify(raw)} is no draft`);
assert.ok(!Object.keys(read()).some(key => /consent|agree|prohibited/i.test(key)), 'consents are given again, never restored');

const delivery = { address: { point: centre('tulkarm'), note: 'Second floor' }, contact: '+970591234567', limit: 0.2 };
assert.deepEqual(readDeliveryDraft(delivery), { ...delivery, limit: readDeliveryDraft(delivery).limit });
assert.equal(readDeliveryDraft({ ...delivery, limit: 9 }).limit, 0.1, 'a price limit that is not offered falls back to the usual one');
assert.deepEqual(readDeliveryDraft({}), { address: null, contact: null, limit: 0.1 });
assert.equal(readDeliveryDraft({ address: { point: { latitude: 'x' }, note: 3 } }).address.point, null);
assert.equal(readDeliveryDraft(null), null);

const here = '/book?service=parcel&pick=to';
assert.equal(cutOff(`https://wind.example${here}`, here, here), true, 'the page restarted on the form it was dropped from');
assert.equal(cutOff('https://wind.example/', here, here), false, 'opened from Home: an empty form');
assert.equal(cutOff(`https://wind.example${here}`, here, '/book?service=ride'), false, 'another form is another draft');
assert.equal(cutOff(undefined, here, here), false);
assert.equal(cutOff('not a url', here, here), false);

// A page left open across a release asks once for the new one, never in a loop.
const missing = Object.assign(new Error('gone'), { name: 'AsyncRequireError' });
assert.equal(shouldReload(missing, now, 0, true), true);
assert.equal(shouldReload(missing, now, now - 59_000, true), false, 'it was just reloaded: a second reload would not help');
assert.equal(shouldReload(missing, now, now - 61_000, true), true);
assert.equal(shouldReload(missing, now, 0, false), false, 'offline keeps the page that is open');
assert.equal(shouldReload(new Error('render'), now, 0, true), false);
assert.equal(shouldReload(null, now, 0, true), false);
console.log('Form drafts and release reload: cut-off page only, served towns, limits, no consents, one reload passed');
