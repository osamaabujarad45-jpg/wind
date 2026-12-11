# 01b · RIDE-12: send the "no captain yet" push once, before pickup time

Status: ready-for-agent
Blocked by: 01a
Gap: G-U-53 (catalogue.md)
Size: S · Gates: schema (one nullable column) → persistence review

## Acceptance criteria

- [ ] A scheduled **ride** still `searching` at T−M gets exactly one rider push of kind `unaccepted` through the existing
      queue (`queuePush`, `server/main.ts:2037`). The time is stored in `orders.unaccepted_notified_at INTEGER NULL`
      and set with a compare-and-set, so it never repeats, also across two server workers.
- [ ] M is a named constant (proposed 10 min, inside the 30-min release), documented with RIDE-12. Parcels, shop
      orders and immediate rides are unchanged.
- [ ] The column ships as a new PostgreSQL migration registered in `server/db/postgres-schema.ts` (the next free
      `schema_migrations` version, like migrations 9–49 there) and as the SQLite line in `server/db/sqlite-schema.ts`.

## Verification

- Persistence test (SQLite and PG) with a chosen `now`: one notice at T−M; none before; none twice; none after
  acceptance or cancel; none for other services; an existing PG database receives the column.
- Gates: both typechecks, expo lint, the affected suites in the Docker cloud sandbox, one push on the A53. Two reviews from two routes, neither the writer
  (persistence).

## Files likely touched (5)

server/main.ts (sweep), server/db/postgres-<name>.sql (new migration), server/db/postgres-schema.ts, server/db/sqlite-schema.ts, tests/scheduled-unaccepted.test.mjs
