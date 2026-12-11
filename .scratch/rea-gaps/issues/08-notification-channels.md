# 08 · Separate Android notification channels

Status: ready-for-agent
Blocked by: 07 (ship in the same native version)
Gap: G-U-12 + G-H-13 (catalogue.md)
Size: S · Gates: native

All pushes use one Android channel `default` (`src/native-push.ts:149`), so a captain who mutes routine updates also mutes job offers. SRS NTF-01 is P.

The server already has per-kind mutes and quiet hours (`server/domain/native-push.ts:23-24`, `POST /api/push/native/preferences` at `:168`) that no client calls; this ticket leaves them unexposed.

**Simplicity:** two or three channels mapped from existing push kinds (jobs and offers; order updates; support and routine). Users control them in Android settings: no in-app settings screen.

## Acceptance criteria

- [ ] Channels are created with localized names; each existing push kind maps to one channel.
- [ ] Job and offer pushes stay high importance; routine ones default lower.
- [ ] Server payloads carry the channel id; older app builds still receive pushes on `default`.

## Verification

- Unit test of the kind→channel map; A53 check in Android settings (Arabic and English) and one push per channel.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, and an A53 check. Reviews from routes other than the writer (two for schema or money).

## Files likely touched

src/native-push.ts, server/push.ts, tests/*
