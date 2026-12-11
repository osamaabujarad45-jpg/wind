# 01a · RIDE-12: a push kind for "no captain yet" on a scheduled ride

Status: ready-for-agent
Blocked by: None
Gap: G-U-53 (catalogue.md)
Size: S · Gates: none

A scheduled order is released to captains 30 minutes ahead (`src/model.ts:96-98`). The order screen already shows
`scheduledMissed` once the pickup time has passed (`src/app/order/[id].tsx:944`), but a rider not looking at the app
hears nothing before then. SRS RIDE-12 (line 298) requires the notice; it is N. This slice adds the push kind and its
words; 01b sends it.

**Simplicity:** one new kind on the existing union (`PushKind`, `server/main.ts:2017`) and the native allowlist
(`PUSH_KINDS`, `server/domain/native-push.ts:12-15`; the worker refuses other kinds, `server/worker.ts:83`), with its
wording beside the others (`server/push.ts:44`, web: `public/sw.js`). No new screen; the existing caption stays.

## Acceptance criteria

- [ ] `PushKind` and `PUSH_KINDS` gain `unaccepted`; native wording in `server/push.ts` and web wording in
      `public/sw.js`, Arabic and English, with no codes or personal data (NTF-03).
- [ ] It is essential (not in `NONESSENTIAL_KINDS`, so mutes and quiet hours do not hide a time-bound notice) and
      normal urgency (not in the high-urgency list).
- [ ] The tap opens the order, like the other order kinds.

## Verification

- Unit test that `unaccepted` passes the worker's kind check and has Arabic and English wording on the native and web
  paths. (Some existing kinds have no web wording today, `merchant_order`, `shop_consent` and `shop_update`; that is
  out of scope here.)
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox. One review from a
  route other than the writer.

## Files likely touched (5)

server/main.ts (type only), server/domain/native-push.ts, server/push.ts, public/sw.js, tests/push-unaccepted.test.mjs
