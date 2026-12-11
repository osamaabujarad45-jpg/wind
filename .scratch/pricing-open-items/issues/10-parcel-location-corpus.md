# 10 · Arabic and English parcel location corpus

Status: resolved
Blocked by: 09
Risk: Low
Scope: S

Turn the pricing plan's step 1 corpus into a fixture, with an expected v1 category and fare for each case: two pins in one town, two nearby villages, inter-town, a west-side route, a boundary edge, uncertain membership, an unsupported endpoint, a closed checkpoint, and a route that exits and re-enters the region. Use Arabic and English place names from the place index.

**Acceptance criteria**
- [ ] `tasks/parcel-pricing-corpus.json` lists at least 20 cases with coordinates, names in both languages, a source, and the expected category and fare.
- [ ] Cases that need an approved lane (ticket 12) are marked `pendingLane: true` with the `pendingLaneId` of a lane in the v2 input, and expect today's v1 result.

**Verification**
- [ ] `tests/pricing-areas.test.mjs` runs every case

**Dependencies:** 09

**Files likely touched:** `tasks/parcel-pricing-corpus.json` (new), `tests/pricing-areas.test.mjs`

## Answer

Merged in [PR #249](https://github.com/osamaabujarad45-jpg/wind/pull/249) (merge `42dedd73`, 11 December 2026). The PR records the reviews and verification.
