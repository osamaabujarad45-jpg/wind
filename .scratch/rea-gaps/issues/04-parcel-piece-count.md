# 04 · SHIP-01: say how many pieces a parcel is

Status: ready-for-agent
Blocked by: None
Gap: G-U-18 (catalogue.md)
Size: S · Gates: schema

A captain cannot tell from the job that a parcel is three boxes. Parcel booking has size options only (`src/app/book.tsx:1016`); grep `parcelCount|pieces|itemCount|packageCount`: none. SRS SHIP-01 is P.

**Simplicity:** one stepper (1–5, default 1) beside the existing size choice, shown on the captain's job card and the order. It does not change the price (no money rule).

## Acceptance criteria

- [ ] The parcel form has a piece count (1–5, default 1), sent with the booking and validated on the server.
- [ ] The captain's job card and the order screen show it when it is above 1.
- [ ] Price is unchanged by the count; older orders read as 1.

## Verification

- Server validation test (0, 6, non-integer refused); persistence round-trip on SQLite and PG.
- Screens refreshed; A53 Arabic and English.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, and an A53 check. Reviews from routes other than the writer (two for schema or money).

## Files likely touched

src/app/book.tsx, src/model.ts, server/main.ts, schema, src/app/driver/*, src/copy.ts, tests/*
