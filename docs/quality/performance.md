# Wind performance budgets

Budget version: **2026-12-13.1** (Q13 in the [quality checklist](../../tasks/quality-todo.md)).
Change a number only in a reviewed change to this file and the gate that enforces it, and
bump the version. A gate that cannot measure its budget fails; it never passes silently.

## Budgets

| Budget | Target | Status | Enforced by |
| --- | --- | --- | --- |
| Cold start to first usable screen | ≤ 4,000 ms | Provisional until Checkpoint C | Physical SM-A5360 protocol below |
| First usable map state | ≤ 3,000 ms | Provisional until Checkpoint C | Physical SM-A5360 protocol below |
| Cold map wire weight (first-party, Brotli) | ≤ 330 KB, 0 B warm payload | Gated | `scripts/check-scenarios.mjs` (`npm run test:scenarios`) |
| Local booking p95 (`book-idempotent`, mixed phases 1–30 concurrent) | < 300 ms | Gated | `scripts/check-load.mjs` (`npm run test:load`) |
| Non-provider API p95, every load phase (1–60 concurrent) | < 500 ms | Gated | `scripts/check-load.mjs` |
| Populated driver jobs p95 at 60-way concurrency | < 500 ms | Gated | `scripts/check-load.mjs` |
| Critical command acknowledgment p95 (book + cancel) | < 1,000 ms | Gated | `scripts/check-load.mjs` |
| Health p95 / order read p95 during password KDF burst | < 250 ms / < 500 ms | Gated | `scripts/check-load.mjs` (`auth-8`) |
| Battery impact while sharing location | No numeric cap yet | Measure first | Battery protocol below |

The load gates measure a disposable loopback server on SQLite with 10,000 historical
orders, 120 searching orders and 121 synthetic accounts. They are engineering targets for
the candidate build, not a production SLA. `npm run test:load` writes every request and
gate result to `.expo/load/results.json`; a failed gate fails the command. Running a
single `--phase=mixed-1`, `mixed-10` or `mixed-30` still applies the booking gate.
The booking budget stops at 30-way, which is more concurrent bookers than the 50-user
pilot produces. At 60-way the paced harness saturates the single server process, so the
latency measured there is queueing. That phase is held to the 500 ms API and 1,000 ms
command gates (an unrecorded local Windows observation on 13 December 2026 saw a 60-way
booking p95 of 335 ms).
Under machine contention, compare isolated `--phase=` runs before calling a regression.

## Tracking freshness (Q10 safety thresholds)

These hold in every build and are never relaxed to meet a performance budget:

| Threshold | Value | Source |
| --- | --- | --- |
| GPS capture interval | 3 s | `src/background-location.ts` |
| Upload interval, moving / stationary | 5 s / 15 s | `src/location-delivery.ts` |
| Fix is fresh; ETA is valid | ≤ 30 s | `src/location-state.ts`, `server/domain/presence.ts` |
| Fix is stale | ≥ 60 s | `src/location-state.ts` |
| Longest public-link retention of the last marker | 120 s | `src/location-state.ts` (`retainedPublicFix`) |

A stale fix never looks fresh, and an ETA is shown only for the displayed fix while both
the fix and the route deadline are valid.

## Physical device protocol (SM-A5360)

Timings come from the connected phone (adb serial `R5CTB0FJP9Z`), never an emulator.

1. Install the release-signed candidate APK and record its version code and revision.
2. Cold start: `adb shell am force-stop ps.wind.app`, wait 10 s, then
   `adb shell am start -W -n ps.wind.app/.MainActivity`. Record `TotalTime` and the time
   until the home screen accepts a tap. Take five runs; report the median and the worst.
3. First usable map: from the cold start, time until the map shows the user's area with
   its markers and accepts a pan. Take five runs; report the median and the worst.
4. Record Android version, battery level, network (Wi-Fi or mobile) and screen state
   with each run. A run with a system dialog or another app in front does not count.

The cold start and map targets become gates after Checkpoint C confirms them on this
device. Until then a miss is recorded with its numbers and blocks Checkpoint C.

## Battery protocol

No numeric battery cap is set until this trial has run on the SM-A5360:

1. Charge to 100 %, unplug, and reset statistics with `adb shell dumpsys batterystats --reset`.
2. Start a driver trip with location sharing, lock the screen, and leave the phone still
   for 30 minutes, then moving for 30 minutes.
3. Read `adb shell dumpsys batterystats ps.wind.app` and the battery level. Record the
   percentage used per hour, wakelock time and GPS time for the app.
4. Repeat once with sharing off as the baseline.

The cap is then set from the measured cost of sharing over the baseline and added to the
table above in a reviewed change.

## Measured optimization ledger (13 December 2026)

| Experiment | Baseline -> Result | Verdict | Notes |
| --- | --- | --- | --- |
| `idx_orders_searching_queue` partial index on searching orders | Planner still chose `orders_status` | Reverted | Zero plan improvement; dropped to avoid write tax |
| Single-pass `GET /api/admin/stats` aggregation + covering `idx_orders_status_completed` + exact-epoch SQLite stats memo (`sqliteOrderStatsVersion`, `data_version`, day bounds) | `/admin/stats` p50 `34.45 ms` -> `1.98 ms` (17.4x), `sqlSum` `25.50 ms` -> `1.12 ms` | Kept | Zero staleness window including direct SQLite mutations; PG uses single-pass query without cross-worker cache |
| Bounded LRU SQLite prepared statements (`256`) + `postgresSql` cache (`512`) + uncontended SQLite lock fast path + positive table-existence memo (`destination_changes`, `shop_orders`, `order_declared_scope`) + `/live` first-pass auth reuse + `toOrder` SQLite PG-only summary bypass | `read-60` p95 `525.1 ms` (FAIL) -> `281.6 ms` (PASS, -46%), jobs p95 `523.02 ms` -> `284.01 ms`, throughput `143.8` -> `234.9 req/s` (+63%) | Kept | Verified with `perf-and-ios-pwa`, `pilot50-logic-fixes`, `admin-stats-daily`, `live-order-sync` |
| Cache `Intl.DateTimeFormat` per locale in `src/parts.tsx` + `useMemo` in `useFormat` | 1,000 formats `221.56 ms` -> `2.69 ms` (82.5x), identical output | Kept | Eliminates per-row formatter allocations; `OrderRow` stays unmemoized so `bookedAhead` 30-min clock transitions stay reactive |
