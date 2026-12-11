# 03 · SHIP-02: pick a past recipient in one tap

Status: ready-for-agent
Blocked by: None
Gap: G-S-01 (catalogue.md)
Size: S · Gates: none

Senders retype the recipient's name and phone on every parcel. Orders already carry `recipientName`/`recipientPhone` (`src/model.ts:224`); there is no recipient history (grep `recentRecipients|recipientHistory|lastRecipient`: none). SRS SHIP-02 is N.

**Simplicity:** up to three suggestions under the existing recipient fields, from the sender's own recent parcel orders; tapping fills the fields. No address book, no new screen, no stored contacts beyond the orders the sender already has.

## Acceptance criteria

- [ ] The parcel booking form offers the sender's last three distinct recipients (from their own orders), newest first.
- [ ] Tapping one fills name and phone; the sender can still edit them.
- [ ] Nothing is shown to anyone but the sender; no new table.

## Verification

- Unit test of the de-duplication (same phone once, newest name); access test that the source endpoint returns only the caller's own orders.
- Screens refreshed; A53 Arabic and English; design budget within one string pair.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, and an A53 check. Reviews from routes other than the writer (two for schema or money).

## Files likely touched

src/app/book.tsx, src/booking.ts (pure helper), server/main.ts only if the existing order list lacks the fields, src/copy.ts, tests/*
