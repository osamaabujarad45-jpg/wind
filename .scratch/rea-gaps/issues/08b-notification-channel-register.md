# 08b · NTF-01 (server): store the channel set and name the channel only when the phone has it

Status: ready-for-agent
Blocked by: 08a
Gap: G-U-32 + G-H-13 (catalogue.md)
Size: S · Gates: none (uses 08a's column) → one review

## Acceptance criteria

- [ ] `POST /api/push/native/register` (`server/domain/native-push.ts:166`) accepts `channels: 1` and stores it in
      `channel_set`; a register without it stores NULL (old builds).
- [ ] Each push kind maps to one of the NTF-01 channels `jobs`, `status`, `cash`, `attention`, `chat`,
      `merchant_orders` (a table in code). The payload (`server/push.ts:90-92`) names the versioned per-event channel
      (for example `jobs.v1`) only for tokens with `channel_set >= 1`; every other token keeps `channelId: 'default'`.

## Verification

- Test on SQLite and PG: old and new registrations; an old token's payload names `default`, a new one its channel;
  every `PUSH_KINDS` entry has a channel. One review from a route other than the writer.

## Files likely touched (3)

server/domain/native-push.ts, server/push.ts, tests/native-push-channels.test.mjs
