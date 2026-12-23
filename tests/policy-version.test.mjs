// The version stored with a person's consent is the date printed on the page they agreed to.
import assert from 'node:assert/strict';
import { CONSENT_VERSION, PRIVACY_POLICY, TERMS_OF_USE } from '../server/domain/policy-version.ts';
import { productionServer } from './support/production.mjs';

const day = version => new Date(`${version}T12:00:00Z`);
const print = (locale, version) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC', numberingSystem: 'latn' })
  .format(day(version)).replace(/[\u200e\u200f]/g, '');
assert.equal(PRIVACY_POLICY.updatedEn, print('en-GB', PRIVACY_POLICY.version));
assert.equal(PRIVACY_POLICY.updatedAr, print('ar-PS', PRIVACY_POLICY.version));
assert.equal(TERMS_OF_USE.updatedAr, print('ar-EG', TERMS_OF_USE.version)); // the terms page names the month the Egyptian way
for (const page of [PRIVACY_POLICY, TERMS_OF_USE]) assert.ok(CONSENT_VERSION >= page.version, 'consent covers the newest of the two texts');

const wind = await productionServer('policy-version');
try {
  const page = async path => { const response = await fetch(wind.origin + path); assert.equal(response.status, 200); return response.text(); };
  const privacy = await page('/privacy'), terms = await page('/terms');
  assert.ok(privacy.includes(`Last updated ${PRIVACY_POLICY.updatedEn}`) && privacy.includes(`آخر تحديث: ${PRIVACY_POLICY.updatedAr}`));
  assert.ok(terms.includes(`آخر تحديث: ${TERMS_OF_USE.updatedAr}`));
  for (const html of [privacy, terms, await page('/account-deletion')]) assert.doesNotMatch(html, /\{\{/, 'no placeholder reaches a reader');
  const { id } = await wind.register('0599340001', 'Synthetic Reader');
  const saved = await wind.persistence.one('SELECT consent_version, consent_at FROM users WHERE id = ?', id);
  assert.equal(saved.consent_version, CONSENT_VERSION);
  assert.ok(saved.consent_at > Date.now() - 60_000);
  console.log('policy version: the stored consent names the text that was shown');
} finally { await wind.close(); }
