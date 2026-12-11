# 01 · RIDE-12: push the rider when no captain has accepted a scheduled ride

Status: ready-for-agent
Blocked by: None
Gap: RIDE-12 push (catalogue.md)
Size: S · Gates: schema (one nullable timestamp) → persistence review, two routes

A scheduled order is released to captains 30 minutes ahead (`src/model.ts:96-98`). The order screen already shows
`scheduledMissed` once the pickup time has passed (`src/app/order/[id].tsx:944`), but a rider not looking at the app
hears nothing before then. SRS RIDE-12 (line 298) requires the notice; it is N.

**Simplicity:** one new push kind on the existing queue (`queuePush`, `server/main.ts:2037`; the `PushKind` type is at
`:2017`). No new screen; the existing caption stays as it is.

## Acceptance criteria

- [ ] A scheduled **ride** still `searching` at T−M gets exactly one rider push; the time is stored
      (`orders.unaccepted_notified_at INTEGER NULL`) so it never repeats, also across two server workers.
- [ ] M is a named constant (proposed 10 min, inside the 30-min release), documented with RIDE-12. Parcels, shop
      orders and immediate rides are unchanged.
- [ ] Web push (`public/sw.js`) and native push word the new kind in Arabic and English, with no codes or personal
      data (NTF-03).

## Verification

- Persistence test (SQLite and PG) with a chosen `now`: one notice at T−M; none before; none twice; none after
  acceptance or cancel; none for other services.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, one push on the
  A53. Two reviews from two routes other than the writer (persistence).

## Files likely touched (5)

server/main.ts, server/db/sqlite-schema.ts, a PG migration in server/db/, public/sw.js, tests/scheduled-unaccepted.test.mjs
