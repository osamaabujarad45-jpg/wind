# 01a · RIDE-12: a push kind for "no captain yet" on a scheduled ride

Status: ready-for-agent
Blocked by: None
Gap: G-U-53 (catalogue.md)
Size: S · Gates: none

A scheduled order is released to captains 30 minutes ahead (`src/model.ts:96-98`). The order screen already shows
`scheduledMissed` once the pickup time has passed (`src/app/order/[id].tsx:944`), but a rider not looking at the app
hears nothing before then. SRS RIDE-12 (line 298) requires the notice; it is N. This slice adds the push kind and its
words; 01b sends it.

**Simplicity:** one new kind on the existing union (`PushKind`, `server/main.ts:2017`) with its wording beside the
others (`server/push.ts:44`, web: `public/sw.js`). No new screen; the existing caption stays.

## Acceptance criteria

- [ ] `PushKind` gains `unaccepted`; native wording in `server/push.ts` and web wording in `public/sw.js`, Arabic and
      English, with no codes or personal data (NTF-03).
- [ ] The tap opens the order, like the other order kinds.

## Verification

- Unit test that every `PushKind` has Arabic and English wording on both paths.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox. One review from a
  route other than the writer.

## Files likely touched (4)

server/main.ts (type only), server/push.ts, public/sw.js, tests/push-wording.test.mjs
