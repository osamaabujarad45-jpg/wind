# 11 · Book a ride for someone else

Status: ready-for-agent
Blocked by: None. Owner decision G-U-04, 11 Dec 2026: approved as recommended
Gap: G-U-04 (catalogue.md)
Size: S · Gates: design; privacy (another person's phone) → two reviews: design (Astra or Kimi) + another route

A family member often books for a parent. The server already takes a pickup contact on booking (`pickupContact`,
`server/main.ts:2591,2830-2852`) and the order screen already shows it as a person with a call button
(`src/app/order/[id].tsx:671-675`), but the ride form never sends it (`src/app/book.tsx`). Approved: the booker
confirms the rider agreed; the rider's phone is shown only to the booker and the assigned captain inside the existing
contact window (`partyPhones`, `server/main.ts:389`); a trip code by SMS waits until SMS is live.

## Acceptance criteria

- [ ] Ride booking has "For someone else": rider phone (required, valid) and a consent check ("They agreed to this
      ride"), reusing the parcel recipient field and the SHIP-16 check pattern (`src/app/book.tsx:118,1034-1036`).
- [ ] The server refuses a ride whose `pickupContact` differs from the booker's phone unless `riderConsent: true`
      (400 `rider_consent_needed`); nothing new is stored (test).
- [ ] The rider's phone never reaches anyone but the booker, the assigned captain and admin, and only in the contact
      window (test).
- [ ] At most two new ar/en string pairs, inside the text budget; kit components only.

## Verification

- Server test (both databases) for consent and visibility; both typechecks, lint, design-check, cloud gate;
  `npm run screens`; A53 walk in Arabic and English.

## Files likely touched (5)

src/app/book.tsx, src/copy.ts, server/main.ts, docs/design/text-budget.json, tests/ride-for-someone.test.mjs
