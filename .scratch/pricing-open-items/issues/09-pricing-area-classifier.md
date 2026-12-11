# 09 · Pure parcel area classifier, dataset v1 equals today's rule

Status: resolved
Risk: Medium (one reviewer; money behavior unchanged)
Scope: S

Add `classifyParcel(dataset, stops)`, which returns `{ category: 'same_town' | 'inter_town' | 'needs_pin' | 'unavailable', datasetVersion }`. Dataset v1 encodes the current rule (`isLocalParcel`: both pins in the same declared served city within `SERVICE_KM`), so nothing changes for customers.

**Acceptance criteria**
- [ ] `src/pricing-areas.ts` (shared by the app and the server, like `src/model.ts`) holds the classifier and a versioned v1 dataset with provenance.
- [ ] `parcelFare` and `isLocalParcel` call through it. Their outputs are identical for every existing caller.
- [ ] The large same-town price stays at today's ₪20 (owner decision, 11 December 2026; `plan.md` "Owner decisions").

**Verification**
- [ ] A new unit test shows parity with the old `isLocalParcel` over a grid of pins around each served city, including the boundary edge and a missing pin
- [ ] `tests/ride-pricing.test.mjs`, `tests/shop-pricing.test.mjs` and the `parcel-priority` suites green

**Dependencies:** none

**Files likely touched:** `src/pricing-areas.ts` (new), `src/model.ts`, `tests/pricing-areas.test.mjs` (new), `scripts/run-tests.mjs`

## Answer

Merged in [PR #246](https://github.com/osamaabujarad45-jpg/wind/pull/246) (merge `c47b8f25`, 11 December 2026). The PR records the reviews and verification.
