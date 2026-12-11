# 08c · NTF-01 (app): create the per-event Android channels

Status: ready-for-agent
Blocked by: 08b; 07 (ship in the same native version, 1.1.17)
Gap: G-U-32 + G-H-13 (catalogue.md)
Size: S · Gates: native

All pushes use one Android channel `default` (`src/native-push.ts:148-150`), so a captain who mutes routine updates
also mutes job offers. SRS NTF-01 (line 536) requires per-event channels with versioned ids. The server's per-kind
mutes and quiet hours (`server/domain/native-push.ts:23-24`, route `:168`) stay unexposed; Android settings carry the
controls.

## Acceptance criteria

- [ ] The new build creates the six channels with the versioned ids from 08b and localized names, keeps creating
      `default`, and registers with `channels: 1`.
- [ ] `jobs` and `attention` are high importance; the others lower.

## Verification

- Unit test of the channel list against 08b's table; A53 check in Android settings (Arabic and English) and one push
  per channel; a 1.1.16 phone still gets a push on `default`.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, A53 check. One
  review from a route other than the writer.

## Files likely touched (2)

src/native-push.ts, tests/native-push-channel-list.test.mjs
