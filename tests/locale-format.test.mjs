import assert from 'node:assert/strict';
import { copy, fill } from '../src/copy.ts';
import { formatMoney } from '../src/format-money.ts';
import { aloud, ltr } from '../src/model.ts';

const amounts = {
  en: [
    [0, '₪\u00a00'],
    [1, '₪\u00a01'],
    [12.5, '₪\u00a012.50'],
    [31, '₪\u00a031'],
    [1250, '₪\u00a01,250'],
    [1234567.89, '₪\u00a01,234,567.89'],
    [-1250.5, '−\u2060₪\u00a01,250.50'], // the word joiner keeps the minus on the amount’s line
    [-0.004, '₪\u00a00.00'],
    [NaN, '—'],
    [Infinity, '—'],
  ],
  ar: [
    [0, '\u20660\u00a0₪\u2069'],
    [1, '\u20661\u00a0₪\u2069'],
    [12.5, '\u206612.50\u00a0₪\u2069'],
    [31, '\u206631\u00a0₪\u2069'],
    [1250, '\u20661,250\u00a0₪\u2069'],
    [1234567.89, '\u20661,234,567.89\u00a0₪\u2069'],
    [-1250.5, '\u2066−\u20601,250.50\u00a0₪\u2069'],
    [-0.004, '\u20660.00\u00a0₪\u2069'],
    [NaN, '—'],
    [Infinity, '—'],
  ],
};
for (const language of ['ar', 'en']) {
  for (const [amount, expected] of amounts[language]) {
    assert.equal(formatMoney(amount, language, copy[language].nis), expected);
  }
}

// Inline Arabic button labels isolate "20 ₪" in LRI…PDI so ICU bidi reordering keeps digits before ₪, while aloud() strips isolates.
const arBtn = fill(copy.ar.parcelRequestCash, { p: formatMoney(20, 'ar', copy.ar.nis) });
assert.equal(arBtn, 'اطلب التوصيل · \u206620\u00a0₪\u2069 كاش');
assert.equal(aloud(arBtn), 'اطلب التوصيل · 20 ₪ كاش');

// An en dash is neutral in Arabic. Isolate the whole range, including both bounds.
for (const key of ['etaToPickup', 'etaToDropoff', 'shopEta']) {
  const words = fill(copy.ar[key], { lo: 22, hi: 31, a: 22, b: 31 });
  const range = key === 'shopEta' ? '22\u2060–\u206031' : '22–31';
  assert.ok(words.includes(ltr(range)), key);
  assert.equal(aloud(words), words.replace(ltr(range), '22–31'));
  const english = fill(copy.en[key], { lo: 22, hi: 31, a: 22, b: 31 });
  assert.ok(english.includes(range));
  assert.ok(aloud(english).includes('22–31'));
}
for (const key of ['rideRuleRail', 'sharedJobFootnote']) {
  const lo = formatMoney(20, 'ar', copy.ar.nis), hi = formatMoney(30, 'ar', copy.ar.nis);
  const offer = fill(copy.ar[key], { lo, hi, seat: lo });
  assert.ok(offer.includes(ltr(lo + '–' + hi)), key);
  assert.ok(aloud(offer).includes('20 ₪–30 ₪'));
}
for (const key of ['captainPapersBody', 'captainReviewBody']) assert.ok(copy.ar[key].includes(ltr('1–2')));
assert.ok(copy.ar.set_nightExtra.includes(ltr('22:00–06:00')));

for (const n of [0, 1, 2, 3, 11, 100, 101, 102]) {
  assert.equal(fill(copy.ar.tripsCount, { n }), `الرحلات: ${n}`);
  assert.equal(fill(copy.en.tripsCount, { n }), `Trips: ${n}`);
  assert.equal(fill(copy.ar.merchantNewOrders, { n }), `طلبات جديدة بانتظار القبول: ${n}`);
}
console.log('Money preserves grouped Latin digits and Arabic count labels work across plural categories');
