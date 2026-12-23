# Wind performance budgets

Budget version: **2026-12-23.1** (Q13 in the [quality checklist](../../tasks/quality-todo.md)).
Change a number only in a reviewed change to this file and the gate that enforces it, and
bump the version. A gate that cannot measure its budget fails; it never passes silently.

## Budgets

| Budget | Target | Status | Enforced by |
| --- | --- | --- | --- |
| Cold start to first usable screen | ≤ 4,000 ms | Provisional until Checkpoint C | Physical OPPO CPH2127 protocol below |
| Web, first visit until Welcome or Home takes a tap | ≤ 92% of the 22 Dec 2026 baseline (3,822 ms and 4,184 ms) | Gated | `scripts/check-web-speed.mjs` |
| Web, return visit until Welcome or Home takes a tap | < 900 ms | Gated | `scripts/check-web-speed.mjs` |
| First-load web JavaScript, signed-out Welcome and customer Home | ≤ 80% of the baseline (468,564 B, Brotli) | Gated | `scripts/check-web-speed.mjs` and `tests/web-speed-budget.test.mjs` |
| First-load web font wire bytes | ≤ 45% of the baseline (160,649 B) | Gated | `scripts/check-web-speed.mjs` |
| First usable map state | ≤ 3,000 ms | Provisional until Checkpoint C | Physical OPPO CPH2127 protocol below |
| Cold map wire weight (first-party, Brotli) | ≤ 330 KB, 0 B warm payload | Gated | `scripts/check-scenarios.mjs` (`npm run test:scenarios`) |
| Local booking p95 (`book-idempotent`, mixed phases 1–30 concurrent) | < 300 ms | Gated | `scripts/check-load.mjs` (`npm run test:load`) |
| Non-provider API p95, every load phase (1–60 concurrent) | < 500 ms | Gated | `scripts/check-load.mjs` |
| Populated driver jobs p95 at 60-way concurrency | < 500 ms | Gated | `scripts/check-load.mjs` |
| Critical command acknowledgment p95 (book + cancel) | < 1,000 ms | Gated | `scripts/check-load.mjs` |
| Health p95 / order read p95 during password KDF burst | < 250 ms / < 500 ms | Gated | `scripts/check-load.mjs` (`auth-8`) |
| Battery impact while sharing location | No numeric cap yet | Measure first | Battery protocol below |

The web gate loads Welcome signed out and Home as a customer, in Arabic, three times each, on a 4x slower
processor and a 1.6 Mbit/s, 150 ms connection, and compares the medians with
`docs/quality/web-speed-baseline.json`. All limits are in `scripts/web-speed-budget.mjs`.

| Median, 23 December 2026 | Welcome before | Welcome now | Home before | Home now |
| --- | --- | --- | --- | --- |
| First visit, ready for a tap | 4,155 ms | 3,453 ms | 4,548 ms | 3,742 ms |
| Return visit, ready for a tap | 1,089 ms | 521 ms | 1,304 ms | 774 ms |
| JavaScript received | 585,706 B | 440,436 B | 585,706 B | 447,584 B |
| Fonts received | 356,999 B | 139,584 B | 356,999 B | 157,438 B |

An earlier draft aimed for 55% of the baseline JavaScript. That was not reached: React, React Native Web and the
router are most of what is left, and every screen needs them. A first visit is now limited by that download.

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
| Public ETA is valid for the matching fix | < 30 s and before route expiry | `src/location-state.ts` (`publicEtaRemainingMs`) |
| Fix is stale | ≥ 60 s | `src/location-state.ts` |
| Longest public-link retention of the last marker | 120 s | `src/location-state.ts` (`retainedPublicFix`) |

A stale fix never looks fresh, and an ETA is shown only for the displayed fix while both
the fix and the route deadline are valid.

## Physical device protocol (OPPO CPH2127)

Verify the connected OPPO CPH2127 with `adb devices -l` for each session. Record the current device ID and the approved QA package and activity. Preserve installed production apps and profiles. Use no emulator or simulator.

1. Verify the approved candidate APK, signer, hash, version code and revision before installation. Use the confirmed QA package and activity for every command below.
2. For a cold start run `adb -s <device> shell am force-stop <qa-package>`, wait 10 s, then
   `adb -s <device> shell am start -W -n <qa-package>/<activity>`. Record `TotalTime` and the time
   until the home screen accepts a tap. Take five runs; report the median and the worst.
3. First usable map: from the cold start, time until the map shows the user's area with
   its markers and accepts a pan. Take five runs; report the median and the worst.
4. Record Android version, battery level, network (Wi-Fi or mobile) and screen state
   with each run. A run with a system dialog or another app in front does not count.

The cold start and map targets become gates after Checkpoint C confirms them on this
device. Until then a miss is recorded with its numbers and blocks Checkpoint C.

## Battery protocol

No numeric battery cap is set until this trial has run on the OPPO CPH2127:

1. Charge to 100 %, unplug and record the initial `adb -s <device> shell dumpsys batterystats <qa-package>` counters. Use the change over the measured interval.
2. Start a driver trip with location sharing, lock the screen, and leave the phone still
   for 30 minutes, then moving for 30 minutes.
3. Read `adb -s <device> shell dumpsys batterystats <qa-package>` and the battery level. Record the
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
| Web front page: route and dictionary files named in the page's `Link` header, first layouts and front page loaded before the first render, scripts kept by the service worker, modules the web never runs left out (23 December 2026) | Return visit to Home `1,304 ms` -> `774 ms`, to Welcome `1,089 ms` -> `521 ms`; first visit -17% to -18% | Kept | React holds a screen back for 300 ms after any placeholder, so nothing on the front page may wait after the first render |
