// NTF-01 (REA 08c): Android creates `default` plus every channel in src/push-channels.ts with localized names
// and matching importance, and registers with channels: PUSH_CHANNEL_SET (1).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DEFAULT_PUSH_CHANNEL, PUSH_CHANNEL_SET, PUSH_CHANNELS } from '../src/push-channels.ts';

const fake = { revision: 1, channels: [], registers: [], platform: 'android' };
globalThis.__nativePushChannelListTest = fake;
const modules = {
  'expo-notifications': `const fake = globalThis.__nativePushChannelListTest;
    export const AndroidImportance = { HIGH: 4, DEFAULT: 3 };
    export const setNotificationHandler = () => {};
    export const addNotificationResponseReceivedListener = () => {};
    export const getLastNotificationResponseAsync = async () => null;
    export const setNotificationChannelAsync = async (id, input) => { fake.channels.push({ id, ...input }); };
    export const getPermissionsAsync = async () => ({ status: 'granted', canAskAgain: true });
    export const requestPermissionsAsync = async () => ({ status: 'granted' });
    export const getExpoPushTokenAsync = async () => ({ data: 'ExponentPushToken[test12345678]' });`,
  'expo-crypto': `export const randomUUID = () => '00000000-0000-4000-8000-00000000008c';`,
  'expo-constants': `export default {};`,
  'expo-router': `export const router = {};`,
  'react-native': `export const Platform = { get OS() { return globalThis.__nativePushChannelListTest.platform; } };`,
  './api-client': `export const apiSessionCredential = () => null;
    export const errorCode = error => error?.message ?? 'server_error';`,
  './api': `const fake = globalThis.__nativePushChannelListTest;
    export const apiSessionRevision = () => fake.revision;
    export const api = async (path, body) => { fake.registers.push({ path, body }); return { delivering: true }; };
    export const storage = { get: async () => null, set: async () => {} };`,
};
const sourceUrl = new URL('../src/native-push.ts', import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === sourceUrl.href && Object.hasOwn(modules, specifier))
      return { url: 'native-push-channel-list-test:' + specifier, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('native-push-channel-list-test:'))
      return { format: 'module', source: modules[url.slice('native-push-channel-list-test:'.length)], shortCircuit: true };
    return next(url, context);
  },
});

try {
  const { registerNativePush } = await import(sourceUrl.href);
  for (const lang of ['ar', 'en']) {
    fake.channels.length = 0;
    fake.registers.length = 0;
    assert.equal(await registerNativePush(lang), true);
    const expected = [
      { id: DEFAULT_PUSH_CHANNEL, name: lang === 'ar' ? 'ويند' : 'Wind', importance: 4 },
      ...PUSH_CHANNELS.map(channel => ({
        id: channel.id,
        name: channel.name[lang],
        importance: channel.importance === 'high' ? 4 : 3,
      })),
    ];
    assert.deepEqual(fake.channels, expected, `${lang}: creates default plus every per-event channel in src/push-channels.ts`);
    assert.equal(fake.registers.length, 1);
    assert.equal(fake.registers[0].path, '/push/native/register');
    assert.equal(fake.registers[0].body.channels, PUSH_CHANNEL_SET, `${lang}: registers with channels=${PUSH_CHANNEL_SET}`);
    assert.equal(fake.registers[0].body.lang, lang);
  }
  // iOS does not create Android channels or claim an Android channel set.
  fake.platform = 'ios';
  fake.channels.length = 0;
  fake.registers.length = 0;
  assert.equal(await registerNativePush('en'), true);
  assert.deepEqual(fake.channels, [], 'iOS creates no Android notification channels');
  assert.equal('channels' in fake.registers[0].body, false, 'iOS registration omits Android channels');
  console.log('Native push channel list: default + 6 localized Android channels and channels=1 registration passed');
} finally {
  hooks.deregister();
  delete globalThis.__nativePushChannelListTest;
}
