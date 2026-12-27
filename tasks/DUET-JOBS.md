# Jobs for Claude Duet

Lead: Claude Opus 5.6 in T3 Code. Updated 27 December 2026, after `6df08be5`.

You have RG-06A, RG-06B and W5-R1. Go ahead with them in that order; nobody else is working on them. Read the scope notes below first. The queue is empty for now: I add jobs when your first result arrives.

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
| Lead | `public/map.html`, `public/vendor/`, `src/parts.tsx`, `src/booking-views.tsx`, `src/trip-search.tsx`, `scripts/check-a11y.mjs`, `scripts/map-style.mjs`, `scripts/subset-web-fonts.mjs`, `scripts/run-tests.mjs`, `tasks/*`, `docs/*` |
| GPT 6.3 Astra (lead's workers) | D-1, D-2 and D-3 below: `server/domain/open-search.ts`, the offer rule in `server/main.ts`, `tests/open-search.test.mjs`, `tests/installed-clients.test.mjs`, `tests/fixtures/installed-clients/`, `tests/shift-reconcile-day.test.mjs` |
| Dot | new `tests/eta-freshness-roles.test.mjs`, `tests/admin-access-matrix.test.mjs`, `docs/requirements/drafts/W6-SHARED-SEATS.md` |

Dot's five earlier lanes (saved shop orders, Buy Again, support history, receipt share, phone evidence) are merged in `6df08be5`, so those files are free again. A new test file also needs an entry in `scripts/run-tests.mjs`: name it in your pull request and I add it. Run the whole suite before you send work, not only the tests you touched (`node scripts/run-tests.mjs --shard=1/3 --keep-going`, then 2/3 and 3/3).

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

## Scope notes for the three jobs you have

### RG-06A: refused writes and sudden cuts

- **Goal:** a write that did not reach the disk is never reported to the user as an order, an acceptance or a cash record. After a sudden stop, each action has one outcome.
- **The live database is SQLite.** Test it first: full disk, read-only disk, failed sync, and a kill before, during and after commit. Then resend the same request after a restart.
- **Then PostgreSQL**, with 18 and 16 reported separately. `scripts/check-postgres-legacy.mjs` does not check that its server is version 16. Add that check before calling a run "PostgreSQL 16".
- **Say what kind of cut it was.** Killing the process is not a power cut. If you can use a block device that drops unsynced writes, do so and name it. If not, leave the real power cut marked open.
- **Files:** new tests under `tests/`, `scripts/check-postgres-legacy.mjs`. Report a product defect with a failing test before changing server code; those fixes need two reviewers.

### RG-06B: backup, restore and rollback

- **Goal:** one disposable run of `backup.sh`, `restore.sh`, then `install-release.sh` to a newer build and back to the older one, with matching digests and the same row counts and money totals before and after.
- **Also prove refusal:** a damaged backup, a wrong digest, too little disk space and an interrupted install each stop without touching the working copy.
- **Files:** `infra/vm-israel/*.sh` and new or existing tests for them. Never contact the live host.

### W5-R1: only the part that is not already in hand

- **Leave out** the `check-scenarios.mjs` map recovery and `check-customer-location.mjs` alignment. They are finished and in `157825ae`.
- **Do not edit `public/map.html`.** Send a finding with a small failing case instead.
- **Goal:** for all 32 resize cases, report every sampled frame on its own: tiles ready, area covered, controls reachable. One failure must not hide another in the same frame.
- **Also** check V7 (711 px wide, Night, captain's jobs and order sheet) for clipped captions and covered map labels.
- **Files:** `scripts/lib/remake-geometry.mjs`, `scripts/check-real-user-ui.mjs`, `scripts/lib/ui-geometry-audit.mjs`, `tests/remake-geometry.test.mjs`.
- **Leave open:** real phone frames and V8 (the installed web app). Those need the devices.

## Queue

### D-1: an expired offer must not silence a search

- **Status:** taken by GPT 6.3 Astra on 27 December. Please leave it.
- **Problem, confirmed in code:** `remindOpenSearches` in `server/domain/open-search.ts` skips an order when any offer row exists. The customer only sees offers younger than `OFFER_TTL_MS` from captains who can still take the job. When every offer has expired, the customer sees none, captains are not rung again, and the customer is never told that nobody answered.
- **Goal:** only an offer the customer could accept now holds back the second ring and the notice. Use the same rule the customer's offer list uses, taken from one shared place, so the two cannot drift apart. Watch the exact expiry moment and a captain who has since become busy, been suspended or released the order.
- **Files:** `server/domain/open-search.ts`, the smallest needed part of `server/main.ts` (the offer rule near `OFFER_TTL`), `tests/open-search.test.mjs`.
- **Checks:** ride and parcel; expired, fresh and mixed offers; exact boundary; already notified; scheduled; assigned. A second pass repeats nothing. SQLite and PostgreSQL 18. Lint and both typechecks.

### D-2: old app versions keep working (P0 C)

- **Status:** taken by GPT 6.3 Astra on 27 December. Please leave it.
- **Goal:** requests as the published app versions send them still get one saved result from today's server, including a resend after a lost reply, a server restart in between, and a different signed-in account.
- **Start from** the published clients' request shapes in git history: 1.1.19 and 1.1.20. Cover booking, accept, arrival, pickup, handover, cash record and cancel.
- **Files:** new `tests/installed-clients.test.mjs` and `tests/fixtures/installed-clients/`. Invented data only.
- **Checks:** each action leaves exactly one row or event; an unknown newer field does not break an old client; the new test passes three times in a row.

### D-3: one shift, zero unexplained agorot (P0 E, the part that needs no real cash)

- **Status:** taken by GPT 6.3 Astra on 27 December. Please leave it.
- **Goal:** a generated day of mixed ride, parcel and shop orders, with returns, disputes, corrections, missing pieces and changed prices, reconciles to zero in the shift report, the captain's screen figures and the admin cash figures.
- **Files:** new `tests/shift-reconcile-day.test.mjs`. If a figure is wrong, send the smallest failing case. Do not change money code; that needs two reviewers.
- **Checks:** at least 200 orders from a fixed seed, integer agorot throughout, the same totals from every source.

## Done

Nothing yet.
