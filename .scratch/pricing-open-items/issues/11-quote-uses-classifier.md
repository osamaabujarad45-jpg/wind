# 11 · Price, create and the category check use the classifier

Status: ready-for-agent
Blocked by: 07, 10
Risk: High (money; two reviewers)
Scope: M

The server prices new in-app parcels from one classification. The result is stored in the quote's tariff snapshot (category plus `datasetVersion`). The create-time check compares classifier categories rather than `isLocalParcel` booleans, so a future tier (₪70) is covered by the same check.

**Acceptance criteria**
- [ ] `/api/price` returns `parcel_pin_required` for `needs_pin` and `service_unavailable` for `unavailable`. The quote snapshot records `{ category, datasetVersion }`.
- [ ] The create path rejects any change of category between quote and create with `itinerary_changed`, on both backends.
- [ ] Legacy (non-quote) create and partner (Souq) orders keep their fixed-price contract.

**Verification**
- [ ] The corpus from 10 is exercised end to end through `/api/price` and create on SQLite (flag on) and on PostgreSQL. Preview, create, job board and receipt agree.
- [ ] `tests/quotes.mjs` and the new SQLite quote suite green; `check-contracts`

**Dependencies:** 07, 10

**Files likely touched:** `server/main.ts`, `server/domain/quotes.ts`, `src/pricing-areas.ts`, `tests/sqlite-quotes.test.mjs`, `tests/quotes.mjs`
