# 03 · Replay-safe accept and the stored accepted revision

Status: resolved
Blocked by: 02
Risk: High (money; two reviewers)
Scope: M

When the first response is lost, an identical accept should return the winning order rather than `409 order_changed`. The order records which offer revision it accepted, so receipts and audits can tie the fare to the consent.

**Acceptance criteria**
- [ ] `orders.accepted_offer_revision` (nullable, additive, on both backends) is set in the accept transaction.
- [ ] A repeat accept by the same customer with the same driver, `expectedRevision` and amount on an order already assigned from that revision returns `200` and the order. Any other mismatch keeps today's error codes.
- [ ] Competing offers still expire in the same transaction (the existing `DELETE FROM order_offers`), and a pooled order still keeps the other drivers' offers.

**Verification**
- [ ] SQLite and PostgreSQL tests: lost-response replay, a replay with a different revision (`order_changed`), and a direct accept racing an offer accept with exactly one winner
- [ ] `tests/cancel-race.test.mjs` and `tests/admin-assign.test.mjs` still green

**Dependencies:** 02

**Files likely touched:** `server/db/sqlite-schema.ts`, the PostgreSQL migration from 01 (or a new one), `server/main.ts`, `tests/offers.test.mjs`, `tests/pg-offers.mjs`

## Answer

Merged in [PR #244](https://github.com/osamaabujarad45-jpg/wind/pull/244) (merge `f633a51c`, 11 December 2026). The PR records the reviews and verification.
