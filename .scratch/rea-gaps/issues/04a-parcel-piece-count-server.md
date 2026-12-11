# 04a · SHIP-01 (server): store a parcel's piece count

Status: needs-info
Blocked by: owner question G-U-55 (catalogue.md, plan.md): does the count ever change the price?
Gap: G-U-55 (catalogue.md)
Size: S · Gates: money (owner decision); schema → persistence review

SHIP-01 (P). The sender picks a size (two options, `src/parcel-pricing-views.tsx:48-52`, rendered from
`src/app/book.tsx:995-999`); the captain cannot tell whether one box or four are waiting. Uber 4.660 has a package-count
step (`PackageTypeCountRouter` [I]). Recommendation: the count never changes the price.

## Acceptance criteria (once decided as recommended)

- [ ] Booking accepts `pieceCount` 1–9 (default 1) for parcels only, stored as `orders.piece_count INTEGER NULL`,
      returned to the sender and the assigned captain.
- [ ] The quote, the stored price and the ledger are identical for any count (test).
- [ ] A new PostgreSQL migration registered in `server/db/postgres-schema.ts`, and the SQLite line.

## Verification

- Persistence test (SQLite and PG): stored, returned to sender and captain, hidden from others, price unchanged.
  Two reviews from two routes, neither the writer (persistence).

## Files likely touched (5)

server/main.ts, server/db/postgres-<name>.sql (new migration), server/db/postgres-schema.ts, server/db/sqlite-schema.ts, tests/parcel-piece-count.test.mjs
