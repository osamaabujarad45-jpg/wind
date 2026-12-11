# 04 · Audit price ceilings on every requeue and reassignment path

Status: resolved
Type: research
Scope: S (tests only; fixes become child tickets)

Pricing plan step 3: "A parcel accepted at ₪18 cannot reopen at ₪20 without customer consent." Prove or disprove this for every path that returns an order to `searching` or assigns it again: driver release, courier block, admin reassignment, direct accept after a release, a destination change, and shop reassignment with a lowered fee.

**Acceptance criteria**
- [ ] One test per path (SQLite) asserts that the price and cash due after requeue are no higher than the last accepted amounts unless the customer gave new consent.
- [ ] The findings are recorded under `## Answer` in this file, with each failing path filed as its own `issues/NN-*.md` ticket.

**Verification**
- [ ] The new tests run in the cloud sandbox. A failing test is marked as a known gap, not deleted.

**Dependencies:** none (read and test only)

**Files likely touched:** `tests/requeue-price-ceiling.test.mjs` (new), `scripts/run-tests.mjs`

## Answer

Audited `master` `0d0ea418` with `tests/requeue-price-ceiling.test.mjs`. Each parcel case accepts a driver offer of **₪18** against a **₪20** recommendation and carries a **₪5** discount, so the last accepted cash due is **1300 agorot**. The rule **holds on all six paths**; no known gap was found, so no child gap ticket was needed.

| Path | Code | Verdict and measured result |
| --- | --- | --- |
| 1. Driver release | `server/main.ts:3893-3927`, especially `:3910-3914` | **Holds.** `POST /api/orders/:id/release` returns the order to `searching` at **₪18 / 1300 agorot**, not the ₪20 recommendation. |
| 2. Courier block before pickup | `server/main.ts:5092-5101` and `:5156-5163` | **Holds.** The admin block with `recovery: 'return'` requeues at **₪18 / 1300 agorot**. |
| 3. Admin reassignment | `server/domain/admin-assign.ts:61-137`, especially `:114-118` | **Holds.** `POST /api/admin/orders/:id/assign` installs the new captain while preserving **₪18 / 1300 agorot**; its update does not rewrite `price` or `discount`. |
| 4. Direct driver accept after release | `server/main.ts:3686-3777`, especially `:3747` and `:3755-3763` | **Holds.** A different captain's `POST /api/jobs/:id/accept` assigns at **₪18 / 1300 agorot**. The releasing captain is not reused. |
| 5. Destination change | `server/domain/destination-change.ts:97-160` and `:163-200` | **Holds.** After the customer quotes and proposes ₪25 but before captain consent, the order remains **₪18 / 1300 agorot**. Only the captain's `accept` applies **₪25 / 2000 agorot**, with a `DESTINATION_ACCEPTED` audit recording old ₪18 and new ₪25. The increase therefore has two-sided consent. |
| 6. Shop reassignment after a lowered fee | `server/main.ts:3694-3704` and `:3755-3765`; `server/domain/shop.ts:421-424` | **Holds.** The first captain lowers delivery from ₪10 to **₪7**, reducing door cash from 5000 to **4700 agorot** (₪40 goods + ₪7 delivery). Release keeps **₪7 / 4700 agorot**; a second captain cannot restore ₪10 (`400 invalid_input`) and direct accept preserves **₪7 / 4700 agorot**. |

Local verification on Node 24.12.0:

```text
CI=true node --disable-warning=ExperimentalWarning tests/requeue-price-ceiling.test.mjs
1 driver release: holds at ₪18, cash 1300 agorot
2 courier block: holds at ₪18, cash 1300 agorot
3 admin reassignment: holds at ₪18, cash 1300 agorot
4 direct accept after release: holds at ₪18, cash 1300 agorot
5 destination change: holds before consent; ₪25 / 2000 agorot only after both sides consent
6 shop reassignment: holds at ₪7, cash 4700 agorot
requeue-price-ceiling: all 6 paths passed

CI=true node scripts/run-tests.mjs --filter=requeue-price-ceiling
Integration gate: 1 suites passed
```

The same direct suite also passed in Docker cloud sandbox `sbx_001m7sknp49sr4g8bytx182r0z2` on Node 24.12.0, using isolated workspace `wind-requeue-price-ceiling-0d0ea418`; all six path lines and `requeue-price-ceiling: all 6 paths passed` matched the local output. The temporary remote workspace was removed after the run.

## Answer

Merged in [PR #243](https://github.com/osamaabujarad45-jpg/wind/pull/243) (merge `8cf3ce67`, 11 December 2026). The PR records the reviews and verification.
