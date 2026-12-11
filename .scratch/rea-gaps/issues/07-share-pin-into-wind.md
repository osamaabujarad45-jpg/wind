# 07 · Start a booking by sharing a map pin into Wind

Status: ready-for-agent
Blocked by: P5 (expo-updates) merged and a new native version planned
Gap: G-U-32 (catalogue.md)
Size: M · Gates: native

In the West Bank a pin sent in WhatsApp is often the only usable address. Wind parses map links inside its location flow (`src/shared-location.ts:27`), but Android cannot share into Wind: no intent filter in `app.json`/`app.config.js`.

**Simplicity:** an Android SEND (text/plain) intent filter that hands the text to the existing parser and opens the existing pin-confirm step. Nothing new on screen. Native change: it needs a new `expo.version` (see the native-runtime guard from P5).

## Acceptance criteria

- [ ] Sharing a Google Maps / coordinates link from another app opens Wind's booking with the pin waiting for confirmation.
- [ ] Unparseable text opens booking with a short notice, never a wrong pin.
- [ ] New `expo.version`, `CLIENT_BUILD`, and `node scripts/native-runtime.mjs --record`.

## Verification

- Unit tests for the parser on shared-text shapes; prebuild manifest check for the intent filter; A53 share from WhatsApp in Arabic and English.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, and an A53 check. Reviews from routes other than the writer (two for schema or money).

## Files likely touched

app.json (intentFilters), src/app/_layout.tsx or a share handler, src/shared-location.ts, scripts/native-runtime.json, tests/*
