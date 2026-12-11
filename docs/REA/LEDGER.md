# REA claims ledger — Uber / HAAT / Shiply vs Wind

Append-only. One row per load-bearing claim. **[O]** observation /
**[I]** inference / **[U]** unknown; verdict VERIFIED (anchor + check
cited) / PARTIAL (anchor, scope smaller than the claim) / UNVERIFIED.
Evidence SHAs are the pulled base.apk SHA-256 in each
`evidence/<pkg>-summary.json` (`artifact_sha256`).

| # | Claim | Tag | Anchor | Check | Verdict |
|---|---|---|---|---|---|
| C1 | REA 7.1.0 + jadx 0.8.0 (pinned SHA `4b9a01c2…`) analyzes all five phone APKs statically; doctor healthy on Node 24.24.0 + JDK 21 | [O] | `rea.mjs doctor`; summaries' `facts.engine` | Doctor run 2026-12-11 healthy; jar hash verified | VERIFIED |
| C2 | Uber rider on phone is v4.660.10000, 109 declared components (inventory partial), 25 exported-true incl. `DeviceSessionsContentProvider`, `SSOContentProvider`, `SSOEligibilityContentProvider`, `ParametersOverrideRequestBroadcastReceiver` | [O] | `evidence/com.ubercab-summary.json` | REA components view, coverage partial recorded | VERIFIED (partial inventory) |
| C3 | Uber exported-provider gate outcomes from the 2026-10-31 pass (4.654.10002) still describe the same four components by name | [I] | `research_notes/REA Uber app reverse engineering/uber-app-analysis.md` §5 + C2 names | Name-level match only; code re-read not repeated | PARTIAL |
| C4 | HAAT client v21.0.5: 97 components complete, 10 exported-true; class families for saved locations (`MyLocationsActivity`, `AddEditLocationActivity`), checkout (`ComponentOrderForLater`, `ComponentOrderNote`, `ComponentPayment10BisApplyCode`, `ComponentPaymentSummary`, `ComponentDeliveryMethod`, `DeliveryFeeProgressView`), business review (`OrderReviewBusinessDetails`) | [O] | `evidence/com.haat.client-summary.json` probes | REA class-search pages, coverage complete per probe | VERIFIED |
| C5 | HAAT courier v1.2.0 shares the driver codebase (classes under `com.haat.haatdriver.*`), realtime via MQTT service + FCM payloads per lifecycle event (`AssignedOrder…`, `Cancelled…`, `Done…`, `OrderLocationChanged…`), `CourierLocationService` | [O] | `evidence/com.haat.courier-summary.json` | REA package + probes | VERIFIED |
| C6 | HAAT driver v9.72: 77 components, `LocationUpdatesService`/`GPSTrackerNew`, current-tasks models (`GetCurrentOrders`, `TasksOrders`) | [O] | `evidence/com.haat.haatdriver-summary.json` | REA package + probes | VERIFIED |
| C7 | Shiply Palestine v1.8533 is a React Native/Expo app (58 components, 9 exported-true; Expo/React-Native class families, Notifee notification receiver) | [O] | `evidence/com.shiplypalestinemobileapp-summary.json` | REA package + probes (probe counts noisy at cap) | VERIFIED |
| C8 | Shiply public listing promises: sender dashboard (balance + pending/arriving/returned counts), in-flight parcel edit (recipient/price), return/resend request, parcel search/classification, arriving/returning invoices | [O] (listing) | Play/AppBrain listing text captured 2026-12-11 (see shiply.md) | Public listing read; no app execution | VERIFIED as listing claim |
| C9 | Wind lacks sender-side in-flight recipient edit and customer return-request; both now shipped | [O] | `server/main.ts` `/api/orders/:id/recipient`, `/return-request`; `tests/order-recipient-return.test.mjs` | New API test green locally 2026-12-11 | VERIFIED |
| C10 | Wind orders screen lacked parcel search and moving/returned counts; both shipped | [O] | `src/app/(customer)/orders.tsx` | tsc (app+server) 0, expo lint 0, design-check ok (catalogue 16887/16888), API smoke + web export ok (2026-12-11) | VERIFIED |
| C17 | Docker cloud sandbox full gate (PG persistence/parity + export in sandbox) | [O] | `test-cloud.ps1 -ProjectRoot C:\w\wind-rea-1211`; `.github/workflows/ci.yml` persistence job | Sandbox worker HTTP 500 ×4 + mutex on 2026-12-11 (local equivalent steps run instead). PR #252 CI `persistence` job (PostgreSQL 18, `test:persistence` incl. `db-api` + `pg-contracts` at schema 56) green on `ed6b58e` and master-merged `e7199271`; **no PostgreSQL 16 parity job exists in CI**, so PG16 parity remains owed in the sandbox. Release shipped 2026-12-11 (`docs/operations/deploy.md`) | PARTIAL (PG18 proven by CI; PG16 parity + sandbox still blocked) |
| C11 | Wind already covers: scheduled booking+reschedule, saved places, trip share, SOS, in-trip chat, two-way ratings incl. separate merchant rating, order-again/send-another, cash settlement | [O] | `CAPABILITY-MAP.md`; `SPEC-*.md` (33); `server/domain/shop.ts:435,681` | Repo read 2026-12-11 | VERIFIED |
| C12 | HAAT-style scheduled shop delivery is not a small add: shop domain has zero `scheduled_for` handling today | [O] | `server/domain/shop.ts` (0 mentions) | Grep count 2026-12-11 | VERIFIED |
| C13 | Digital wallet/card payments remain provider-gated (PMA-licensed provider + contract), cash-only until then | [I] | `CAPABILITY-MAP.md` `digital-payments` row | Repo read | PARTIAL (owner decision, not evidence) |
| C14 | Server-side pricing/dispatch/billing behaviour of all three reference apps | [U] | — | Static client analysis cannot observe it | UNVERIFIED |
| C15 | Whether “hatt” also means haat.ps (coming-soon services platform) or UK Shiply (shiply.com) patterns are wanted | [U] | haat.ps + shiply.com public pages | No shipped Android package to analyze for either today | UNVERIFIED |
| C16 | Native-split code (maps/renderers) in any target | [U] | `pulled_splits` per summary | Base-APK-only coverage stated in every summary | UNVERIFIED |
| C17a | C17 re-run: Docker cloud sandbox full gate on clean master `93d082ff` (the PR #252/#253 tree) | [O] | Docker cloud sandbox, branch workspace runner (tar sync of a clean `git worktree` at `93d082ff`; the remote tree was first checked to hold no file outside master); gate log `/home/agent/gate-logs/20261211T101811Z-19822` | 2026-12-11 10:18 UTC: `npm test` 224 suites passed; typecheck, expo lint, production web export exit 0; PostgreSQL 18 persistence (`postgis/postgis:18-3.6` sidecar) exit 0; **PostgreSQL 16 parity on a fresh `postgis/postgis:16-3.4` sidecar: 11/11 PASS** (pg-dialect, pg-contracts, pg-cash, pg-claims, pg-shop, pg-import, ride-lifecycle, dispatch, eligibility, ledger, payments: the same list as `scripts/test-device.sh` parity). The earlier HTTP 500 did not recur. The npm test result (224 suites, `npm-test rc=0`) is in the runner's combined local log `c17-93d0-1211.log`; the remote gate directory holds the other five gate results | VERIFIED (closes C17) |
| C18 | Follow-up specs for the deferred HAAT/Shiply gaps exist and change no code: scheduled shop delivery, free-delivery cue (policy question), in-flight parcel statement (not an invoice: TRK-13/G-LEGAL) | [O] | `SPEC-scheduled-shop-delivery.md`, `SPEC-free-delivery-progress.md`, `SPEC-parcel-inflight-statement.md` | Specs only; each lists its owner decisions | VERIFIED as specs; features not built |

## Gates that must never regress

- Map licensing firewall and billing gate (per REA skill): this change
  touches neither map rendering nor money totals — recipient edit and
  return-request are contact/state-only, conditional updates, replay-safe.
- `tests/order-recipient-return.test.mjs` + `tests/recipient.test.mjs`
  green; full gate via `scripts/run-tests.mjs` in the Docker sandbox.
