# 04 · Audit price ceilings on every requeue and reassignment path

Status: ready-for-agent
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
