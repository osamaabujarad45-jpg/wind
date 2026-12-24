# Spec: persistence-operations

## Objective

Prove that storage, migrations, backups, diagnostics, deployment health and
rollback protect enabled customer and money data across SQLite and PostgreSQL.

## Fit with Wind

Restore one authoritative history of orders and cash without adding a second customer workflow.

## Tech stack

SQLite pilot schema, PostgreSQL 16 and 18, migration scripts, Docker cloud
sandbox, deployment runbook, backup tooling and readiness checks.

## Commands

```text
npm run test:persistence
npm run test:contracts
npm run test:scenarios
npm run test:readiness
npm run check:deployment -- --origin https://windapp-ps.israelcentral.cloudapp.azure.com
```

## Project structure

Schemas and migrations are under `server/db/`, persistence checks under
`scripts/` and `tests/`, and operations evidence under `docs/operations/`.

## Code style

Migrations are additive and reversible where practical. Every schema version
has a fresh-install path, upgrade path, parity assertion and rollback note.

## Testing strategy

Run fresh-schema, upgrade, restart, backup-restore, SQLite, PostgreSQL 18 and
PostgreSQL 16 parity checks. Record provider health, alerts and artifact
identity for the candidate revision.

## Boundaries

- Always use disposable fixtures and verify backups before cutover.
- Ask first before production migration, destructive data operation, new
  target, new spend or provider activation.
- Never claim parity from one dialect or from a health endpoint alone.

## Success criteria

- Enabled lifecycle, authorization, money, GPS and idempotency paths agree
  across the required dialect gates.
- A restore drill succeeds into a scratch target.
- Readiness checks, alert delivery, deploy health and rollback are evidenced.

## Open questions

- Which PostgreSQL-only capabilities need a later cutover decision?
- Which off-host backup and alert targets are owner-approved.
