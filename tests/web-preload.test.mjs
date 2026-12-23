import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { preloadLink, readWebChunks, webChunksIn } from '../server/domain/web-preload.ts';

const hash = '0123456789abcdef0123456789abcdef', file = name => `/_expo/static/js/web/${name}-${hash}.js`;
const keys = ['./(customer)/_layout.tsx', './(customer)/index.tsx', './_layout.tsx', './driver/_layout.tsx', './driver/index.tsx', './order/[id].tsx', './welcome.tsx'];
const names = ['_layout', 'home', '_layout2', '_layout3', 'captain', '[id]', 'welcome'];
const entry = `__d(function(g,r,i,a,m,e,d){x({"./_layout.txt":1})},1,[]);__d(function(g,r,i,a,m,e,d){const t=Object.defineProperties({},{${
  // The minifier writes the first entry differently from the rest.
  keys.map((key, at) => `"${key}":{enumerable:!0,get${at ? `:()=>r(d[1])(d[${at + 2}],d.paths)` : `(){var t;return t=r(d[1])(d[${at + 2}],d.paths),r(d[1]),t}`}}`).join(',')}});m.exports=t},807,{"0":9,"1":808,${
  keys.map((_, at) => `"${at + 2}":${900 + at}`).join(',')},"paths":{${keys.map((_, at) => `"${900 + at}":"${file(names[at])}"`).join(',')}}});`;
const chunks = readWebChunks(entry, [`copy-ar-${hash}.js`, `copy-en-${hash}.js`, 'copy-en-old.js']);
assert.deepEqual(chunks.layouts, ['_layout', '_layout2', '_layout3'].map(file));
assert.deepEqual([...chunks.routes], [['/', file('home')], ['/driver', file('captain')], ['/welcome', file('welcome')]]);
const files = (path, language) => [...preloadLink(chunks, path, language).matchAll(/<([^>]+)>; rel=preload; as=script/g)].map(match => match[1]);
const layouts = chunks.layouts;
assert.deepEqual(files('/', 'ar-PS,ar;q=0.9,en;q=0.8'), [...layouts, file('copy-ar'), file('home'), file('welcome')]);
assert.deepEqual(files('/welcome', 'en-GB,en;q=0.9'), [...layouts, file('copy-en'), file('welcome')]);
assert.deepEqual(files('/driver/', 'he-IL,he;q=0.9,en;q=0.8'), [...layouts, file('copy-ar'), file('captain')], 'only a first choice of English is English');
assert.deepEqual(files('/order/17'), [...layouts, file('copy-ar')], 'a detail page still names its layouts and words');
// Anything it cannot read serves without hints; nothing outside the script folder is ever named.
for (const text of ['', 'nonsense', entry.replaceAll('"paths"', '"path"')]) assert.equal(preloadLink(readWebChunks(text), '/'), undefined);
assert.equal(readWebChunks(entry.replaceAll('/_expo/static/js/web/', 'https://other.example/')).layouts.length, 0);
assert.equal(preloadLink(webChunksIn('no-such-folder'), '/'), undefined);
if (existsSync('dist/index.html')) { // the real build: a bundler change must not switch the hints off unnoticed
  const real = webChunksIn('dist');
  assert(real.layouts.length === 5 && real.routes.get('/') && real.routes.get('/welcome') && real.words.ar && real.words.en, 'the web build no longer lists its routes as server/domain/web-preload.ts reads them');
}
console.log('Web preload hints: layouts, words, screens, language and unreadable builds passed');
