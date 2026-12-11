# 07 · Start a booking by sharing a map pin into Wind

Status: ready-for-agent
Blocked by: a 1.1.16 build on the A53 (P5, merged in #256; APK 1.1.16 version code 75 is published) and a planned native version 1.1.17

**Lead finding, 11 Dec 2026:** Expo SDK 57 receives an Android share only through `expo-sharing` (its config plugin adds
the intent filter only with `android.enabled: true` and `android.singleShareMimeTypes: ["text/plain"]`, both off by
default; `src/app/+native-intent.ts` checks the payload with `getSharedPayloads()` and the handler screen reads it with
`useIncomingShare`; the incoming share is marked
experimental: https://docs.expo.dev/versions/v57.0.0/sdk/sharing/). `expo-sharing` is not installed, so 07 adds it with
`npx expo install expo-sharing` (a lockfile change: the sandbox `node_modules` must be prepared again). 07 ships in the
same native version 1.1.17 as 08c, so the two cost one EAS build.
Gap: G-U-52 (catalogue.md)
Size: S · Gates: native

In the West Bank a pin sent in WhatsApp is often the only usable address. Wind parses pasted text and links
(`parseSharedLocation`, `src/shared-location.ts:185`; links resolve through `server/domain/place-link.ts:41-77`),
but Android cannot share into Wind: no SEND intent filter in `app.json`/`app.config.js`.

**Simplicity:** an Android SEND (`text/plain`) intent filter that hands the text to the existing parser and opens the
existing pin-confirm step. Nothing new on screen. It is a native change, so it needs a new `expo.version`; P5's guard
(`scripts/native-runtime.mjs`) refuses it under the same version.

## Acceptance criteria

- [ ] Sharing a Google Maps link or coordinates from another app opens Wind's booking with the pin waiting for
      confirmation.
- [ ] Unparseable text opens booking with the existing "not a place" line, never a wrong pin.
- [ ] `expo.version` 1.1.17 and `CLIENT_BUILD` raised; `node scripts/native-runtime.mjs --record` updates
      `scripts/native-runtime.json`.

## Verification

- Parser unit tests on shared-text shapes; prebuild manifest check for the intent filter; A53 share from WhatsApp in
  Arabic and English.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, A53 check. One
  review from a route other than the writer.

## Files likely touched (6)

package.json + package-lock.json (expo-sharing), app.json (plugin), src/app/+native-intent.ts (share handler), src/shared-location.ts, scripts/native-runtime.json, tests/shared-location.test.mjs
