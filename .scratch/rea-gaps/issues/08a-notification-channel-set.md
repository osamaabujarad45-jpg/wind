# 08a · NTF-01 (schema): a column for which tokens know the per-event channels

Status: ready-for-agent
Blocked by: None (ships before 08b and 08c, so the server is ready when 1.1.17 registers)
Gap: G-U-32 + G-H-13 (catalogue.md)
Size: S · Gates: schema (one nullable column) → persistence review

A 1.1.15 or 1.1.16 phone has only the channel `default` (`src/native-push.ts:148-150`). Before the server may name a
per-event channel, it must know the phone has it. This slice adds the column on both databases.

## Acceptance criteria

- [ ] `native_push_tokens.channel_set INTEGER NULL` on **both** databases:
  - PostgreSQL: a new migration registered in `server/db/postgres-schema.ts` (the base table is applied once, at
    migration 12, so existing databases need the new version);
  - SQLite: the table is created in `server/db/sqlite-schema.ts:541-547`; add the column there and the guarded
    `ALTER TABLE … ADD COLUMN` the file already uses for older databases.
- [ ] `NATIVE_PUSH_COLUMNS` (`server/migrate.ts:18`) gains the column, so the SQLite-to-PostgreSQL import and its
      reconciliation (`server/migrate.ts:149-153,246-249`) carry it.

## Verification

- Persistence test on SQLite and PG: a fresh and an existing database both have the column; an import from a SQLite
  snapshot reconciles with it. Two reviews from two routes, neither the writer (persistence).

## Files likely touched (5)

server/db/postgres-<name>.sql (new migration), server/db/postgres-schema.ts, server/db/sqlite-schema.ts, server/migrate.ts, tests/native-push-channel-set.test.mjs
