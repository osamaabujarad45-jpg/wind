import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copy } from '../src/copy.ts';

// Pure helper unit tests without needing React Native runtime
const flowSource = readFileSync(new URL('../src/flow-views.tsx', import.meta.url), 'utf8');
const formatMatch = flowSource.match(/export function formatMmSs\(seconds: number\): string \{([\s\S]*?)\n\}/);
assert.ok(formatMatch, 'formatMmSs helper exists in src/flow-views.tsx');
const formatMmSs = new Function('seconds', formatMatch[1]);

assert.equal(formatMmSs(300), '5:00');
assert.equal(formatMmSs(192), '3:12');
assert.equal(formatMmSs(65), '1:05');
assert.equal(formatMmSs(9), '0:09');
assert.equal(formatMmSs(0), '0:00');
assert.equal(formatMmSs(-15), '0:00');
assert.equal(formatMmSs(Number.NaN), '0:00');

// Copy parity across Arabic and English for all Group 6 keys
const group6Keys = [
  'problemButton', 'problemTitle', 'problemCantFind', 'problemCantFindSub',
  'problemNotHere', 'problemNotHereLocked', 'problemNotHereReady',
  'problemRoadClosed', 'problemRoadClosedSub', 'problemCarBroke', 'problemCarBrokeSub',
  'problemCancelJob', 'problemCancelJobSub', 'problemPriceSafe', 'problemBack',
  'noShowOver', 'noShowTitle', 'noShowBody', 'noShowPays', 'noShowCashRule', 'noShowLeave', 'noShowWaitMore',
  'cancelRideTitle', 'cancelOrderTitle', 'cancelFreeBody', 'cancelFreeOrderBody',
  'cancelCaptainOnWay', 'cancelCaptainKm', 'cancelWhyTitle',
  'cancelReason_plans', 'cancelReason_far', 'cancelReason_other', 'cancelReason_mistake',
  'cancelPolicyNote', 'keepMyRide', 'keepMyOrder', 'cancelRideFree', 'cancelOrderFree',
  'chatPrivacyNote', 'chatQuickReplies', 'qrHere', 'qrTwoMin', 'qrLandmark', 'qrCorner',
  'callThroughWind', 'callPrivacyNote', 'callNow', 'callNoAnswerMsg',
  'earningsAfterCut', 'earningsTripsAgreed', 'earningsHandInOffice', 'earningsTipsNote',
];
for (const key of group6Keys) {
  assert.ok(copy.ar[key] && copy.ar[key].trim().length > 0, `ar.${key} present`);
  assert.ok(copy.en[key] && copy.en[key].trim().length > 0, `en.${key} present`);
}
// Truthful call copy: must not claim masked phone numbers while dialing direct tel: links.
assert.doesNotMatch(copy.en.callPrivacyNote, /sees the other's number/i);
assert.doesNotMatch(copy.ar.callPrivacyNote, /بشوف رقم الثاني/);

// Month-plan rows dropped from D-Earnings, D-Account (driver), D-Receipt, and A-Subscriptions navigation
const earningsSource = readFileSync(new URL('../src/app/driver/earnings.tsx', import.meta.url), 'utf8');
const partsSource = readFileSync(new URL('../src/parts.tsx', import.meta.url), 'utf8');
const receiptSource = readFileSync(new URL('../src/app/receipt/[id].tsx', import.meta.url), 'utf8');
const adminLayout = readFileSync(new URL('../src/app/admin/_layout.tsx', import.meta.url), 'utf8');
const adminMore = readFileSync(new URL('../src/app/admin/more.tsx', import.meta.url), 'utf8');

assert.ok(!earningsSource.includes('PlanCard') && !earningsSource.includes('c.proTitle'), 'D-Earnings drops month-plan disclosure');
assert.ok(earningsSource.includes('c.earningsAfterCut') && earningsSource.includes('c.earningsHandInOffice') && earningsSource.includes('c.earningsTipsNote'), 'D-Earnings renders Wind 15% hero, Hand in at Wind office, and tips note');
assert.ok(partsSource.includes("profile?.mode !== 'shop' && user.role === 'customer'"), 'D-Account hides month-plan card for drivers');
assert.ok(!receiptSource.includes('proCommission'), 'D-Receipt uses flat cash commission');
assert.match(adminLayout, /name="subscriptions".*href: null/, 'A-Subscriptions tab hidden in admin layout');
assert.ok(!adminMore.includes('/admin/subscriptions'), 'A-Subscriptions link dropped from admin More');

console.log('flow views group 6: ok');
