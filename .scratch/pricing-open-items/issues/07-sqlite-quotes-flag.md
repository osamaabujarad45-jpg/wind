# 07 · Turn on quotes on SQLite behind WIND_SQLITE_QUOTES

Status: resolved
Blocked by: 05, 06
Risk: High (money and persistence; two reviewers)
Scope: M

With `WIND_SQLITE_QUOTES=1`, `/api/price` issues immutable quotes on SQLite and create consumes them in the order transaction. With the flag off, nothing changes.

**Acceptance criteria**
- [ ] `quotesAvailable` returns `true` on SQLite only when the flag is set and the table exists. The flag is documented in `docs/operations/deploy.md` with its default of off.
- [ ] Consume runs inside the existing `BEGIN IMMEDIATE` order transaction, replacing `FOR UPDATE`. A committed retry still replays through `order_commands` before any stale-quote check.
- [ ] The local-parcel category check (`itinerary_changed`) applies on SQLite.
- [ ] Maintenance (`scrubDeletedQuotes`, `purgeExpiredQuotes`, `server/main.ts` ~1700) runs on SQLite. Both use PG-only SQL today (`FOR UPDATE SKIP LOCKED`, `UPDATE ... FROM`, `DELETE ... USING`); give each a SQLite branch.
- [ ] Destination change is unchanged. *Amended 11 Dec 2026:* the original line ("stays PostgreSQL-only and returns `quotes_unavailable` on SQLite") was stale. Destination change never reads `quotes`: it prices through its own `destination_changes` quote/propose/accept flow (T33, `destinationAvailable` in `server/domain/destination-change.ts`), which serves either backend that has the table, and PostgreSQL has no `quote_id` guard there either. `quotes_unavailable` is raised only by `/api/price` and `POST /api/orders`. Covered by `tests/change-destination.test.mjs` passing with the flag on and off.

**Verification**
- [ ] The SQLite suite from 05, extended with: quote then book, expiry, consumed, replay after commit, `itinerary_changed` for a pin moved across towns, cash ceiling lowered after the quote, and flag off equal to today
- [ ] `tests/booking-retry-receipt.test.mjs`, `tests/cash-ceiling.test.mjs` and `tests/change-destination.test.mjs` green with the flag on and with it off
- [ ] Cloud sandbox: full `npm test` and `npm run test:persistence`

**PostgreSQL-only spots left by ticket 05** (found in its review, 11 December 2026; ticket 05 made only `quotes.ts` portable):
- The quoted booking path locks the quote with `SELECT * FROM quotes WHERE id=?::uuid FOR UPDATE` and reads `quoted.tariff_snapshot.localParcel` from that raw row (`server/main.ts`, after `quotes_unavailable`). On SQLite, `tariff_snapshot` is JSON text, so the local-parcel `itinerary_changed` guard would silently fail open. Read the quote through `fetchQuote`, or a lock helper in `quotes.ts`, so its JSON columns are parsed.
- The quoted `INSERT INTO orders ... ?::uuid` (the `quote_id` value) and the consume `UPDATE quotes ... WHERE id=?::uuid` in the same path.
- The `journeyProtocol=1` `/api/price` ETA projection reads `SELECT * FROM quotes WHERE id=?::uuid`. Use `fetchQuote`.

**Dependencies:** 05, 06

**Files likely touched:** `server/domain/quotes.ts`, `server/main.ts`, `server/db/runtime.ts` (flag), `tests/sqlite-quotes.test.mjs`, `docs/operations/deploy.md`

## Answer

Merged in [PR #250](https://github.com/osamaabujarad45-jpg/wind/pull/250) (merge `03cc76c4`, 11 December 2026). The PR records the reviews and verification.
