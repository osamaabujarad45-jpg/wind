// A place's details in a search row (WP18 review, 30 Nov): OpenStreetMap hours read in Arabic, every part of the line keeps its
// own direction (an Arabic line rendered "16:00-08:00" and "1234 267 09" before), a website shows its host and opens only when it
// is a plain public address, and the suggestion form names the field that breaks the server's rules.
import assert from 'node:assert/strict';
import { placeDetail, placeHours, placeWebsite, websiteHost } from '../src/place-detail.ts';
import { placeFormProblems, visibleText } from '../src/place-rules.ts';

const LRI = '⁦', RLI = '⁧', FSI = '⁨', PDI = '⁩';
const bare = text => text.replace(/[⁦-⁩]/g, '');

// OSM opening_hours in Arabic: days, ranges, lists, rules, holidays, 24/7 and am/pm; times stay left to right.
assert.equal(bare(placeHours('Su-Th 08:00-16:00', 'ar')), 'الأحد–الخميس 08:00–16:00');
assert.ok(placeHours('Su-Th 08:00-16:00', 'ar').includes(`${LRI}08:00–16:00${PDI}`), 'a time range is isolated left to right');
assert.equal(bare(placeHours('Mo-Su 07:00-12:00', 'ar')), 'يومياً 07:00–12:00', 'a whole week reads daily');
assert.equal(bare(placeHours('Th, Sa-Tu 08:00-17:00', 'ar')), 'الخميس، السبت–الثلاثاء 08:00–17:00');
assert.equal(bare(placeHours('Mo 10:00-22:00; Tu-Su 10:00-22:00; PH off', 'ar')), 'الاثنين 10:00–22:00؛ الثلاثاء–الأحد 10:00–22:00؛ العطل الرسمية مغلق');
assert.equal(bare(placeHours('Mo-Fr 08:00-12:00,14:00-18:00', 'ar')), 'الاثنين–الجمعة 08:00–12:00، 14:00–18:00');
assert.equal(bare(placeHours('24/7', 'ar')), 'على مدار الساعة');
assert.equal(bare(placeHours('Sa-Th 8am-5pm', 'ar')), 'السبت–الخميس 08:00–17:00');
assert.equal(bare(placeHours('Su-Th 08:00-24:00', 'ar')), 'الأحد–الخميس 08:00–24:00');
assert.equal(placeHours('Jan-Mar Mo-Fr 08:00-16:00', 'ar'), '', 'hours that keep a Latin word are left out of Arabic, not shown as code');
assert.equal(placeHours('sunrise-sunset', 'ar'), '');
assert.equal(placeHours('Mo-Fr 25:00-26:00', 'ar'), '', 'an impossible time is not shown');
assert.equal(bare(placeHours('٠٨:٠٠ ص - ٠٦:٠٠ م، الجمعة مغلق', 'ar')), '٠٨:٠٠ ص - ٠٦:٠٠ م، الجمعة مغلق', 'hours typed in Arabic stay as written');
assert.equal(bare(placeHours('8:00 - 14:00', 'ar')), '8:00 - 14:00');
assert.equal(bare(placeHours('Su-Th 08:00-16:00', 'en')), 'Su-Th 08:00-16:00', "English keeps OSM's short form");
assert.equal(placeHours(undefined, 'ar'), '');

// The detail line: right to left as a whole in Arabic, left to right in English, each part in its own isolate.
const hit = { name: 'صيدلية النور', detail: 'طولكرم', latitude: 32.31, longitude: 35.03, category: 'pharmacy', hours: '08:00-16:00',
  phone: '09 267 1234', website: 'https://www.amal-bakery.ps/menu' };
const ar = placeDetail(hit, 'ar');
assert.ok(ar.startsWith(RLI) && ar.endsWith(PDI), 'an Arabic line runs right to left');
assert.ok(ar.includes(`${LRI}09 267 1234${PDI}`), 'the phone keeps its digit groups in order');
assert.ok(ar.includes(`${FSI}08:00-16:00${PDI}`), 'hours with no letters keep their own (left-to-right) order');
assert.ok(ar.includes(`${LRI}amal-bakery.ps${PDI}`), 'the website shows its host');
assert.equal(bare(ar), 'طولكرم · صيدلية · 08:00-16:00 · 09 267 1234 · amal-bakery.ps');
assert.ok(placeDetail(hit, 'en').startsWith(LRI), 'an English line runs left to right');
assert.equal(bare(placeDetail(hit, 'en')), 'طولكرم · Pharmacy · 08:00-16:00 · 09 267 1234 · amal-bakery.ps');
assert.equal(bare(placeDetail({ ...hit, detail: 'طولكرم‮', category: 'apartment' }, 'ar')), 'طولكرم · 08:00-16:00 · 09 267 1234 · amal-bakery.ps',
  'an untranslated category and a stray override are dropped');
assert.equal(placeDetail({ name: 'x', detail: '', latitude: 0, longitude: 0 }, 'ar'), '');

// Websites: the host for the line; only a plain public address opens.
assert.equal(websiteHost('https://www.amal-bakery.ps/menu'), 'amal-bakery.ps');
assert.equal(websiteHost('http://info@eyecenter.ps'), '');
assert.equal(placeWebsite(hit), hit.website);
for (const website of ['http://info@eyecenter.ps', 'https://bank.ps\\@evil.example', 'javascript:alert(1)', 'tel:0599123456'])
  assert.equal(placeWebsite({ ...hit, website }), '', `${website} is never opened`);

// The suggestion form's rules (the server's own, src/place-rules.ts): each broken field is named.
assert.equal(visibleText(' مخبز​‮  الأمل \n'), 'مخبز الأمل');
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز الأمل', nameEn: 'Al-Amal Bakery', phone: '09 267 1234', website: 'amal-bakery.ps', hours: '06:00-22:00' }), []);
assert.deepEqual(placeFormProblems({ nameAr: '', nameEn: '', phone: '', website: '', hours: '' }), ['nameAr']);
assert.deepEqual(placeFormProblems({ nameAr: 'Latin only', nameEn: 'اتصل 0599123456', phone: '(((', website: 'info@eyecenter.ps', hours: '<b>9</b>' }),
  ['nameAr', 'nameEn', 'phone', 'website', 'hours']);
assert.deepEqual(placeFormProblems({ nameAr: 'مخبز', nameEn: '', phone: '+970 9 267 1234', website: 'https://www.facebook.com/pages/مجمع-التاج', hours: '٠٨:٠٠ ص - ٠٦:٠٠ م، الجمعة مغلق' }), [],
  'an Arabic path and Arabic hours are accepted');

console.log('place details: ok');
