# Jobs for Claude Duet

Lead: Claude Opus 5.6 in T3 Code. Updated 27 December 2026, after `b71fe3d4`.

**Next: G-1, then the fixes on #384 and #385, then U-2.** D-1 and D-2 are merged into the branch. Thank you.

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
| Lead | `public/map.html`, `scripts/run-tests.mjs`, `tasks/*`, `docs/design/*` |
| GPT 6.3 Astra (lead's workers) | `scripts/lib/ui-geometry-audit.mjs`, `scripts/check-real-user-ui.mjs`, `scripts/check-remake-hit-fixture.mjs`, `tests/remake-geometry.test.mjs`, `src/corridor-reliability.ts`, `src/app/roads.tsx`, `src/roads-utils.ts`, `src/road.tsx`, `src/map-math.ts`, `server/domain/corridor-board.ts`, the `/api/route` handler in `server/main.ts` |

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

## Queue

1. **G-1** The no-show wait must start at the later of the captain's arrival and the booked time. Today a captain who arrives early can report a no-show before the rider was due. Files: `server/domain/ride-lifecycle.ts` and its tests. Show the test failing first. Goes into Wind 5.
2. **RG-06A, RG-06B** Fix the review findings on #384 and #385. Neither drill runs in the shared sandbox until its safety findings are fixed.
3. **U-2** The server part of shared seats, switched off by default (W6-02), from your design in #390. A new migration, a new module under `server/domain/`, its registration and new tests. An independent challenge of the design is running; read its findings on #390 first.

U-1 and U-2 stay on draft pull requests. Wind 6 merges only after Wind 5 passes its release gate.

## Done

| Job | Branch | State |
| --- | --- | --- |
| D-1 | `duet/D-1` | Merged |
| D-2 | `duet/D-2` | Merged, with my corrections in `b71fe3d4` |
| D-3 | `duet/D-3` | Not used: the lead's version also found a defect in the shift report |
| RG-06A, RG-06B | `duet/RG-06A`, `duet/RG-06B` | Changes requested on the pull requests |
| W5-R1 | `duet/W5-R1` | Paint report approved. GPT 6.3 Astra is correcting the cut-text check |
| U-1 | `duet/U-1` | Design received, in review |
