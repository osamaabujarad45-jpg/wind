# 05 · SHIP-08: stop after three delivery attempts and return the parcel

Status: ready-for-agent
Blocked by: None
Gap: G-S-04 (catalogue.md)
Size: S · Gates: none (rule in the SRS)

The attempt number is counted (`server/domain/custody.ts:70-75`) and shown to the sender (`src/custody.tsx:35`), but nothing stops a fourth attempt. SRS SHIP-08: up to three attempts. After the third failed attempt the parcel goes to the existing return flow; the captain's return leg follows DRV-17 (no new money rule).

**Simplicity:** a server rule; the existing custody line already shows "attempt n".

## Acceptance criteria

- [ ] A fourth delivery attempt is refused (409) and the parcel moves to the existing return path after the third failure.
- [ ] The sender sees "attempt 3 of 3" wording on the existing custody line (one string change).
- [ ] No change to fares or captain pay beyond the existing DRV-17 return leg.

## Verification

- Persistence test on SQLite and PG: attempts 1–3 allowed, 4 refused, return entered once; concurrent attempt requests settle once.
- Screens refreshed for the custody line.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, and an A53 check. Reviews from routes other than the writer (two for schema or money).

## Files likely touched

server/domain/custody.ts, server/main.ts, src/custody.tsx, src/copy.ts, tests/*
