# 04 · SHIP-01: declare how many pieces a parcel has

Status: needs-info
Blocked by: owner question G-U-piece (catalogue.md, plan.md): does the count ever change the price?
Gap: G-U-piece (catalogue.md)
Size: S · Gates: money (owner decision), schema → persistence review, two routes

SHIP-01 (P). The sender picks a size: two options in `src/parcel-pricing-views.tsx:48-52`, rendered from
`src/app/book.tsx:995-999`. The captain cannot tell whether one box or four are waiting. Uber 4.660 has a package-count
step (`PackageTypeCountRouter` [I]).

**Why it waits:** whether the count is pricing input is a money rule. Recommendation: never; the count is information
for the captain, and size keeps setting the price.

## Acceptance criteria (once decided as recommended)

- [ ] A stepper (1–9, default 1) beside the size choice; stored as `orders.piece_count INTEGER NULL`, shown on the
      captain's job card and the order screen.
- [ ] The quote, the stored price and the ledger are byte-identical for any count (test).
- [ ] One string pair; design-check budget unchanged.

## Verification

- Persistence test (SQLite and PG): stored, shown to the assigned captain, price unchanged across counts.
- A53 Arabic and English. Two reviews from two routes, neither the writer.

## Files likely touched (5)

server/main.ts, server/db/sqlite-schema.ts + a PG migration, src/parcel-pricing-views.tsx, src/copy.ts, tests/*
