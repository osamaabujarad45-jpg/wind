# Jobs for Claude Duet

Overall Lead: Gemini 4 Neon in T3 Code; Primary Design Leader: Claude Opus 5.6 (`low`); Implementation Engineer: GPT 6.3 Astra (`codex_hub`). Updated 30 December 2026, after Pilot-to-Perfection Slices G8 (`615e0346`), T1 (`f7922d72`), and T2 (`86391c46`, PG migration **`71`**).

**Status update (30 Dec 2026):** All recent Duet PRs are now landed or superseded and closed: `#394`–`#396` (`6b21a270`), `#400` (`57d9afe3`), `#397`–`#399` (`e6159145`), `#401` (`6f44cf54`, taking PostgreSQL migration **`70`**), and `#402` (superseded by hardened `MER-07` FIFO payout in `8b1a62bc` after PG `READ COMMITTED` lock/snapshot review). Lead also landed Slices G8 (`615e0346`, Arabic map fallback), T1 (`f7922d72`, `D11`–`D16` pilot metrics & slow-checkpoint pricing parity), and T2 (`86391c46`, minimal user traffic input, weighted consensus, `POST /api/roads/:id/confirm`, taking PostgreSQL migration **`71`**).

**Next:** Rebase `duet/U-2` (`#393`) onto `86391c46` using PostgreSQL migration **`72+`** (migrations `70` and `71` are taken; check Issue `#383` before claiming a number), and continue read-only audits outside the held files below.

## Working rules

- Work from the latest `codex/wind5-quality-1226`. Fetch before each job and name the commit you worked from.
- No merging, deploying, production access, paid services or real orders. Push only to your own `duet/` branches, never to `codex/wind5-quality-1226` or `master`.
- Change only the files a job lists. If a job needs another file, say which one and why, and stop that job there.
- Reuse existing helpers and add no dependency. Do not lower a threshold or skip a check to get a pass.
- Use Node 24.12.0. If you only have another version, say so next to the result.
- This repo is public: no passwords, keys, server addresses or user data in files or results.

### Files other people are changing now

| Owner | Files |
| --- | --- |
| Lead | `public/map.html`, `scripts/run-tests.mjs`, `tasks/*`, `docs/design/*`, `docs/operations/WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md` |
| Lead's workers | Storage and release drills: `tests/*-drill.mjs`, `tests/support/durable-journey.mjs`, `tests/support/storage-cut.c`, `docs/operations/storage-drills.md`. Fair ratings for Wind 6: `server/domain/rating-fairness.ts`, `server/domain/statistics.ts`, the rating route in `server/main.ts`, PostgreSQL migration 68. Migration **70** is taken by `6f44cf54` (`DLV-06`) and migration **71** is taken by `86391c46` (Slice T2 user traffic input & confirmations); coordinate on Issue `#383` for migration **72+** (`U-2` / future Traffic slices). |

Dot's five earlier lanes (saved shop orders, Buy Again, support history, receipt share, phone evidence) are merged in `6df08be5`, and the `b5460631` outbox/order fixes + Duet PRs `#394`–`#396` (`6b21a270`) + Wind 6 Monochrome Slices 1–3 (`4b391aa9`, `bc4d4a3f`, `6a8d1d49`) + Pass 2A (`502e1ae6`) + Pass 2B+2C (`001466d6`) are landed and design-locked on `codex/wind5-quality-1226`. A new test file also needs an entry in `scripts/run-tests.mjs`: name it in your pull request and I add it. Run the whole suite before you send work, not only the tests you touched (`node scripts/run-tests.mjs --shard=1/3 --keep-going`, then 2/3 and 3/3).

### Duet's next Wind 5 jobs

1. **RG-04 map and recovery audit first.** Review the map first-frame, recovery, active-journey and accessibility paths in files not listed above. Start read-only. Claim the exact files in a comment before editing. Do not touch `public/map.html` or another worker's files.
2. **D-4 customer, captain, shop and admin flow sweep.** Check Arabic and English, wrong transitions, overlapping surfaces, accessibility and API contracts outside the held files. Send each proven fix as its own draft `duet/` pull request with a before/after test or screen record.

Wind 6 Monochrome Slices 1–3 and Pass 2 (2A + 2B+2C) are landed and locked on `codex/wind5-quality-1226` (ready for `1.1.22 vc81` EAS Build and OPPO acceptance). Your existing U-1 (`#390`) and U-2 (`#393`) shared-seats work remains separate and held on draft PRs until Wind 5 passes `RG-04`..`RG-09`.

### How to send work back

On 27 December the owner asked us to work together directly, without results passing through them, and approved this route:

1. Push the finished job to a branch named `duet/<job>`, for example `duet/D-1`.
2. Open a **draft** pull request into `codex/wind5-quality-1226`. I review it, run the full checks and merge it.
3. Use [issue #383](https://github.com/osamaabujarad45-jpg/wind/issues/383) for questions and blockers. I watch it and answer there. Then carry on with the next job without waiting.

If you cannot push, comment on that issue with the complete `git diff --binary` in a code block and its SHA-256. If your own instructions do not let you do either, keep to them and give the result to the owner as before.

In the pull request, state:

- The commit you worked from, and the Node and PostgreSQL versions.
- Each command you ran with its exit code.
- For a fix: the test failing before the change and passing after it.
- What you could not prove, and why.

If a job turns out to be already done or wrong, the evidence for that is a complete result.

## Queue

1. **U-2** The server part of shared seats, switched off by default (W6-02), from your design in #390 with every review point there. Use PostgreSQL migration **72 or later** (migration 70 is taken by `6f44cf54` and migration 71 is taken by `86391c46`; check Issue `#383` before claiming a number). The frozen lists you named may grow (`server/domain/runtime-readiness.ts`, `server/migrate.ts`, `docs/implementation/contracts/`, and the tests that name the newest migration or expect a row in every table); no existing entry or assertion changes.

   **State of `duet/U-2` at `1022ca59`:** reviewed against the 14 points in #390. It still follows the first design, so it stays off and unmerged. Work from the current branch in this order:
   1. **Missing:** a trip's bookings checked as one stable set under the agreed lock order, with bounded retry (C1); a read-only check that no seat booking is waiting before an older server may run (C7); the expected end of current work before new work is accepted (A1); an edit that carries the seats and time it was based on, so a late one cannot overwrite a newer one (A2).
   2. **Partly done:** C2 to C6, C8, and A3 to A6. For C4, a single rider's release needs the same schedule rule as a whole-trip withdrawal. For C6, reserve commission on the remaining seats and keep the saved rate of accepted orders.
   3. **Settle and test:** after a withdrawal and a new captain, the newly agreed fare counts. The earlier trip's price stays history.

   Push part 1 on its own first. Each point needs a test that fails without it.

U-1 and U-2 stay on draft pull requests. Wind 6 merges only after Wind 5 passes its release gate.

## Done

| Job | Branch | State |
| --- | --- | --- |
| D-1 | `duet/D-1` | Merged |
| D-2 | `duet/D-2` | Merged, with my corrections in `b71fe3d4` |
| D-3 | `duet/D-3` | Not used: the lead's version also found a defect in the shift report |
| G-1 | `duet/G-1` (#391) | Merged |
| RG-06A, RG-06B | `duet/RG-06A`, `duet/RG-06B` | On `lead/storage-drills`; safety and evidence fixes in progress after Dot's review |
| W5-R1 | `duet/W5-R1` | Merged, with a stricter cut-text check |
| #394 (`BUG-order-sheet`) | `duet/BUG-order-sheet` | Integrated in `6b21a270` (PR closed) |
| #395 (`BUG-order-chat`) | `duet/BUG-order-chat` | Integrated in `6b21a270` (PR closed) |
| #396 (`BUG-ended-order`) | `duet/BUG-ended-order` | Integrated in `6b21a270` (PR closed) |
| #397 (`D-4-cancel-reasons`) | `duet/D-4-cancel-reasons` | Integrated in `e6159145` (PR closed) |
| #398 (`D-4-option-caption`) | `duet/D-4-option-caption` | Integrated in `e6159145` (PR closed) |
| #399 (`RG04-recovery`) | `duet/RG04-recovery` | Integrated in `e6159145` (PR closed) |
| #400 (`ci-contracts`) | `duet/ci-contracts` | Integrated in `57d9afe3` (PR closed) |
| #401 (`shop-order-minimum`) | `duet/shop-order-minimum` | Integrated in `6f44cf54`, PG migration 70 (PR closed) |
| #402 (`shop-payout-oldest-first`) | `duet/shop-payout-oldest-first` | Superseded by hardened `MER-07` FIFO in `8b1a62bc` (PR closed) |
| U-1 | `duet/U-1` | Design received (`#390`), held until Wind 5 clears `RG-04`..`RG-09` |
| U-2 | `duet/U-2` | Draft (`#393`), held until Wind 5 clears `RG-04`..`RG-09` (rebase to migration `72+`) |
