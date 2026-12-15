# P3a · Free-delivery offer, shop-funded (server)

Status: ready-for-agent
Blocked by: None. Owner decision 11 Dec 2026: shop-funded, every Q1–Q7 recommendation approved
Spec: `SPEC-free-delivery-progress.md`, "Build spec" section (the contract)
Size: M · Gates: money + schema → two reviews from two routes, neither the writer; Codex Hub implements

## Acceptance criteria

- [ ] Columns `merchants.free_delivery_from_agorot` and `shop_orders.delivery_waived`, settings
      `shopFreeDeliveryMinAgorot`/`shopFreeDeliveryMaxAgorot` (default 0 = unavailable); SQLite additive, the next free
      PostgreSQL migration, the fresh schema, `schema.json` re-recorded, readiness tests
      (`tests/db-api.test.mjs`, `tests/pg-contracts.mjs`).
- [ ] One customer-delivery helper (`src/model.ts`) used by every server customer-total site the build spec lists,
      including the placement `expectedDeliveryFeeAgorot` check and the merchant-change evaluation; the stored fee keeps
      meaning the captain's pay; `ShopView` gains `deliveryWaived`.
- [ ] Waiver judged at placement and customer basket edit only; shop-caused drops never un-waive; service fee never
      waived.
- [ ] Completion per the build spec's `fund = min(F, G)` rule: the captain keeps the stored fee from the door cash as
      today; the remittance due is `G + S - fund`; merchant `free_delivery` row `-fund` (ref `shop-free-delivery-{id}`);
      the PostgreSQL collection journal legs as specified (none negative); cases (a), (b), (c) as the build spec states,
      case (c) through the `free_delivery_gap` kind with its own refs and journal ref, excluded from the earnings trip
      sum. On an exact door `shopDue` is the normal order's minus F and earnings gross is F (test). Reattempt, cancel,
      fail, return and refund unchanged.
- [ ] The merchant setting refuses a threshold below the shop's delivery fee.
- [ ] Merchant setting inside the admin range; 409 `free_delivery_unavailable` while the maximum is 0.

## Verification

The spec's test list on SQLite and PostgreSQL (dual-mode test plus a `tests/pg-*.mjs` wrapper in
`scripts/check-persistence.mjs`). Both typechecks, lint, the cloud sandbox gate.

## Files likely touched (M; the schema files are the usual migration set)

server/domain/shop.ts, src/model.ts (settings incl. `zeroAllowedSettings` and ceilings, the customer-delivery helper,
`ShopView`), server/db/sqlite-shop.ts + server/db/postgres-<name>.sql + postgres-schema.ts + postgres-schema.sql,
docs/implementation/contracts/schema.json, tests/shop-free-delivery.test.mjs + a `tests/pg-*.mjs` wrapper in
scripts/check-persistence.mjs, the readiness tests (`tests/db-api.test.mjs`, `tests/pg-contracts.mjs`).
`server/main.ts` for the gap journal ref and
the one earnings exclusion; the settlement formula must not change.
