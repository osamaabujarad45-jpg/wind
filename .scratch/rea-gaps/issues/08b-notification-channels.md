# 08b · NTF-01: per-event Android notification channels

Status: ready-for-agent
Blocked by: 08a; 07 (ship in the same native version, 1.1.17)
Gap: G-U-32 + G-H-13 (catalogue.md)
Size: S · Gates: native

All pushes use one Android channel `default` (`src/native-push.ts:148-150`; the server names it in
`server/push.ts:90-92`), so a captain who mutes routine updates also mutes job offers. SRS NTF-01 (line 536) requires
per-event channels `jobs`, `status`, `cash`, `attention`, `chat` and `merchant_orders`, with versioned ids. The
server's per-kind mutes and quiet hours (`server/domain/native-push.ts:23-24`, route `:168`) stay unexposed; Android
settings carry the controls.

## Acceptance criteria

- [ ] The new build creates the six channels with versioned ids (for example `jobs.v1`) and localized names, keeps
      creating `default`, and registers with `channels: 1`.
- [ ] Every existing push kind maps to one channel (a table in code with a test); `jobs` and `attention` are high
      importance, the others lower.
- [ ] The server names the per-event channel only for tokens with `channel_set >= 1` (08a); every other token keeps
      `channelId: 'default'`, so 1.1.15 and 1.1.16 phones keep receiving pushes.

## Verification

- Unit test of the kind→channel map and of the old/new token choice; A53 check in Android settings (Arabic and
  English) and one push per channel; a 1.1.16 phone still gets a push.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, A53 check. One
  review from a route other than the writer.

## Files likely touched (3)

src/native-push.ts, server/push.ts, tests/native-push-channels.test.mjs
