# 01 · RIDE-12: tell the rider when no captain has accepted a scheduled ride

Status: ready-for-agent
Blocked by: None
Gap: G-U-02 (catalogue.md)
Size: S · Gates: schema (one column)

A scheduled ride is released to captains `RELEASE_BEFORE` (30 min) ahead (`server/main.ts:2451-2457`). If nobody has accepted by T−M, the rider hears nothing today (SRS RIDE-12, line 298: the notice is N). Add one push and one line on the order screen, so the rider can make another plan in time.

**Simplicity:** reuses the push pipeline (`PushKind`, `server/main.ts:2017`) and the order screen; one new string pair; no new screen or setting.

## Acceptance criteria

- [ ] A scheduled ride still `searching` at T−M gets exactly one rider push (a new `PushKind` or the existing `attention`), stored with a timestamp so it never repeats.
- [ ] The order screen shows one line while the ride is still unaccepted after T−M, with the existing cancel action; no new screen.
- [ ] M is a named constant (proposed 15 min), documented with RIDE-12. Parcels, shop orders and immediate rides are unchanged.

## Verification

- Unit/persistence test with a chosen `now`: one notice at T−M; none before; none twice; none after acceptance; none for non-ride services.
- `npm run screens` refreshed; Arabic and English checked on the A53; design-check budget not raised beyond the one string pair.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, and an A53 check. Reviews from routes other than the writer (two for schema or money).

## Files likely touched

server/main.ts (release sweep), server/sqlite-schema.ts + PG migration (notice timestamp), src/copy.ts, src/app/order/[id].tsx, tests/*
