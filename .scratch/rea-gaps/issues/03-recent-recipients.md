# 03 · SHIP-02: offer the sender's past recipients

Status: ready-for-agent
Blocked by: None. Owner decision G-S-01, 11 Dec 2026: approved as recommended (the sender's own orders of the last
30 days, name and phone, with "remove"; the contact window keeps governing what captains see)
Gap: G-S-01 (catalogue.md)
Size: S · Gates: privacy (owner decision)

SHIP-02 (N). The sender retypes a recipient for every parcel; `Places` holds saved and recent places only
(`src/model.ts:75-77`). The order API hides the recipient's phone once the contact window has passed, one day after
the order (`partyPhones`, `server/main.ts:389`, used at `:408`).

**Why it waits:** offering old recipients back means returning a phone the API deliberately hides after a day. That is
a privacy decision. Recommendation: offer name and phone from the sender's **own** orders of the last 30 days, each with
"remove"; the contact window keeps governing what captains and others see.

## Acceptance criteria

- [ ] Up to five suggestions under the existing recipient fields, built only from the caller's own orders inside the
      last 30 days; tapping one fills name and phone.
- [ ] "Remove" hides a suggestion for good; another account never sees them (access test).
- [ ] No new screen; one or two strings; design-check budget unchanged.

## Verification

- Persistence test: only the caller's orders, only inside the period, removed ones never return, another user gets
  none. A53 Arabic and English. Two reviews (privacy + persistence), neither the writer.

## Files likely touched (6)

server/main.ts (suggestions and removal routes), src/app/book.tsx, src/copy.ts,
server/db/sqlite-schema.ts, server/db/postgres-schema.ts, tests/recent-recipients.test.mjs

The two schema files are the exact persistence slice for durable removals. If the owner
chooses a non-persistent removal policy, split that decision into a follow-up ticket and
drop both schema files from this slice rather than widening the implementation scope.
