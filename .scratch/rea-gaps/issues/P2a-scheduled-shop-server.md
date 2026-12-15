# P2a · Scheduled shop delivery (server)

Status: ready-for-agent
Blocked by: None. Owner decision 11 Dec 2026: build as recommended (Q1–Q7)
Spec: `SPEC-scheduled-shop-delivery.md` (the contract: §§1–7, "API / data", "Testing" 1–11, "Rollback")
Size: L (one cohesive server slice; the release predicate must change in every reader at once) · Gates: money +
persistence → two reviews from two routes, neither the writer; Codex Hub implements

## Acceptance criteria

- [ ] Flag `shopScheduling` (off): `scheduledFor` on a shop order is refused with 400 `schedule_unavailable`.
- [ ] Slot rules, accept deadline and feasibility errors exactly as spec §§1, 3 (`invalid_schedule`, `slot_closed`,
      `slot_too_soon`, `slot_infeasible`).
- [ ] One release predicate (`release_at` stored in `shop_orders.dispatch_at` at placement) used by the sweep,
      ready-early, dispatch, job alerts, the board, the direct read, the notification resolver, the push worker,
      eligibility and claim; immediate shop orders unchanged.
- [ ] Prep reminder once; caps both directions; money guards at placement; cancel rules and the
      cancel-versus-`preparing` compare-and-set.
- [ ] `shop_orders.prep_alerted_at`, `shop_orders.delivery_leg_minutes`, `merchants.accepts_later`, setting
      `deliveryLegMinutes` (default 20): SQLite additive, the next free PostgreSQL migration, fresh schema,
      `schema.json`, readiness tests.

## Verification

`tests/shop-schedule.test.mjs` dual-mode (the spec's 11 cases) plus a `tests/pg-*.mjs` wrapper; parity suites; both
typechecks; lint; the cloud sandbox gate.

## Files likely touched (about 13; L because the predicate is shared)

server/domain/shop.ts, server/main.ts, server/domain/eligibility.ts, server/domain/driver-refusal.ts,
server/worker.ts, src/model.ts, server/db/sqlite-shop.ts + server/db/postgres-<name>.sql + postgres-schema.ts +
postgres-schema.sql, docs/implementation/contracts/schema.json, tests/shop-schedule.test.mjs + a `tests/pg-*.mjs`
wrapper in scripts/check-persistence.mjs, the readiness tests (`tests/db-api.test.mjs`,
`tests/pg-contracts.mjs`)
