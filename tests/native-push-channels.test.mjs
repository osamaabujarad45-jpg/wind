// NTF-01 (08b): the kind-to-channel table is exhaustive, an old build keeps 'default', and register stores the
// channel set the app reports (and clears it when an older build registers again).
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { Persistence } from '../server/db/persistence.ts';
import { NativePush, PUSH_KINDS, nativeTokenHash } from '../server/domain/native-push.ts';
import { expoChannelId } from '../server/push.ts';
import { DEFAULT_PUSH_CHANNEL, PUSH_CHANNELS } from '../src/push-channels.ts';

// Every kind the server can deliver has exactly one channel, and it is a channel the app creates.
const DELIVERED_REWRITES = ['account_update', 'profile_update', 'captain_profile_update', 'shop_profile_update'];
// Delivered PushKinds outside PUSH_KINDS (server/main.ts PushKind: SHIP-19 office follow-ups to the captain).
const DELIVERED_EXTRA = ['captain_offline', 'captain_idle'];
const channelOf = new Map();
for (const channel of PUSH_CHANNELS) {
  assert.match(channel.id, /^[a-z_]+\.v\d+$/, 'a channel id carries its version');
  assert.ok(['high', 'default'].includes(channel.importance));
  for (const kind of channel.kinds) {
    assert.ok(!channelOf.has(kind), `${kind} is listed in more than one channel`);
    channelOf.set(kind, channel.id);
  }
}
assert.equal(new Set(PUSH_CHANNELS.map(channel => channel.id)).size, PUSH_CHANNELS.length, 'channel ids are unique');
assert.deepEqual(PUSH_KINDS.filter(kind => !channelOf.has(kind)), [], 'every push kind maps to a channel');
assert.deepEqual(DELIVERED_REWRITES.filter(kind => !channelOf.has(kind)), [], 'every delivered rewrite maps to a channel');
assert.deepEqual(DELIVERED_EXTRA.filter(kind => !channelOf.has(kind)), [], 'every delivered kind outside PUSH_KINDS maps to a channel');
assert.equal(channelOf.size, PUSH_KINDS.length + DELIVERED_REWRITES.length + DELIVERED_EXTRA.length, 'the table lists no kind the server never sends');

// The payload names a per-event channel only for a token that registered its channel set.
assert.equal(expoChannelId({}, 'job'), DEFAULT_PUSH_CHANNEL, 'a token with no channel set keeps the default channel');
assert.equal(expoChannelId({ channel_set: null }, 'job'), DEFAULT_PUSH_CHANNEL);
assert.equal(expoChannelId({ channel_set: 0 }, 'job'), DEFAULT_PUSH_CHANNEL, '0 is not a channel set');
assert.equal(expoChannelId({ channel_set: 2 }, 'job'), DEFAULT_PUSH_CHANNEL, 'unsupported future channel set falls back to default');
assert.equal(expoChannelId({ channel_set: 99 }, 'job'), DEFAULT_PUSH_CHANNEL, 'unknown channel set falls back to default');
assert.equal(expoChannelId({ channel_set: '1' }, 'job'), DEFAULT_PUSH_CHANNEL, 'only a stored integer counts');
assert.equal(expoChannelId({ channel_set: 1 }, 'job'), channelOf.get('job'));
assert.equal(expoChannelId({ channel_set: 1 }, 'merchant_order'), 'merchant_orders.v1');
assert.equal(expoChannelId({ channel_set: 1 }, 'not-a-kind'), DEFAULT_PUSH_CHANNEL, 'an unknown kind never names a channel the phone may not have');

// Register stores the supported channel set, clears it when omitted, and refuses unsupported values.
const dir = mkdtempSync(join(tmpdir(), 'wind-push-channels-'));
const sqlite = new DatabaseSync(join(dir, 'test.db'));
initializeSqlite(sqlite);
const db = new Persistence({ sqlite });
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const push = new NativePush(db, fail);
const session = 'syntheticsession';
sqlite.exec(`INSERT INTO users(id,phone,name,password,role,status,created_at) VALUES(1,'0599822998','Synthetic','x','customer','active',1);
  INSERT INTO sessions(token_hash,user_id,created_at) VALUES('${createHash('sha256').update(session).digest('hex')}',1,${Date.now()});`);
const ctx = body => ({ user: { id: 1, role: 'customer', status: 'active' }, body, req: { headers: { authorization: `Bearer ${session}` } } });
const token = `ExponentPushToken[synthetic-${randomUUID().slice(0, 8)}]`, deviceId = randomUUID();
const stored = () => sqlite.prepare('SELECT channel_set FROM native_push_tokens WHERE token_hash=?').get(nativeTokenHash(token)).channel_set;
try {
  await push.register(ctx({ expoPushToken: token, deviceId, platform: 'android', channels: 1 }));
  assert.equal(stored(), 1, 'a new build stores its channel set');
  await push.register(ctx({ expoPushToken: token, deviceId, platform: 'android' }));
  assert.equal(stored(), null, 'an older build registering again stores NULL');
  await push.register(ctx({ expoPushToken: token, deviceId, platform: 'android', channels: 1 }));
  assert.equal(stored(), 1, 're-registering supported channel set restores 1');
  for (const channels of [0, 2, 99, 1000, 1001, 1.5, '1', null, true]) {
    await assert.rejects(push.register(ctx({ expoPushToken: token, deviceId, platform: 'android', channels })),
      error => error.status === 400 && error.message === 'invalid_input', `channels ${JSON.stringify(channels)} is refused`);
  }
  assert.equal(stored(), 1, 'a refused registration writes nothing');
  console.log('native push channels: one channel per kind, old-build fallback, register stores and clears the channel set');
} finally {
  await db.close();
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
}
