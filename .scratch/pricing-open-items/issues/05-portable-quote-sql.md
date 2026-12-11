# 05 · Make quote SQL portable and add declared_scope on SQLite

Status: resolved
Risk: High (persistence; two reviewers)
Scope: M

Remove the PostgreSQL-only syntax from the quote read, write and consume paths so the same functions run on SQLite. This ticket does not change behavior: `quotesAvailable` stays `false` on SQLite.

**Acceptance criteria**
- [ ] `createQuoteRecord`, `fetchQuote`, `consumeQuote` and the create path in `server/main.ts` use no `::uuid` or `::jsonb` casts on SQLite (branch on `db.backend` in `quotes.ts`, or use a helper there). PostgreSQL keeps its current SQL.
- [ ] `restrictionRevision` works on both backends (the `::text` cast).
- [ ] The SQLite `quotes` table gains `declared_scope TEXT` (additive `ALTER`, nullable).
- [ ] JSON columns (`tariff_snapshot`, `lines`, `reasons`, `disclosures`, `declared_scope`) read back as the same objects on both backends.

**Verification**
- [ ] `tests/quotes.mjs` and `tests/quotes-routing.mjs` (PostgreSQL) unchanged and green
- [ ] A new SQLite unit test round-trips a quote row through create, fetch and consume
- [ ] Cloud sandbox: lint, typecheck, `npm run test:persistence`

**Dependencies:** none

**Files likely touched:** `server/domain/quotes.ts`, `server/main.ts`, `server/db/sqlite-schema.ts`, `tests/sqlite-quotes.test.mjs` (new), `scripts/run-tests.mjs`

## Answer

Merged in [PR #245](https://github.com/osamaabujarad45-jpg/wind/pull/245) (merge `84d53664`, 11 December 2026). The PR records the reviews and verification.
