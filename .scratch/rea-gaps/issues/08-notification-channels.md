# 08 · NTF-01: per-event Android notification channels

Status: ready-for-agent
Blocked by: 07 (ship in the same native version, 1.1.17)
Gap: G-U-32 + G-H-13 (catalogue.md)
Size: S · Gates: native, schema (one nullable column) → persistence review, two routes

All pushes use one Android channel `default` (`src/native-push.ts:148-150`; the server names it in
`server/push.ts:90-92`), so a captain who mutes routine updates also mutes job offers. SRS NTF-01 (line 536) requires
per-event channels `jobs`, `status`, `cash`, `attention`, `chat` and `merchant_orders`, with versioned ids.

The server's per-kind mutes and quiet hours (`server/domain/native-push.ts:23-24`, route `:168`) stay unexposed; Android
settings carry the controls.

## Old builds

A 1.1.15 or 1.1.16 phone has only `default`. The new build sends `channels: 1` when it registers its token; the server
stores it (`native_push_tokens.channel_set INTEGER NULL`) and names a per-event channel only for tokens with
`channel_set >= 1`. Every other token keeps `channelId: 'default'`. The new build also keeps creating `default`, so a
payload that still names it shows.

## Acceptance criteria

- [ ] The six channels from NTF-01 are created with versioned ids (for example `jobs.v1`) and localized names; every
      existing push kind maps to one of them (a table in code with a test).
- [ ] `jobs` and `attention` are high importance; the others default lower.
- [ ] Registration stores `channel_set`; payloads name the per-event channel only for `channel_set >= 1`, else `default`.

## Verification

- Unit test of the kind→channel map; persistence test that an old token gets `default` and a new one its channel;
  A53 check in Android settings (Arabic and English) and one push per channel.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, A53 check. Two
  reviews from two routes other than the writer (persistence).

## Files likely touched (5)

src/native-push.ts, server/push.ts, server/domain/native-push.ts, server/db/postgres-native-push.sql (+ SQLite schema line), tests/native-push-channels.test.mjs
