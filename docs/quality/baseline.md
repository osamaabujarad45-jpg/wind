# Wind quality baseline register

On 12 December 2026 the implementation baseline was `214ac766` on
`feat/quality-initiative-20261212`. The [older backlog](../../tasks/todo.md)
remains open. Task numbers below refer to the [quality checklist](../../tasks/quality-todo.md).

## Which build was checked

- [O] Read-only SSH checks on the existing Wind target found `wind-api` active
  and `readlink -f /opt/windapi` pointing at release `20261211144650`.
  The 92 TypeScript files under its server and src directories matched
  SHA-256 hashes from both `30f06378` and `e70d312f`. Five differed from
  `214ac766`. [U] Those hashes alone cannot identify the build commit or web bundle.
- [O] The published download manifest listed 1.1.16 version code 75.
  The physical SM-A5360 reported that version for `ps.wind.app` via
  `dumpsys package`. This is newer than the 11 December entry for build 74
  in [the deployment record](../operations/deploy.md). Matching version codes
  do not establish a signing identity or candidate acceptance.
- [U] Provider health, exact service flags, backup recoverability, alert delivery
  and readiness for customer traffic require Q15–Q19 evidence.

## Findings

[O] means observed within the cited scope, [I] means an inference to test in
Wind and [U] marks missing evidence. The [ledger](../REA/LEDGER.md) includes
coverage and artifact provenance. The [contract register](contracts.md)
resolves the timing and compatibility questions.

| ID | Evidence and finding | Status and verification |
|---|---|---|
| QB-01 | [O] C1–C8 cover Uber rider, HAAT client, driver and courier, and Shiply Palestine. | Q03 audit five summary hashes and run `npm test -- --filter=rea-harness`. |
| QB-02 | [O] C9–C10 and [completeness](../REA/COMPLETENESS.md) record sender edits, return requests, search, counts, presets and resend requests. | Q04 exercise custody limits with `npm test -- --filter=order-recipient`. Q17 verify the installed flows. |
| QB-03 | [U] C14–C16 leave competitor server decisions and native splits unproven. | Q03 keep these out of acceptance claims. Check against [coverage](../REA/README.md). |
| QB-04 | [O] `src/background-location.ts` samples at 3 s. `src/location-delivery.ts` limits transmissions separately per NFR-03. | Q10 run `npm test -- --filter=location`. Q13 measure power and network use. |
| QB-05 | [O] `SPEC-live-map.md` AC3 uses 120 s. `src/location-state.ts` degrades at 30 s and 60 s, retaining a public marker through 120 s. The local sharing receipt has its own 60 s limit. | Q04/Q10 exercise both versions of the public ETA in `npm test -- --filter=route.test.mjs` and test marker aging separately. |
| QB-06 | [O] `SPEC-routing-eta.md` covers absent geometry. `SPEC-live-map.md` AC7 also covers renderer failure. | Q08–Q09 test both failures with `npm test -- --filter=map` and a physical device. |
| QB-07 | [O] The older `CAPABILITY-MAP.md` push blocker predates the SRS NTF-01 Android FCM evidence from 26 November. | Q05 run `npm test -- --filter=push`. Q17 prove delivery on the exact build. |
| QB-08 | [O] C17a and C18 record PG16 parity on 11 December at `93d082ff` (11 suites) and `1508f54a` (12 suites), plus PG18 evidence. | Historical only. Q15 repeat `npm run test:persistence` on PG18 and the parity list on PG16. |
| QB-09 | [I] Uber provider separation may improve recovery. C2–C3 only show partial inventory and name continuity across builds. | Q08 test provider failure and attribution. Q06 check Wind’s own release manifest. |
| QB-10 | [O] C4, C12 and C19 distinguish HAAT checkout observations from Wind’s approved scheduling and fee specifications. | Q03 keep these outside pilot scope. Verify against the [decision table](rea-synthesis.md). |
| QB-11 | [I] Shiply sender operations fit a parcel pilot. A prepaid balance would change cash settlement. | Q07 retain quote and custody rules. Run `npm test -- --filter=ledger`. |

## Baseline verification

The isolated Docker cloud workspace for `214ac766` passed `npm run typecheck`
(app and server), `npm run lint`, `npm test -- --filter=rea-harness` (eight
checks) and `npm run test:contracts` (four suites). These establish a starting
point for regression tests. No production transaction or change was made.
