# 02 · Accept the exact revision and amount

Status: resolved
Blocked by: 01
Risk: High (money; two reviewers)
Scope: S

The customer consents to one exact offer write. An accept that carries `expectedRevision` succeeds only when it matches the current row. Older clients that send only `expectedPrice` keep today's behavior until `WIND_MIN_CLIENT_BUILD` is raised.

**Acceptance criteria**
- [ ] `POST /api/orders/:id/offers/:driver/accept` takes an optional `expectedRevision`. A mismatch gives `409 offer_changed` with no write, and a malformed value gives `400 invalid_input`.
- [ ] `src/app/order/[id].tsx` sends `{ expectedPrice, expectedRevision }` from the card it shows, and the existing `err_offer_changed` copy appears (no new strings).
- [ ] A test covers this race: the driver edits the offer to the same amount, and the customer accepts the old card. The result is `offer_changed`, because the amount matching is not enough.

**Verification**
- [ ] `tests/offers.test.mjs` and `tests/pg-offers.mjs` in the cloud sandbox
- [ ] A53: open an offer card, edit the offer from a second phone or session, accept the old card, then read the Arabic and English messages

**Dependencies:** 01

**Files likely touched:** `server/main.ts`, `src/app/order/[id].tsx`, `src/api-client.ts` (if it types the body), `tests/offers.test.mjs`, `tests/pg-offers.mjs`

## Answer

Merged in [PR #241](https://github.com/osamaabujarad45-jpg/wind/pull/241) (merge `0d0ea418`, 11 December 2026). The PR records the reviews and verification.
