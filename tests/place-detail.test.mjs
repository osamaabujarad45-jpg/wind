// A place's details in a search row (WP18 review, 30 Nov): OpenStreetMap hours read in Arabic, every part of the line keeps its
// own direction (an Arabic line rendered "16:00-08:00" and "1234 267 09" before), a website shows its host and opens only when it
// is a plain public address, and the suggestion form names the field that breaks the server's rules.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { placeDetail, placeHours, placePhone, placeWebsite, spoken, websiteHost } from '../src/place-detail.ts';
import { placeFormProblems, placePhoneDigits, visibleText } from '../src/place-rules.ts';
import { holdsPhoneNumber } from '../src/model.ts';

const LRI = '\u2066', RLI = '\u2067', FSI = '\u2068', PDI = '\u2069';
const bare = text => text.replace(/[\u2066-\u2069]/g, '');

// OSM opening_hours in Arabic: days, ranges, lists, rules, holidays, 24/7 and am/pm; times stay left to right.
assert.equal(bare(placeHours('Su-Th 08:00-16:00', 'ar')), 'الأحد–الخميس 08:00–16:00');
assert.ok(placeHours('Su-Th 08:00-16:00', 'ar').includes(`${LRI}08:00–16:00${PDI}`), 'a time range is isolated left to right');
assert.equal(bare(placeHours('Mo-Su 07:00-12:00', 'ar')), 'يومياً 07:00–12:00', 'a whole week reads daily');
assert.equal(bare(placeHours('Th, Sa-Tu 08:00-17:00', 'ar')), 'الخميس، السبت–الثلاثاء 08:00–17:00');
assert.equal(bare(placeHours('Mo 10:00-22:00; Tu-Su 10:00-22:00; PH off', 'ar')), 'الاثنين 10:00–22:00؛ الثلاثاء–الأحد 10:00–22:00؛ العطل الرسمية: مغلق');
assert.equal(bare(placeHours('Fr off', 'ar')), 'الجمعة: مغلق', 'a state after its days reads as a label');
assert.equal(bare(placeHours('Mo-Mo 08:00-12:00', 'ar')), 'الاثنين 08:00–12:00');
assert.equal(bare(placeHours('Mo-Fr 08:00-12:00,14:00-18:00', 'ar')), 'الاثنين–الجمعة 08:00–12:00، 14:00–18:00');
assert.equal(bare(placeHours('24/7', 'ar')), 'على مدار الساعة');
assert.equal(bare(placeHours('Sa-Th 8am-5pm', 'ar')), 'السبت–الخميس 08:00–17:00');
assert.equal(bare(placeHours('Su-Th 08:00-24:00', 'ar')), 'الأحد–الخميس 08:00–24:00');
assert.equal(placeHours('Jan-Mar Mo-Fr 08:00-16:00', 'ar'), '', 'hours that keep a Latin word are left out of Arabic, not shown as code');
assert.equal(placeHours('sunrise-sunset', 'ar'), '');
assert.equal(placeHours('Mo-Fr 25:00-26:00', 'ar'), '', 'an impossible time is not shown');
// A rule cut short (the 29 Nov build cut fields at 90 characters) is left out, never shown as a wrong time.
assert.equal(placeHours('Su-Th 08:00-16:00; Sa 09:00-1', 'ar'), '', 'not "09:00–01:00"');
assert.equal(placeHours('Su-Th 08:00-16:00; Sa 09:00-13:3', 'ar'), '');
assert.equal(placeHours('Mo-Fr 08:00-16:00, 25:00', 'ar'), '');
assert.equal(placeHours('Mo-Fr 08:00-24:30', 'ar'), '');
assert.equal(placeHours('8-14', 'ar'), '', 'hours without minutes are not guessed');
assert.equal(placeHours('Mo-Fr 08:00-12:00,14:00', 'ar'), '', 'a single time is only an open end');
assert.equal(bare(placeHours('Fr 18:00+', 'ar')), 'الجمعة 18:00+');
assert.equal(placeHours('Sa 09:00', 'ar'), '');
assert.equal(placeHours('Sa-Th 08:00-17:00; Fr', 'ar'), '', 'days with no time or state are not shown as if open');
assert.equal(placeHours('Mo-Fr 08:00-12:00, Sa', 'ar'), '', 'a day fragment after a timed rule is not shown as if open');
for (const invalid of ['off Mo', 'Mo off Fr', 'Mo off open']) assert.equal(placeHours(invalid, 'ar'), '', `${invalid} is not a readable opening-hours rule`);
assert.equal(placeHours('Mo-Fr 8:00am-4:00', 'ar'), '', 'am/pm on one end only is ambiguous');
assert.equal(placeHours('Mo-Fr ０８:００-１', 'ar'), '', 'digits in any script left over drop the hours');
assert.equal(bare(placeHours('٠٨:٠٠ ص - ٠٦:٠٠ م، الجمعة مغلق', 'ar')), '٠٨:٠٠ ص - ٠٦:٠٠ م، الجمعة مغلق', 'hours typed in Arabic stay as written');
assert.equal(bare(placeHours('8:00 - 14:00', 'ar')), '08:00–14:00', 'times without day words read the same way as translated ones');
assert.equal(bare(placeHours('Su-Th 08:00-16:00', 'en')), 'Su-Th 08:00-16:00', "English keeps OSM's short form");
assert.equal(placeHours(undefined, 'ar'), '');

// The detail line: right to left as a whole in Arabic, left to right in English, each part in its own isolate.
const hit = { name: 'صيدلية النور', detail: 'طولكرم', latitude: 32.31, longitude: 35.03, category: 'pharmacy', hours: '08:00-16:00',
  phone: '09 267 1234', website: 'https://www.amal-bakery.ps/menu' };
const ar = placeDetail(hit, 'ar');
assert.ok(ar.startsWith(RLI) && ar.endsWith(PDI), 'an Arabic line runs right to left');
assert.ok(ar.includes(`${LRI}09 267 1234${PDI}`), 'the phone keeps its digit groups in order');
assert.ok(ar.includes(`${LRI}08:00–16:00${PDI}`), 'a time range stays left to right');
assert.ok(ar.includes(`${FSI}طولكرم${PDI}`), 'a name keeps its own direction');
assert.ok(ar.includes(`${LRI}amal-bakery.ps${PDI}`), 'the website shows its host');
assert.equal(bare(ar), 'طولكرم · صيدلية · 08:00–16:00 · 09 267 1234 · amal-bakery.ps');
assert.equal(spoken(ar), 'طولكرم · صيدلية · 08:00–16:00 · 09 267 1234 · amal-bakery.ps', 'a screen reader gets the words without the marks');
assert.equal(bare(placeDetail({ ...hit, category: 'constructor' }, 'en')), 'طولكرم · 08:00-16:00 · 09 267 1234 · amal-bakery.ps', 'no prototype key reads as a category');
assert.ok(placeDetail(hit, 'en').startsWith(LRI), 'an English line runs left to right');
assert.equal(bare(placeDetail(hit, 'en')), 'طولكرم · Pharmacy · 08:00-16:00 · 09 267 1234 · amal-bakery.ps');
assert.equal(bare(placeDetail({ ...hit, detail: 'طولكرم\u202E', category: 'apartment' }, 'ar')), 'طولكرم · 08:00–16:00 · 09 267 1234 · amal-bakery.ps',
  'an untranslated category and a stray override are dropped');
assert.equal(placeDetail({ name: 'x', detail: '', latitude: 0, longitude: 0 }, 'ar'), '');

// Websites: the host for the line; only a plain public address opens.
assert.equal(websiteHost('https://www.amal-bakery.ps/menu'), 'amal-bakery.ps');
assert.equal(websiteHost('http://info@eyecenter.ps'), '');
assert.equal(placeWebsite(hit), hit.website);
for (const website of ['http://info@eyecenter.ps', 'https://bank.ps\\@evil.example', 'javascript:alert(1)', 'tel:0599123456',
  'http://212.14.238.196:81/LoginPage.aspx', 'http://localhost:8080/admin', 'http://facebook/AbuAbdallah/.com', 'https://example.com:99999']) // even from a server before the rule
  assert.equal(placeWebsite({ ...hit, website }), '', `${website} is never opened`);
assert.equal(placeWebsite({ ...hit, website: 'https://example.com:8080/menu' }), 'https://example.com:8080/menu', 'a valid public port still opens');
assert.equal(placePhone({ phone: '٠٩ ٢٦٧ ١٢٣٤' }), '092671234', 'Arabic-Indic phone digits dial as ASCII');
assert.equal(placePhone({ phone: '０９ ２６７ １２３４' }), '092671234', 'fullwidth phone digits dial as ASCII');
assert.equal(placeWebsite({ ...hit, website: 'https://xn--mgbh0fb.xn--ygbi2ammx/' }), 'https://xn--mgbh0fb.xn--ygbi2ammx/', 'an Arabic domain (punycode) opens');

// Dialable phone extraction: slash-separated and multi-+ OSM values dial the first valid number only.
assert.equal(placePhone({ ...hit, phone: '+970 599 51 1800 / +970 2 2963470' }), '+970599511800');
assert.equal(placePhone({ ...hit, phone: '+972 2-627-9128 / +972 2-627-9179' }), '+97226279128');
assert.equal(placePhone({ ...hit, phone: '+970 2 2967021/2/3/4' }), '+97022967021');
assert.equal(placePhone({ ...hit, phone: '+970 599 51 1800 · +970 2 2963470' }), '+970599511800');
assert.equal(placePhone({ ...hit, phone: '+970 599 51 1800; +970 2 2963470' }), '+970599511800');
assert.equal(placePhone({ ...hit, phone: '+970 599 51 1800 +970 2 2963470' }), '+970599511800');
assert.equal(placePhone({ ...hit, phone: '+970 ( +972)-2-241-2020' }), '+97222412020');
assert.equal(placePhone({ ...hit, phone: '+972 (0)2 626 7800' }), '+97226267800');
assert.equal(placePhone({ ...hit, phone: '+/72-2-5696569' }), '');
assert.equal(placePhone({ ...hit, phone: '+970' }), '');
assert.equal(placePhone({ ...hit, phone: '00970' }), '');
assert.equal(placePhone({ ...hit, phone: '0599123456 0599654321' }), '');
assert.equal(placePhone({ ...hit, phone: '101' }), '101');
assert.equal(placePhone({ ...hit, phone: '09 267 1234' }), '092671234');
assert.equal(placePhone({ ...hit, phone: '+' }), '');
assert.equal(placePhone({ ...hit, phone: undefined }), '');

// The suggestion form's rules (the server's own, src/place-rules.ts): each broken field is named.
assert.equal(visibleText(' مخبز\u200B\u202E  الأمل \n'), 'مخبز الأمل');
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز الأمل', nameEn: 'Al-Amal Bakery', phone: '09 267 1234', website: 'amal-bakery.ps', hours: '06:00-22:00' }), []);
assert.deepEqual(placeFormProblems({ nameAr: '', nameEn: '', phone: '', website: '', hours: '' }), ['nameAr']);
assert.deepEqual(placeFormProblems({ nameAr: 'Latin only', nameEn: 'اتصل 0599123456', phone: '(((', website: 'info@eyecenter.ps', hours: '<b>9</b>' }),
  ['nameAr', 'nameEn', 'phone', 'website', 'hours']);
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز', nameEn: '', phone: '+970 9 267 1234', website: 'https://www.facebook.com/pages/مجمع-التاج', hours: '٠٨:٠٠ ص - ٠٦:٠٠ م، الجمعة مغلق' }), [],
  'an Arabic path and Arabic hours are accepted');
for (const website of ['متجر.ps', 'https://مثال.فلسطين', 'Shorouk.PS/books'])
  assert.deepEqual(placeFormProblems({ nameAr: 'مخبز', nameEn: '', phone: '', website, hours: '' }), [], `${website} is a website the server accepts`);
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز', nameEn: '', phone: '٠٩ ٢٦٧ ١٢٣٤', website: '', hours: '' }), [], 'Arabic-Indic phone digits are accepted');
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز', nameEn: '', phone: '０９ ２６７ １２３４', website: '', hours: '' }), [], 'fullwidth phone digits are accepted');
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز', nameEn: '', phone: '', website: 'example.com:65536', hours: '' }), ['website'], 'an invalid port is marked on the Website field');
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز', nameEn: '', phone: '', website: `facebook.com/${'م'.repeat(40)}`, hours: '' }), ['website'],
  'the address is measured about as the server stores it (each Arabic letter of the path becomes six characters)');
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز ٠٥٩٩١٢٣٤٥٦', nameEn: '', phone: '', website: '', hours: '' }), ['nameAr']);
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز', nameEn: String.fromCharCode(0x200b), phone: '', website: '', hours: '' }), [],
  'an invisible-only English name is no English name');
// Fullwidth digits are a phone number too (NFKC), in the one rule the server and the app share.
assert.ok(holdsPhoneNumber('مخبز ０５９９１２３４５６'));
assert.ok(holdsPhoneNumber('मो ०५९९१२३४५६'), 'Devanagari digits');
assert.ok(holdsPhoneNumber('ร้าน ๐๕๙๙๑๒๓๔๕๖'), 'Thai digits');
assert.ok(holdsPhoneNumber('اتصل 0599-----123456'), 'however many separators sit between the digits');
assert.ok(holdsPhoneNumber('٠٥٩٩ ١٢٣ ٤٥٦'));
assert.ok(!holdsPhoneNumber('مخبز 24 ساعة 7 أيام'), 'numbers apart, between words, are not a phone');
assert.ok(!holdsPhoneNumber('Mo-Fr 0800 then 1600'));
// A joiner that shapes letters is kept; a zero-width space is not.
const zwnj = String.fromCharCode(0x200c), zwsp = String.fromCharCode(0x200b);
assert.equal(visibleText(`كتاب${zwnj}ة${zwsp}`), `كتاب${zwnj}ة`);

// Both place screens isolate the town from the LTR coordinate token instead of reversing the pair in one Arabic isolate.
for (const [path, marker] of [['src/place-suggestion.tsx', 'point.latitude'], ['src/app/admin/places.tsx', 'item.latitude']]) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  assert.match(source, /isolate\(city\(/, `${path} isolates the town separately`);
  assert.ok(source.includes(`ltr(\`\${${marker}.toFixed(5)}`), `${path} keeps latitude/longitude left to right`);
}
// Outgoing suggestion phones leave the client as ASCII digits so an older server after rollback accepts localized keyboard input.
for (const localized of ['٠٩ ٢٦٧ ١٢٣٤', '۰۹ ۲۶۷ ۱۲۳۴', '０９ ２６７ １２３４'])
  assert.equal(placePhoneDigits(visibleText(localized)), '09 267 1234');
assert.ok(readFileSync(new URL('../src/place-suggestion.tsx', import.meta.url), 'utf8').includes('phone: placePhoneDigits(visibleText(phone))'),
  'place-suggestion normalizes outgoing phone digits before submission');

console.log('place details: ok');
