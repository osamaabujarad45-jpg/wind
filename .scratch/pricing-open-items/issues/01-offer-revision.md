# 01 · Offer revision token on both backends

Status: resolved
Risk: High (money; two reviewers)
Scope: M

Give every driver offer write a server-generated revision that is never reused, even after the row is deleted and created again. Expose it with each offer in the customer's order view.

**Acceptance criteria**
- [ ] `order_offers` gains `revision` (TEXT, a fresh UUID on every insert or update) on SQLite (additive `ALTER` in `server/db/sqlite-schema.ts`) and PostgreSQL (new migration plus its registration in `server/db/postgres-schema.ts`). Existing rows get a value, and an older binary still reads the table.
- [ ] `POST /api/jobs/:id/offer` sets a new revision on insert and on `ON CONFLICT … DO UPDATE`, and the offer list in `getOrder` returns `revision`.
- [ ] The contract fixtures (`scripts/check-contracts.mjs`) include the new field.

**Verification**
- [ ] `tests/offers.test.mjs` (SQLite) and `tests/pg-offers.mjs` (PostgreSQL 18): an edit changes the revision, and delete plus re-create never repeats it
- [ ] Cloud sandbox: lint, `npm run typecheck`, `npm run test:contracts`

**Dependencies:** none

**Files likely touched:** `server/db/sqlite-schema.ts`, `server/db/postgres-offer-revision.sql` (new), `server/db/postgres-schema.ts`, `server/main.ts`, `tests/offers.test.mjs`, `tests/pg-offers.mjs`

## Answer

Merged in [PR #239](https://github.com/osamaabujarad45-jpg/wind/pull/239) (merge `d8e039eb`, 11 December 2026). The PR records the reviews and verification.
