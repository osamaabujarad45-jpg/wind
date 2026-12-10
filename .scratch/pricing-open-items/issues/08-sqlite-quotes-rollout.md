# 08 · Production rollout of SQLite quotes

Status: needs-info
Blocked by: 07
Risk: High (deployment; two reviewers)
Scope: S (operations)

Turn on `WIND_SQLITE_QUOTES=1` in production through `docs/operations/deploy.md`.

**Owner input needed:** sign-off to drop the leftover `wp0*` schemas in the cloud sandbox `sandbox-pg-host`, so the 6-stage gate (PostgreSQL 16 parity, packaged dry run) can run.

**Acceptance criteria**
- [ ] The DR rehearsal (`scripts/dr-rehearsal-check.mjs`) is `GO` on a copy of the production database after quotes are written, and the previous release binary boots on that copy (rollback check).
- [ ] Rollout with `install-release.sh` passes 10/10 `check-deployment.mjs`. The live revision and the flag are confirmed on the host.
- [ ] After 24 h, the 409 rates for `quote_expired`, `route_prohibited` and `itinerary_changed` in `/api/admin/runtime` are recorded in `docs/CURRENT-WORK.md`. If a rate is abnormal, turning the flag off is the rollback.

**Verification**
- [ ] An A53 booking walk against production with the flag on (parcel same-town ₪10, inter-town ₪20, and a ride)

**Dependencies:** 07, plus the owner sandbox sign-off

**Files likely touched:** `docs/operations/deploy.md`, `docs/CURRENT-WORK.md`, the host environment file (through the runbook)
