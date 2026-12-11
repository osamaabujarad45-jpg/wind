# 06 · Restriction crossings without PostGIS

Status: resolved
Risk: High (routing safety; two reviewers)
Scope: M

`buildCrossings` needs PostGIS. On SQLite, compute the same directed crossings in TypeScript from `road_restrictions.geometry` (GeoJSON text), using the latest version per `restriction_key` and only restrictions that are currently valid.

**Acceptance criteria**
- [ ] The pure module `server/domain/restriction-geometry.ts` provides segment intersection, a 200 m proximity test (on a geodesic or local metric projection), and the forward/backward direction from the position along the line, matching `ST_LineLocatePoint` order.
- [ ] `buildCrossings` uses it when `db.backend !== 'postgres'`. On PostgreSQL the SQL path is unchanged.
- [ ] Shared fixtures (crossing, near-miss within 200 m, far miss, forward, backward, bidirectional, expired, superseded version) give identical `DirectedCrossing[]` on both backends.
- [ ] Bad geometry or an internal error gives the existing `query_failed` uncertain crossing, never `feasible`.

**Verification**
- [ ] `tests/restriction-geometry.test.mjs` (new, unit), plus the same fixtures added to `tests/quotes-routing.mjs` against PostGIS
- [ ] Cloud sandbox: unit run plus the persistence gate

**Dependencies:** none (can run in parallel with 05)

**Files likely touched:** `server/domain/restriction-geometry.ts` (new), `server/domain/quotes.ts`, `tests/restriction-geometry.test.mjs` (new), `tests/quotes-routing.mjs`, `scripts/run-tests.mjs`

## Answer

Merged in [PR #248](https://github.com/osamaabujarad45-jpg/wind/pull/248) (merge `2dbb0983`, 11 December 2026). The PR records the reviews and verification.
