// Web-push / native-push copy parity: every push event kind in server/push.ts has both AR and EN wording in public/sw.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webPushKind } from '../server/push.ts';
import { copy } from '../src/copy.ts';

const pushSource = readFileSync(new URL('../server/push.ts', import.meta.url), 'utf8');
const pushBlock = /const pushWords: Record<string, \{ ar: string; en: string \}> = \{\r?\n([\s\S]*?)\r?\n\};/.exec(pushSource)?.[1];
assert.ok(pushBlock, 'pushWords block exists in server/push.ts');
const serverKinds = [...pushBlock.matchAll(/^  ([a-z_]+): \{ ar: '((?:[^'\\]|\\.)*)', en: '((?:[^'\\]|\\.)*)' \},?$/gm)];
assert.ok(serverKinds.length >= 35, `expected all server push kinds, found ${serverKinds.length}`);

const swSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const swBlock = /\nconst words = (\{\r?\n[\s\S]*?\r?\n\});/.exec(swSource)?.[1];
assert.ok(swBlock, 'words block exists in public/sw.js');
const words = new Function(`return (${swBlock});`)();
assert.equal(typeof words.ar, 'object');
assert.equal(typeof words.en, 'object');

// Confirm every kind server/push.ts defines has non-empty Arabic and English wording in public/sw.js.
for (const [, kind, arText, enText] of serverKinds) {
  assert.match(arText, /[\u0600-\u06FF]/, `server/push.ts ar.${kind} contains Arabic`);
  assert.match(enText, /[A-Za-z]/, `server/push.ts en.${kind} contains English`);
  assert.doesNotMatch(arText, /سائق/, `server/push.ts ar.${kind} uses كابتن instead of سائق`);
  const wireKind = webPushKind(kind);
  const swKey = wireKind === 'return_complete' ? 'returned' : wireKind;
  if (wireKind === 'return_complete') {
    assert.match(swSource, /data\.kind === 'return_complete' \? 'returned' : data\.kind/, 'sw.js maps return_complete to returned');
  }
  assert.equal(typeof words.ar[swKey], 'string', `public/sw.js ar missing push kind: ${swKey}`);
  assert.equal(typeof words.en[swKey], 'string', `public/sw.js en missing push kind: ${swKey}`);
  assert.match(words.ar[swKey], /[\u0600-\u06FF]/, `public/sw.js ar.${swKey} contains Arabic`);
  assert.match(words.en[swKey], /[A-Za-z]/, `public/sw.js en.${swKey} contains English`);
  assert.doesNotMatch(words.ar[swKey], /سائق/, `public/sw.js ar.${swKey} uses كابتن instead of سائق`);
}

// Explicitly guard the three shop events and the session-neutral fallback rewrite.
for (const kind of ['merchant_order', 'shop_consent', 'shop_update', 'account_update']) {
  assert.ok(words.ar[kind]?.trim(), `public/sw.js ar defines ${kind}`);
  assert.ok(words.en[kind]?.trim(), `public/sw.js en defines ${kind}`);
}

// Both languages define the exact same set of service worker keys.
assert.deepEqual(Object.keys(words.ar).sort(), Object.keys(words.en).sort(), 'public/sw.js ar and en keys match');

// Placeholder parity check across src/copy.ts AR and EN dictionaries.
const placeholders = value => [...String(value).matchAll(/\{[a-zA-Z0-9_]+\}/g)].map(m => m[0]).sort();
for (const key of Object.keys(copy.ar)) {
  const arVal = copy.ar[key];
  const enVal = copy.en[key];
  if (typeof arVal === 'string' && typeof enVal === 'string') {
    assert.deepEqual(placeholders(arVal), placeholders(enVal), `src/copy.ts placeholder parity mismatch for ${key}`);
  }
}
console.log(`sw push & copy placeholder parity: ${serverKinds.length} server kinds + ${Object.keys(copy.ar).length} copy keys verified`);
