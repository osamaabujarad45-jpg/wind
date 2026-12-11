This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Wind test resource rule - owner instruction, 1 December 2026

Prefer the existing cloud Docker runner. Verify cloud access through the Docker CLI or SSH and use a separate remote workspace for each checkout.
Docker Desktop via CLI is allowed for targeted local verification only. Use WSL only as Docker's backend, not for a parallel or standalone job. Do not run the older uncapped WSL fallback as-is.
Before a local run, verify the Docker context, check for overlapping jobs, and record baseline WSL RAM. Run one job at a time, enforce CPU and RAM limits on the job and every sidecar, use a timeout, and clean up only that job's transient resources. Check memory after exit and again when idle. Defer if these checks or limits cannot be enforced.
Do not globally prune, restart WSL or Docker, or change machine settings without the owner's approval. This rule applies to all agents and supersedes older local-runner instructions.

## Standing delivery approval — owner instruction, 26 November 2026

The owner authorizes automatic commits, normal pushes, pull requests, merges and deployments for completed work in the requested Fastship scope, after the review and verification gates below pass. Proceed without another permission question for these covered actions. This replaces older repository/handoff requirements to ask separately for each routine commit, push or deployment; newer task-specific instructions still take precedence.

1. **Independent review before delivery.** Use a read-only subagent to review every logical change scope, including instruction and documentation changes. Authentication, money, persistence and deployment changes require two independent reviewers. Give reviewers the exact candidate diff, requirements, relevant callers/tests and verification evidence. Review scopes one at a time and keep one writer per file.
2. **Resolve and recheck.** Fix every blocking or required finding yourself. Obtain a fresh subagent recheck of changed findings; a failed, partial, timed-out or unavailable review is not approval. Each required reviewer must explicitly return `APPROVED` or `LGTM` for the final relevant diff, with findings/evidence recorded. Use the bounded recovery/failover rules below when needed.
3. **Verify the candidate.** Run lint, both app/server typechecks and the affected automated/build/contract/persistence gates in the Docker cloud sandbox over SSH, one job at a time. Use the connected physical phone for required device acceptance. Reuse passing evidence only while its relevant source/configuration is unchanged; changed behavior needs the affected checks again. Documentation-only edits need review, lint/typecheck and pointer/whitespace checks, without an unrelated application rebuild or device sweep.
4. **Commit and push.** Review the staged diff, exclude unrelated owner changes, secrets, databases and generated/private evidence, then make a descriptive local commit and push the active feature branch normally. Preserve the single active feature branch unless the task calls for a different arrangement. Open/update the PR when integrating into the default branch; merge only after required CI, branch protection and independent reviews pass. Never bypass a required check or force-push/rewrite shared history under this authorization.
5. **Deploy application changes when ready.** Deliver the reviewed, integrated application candidate to the existing Wind deployment target through the current runbook in `docs/operations/deploy.md`. Confirm the actual target/revision, required provider/device gates, backup/checkpoint, packaged dry run, health checks and rollback path before rollout. Verify the live revision and critical smoke checks afterward; use the runbook's recovery path on failure. A push or green CI is not deployment evidence. A documentation/instruction-only task does not trigger an application redeploy.
6. **Stay within the approval.** Credentials/account access, new spending commitments or resources, a new production target, destructive data operations, a database-platform cutover and unrequested provider/feature activation still need the missing owner input or explicit authorization. Existing safety, compatibility, regional and feature gates remain binding. Continue independent work while a genuine input is missing; report the exact blocker instead of asking the owner to fix code, tests or tooling.
7. **Report the result.** Record reviewer verdicts and scope, commit SHA/branch, checks and device/build identity, PR link when applicable, actual deployed revision or the reason deployment was not applicable/blocked, and the next concrete task from current project knowledge.

## Allowed subagents — owner rule, 11 December 2026

This rule replaces every route list below, and older ones. Only these four subagent routes are allowed:

| Route | `delegate_task` target | Use it for |
| --- | --- | --- |
| Codex Hub | `codex_hub`, `serviceTier: "priority"`: `gpt-6.2-sol` by default, `gpt-6.2-astra` for design, or another model from the approved GPT pool below (`gpt-6.1-sol`, `gpt-6-astra`, `gpt-6.1-terra`, `gpt-6-sol`) |  Risky implementation (authentication, money, persistence, deployment), and a review of code another route wrote |
| Kimi K3.1 Pro, NVIDIA pool | `opencode`, `nvidia-kimi/kimi-k3.1-pro`, `variant: "high"` or `"max"` | The independent second review, and long read-and-test audits. Verify each finding in code. |
| SubQ Savant 1.4 pool | `opencode`, `subq-pool/subq-savant-1.4`, `variant: "max"` | Bounded slices, reviews and rechecks |
| Ember 1.1 (OpenRouter) | `opencode`, `openrouter/meta/muse-ember-1.1:free`, `variant: "max"` | Preferred for bounded reviews and rechecks while it performs better than the others (owner, 11 Dec: "use ember … if this is better"), plus documentation, fixtures and small mechanical edits |

- Never use the personal `codex` instance.
- Design, UI and copy work goes to Codex Hub `gpt-6.2-astra` (the 8 December rule), with Kimi K3.1 Pro (max) as its fallback and reviewer.
- Route each task by its type. A reviewer is never the route that wrote the change. Two required approvals come from two different routes. Give Ember a diff file and exact questions. On a money change, the two approvals come from two different routes, neither of which wrote the change: Ember first (unless Ember wrote it), then Kimi, SubQ or Codex Hub. Design and UI reviews follow the design rule instead (Codex Hub `gpt-6.2-astra`, with Kimi as fallback and reviewer).
- Set the expected time before dispatch, and a timer at double it: documentation 12 min, bounded review 20 min, implementation 50 min. A child that overruns, errors or stalls is cancelled (`task_cancel`). Its checkpoint goes to the next route suited to the same task type. Record the route, the reason, the elapsed time and the verdict.
- The review, verification and delivery gates above still apply in full.

## Subagent models and effort — owner rule, 6 December 2026

> **Superseded for route choice by the 11 December rule above.** The Claude (`claudeAgent`), Antigravity, GitHub Copilot, personal `codex` and other routes named in this section and in "Agent recovery and provider failover" are no longer allowed. Keep only the parts that fit the four allowed routes: effort levels, `serviceTier: "priority"` on Codex Hub, pre-packed briefs, deadlines and checking non-GPT findings in code.

Every agent MUST make subagent routing **availability-aware, task-matched, and transparent**. Call `orchestrator_capabilities` before the first dispatch in a thread (and after any provider error) so disabled, unauthenticated, or quota-exhausted routes are skipped immediately instead of burning turns.

- **Default for all non-design subagent work — GPT via `codex_hub` in Fast mode (`serviceTier: "priority"`).**
  - Every non-design subagent task (code reviews, PR reviews, implementation, debugging, auth/money/persistence/deployment audits, QA, docs/research) defaults to T3 Code's **`codex_hub`** (`providerInstanceId: "codex_hub"`, display name `"Codex Hub (auto seat failover)"`) with Speed/Fast mode enabled (`serviceTier: "priority"`, hub default with `default_reasoning_level: "medium"`).
  - **Approved powerful GPT pool (Astra / Sol / Terra only):** **GPT 6.2 Sol** (`gpt-6.2-sol`), **GPT 6.1 Sol** (`gpt-6.1-sol`), **GPT 6.2 Astra** (`gpt-6.2-astra`), **GPT 6 Astra** (`gpt-6-astra`), **GPT 6.1 Terra** (`gpt-6.1-terra`), and **GPT 6 Sol** (`gpt-6-sol`). Fastship excludes `gpt-6-luna`, `codex-auto-review`, and legacy `gpt-5.6-*` unless explicitly requested by the owner.
  - **Strict GPT instance isolation:** **NEVER** route Fastship agents to T3 Code's personal device-app instance (`codex`, display name `"Codex (Personal - Device App)"`, `~/.codex`), which is reserved strictly for the owner's personal ChatGPT account on this device (and never sign any of the 5 Hub Business seats into the personal app, which invalidates hub OAuth tokens), and never route GPT models to third-party/metered API wrappers (`cometapi`, `openrouter`, `freemodel`, `digitalocean`, etc.).
- **Design / UI / UX / layout / copy / styling.** Design and UI subagent work, implementation or review, goes to **`gpt-6.2-astra`** on `codex_hub` (`serviceTier: "priority"`, `high`/`xhigh`), never Sol (owner rule, 8 December 2026). Its fallback and independent reviewer is **Kimi K3.1 Pro on the NVIDIA pool** (`opencode`, `nvidia-kimi/kimi-k3.1-pro`, `variant: "high"` or `"max"` only). Record the route transparently.
- **Pre-packed multi-account parallel reviews & lead discipline (speed with max quality).**
  - Keep the owner's selected lead model (this rule governs **subagent** delegation; every non-design subagent defaults to `codex_hub` in Fast mode, while the lead performs direct orchestration, diff assembly, and Docker cloud sandbox runs).
  - **Pre-pack every review brief (2–5 turns instead of 20+):** Paste pinned `base..head` SHAs, exact changed files + unified diff (or scoped slices), requirements, affected callers/tests, and verification evidence directly into the brief so per-stream OpenAI seats do not burn turns rediscovering context.
  - **Shard across 2–3 parallel `codex_hub` subagents on distinct models/seats:** `codex_hub` is shared cleanly with Accounting across the 5 Business seats (`round-robin` + `session-affinity: true` + `session-affinity-subagents: false`, with `codex_hub_guard` v2 pacing global concurrency at `max_inflight=4` and 200 ms dispatch spacing on `:8318` → `:8317`), preserving prompt cache hits per reviewer while giving 2x–3x wall-clock speedup without cross-repo burst `503` storms. For multi-file reviews, launch **2–3 parallel read-only `codex_hub` reviewers on distinct powerful OpenAI models** (e.g., Reviewer 1 on `gpt-6.2-sol` + Reviewer 2 on `gpt-6.1-sol` or `gpt-6.2-astra`; optionally add Kimi K3.1 Pro `high`/`max` as a cross-family pass). Distinct Codex models keep `model-level-cooling` isolated on `503 server_is_overloaded`. The two required approvals for authentication, money, persistence and deployment follow the 11 Dec rule (two different routes, neither the writer). Cap parallel `codex_hub` workers at **3** (or **1–2** when Accounting agents are running concurrently or fewer healthy seats remain).
- **Match model and effort to the task.**
  - *Bounded scope / doc check / narrow non-design review / recheck:* Ember 1.1 first while it performs better than the others (11 Dec rule); otherwise `codex_hub` — `gpt-6.1-sol` (lowest measured `503` rate) or `gpt-6.2-sol`, `reasoningEffort: "medium"` or `"high"`, `serviceTier: "priority"`.
  - *Cross-file feature review / multi-file implementation:* `codex_hub` — `gpt-6.2-sol` (`medium` routine coding / `high` review) + `gpt-6.1-sol` or `gpt-6.2-astra` (`high`) for sharded reviews, `serviceTier: "priority"`.
  - *Risky reviews (authentication, money, persistence, deployment, migration):* two approvals from two different routes, neither the writer (11 Dec rule). When Codex Hub is one of them, use `gpt-6.2-astra` or `gpt-6.2-sol` (`xhigh`), or `gpt-6.1-sol` or `gpt-6-astra` (`high`/`xhigh`), with `serviceTier: "priority"`. Reserve `max`/`ultra` only for a narrow disputed root-cause question after `high`/`xhigh` proved insufficient.
  - *Small mechanical work:* `codex_hub` — `gpt-6.1-sol`, `gpt-6.1-terra`, or `gpt-6-sol`, `medium`, `serviceTier: "priority"`.
  - *Design / UI / copy / layout:* `codex_hub` **`gpt-6.2-astra`** (`high`/`xhigh`, `serviceTier: "priority"`), with NVIDIA Kimi K3.1 Pro (`high`/`max`) as fallback and reviewer.
- **Failover stays inside the four allowed routes.**
  - *Single-seat 429 or transient 503:* The local `codex_hub` proxy handles seat rotation automatically across the 5 Business seats (`session-affinity-rebind-on: "any"`); no lead action is needed if the turn succeeds.
  - *Partial-seat exhaustion (1–4 Business seats out of 5h/7d quota):* CLIProxyAPI cools exhausted seats until `resets_at` and automatically rebinds onto remaining healthy seats. Lower parallel `codex_hub` concurrency to 1–2 and stay on `codex_hub` while at least 1 healthy seat can serve.
  - *Timeout, stall, missed deadline, or model-wide 503 (`server_is_overloaded`) on a GPT model:* Do not sleep or retry indefinitely on the stuck model; **cancel** it cleanly (`task_cancel`), preserve partial findings/checkpoint, and move a fresh brief down the approved GPT pool inside `codex_hub` (`gpt-6.2-sol` → `gpt-6.1-sol` → `gpt-6.2-astra` → `gpt-6-astra` → `gpt-6.1-terra` → `gpt-6-sol`, `serviceTier: "priority"`) or to the next allowed route suited to the task type. **Design exception:** a design or UI task that fails on `gpt-6.2-astra` goes to Kimi K3.1 Pro (NVIDIA), never to Sol or another GPT model.
  - *`codex_hub` exhausted (`429 usage_limit_reached` / `auth_unavailable`):* skip it until `resets_at` and use the other allowed routes by task type: Ember 1.1 first for bounded non-design reviews and rechecks while it performs better than the others, then SubQ Savant 1.4; Kimi K3.1 Pro (NVIDIA) for long reviews and audits; SubQ for bounded slices; Ember for documentation and mechanical edits. A reviewer is never the route that wrote the change.
  - If every allowed route fails, report the exact failures and reset times while continuing independent work. No other provider is a fallback.
  - Verify every non-GPT finding in code before acting on it. Never fabricate or self-approve a missing required review.
- **The lead owns the clock and transparency.** Before dispatch, set the expected time and a one-shot timer at double it (documentation 12 min, bounded review 20 min, implementation 50 min; the 11 December rule). On an error, stall or missed deadline, cancel and move to the next suited allowed route; this replaces the history-based choice in the recovery section below. Record transparently for every subagent run: **task role, `providerInstanceId` + model + effort + speed tier, primary vs. fallback reason (timeout/503/429/unavailable), elapsed time, and verified verdict**.
- Do not stop until a change is merged, pushed and verified. An open PR you own is unfinished work. Every change gets an independent review from this rule before merge, and the lead checks each finding in code before acting on it.
- Start subagents through T3 Code (`delegate_task`, or `t3 thread start <project> - --provider codex_hub --model <model> --option reasoningEffort=<level> --option serviceTier=priority --wait --json` from another harness). Set model, effort and speed (`serviceTier: "priority"` for `codex_hub`) explicitly, and keep the selected lead. Exchange only the brief, relevant files and evidence. For two required approvals, use two separate read-only review tasks with fresh briefs. Check for active writers before taking over a worktree.
- Read [`docs/operations/model-routing.md`](docs/operations/model-routing.md) when deciding between plans, paid speed modes or provider fallbacks. Choose with completed and verified work per plan allowance and waiting time. Subscription purchases, extra credits and changes to metered providers require owner approval.

## Design — the design system is the source of truth (owner rule, 6 December 2026)

The Wind design system decides how the UI looks and is laid out. That covers every screen, flow, component, token, state, on-screen string, status, notification text and map overlay. Behaviour comes from the SRS (`docs/requirements/`).

The system is the latest one from the Claude design-system session, merged on 6 December 2026. Its parts:
- [`docs/design/SYSTEM.md`](docs/design/SYSTEM.md): the canonical entry. Start from it, or from [`DESIGN.md`](DESIGN.md).
- [`docs/design/system-2026-12/`](docs/design/system-2026-12/): screens, components, map and flows.
- [`.agents/skills/wind-design/SKILL.md`](.agents/skills/wind-design/SKILL.md): words, layout, Arabic and verification.
- `src/theme.ts`, and `design/tokens.json` generated from it.
- The kit in `src/wind-kit.tsx`.
- The canvas "Wind Design System 4 (canonical)" (claude.ai artifact `AGVVwx6eJTXJJRV7hwrL8R`). It is private to the owner; an agent without access works from the repo files above.

Rules:
- **Before changing the UI:** read and follow the SKILL. Read and follow it when reviewing a UI change too.
- **Code that differs from the system is a bug,** unless the same PR changes the system. A change to the system updates the doc, the token or the kit together with every screen it affects, and goes through review.
- **Other design input is a proposal only:** older boards, other agents' audits, skill checklists such as `ui-ux-pro-max`, and competitor studies. Apply it only through a change to the system.
- **Kit components:** use the kit component where one exists. Never draw a local copy.
- **Reviews** check against the system and name the section a change breaks.
- **Conflicts inside the system:** follow the order in `docs/design/SYSTEM.md`.
- **Checks that must pass:**
  - `node scripts/design-check.mjs` (also `tests/design-budget.test.mjs`). The budget for explanatory text only goes down.
  - `node tests/design-tokens.test.mjs`. After changing `src/theme.ts`, regenerate `design/tokens.json` with `node scripts/export-design-tokens.mjs`.

## Competitor patterns: take the good, leave the bad (owner rule, 11 December 2026)

Wind is one app for three lines: ride, send and shop. From Uber, HAAT, Shiply or any other competitor study, take only what makes this one app better for its users. Leave out anything that adds complexity or a complex UI, or lowers quality. The repo must preserve this rule.

- **Adopt a pattern only when it:**
  - solves a real problem for Wind's users (cash-first, addressless towns, checkpoints, Arabic first);
  - fits an existing screen, flow or kit component, or replaces an existing one;
  - keeps the design text budget, the design system and the quality gates. A UI change still goes through the design system ("Design" above).
- **Leave out:**
  - parity for its own sake;
  - extra modes, settings toggles, duplicate entry points or new navigation levels for small gains;
  - upsells, nudges that pressure the user, and dark patterns;
  - flows that work differently in each line when one shared flow can serve all three;
  - anything that would make a screen busier, slower or less reliable.
- **When in doubt, leave it out,** or make it smaller until it passes.
- **Record it:** every gap verdict, spec and ticket built from competitor evidence says why it passes this rule. Reviewers check it as they check the design system.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Test device and heavy work (owner rule, 29 Oct 2026)

- **Never use an emulator.** All acceptance and UI testing uses the connected physical Android phone (`SM-A5360`, adb serial `R5CTB0FJP9Z`). If it is not attached, stop and ask instead of starting one.
- **Tests run in the Docker cloud sandbox** (see "Default test sandbox" below; owner decision, 19 Nov 2026). The local WSL runner below is the emergency fallback, used only with the owner's sign-off. From Git Bash in any checkout:
  `MSYS_NO_PATHCONV=1 wsl.exe -e sh /mnt/c/<path-to-checkout>/scripts/test-device.sh [--serial] [typecheck lint unit persistence export parity]`
  It sends one archive, never a mount: a clean checkout from git objects (`git archive <commit>`, the gate evidence), uncommitted work as tracked and unignored regular files without credential-looking names (`.env*` except `.env.example`, `.npmrc`, keys, `credentials*`, `secrets*`; a tracked one stops a clean run) into `sandbox-node24:<hash of the Dockerfile and base image>` (built from `infra/test-device/Dockerfile` alone, on the owner's `sandbox-node:local`: Node 24.12 with a pinned SHA-256, PostgreSQL 16 and 18 clients), reuses `node_modules` per lockfile and image id from the `wind-test-cache` volume (a package file changed in place fails the run and drops the entry), runs typecheck+lint+export and then unit+persistence+parity side by side, the full persistence suite on a PostgreSQL 18 sidecar (`wind-test-pg18`, 55475; unit gets `wind-test-pg18u`, 55476; both removed after the run; 55474 stays free for ad-hoc checks), and `parity` on the owner's PostgreSQL 16 device (`sandbox-pg-host`, 55473). Runs are serialized by a lock; unknown suite names are refused. Logs: `.expo/test-device/<UTC>-<pid>/` (`env.txt` with the revision, `summary.txt`); the exit code is non-zero unless every requested suite ran and passed. Gate evidence comes from a clean worktree (`git worktree add --detach`), where `env.txt` shows `+0 uncommitted`. Local Windows runs are for quick single-file checks only and are never gate evidence.
- Keep the phone's test backend on `adb reverse` (the QA sandbox binds `127.0.0.1`), and do not clear the phone's Chrome profile.

## Default test sandbox — Docker cloud sandbox (owner decision, 2026-11-19)

**All tests for this repo run in the Docker cloud sandbox `sbx_001m7sknp49sr4g8bytx182r0z2`, not the local WSL2 sandbox.** `C:\Users\osama\.docker-sandbox\test-cloud.ps1` is the entry point (wraps `sbx_sync.sh`, which runs over SSH using the passphrase-free key `C:\Users\osama\.ssh\sbx_cloud` + cert `C:\Users\osama\.docker-sandbox\sbx-cert.pub`):

```powershell
C:\Users\osama\.docker-sandbox\test-cloud.ps1              # sync + npm test (CI-equivalent)
C:\Users\osama\.docker-sandbox\test-cloud.ps1 -VerifyOnly  # re-run npm test, no sync
```

The runner rsyncs the source tree (`.expo`/`.claude`/`.artifacts`/`.git`/`node_modules`/`research_notes` excluded), provisions Node 24.12.0 (matches CI) + pinned Bicep 0.48.1, syncs the prebuilt `node_modules`, repairs the 4 Windows junction links (`decode-uri-component`, `deepmerge`, `node-forge` ×2) with real copies of `vendor/`, starts PostGIS 16 on :55473, and runs `npm test` with `WIND_TEST_DATABASE_URL=postgresql://fastship_test@127.0.0.1:55473/fastship_test`. Verified live 2026-11-19: **Integration gate: 106 suites passed**.

- The WSL fallback runner's own image (`infra/test-device`, Node 24.12 with npm 11.6) does install the lockfile with `npm ci` ("added 874 packages", 19 Nov); the failure below concerns the cloud sandbox's npm.
- **Never run `npm ci`/`npm install` in the sandbox.** The repo's `"overrides": { "decode-uri-component": "$decode-uri-component", ... }` makes npm's `OverrideSet` call `semver.intersects()` on `file:./vendor/decode-uri-component` → `TypeError: Invalid comparator` (fails on npm 9/10/11 alike). The runner's node_modules sync exists for exactly this reason.
- The cloud sandbox cannot mount the host workspace; the source is always synced in. Local working-tree changes are what get tested (uncommitted files included).
- Tests that need live Azure tooling are covered by the pinned standalone Bicep 0.48.1 via `BICEP_COMMAND=/home/agent/bicep/bicep`; no Azure login is used.
- The SSH cert expires ~every 24h (`CertDeadline` in `connect-cloud.ps1`). When expired, regenerate the connect script on the sandbox page and re-paste its cert into `C:\Users\osama\.docker-sandbox\sbx-cert.pub` (the page issues it over `sbx_cloud`; fingerprint `SHA256:XLUSjvELzLphDllOr345++YdfmHspR7GeCuAqIBxatQ`).
- Local WSL2 runner (`C:\Users\osama\.docker-sandbox\test.ps1`) remains as an emergency fallback only; cloud is the default per owner decision 2026-11-19. WSL2 was broken earlier that day by a full C: drive and was repaired (Temp/.cache cleaned, ~34 GB freed).
- A branch or worktree: `sbx_sync.sh` hardcodes the main checkout and the remote workspace `wind`. Run a copy with `REPO_WIN=<worktree path under /mnt/c>`, its own `WS` (for example `wind-<branch>`) and Linux `node_modules` built for that lockfile, so another session's workspace is never overwritten. The sandbox also runs typecheck, lint, the web export, `test:persistence` on a PostgreSQL 18 sidecar and the PG16 parity suites; `postgresql-client-16`/`-18` are installed there (19 Nov).
- If the cloud sandbox itself expires/disappears, do not silently fall back: the owner re-creates/regenerates it, then the cert is re-pasted as above.

## Agent recovery and provider failover (owner rule, 10 Nov 2026)

> Failover moves only between the four routes in "Allowed subagents — owner rule, 11 December 2026".

- Monitor delegated work through the harness's Monitor tool where supported, or completion/failure/timeout notifications. Honor its `next` instruction; use supported waits and retry scheduling, not sleep/status-poll loops. Set the time limit and deadline timer described in "Subagent models and effort" before dispatch; a one-shot deadline timer is not a poll loop.
- On a stall, an error, a rate limit or a missed deadline, preserve the task ID, exact error and useful checkpoint, then cancel and move the brief to the next model on the list at once. Skip a model or pool whose quota is exhausted until its reported reset window (`resets_at` / `Retry-After`) — never let a worker sleep silently inside a long `Retry-After` loop; fail fast and advance down the ladder. A wait returning early does not by itself prove the child is stuck.
- The owner authorizes automatic provider/model failover for this repo. Follow the list in "Subagent models and effort" above; skip a model whose pool is exhausted or in cooldown. Discover exact IDs. Use the effort that section names for the task. Record and report the old/new model, provider, effort and reason. Task-specific owner restrictions still win.
- Cancel a still-running task before replacing it; preserve its files and pass a concise checkpoint plus remaining acceptance checks to the replacement. Reviews and rechecks use a new delegated task. Keep one writer per file.
- Apply the same move-on policy to replacements. Track attempted provider/model pairs to avoid cycling through exhausted pools. Continue until the work passes its original checks or all viable alternatives are exhausted; then report exact failures and the owner action needed while continuing independent work.
- Failover never relaxes review/test gates, changes task scope, or grants permission for paid infrastructure, production migrations, service activation or data deletion.
