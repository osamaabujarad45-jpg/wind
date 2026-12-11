# 08a · NTF-01 (server): record which tokens know the per-event channels

Status: ready-for-agent
Blocked by: None (ships before 08b, so the server is ready when 1.1.17 registers)
Gap: G-U-32 + G-H-13 (catalogue.md)
Size: S · Gates: schema (one nullable column) → persistence review

A 1.1.15 or 1.1.16 phone has only the channel `default` (`src/native-push.ts:148-150`). Before the server may name a
per-event channel, it must know the phone has it.

## Acceptance criteria

- [ ] `POST /api/push/native/register` (`server/domain/native-push.ts:166`) accepts `channels: 1` and stores it in
      `native_push_tokens.channel_set INTEGER NULL`; a register without it leaves NULL.
- [ ] The column ships as a new PostgreSQL migration registered in `server/db/postgres-schema.ts` (the base table is
      applied once, at migration 12, so existing databases need the new version). Native push tokens are
      PostgreSQL-only (`server/migrate.ts:17`), so there is no SQLite line; `NATIVE_PUSH_COLUMNS`
      (`server/migrate.ts:18`) gains the column.

## Verification

- Persistence test (PG): an existing database receives the column; old and new registrations store NULL and 1.
  Two reviews from two routes, neither the writer (persistence).

## Files likely touched (5)

server/domain/native-push.ts, server/db/postgres-<name>.sql (new migration), server/db/postgres-schema.ts, server/migrate.ts, tests/native-push-channel-set.test.mjs
