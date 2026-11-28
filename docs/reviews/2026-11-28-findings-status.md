# Findings status, 28 November 2026 (evening)

Source: the consolidated review `WIND-ALL-FINDINGS-2026-11-28.md` (written against PR #126 at `f82e54ea`, kept untracked in the main checkout). On 28 November a Claude Sonnet 5.5 pass re-verified every open item against master tree `96b54a72` (`fa20946d`). Branch `feat/pilot-hardening-1128` then fixed the items marked **fixed here**. No blocking or high finding is open. Two independent reviews of the branch (Claude Haiku 5.5 xhigh, Claude Sonnet 5.5) corrected two claims: the rounding row and the dispute-credit wording. They also limited the cash-read row to PostgreSQL.

| Item | Status | Where |
|---|---|---|
| §7.1 shop and destination timers on the device clock | Fixed before this branch | `useCountdown` and `deadlineSeconds` use server time |
| §7.2 "4,500" read as 4.5 in tariff and promo forms | Fixed before this branch | `tariffNumber` refuses a comma; `tests/model.test.mjs` |
| §7.3 unvalidated cities from the server | Fixed before this branch; save and forget of places **fixed here** | `src/wire-contracts.ts`, `tests/wire-contracts.test.mjs` |
| §7.4 double taps on shop and admin actions | **Fixed here** | `src/use-once.ts`; shop consent, reorder, handover, support refund, merchant order, incident and dispute resolve (the server already refuses a repeated resolve; the guard removes the second request and its confusing error) |
| §7.6 share buttons double-fire | **Fixed here** | `src/app/order/[id].tsx`, the screen's action ref |
| §7.8 chat reads only the newest message | **Fixed here** | every new message from the other side, in one announcement |
| §6.2 admin cash lists show every driver's phone to any admin | **Fixed here for PostgreSQL staff roles** | `GET /api/admin/cash` and `/pending` need the finance scope (`tests/pg-cash.mjs`). The SQLite pilot has no staff roles, so every admin there is a full admin and sees these lists, as before. This is not a production change. Scoped admins on SQLite belong to the §6.1 decision. |
| §3 R body read before the per-address sign-in limit | **Fixed here** | `server/main.ts`, the limit is counted first |
| §3 E fare rounding | Kept on purpose | `fareAmounts` matches `Math.round(x*100)` used by `minorUnits`, `fareCents`, the cash helpers and the PostgreSQL trigger `legacy_money_minor`. They agree on every 2-decimal price. It runs only for a row without `price_minor`, which does not occur. Change all of them together or none. |
| Recheck of #128: shared-seat destination change priced as the whole car | **Fixed here** | `server/domain/destination-change.ts`; `tests/pooling.test.mjs` fails without the fix |
| Review of #128: same-city parcel destination change without a pin | **Hint added here** | the existing "pin both stops for the local fare" line; budget raised by hand (SRS BOOK-01: what is missing is said next to the control) |
| §6.4 checkpoint reports pruned only at start | Fixed before this branch | `pruneExpired()` runs hourly |
| §6.5 `partnerUser` race | Fixed before this branch | `ON CONFLICT(phone) DO NOTHING` |
| §3 Q nested worktrees in `tsc` | Fixed before this branch | `tsconfig.json` exclude |
| §5.5 no copy for `order_not_payable` | Left open | no client calls payments yet; add the copy with the first payment screen |
| §7.7 "End other sessions" clears the password on failure | Left as is | clearing a password after a failed check is the safer default |
| §7.5 merchant town picker shows 13 of 16 towns | Owner decision | [plan item 4](../PLAN-2026-11-26-CONTINUE.md#28-november-release-checkpoint) |
| §3 C residual: `due` receipts on cancelled and no-show orders | Owner decision | plan item 4 |
| §6.1 staff scoping family | Owner decision | plan item 4 |
| §6.3 protocol-table retention | Open | plan item 5 |
| Deferred groups (SQLite parity, defer semantics, command-id crypto, background location, CSP residuals, CI hygiene) | Deferred | unchanged from the consolidated review |
