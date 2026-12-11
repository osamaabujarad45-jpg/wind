# P3a · Free-delivery offer, shop-funded (server)

Status: ready-for-agent
Blocked by: None. Owner decision 11 Dec 2026: shop-funded, every Q1–Q7 recommendation approved
Spec: `SPEC-free-delivery-progress.md`, "Build spec" section (the contract)
Size: M · Gates: money + schema → two reviews from two routes, neither the writer; Codex Hub implements

## Acceptance criteria

- [ ] Columns `merchants.free_delivery_from_agorot` and `shop_orders.delivery_waived`, settings
      `shopFreeDeliveryMinAgorot`/`shopFreeDeliveryMaxAgorot` (default 0 = unavailable); SQLite additive, the next free
      PostgreSQL migration, the fresh schema, `schema.json` re-recorded, readiness tests (`db-api`, `pg-contracts`).
- [ ] One customer-delivery helper used by every customer-total site in `server/domain/shop.ts`; the stored fee keeps
      meaning the captain's pay.
- [ ] Waiver judged at placement and customer basket edit only; shop-caused drops never un-waive; service fee never
      waived.
- [ ] Completion posts merchant `free_delivery` debit and captain `trip_pay` credit of the stored fee (idempotent refs);
      reattempt, cancel, fail and return unchanged.
- [ ] Merchant setting inside the admin range; 409 `free_delivery_unavailable` while the maximum is 0.

## Verification

The spec's test list on SQLite and PostgreSQL (dual-mode test plus a `tests/pg-*.mjs` wrapper in
`scripts/check-persistence.mjs`). Both typechecks, lint, the cloud sandbox gate.

## Files likely touched (6)

server/domain/shop.ts, src/model.ts (settings), src/shop-free-delivery.ts (new shared pure rule),
server/db/sqlite-shop.ts + server/db/postgres-<name>.sql + postgres-schema.ts, tests/shop-free-delivery.test.mjs
