import assert from 'node:assert/strict';
import test from 'node:test';
import { clearHomePlacesCache } from '../src/home-places-cache.ts';
import { loadMessagesOnly, messagesOnlyKey, saveMessagesOnly } from '../src/messages-only.ts';

function memoryStorage() {
  const map = new Map();
  let chain = Promise.resolve();
  return {
    map,
    store: {
      exclusive(run) {
        const next = chain.then(run, run);
        chain = next.catch(() => {});
        return next;
      },
      async get(key) {
        return map.get(key) ?? null;
      },
      async set(key, value) {
        if (value === null) map.delete(key);
        else map.set(key, value);
      },
    },
  };
}

test('the key is per account', () => {
  assert.equal(messagesOnlyKey(7), 'wind.messagesOnly.v1.7');
  assert.notEqual(messagesOnlyKey(7), messagesOnlyKey(8));
});

test('two accounts on one device are isolated', async () => {
  const { store } = memoryStorage();
  await saveMessagesOnly(7, true, store);
  await saveMessagesOnly(8, false, store);
  assert.equal(await loadMessagesOnly(7, store), true);
  assert.equal(await loadMessagesOnly(8, store), false);
  await saveMessagesOnly(7, false, store);
  assert.equal(await loadMessagesOnly(7, store), false);
  assert.equal(await loadMessagesOnly(8, store), false);
});

test('the value survives a sign-out and sign-in of the same account', async () => {
  const { map, store } = memoryStorage();
  await store.set('token', 'secret');
  await saveMessagesOnly(7, true, store);
  // What sign-out clears (src/session.tsx forget): the token, the outbox, the shop cart and the home places cache.
  // The messages-only key is deliberately not among them.
  await store.set('token', null);
  await clearHomePlacesCache(7, store);
  assert.equal(map.has('token'), false);
  assert.equal(await loadMessagesOnly(7, store), true);
  await store.set('token', 'new-secret');
  assert.equal(await loadMessagesOnly(7, store), true);
});

test('a missing or unreadable value is off', async () => {
  const { store } = memoryStorage();
  assert.equal(await loadMessagesOnly(9, store), false);
  await store.set(messagesOnlyKey(9), 'garbage');
  assert.equal(await loadMessagesOnly(9, store), false);
});

test('an invalid account id reads off and writes nothing', async () => {
  const { map, store } = memoryStorage();
  assert.equal(await loadMessagesOnly(0, store), false);
  await saveMessagesOnly(0, true, store);
  await saveMessagesOnly(-3, true, store);
  assert.equal(map.size, 0);
});

test('a storage failure reads as off and never throws', async () => {
  const store = {
    get: async () => { throw new Error('boom'); },
    set: async () => { throw new Error('boom'); },
  };
  assert.equal(await loadMessagesOnly(7, store), false);
  await saveMessagesOnly(7, true, store);
});
