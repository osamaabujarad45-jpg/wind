# 06 · Remember "messages only" across trips

Status: ready-for-agent
Blocked by: None
Gap: G-U-08 (catalogue.md)
Size: XS · Gates: none (device storage) or schema (profile)

A rider who cannot take calls must turn on "messages only" on every order: it is screen state (`src/app/order/[id].tsx:146,399`).

**Simplicity:** remember the existing toggle on the device (or the profile) and start each order with it; no new control or settings page.

## Acceptance criteria

- [ ] Turning "messages only" on or off is remembered and applies to the next order.
- [ ] The captain sees the same hint as today when it is on.

## Verification

- Unit test of the stored preference; A53 check that a new order starts with it on.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, and an A53 check. Reviews from routes other than the writer (two for schema or money).

## Files likely touched

src/app/order/[id].tsx, src/session.tsx or storage helper, tests/*
