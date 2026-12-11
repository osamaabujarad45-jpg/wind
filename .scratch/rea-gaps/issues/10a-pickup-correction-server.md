# 10a · Pickup correction after booking (server)

Status: ready-for-agent
Blocked by: None. Owner decision G-U-03, 11 Dec 2026: approved as recommended
Gap: G-U-03 (catalogue.md)
Size: M · Gates: persistence (order pin changes) → two reviews from two routes, neither the writer

A rider who dropped the pickup pin a street away can only cancel and rebook. The owner approved a small correction: the
pickup may move **up to 150 m from the booked pin, at the same fare**, before the captain arrives. Larger moves stay
cancel and rebook. The pattern is the destination change (`server/domain/destination-change.ts`, routes at
`:97-204`, table `destination_changes` in `server/db/sqlite-schema.ts:234`), which already binds a proposal to the
whole agreement (`destinationOriginal`, `:45-49`).

## Acceptance criteria

- [ ] `POST /api/orders/:id/pickup` (customer who owns the order, active account): a new pin within 150 m of the
      **booked** pin (not of an earlier correction), same city, `bookedPoint` rules. Farther → 409 `pickup_too_far`.
- [ ] No captain yet (`requested`, `searching`): the pin moves at once. Captain assigned (`assigned` only): a proposal
      the captain accepts or declines, like a destination change, with a push to the captain. `at_pickup` or later,
      a finished order, a shop order or a parcel already picked up → 409.
- [ ] Price, discount, commission and the stored tariff never change (test). One open proposal per order; a new one
      replaces it; a stale proposal (agreement changed) is refused on decision.
- [ ] Persisted on SQLite and PostgreSQL; if a table or column is needed, it is additive with the next free PostgreSQL
      migration registered in `server/db/postgres-schema.ts`.

## Verification

- Server tests on both databases: in-range move, too far, wrong status, not the owner, fare unchanged, captain accept
  and decline, stale proposal. Both typechecks, lint, the cloud sandbox gate.

## Files likely touched (5)

server/domain/pickup-change.ts (new, beside destination-change.ts), server/main.ts (register routes, push kinds),
server/db/sqlite-schema.ts, server/db/postgres-<name>.sql + postgres-schema.ts (only if storage is needed),
tests/pickup-change.test.mjs
