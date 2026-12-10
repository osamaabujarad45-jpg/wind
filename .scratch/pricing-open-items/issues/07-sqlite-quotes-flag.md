# 07 · Turn on quotes on SQLite behind WIND_SQLITE_QUOTES

Status: ready-for-agent
Blocked by: 05, 06
Risk: High (money and persistence; two reviewers)
Scope: M

With `WIND_SQLITE_QUOTES=1`, `/api/price` issues immutable quotes on SQLite and create consumes them in the order transaction. With the flag off, nothing changes.

**Acceptance criteria**
- [ ] `quotesAvailable` returns `true` on SQLite only when the flag is set and the table exists. The flag is documented in `docs/operations/deploy.md` with its default of off.
- [ ] Consume runs inside the existing `BEGIN IMMEDIATE` order transaction, replacing `FOR UPDATE`. A committed retry still replays through `order_commands` before any stale-quote check.
- [ ] The local-parcel category check (`itinerary_changed`) applies on SQLite.
- [ ] Maintenance (`scrubDeletedQuotes`, `purgeExpiredQuotes`) runs on SQLite.
- [ ] A quote-bound destination change stays PostgreSQL-only and returns its current `quotes_unavailable` on SQLite (asserted).

**Verification**
- [ ] The SQLite suite from 05, extended with: quote then book, expiry, consumed, replay after commit, `itinerary_changed` for a pin moved across towns, cash ceiling lowered after the quote, and flag off equal to today
- [ ] `tests/booking-retry-receipt.test.mjs`, `tests/cash-ceiling.test.mjs` and `tests/change-destination.test.mjs` green with the flag on and with it off
- [ ] Cloud sandbox: full `npm test` and `npm run test:persistence`

**Dependencies:** 05, 06

**Files likely touched:** `server/domain/quotes.ts`, `server/main.ts`, `server/db/runtime.ts` (flag), `tests/sqlite-quotes.test.mjs`, `docs/operations/deploy.md`
