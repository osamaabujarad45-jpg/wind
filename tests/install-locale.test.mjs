import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/install.js', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
function openGuide(storage, browserLanguage) {
  const nodes = new Map();
  const getElementById = id => {
    if (!nodes.has(id)) nodes.set(id, { addEventListener: (event, handler) => { nodes.get(id)[event] = handler; }, setAttribute() {} });
    return nodes.get(id);
  };
  const documentElement = {};
  const heading = { dataset: { ar: 'دليل التثبيت', en: 'Install guide' } };
  runInNewContext(source, { localStorage: storage, navigator: { language: browserLanguage },
    document: { documentElement, getElementById, querySelector: () => heading, querySelectorAll: () => [heading] },
    window: { matchMedia: () => ({ matches: false }) } });
  return { element: documentElement, toggle: getElementById('language').click, heading };
}

const values = new Map([['language', 'ar']]);
const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
const guide = openGuide(storage, 'en-US');
assert.deepEqual(guide.element, { lang: 'ar', dir: 'rtl' }, 'the app preference wins over the browser language');
guide.toggle();
assert.equal(values.get('language'), 'en');
assert.equal(openGuide(storage, 'ar-PS').heading.textContent, 'Install guide', 'the selected language survives reload');
values.set('language', 'invalid');
assert.equal(openGuide(storage, 'ar-PS').element.lang, 'ar');

const denied = () => { throw new Error('storage unavailable'); };
const privateGuide = openGuide({ getItem: denied, setItem: denied }, 'en-US');
privateGuide.toggle();
assert.deepEqual(privateGuide.element, { lang: 'ar', dir: 'rtl' }, 'the toggle still works when storage is blocked');
assert.match(shell, /<noscript>.*lang="ar".*lang="en".*<\/noscript>/s, 'the app fallback is readable in both languages');
console.log('Install guide uses the shared language preference, with a working fallback when storage is blocked');


const installHtml = readFileSync(new URL('../public/install.html', import.meta.url), 'utf8');
const installJs = readFileSync(new URL('../public/install.js', import.meta.url), 'utf8');
assert.match(installHtml, /<script src="\/install\.js\?v=wind6b" defer><\/script>/);
assert.equal((installHtml.match(/id="how-to-use"[\s\S]*?<\/section>/) || [''])[0].match(/<li>/g)?.length, 4);
assert.match(installHtml, /id="steps"/);
assert.match(installHtml, /id="ios-updates"/);
assert.match(installHtml, /data-ar="[^"]*الكابتن[^"]*"/);
assert.match(installJs, /positiveInteger\(info\.versionCode\)/);
assert.match(installJs, /\\u2066\$\{apk\.version\}/);
console.log('Install guide has Wind 6 usage, update guidance, and captain copy');

async function renderApkMeta(language, info) {
  const values = new Map([['language', language]]);
  const nodes = new Map();
  const makeNode = id => ({ id, dataset: {}, textContent: '', hidden: false, classList: { add() {} }, addEventListener() {}, setAttribute() {} });
  const getElementById = id => { if (!nodes.has(id)) nodes.set(id, makeNode(id)); return nodes.get(id); };
  const heading = makeNode('heading');
  heading.dataset = { ar: 'دليل التثبيت', en: 'Install guide' };
  const documentElement = {};
  const context = {
    localStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) },
    navigator: { language: language === 'ar' ? 'ar-PS' : 'en-US', userAgent: '', maxTouchPoints: 0, standalone: false, clipboard: { writeText: async () => {} } },
    document: { documentElement, getElementById, querySelector: () => heading, querySelectorAll: () => [heading], title: '' },
    window: { matchMedia: () => ({ matches: false }) },
    fetch: async () => ({ ok: true, json: async () => info }),
  };
  runInNewContext(installJs, context);
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  return {
    meta: nodes.get('apk-meta').textContent, sha: nodes.get('apk-sha').textContent,
    href: nodes.get('apk').href, download: nodes.get('apk').download,
  };
}

const release = {
  version: '1.1.22', versionCode: 82, bytes: 107 * 1048576, file: 'wind-1.1.22-vc82.apk',
  sha256: 'a'.repeat(64), signerSha256: '5947bab05b2173ee99fc29a817e94070e71e15f93ae2c6681fcdce5e08403a2c',
};
for (const language of ['ar', 'en']) {
  const expected = language === 'ar'
    ? '\u0627\u0644\u0625\u0635\u062f\u0627\u0631 \u20661.1.22 (82)\u2069 · 107 \u0645.\u0628 · \u0623\u0646\u062f\u0631\u0648\u064a\u062f 7 \u0623\u0648 \u0623\u062d\u062f\u062b'
    : 'Version 1.1.22 (82) · 107 MB · Android 7 or newer';
  assert.deepEqual(await renderApkMeta(language, release), {
    meta: expected, sha: 'SHA-256 ' + release.sha256, href: '/download/' + release.file, download: release.file,
  }, `${language} binds verified APK metadata`);
  const invalid = [
    { signerSha256: undefined }, { signerSha256: '0'.repeat(64) }, { file: undefined }, { sha256: undefined },
    { versionCode: undefined }, { versionCode: 0 }, { versionCode: '82' },
  ];
  for (const fields of invalid) {
    assert.deepEqual(await renderApkMeta(language, { ...release, ...fields }), {
      meta: '', sha: '', href: '/download/wind.apk', download: 'wind.apk',
    }, `${language} rejects invalid ${Object.keys(fields)[0]}`);
  }
}
console.log('Install guide renders APK metadata dynamically in Arabic and English');
