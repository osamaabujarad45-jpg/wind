This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Wind test resource rule — owner instruction, 18 December 2026

Run all tests, builds and Docker workloads on an existing remote Docker sandbox over SSH. Keep only editing, SSH/CLI control, file transfers and physical phone access on this PC. Do not start Docker Desktop, WSL or a local build as a fallback. If the worker is unavailable, check the other configured cloud sandboxes and report any remaining blocker. A local run requires a new explicit owner request.

Verify the remote engine and available resources before starting. Use a separate remote workspace for each checkout. Run one job at a time, set a timeout, and cap workers, CPU and memory for the job and its sidecars. Clean up only that job's transient resources. Do not globally prune, restart Docker or WSL, change machine settings or provision resources without the owner's approval. This rule supersedes older local-runner instructions.

## Anti-churn & workspace hygiene — owner-approved, 29 December 2026

Follow these operating limits to keep work fast, clean and reviewable:

1. **One narrow scope per commit and PR.** Never mix unrelated persistence, UI, release-script, and coordination edits into one large uncommitted working tree. Commit and push `tasks/DUET-JOBS.md` promptly so parallel sessions are never blocked.
2. **Keep threads short and single-milestone.** Retire or settle a thread after one milestone (~15–20 runs) and start a fresh thread from the single canonical status doc rather than letting one thread accumulate dozens of compactions.
3. **Use `test.ps1` for remote sandbox gates.** Always run cloud checks via `pwsh -File test.ps1` (pinned Node `v24.12.0`, automatic temp-dir cleanup). Never create ad-hoc `/home/agent/workspace/wind-*` or `/tmp/wind-*` copies that leak disk space, and keep each sandbox's lockfile-matching prepared dependency tree intact.
4. **Keep `.scratch/` empty of disposable archives.** Delete temporary `.tar`, `.tar.gz`, and superseded `.apk` files immediately after a run; store durable private evidence (screenshots, authoritative QA APKs, logs) outside OneDrive under `C:\w\wind-private-evidence\`.
5. **Single live status pointer.** Record live `codex/wind5-quality-1226` status only in `docs/operations/WIND5-NEXT-LEAD-HANDOFF-2026-12-28.md` and executed gate records in `tasks/evidence.md`. Do not duplicate live candidate SHAs in `tasks/plan.md` or `docs/operations/WIND5-DOT-MEMORY.md`.
6. **Stop repeating failing infrastructure loops.** After two identical disk/OOM/sandbox build failures, stop retrying the same command and either clean verified Wind bloat (with owner approval) or use EAS Build (`eas build`) for signed Android APKs.
7. **Prune finished worktrees and merged branches.** Remove a worktree once its branch merges (and keep GitHub auto-delete-branch-on-merge enabled) so stale checkouts do not accumulate on disk or inside OneDrive.

## Standing delivery approval — owner instruction, 26 November 2026

The owner authorizes automatic commits, normal pushes, pull requests, merges and deployments for completed work in the requested Fastship scope, after the review and verification gates below pass. Proceed without another permission question for these covered actions. This replaces older repository/handoff requirements to ask separately for each routine commit, push or deployment; newer task-specific instructions still take precedence.

1. **Independent review before delivery.** Use a read-only subagent to review every logical change scope, including instruction and documentation changes. Authentication, money, persistence and deployment changes require two independent reviewers. Give reviewers the exact candidate diff, requirements, relevant callers/tests and verification evidence. Review scopes one at a time and keep one writer per file.
2. **Resolve and recheck.** Fix every blocking or required finding yourself. Obtain a fresh subagent recheck of changed findings; a failed, partial, timed-out or unavailable review is not approval. Each required reviewer must explicitly return `APPROVED` or `LGTM` for the final relevant diff, with findings/evidence recorded. Use the bounded recovery/failover rules below when needed.
3. **Verify the candidate.** Run lint, both app/server typechecks and the affected automated/build/contract/persistence gates in the Docker cloud sandbox over SSH, one job at a time. Use the connected physical phone for required device acceptance. Reuse passing evidence only while its relevant source/configuration is unchanged; changed behavior needs the affected checks again. Documentation-only edits need review, lint/typecheck and pointer/whitespace checks, without an unrelated application rebuild or device sweep.
4. **Commit and push.** Review the staged diff, exclude unrelated owner changes, secrets, databases and generated/private evidence, then make a descriptive local commit and push the active feature branch normally. Preserve the single active feature branch unless the task calls for a different arrangement. Open/update the PR when integrating into the default branch; merge only after required CI, branch protection and independent reviews pass. Never bypass a required check or force-push/rewrite shared history under this authorization.
5. **Deploy application changes when ready.** Deliver the reviewed, integrated application candidate to the existing Wind deployment target through the current runbook in `docs/operations/deploy.md`. Confirm the actual target/revision, required provider/device gates, backup/checkpoint, packaged dry run, health checks and rollback path before rollout. Verify the live revision and critical smoke checks afterward; use the runbook's recovery path on failure. A push or green CI is not deployment evidence. A documentation/instruction-only task does not trigger an application redeploy.
6. **Stay within the approval.** Credentials/account access, new spending commitments or resources, a new production target, destructive data operations, a database-platform cutover and unrequested provider/feature activation still need the missing owner input or explicit authorization. Existing safety, compatibility, regional and feature gates remain binding. Continue independent work while a genuine input is missing; report the exact blocker instead of asking the owner to fix code, tests or tooling.
7. **Report the result.** Record reviewer verdicts and scope, commit SHA/branch, checks and device/build identity, PR link when applicable, actual deployed revision or the reason deployment was not applicable/blocked, and the next concrete task from current project knowledge.

## Subagent routing and speed — owner instruction, 2 January 2027

This standing override supersedes conflicting routing, model, effort, and speed instructions in older sections.

- **UI and design work (specs, implementation, UI/design review)**: Use **only** `gpt-6.3-astra` (`codex_hub`, `serviceTier: "default"`, task-matched `low`/`medium`/`high`) and `gemini-helium` (Antigravity Pro seats `antigravity`, `antigravity_2`, `antigravity_3`, `antigravity_4`, task-matched `low`/`medium`/`high`). Do not route UI or design work to other models.
- **Codex Hub** (`codex_hub`): Use `gpt-6.2-sol` or `gpt-6.3-astra` at standard speed (`serviceTier: "default"`). Never pass `serviceTier: "priority"`. Match `reasoningEffort` to the task with `low`, `medium`, or `high`. Use `xhigh` only when explicitly requested. Keep briefs to four concise parts: Goal, Context, Constraints, and Definition of Done.
- **Low-risk bounded tasks and read-only audits or rechecks** *(standing rule, adjustable as needed)*: Use **Mistral 5 Nano (Preview)** (`acpRegistry_mistral_vibe`, `mistral-5-0-nano`, `thinking: "max"`), with **Grok Auto** (`cursor` / Grok Build, `model: "default"`) as fallback when Mistral is unavailable. Route only bounded, low-risk tasks and focused read-only rechecks suited to these models so code quality stays protected; keep complex server, auth, money, persistence, and architecture work on `codex_hub` (`gpt-6.2-sol`/`gpt-6.3-astra`) and Antigravity Pro (`gemini-4-neon`/`gemini-helium`). Do **not** use SubQ for low-risk tasks, and **never** use Kimi at all.
- **Manual owner overrides**: Never cancel, override, or alter a subagent when the owner manually changes its model or effort.
- **Antigravity Pro**: Use `gemini-helium` or `gemini-4-neon` at task-matched `low`, `medium`, or `high` effort. Use only `antigravity`, `antigravity_2`, `antigravity_3`, and `antigravity_4`. Never use the Free seats `antigravity_5` and `antigravity_6`.
- Keep strict non-writer independence, two independent approvals from different routes for authentication, money, persistence, and deployment, and the remote SSH Docker sandbox rules.

## Active 4-role workflow — owner instruction, 29 December 2026

This is the active team roster and operating workflow. It supersedes the 23 December and 13 December route tables below while preserving their working discipline (availability-aware `orchestrator_capabilities`, task-matched effort, pre-packed briefs, deadlines, and checking every finding in code).

| Role | `delegate_task` target | Owns |
| --- | --- | --- |
| **Overall Lead** | **Gemini 4 Neon** (Antigravity Pro, e.g. `antigravity_2`/`antigravity_4`, `gemini-4-neon`, `thought_level: "xhigh"`) | Orchestration, pre-packed briefs, single-writer control, serial SSH Docker sandbox jobs (`pwsh -File test.ps1`), exact-tree provenance (temp `GIT_INDEX_FILE` + `git add -A` + `git write-tree`), verifying every finding in code, commits/pushes/PRs, and owner deliverables. |
| **Primary Design Leader** | **Claude Opus 5.6** (`claudeAgent`, `claude-opus-5-6`, `effort: "medium"` for specs/full reviews, `"low"` for narrow rechecks; backup instance `D`) | Wind 6 Monochrome design system, pre-code 1-page visual/copy/capture specs, post-code PNG + diff design sign-off, and owner critique triage. |
| **Implementation Engineer** | **GPT 6.3 Astra** (`codex_hub`, `gpt-6.3-astra`, `serviceTier: "priority"`, task-matched `reasoningEffort`: `"low"` \| `"medium"` \| `"high"` \| `"xhigh"`) | Executing code/UI/server/test slices guided by a frozen Lead + Opus spec (single writer per file). **NEVER** personal `codex` (`~/.codex`) and **NEVER** `opencode` `azure-astra`. |
| **Independent Reviewers** | Cross-family non-writer routes: **Antigravity Pro seats only** (`antigravity_3`/`antigravity_4` — **NEVER** `antigravity_5` or `antigravity_6` Free), **Kimi K3.1 Pro** (`opencode`, `nvidia-kimi/kimi-k3.1-pro`, `variant: "high"` or `"max"`), **Ember 1.1** (`opencode`, `openrouter/meta/muse-ember-1.1:free`, `variant: "max"`) | Independent read-only code, logic, auth/money/persistence, and evidence verification. |

- **Strict non-writer independence:** No route may review its own diff. Opus design sign-off is not an independent code approval; pair it with a separate non-writer code reviewer. If the Overall Lead (Gemini Neon) edits a file directly, no Gemini/Antigravity model may review that change (use GPT 6.3 Astra, plus Opus 5.6 or Ember 1.1 where two reviews or design sign-off apply). Authentication, money, persistence, and deployment changes still require two independent non-writer approvals from two different routes.
- **Immutable review packets, never steering:** Supply base SHA, candidate tree SHA, exact changed paths, UTF-8 patch + SHA-256, spec/requirements, affected callers, gate logs, known evidence limits, and numbered risk questions. Reviewers work strictly read-only, never see each other's verdicts beforehand, cite `file:line` or PNG evidence and the riskiest path tested, and return an explicit `APPROVED` or `CHANGES_REQUIRED`.
- **Pre-Code & Post-Code Handshakes:** Before Astra codes a UI/feature slice, Opus signs a 1-page spec (files, state hierarchy, tokens/kit, exact AR/EN copy + all viewers, pinned tests, exact capture matrix), Astra replies once with any code/test conflicts, and Opus freezes the spec. Post-code review is capped at **1 full review + 1 delta recheck**; if a 3rd round would be needed, stop and fix the spec.
- **No restricted child modes:** Children run with full access; never use SubQ, personal `codex`, `opencode` `azure-astra`, or Free Antigravity seats (`antigravity_5`/`antigravity_6`).

## Subagent routes — owner instruction, 23 December 2026

> **Superseded for lead and routes by the 29 December 4-role workflow above.**

This is the current roster. It replaces the routes, models and failover order in the two sections below; their working discipline (task-matched effort, packed briefs, deadlines, checking each finding in code) still applies. The lead is Claude Opus 5.6.

| Work | `delegate_task` target | Notes |
| --- | --- | --- |
| GPT 6.3 Astra: server, money, persistence, cross-file code and its review | `opencode`, `azure-astra/gpt-6.3-astra`, `agent: "build"`, `variant` `low` to `xhigh` by task | The Azure pool carries **one agent at a time**: more ended with "all pool backends failed" (23 Dec). The `critic` agent has no tools and cannot read files. |
| Gemini 4 Neon or Helium: second review, design and copy, wide reading | the Antigravity instance with quota left, `thought_level` by task | Neon for code review, Helium for bounded work. |
| Ember 1.1: read-only audits and narrow rechecks | `opencode`, `openrouter/meta/muse-ember-1.1:free`, `variant: "max"` | Free. Give it a diff file and exact questions. |

- Not allowed: SubQ, and restricted access modes (children run with full access).
- Two approvals on authentication, money, persistence or deployment come from two different routes, neither of them the writer.
- Use the pool efficiently: a brief names the commit, a patch file and numbered questions, so the agent does not search the repo again.

## Allowed subagents — owner rule, 13 December 2026 (updating 11 December 2026)

> **Superseded for routes and models by the 23 December roster above.**

This rule replaces every route list below, and older ones. Only these four subagent routes are allowed:

| Route | `delegate_task` target | Use it for |
| --- | --- | --- |
| Codex Hub (`gpt-6.3-astra` only) | `codex_hub`, `model: "gpt-6.3-astra"`, `serviceTier: "priority"` (Speed/Fast mode active), `reasoningEffort`: `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` | **The sole Codex subagent model.** Use across **design, reviews, and implementation** (including risky authentication, money, persistence, and deployment work), selecting effort to match the task (`low` narrow checks/rechecks, `medium` default feature coding/standard reviews/UI, `high` cross-file reviews/design system/deploy, `xhigh` big or risky architecture/security/money/persistence tasks). Never use older Codex models (`gpt-6.2-sol`, `gpt-6.1-sol`, `gpt-6.2-astra`, `gpt-6-astra`, `gpt-6.1-terra`, `gpt-6-sol`, `gpt-6-luna`, `codex-auto-review`, `gpt-5.6-*`). |
| Kimi K3.1 Pro, NVIDIA pool | `opencode`, `nvidia-kimi/kimi-k3.1-pro`, `variant: "high"` or `"max"` | The independent second review (including design/UI fallback and cross-family review), and long read-and-test audits. Verify each finding in code. |
| SubQ Savant 1.4 pool | `opencode`, `subq-pool/subq-savant-1.4`, `variant: "max"` | Bounded slices, reviews and rechecks |
| Ember 1.1 (OpenRouter) | `opencode`, `openrouter/meta/muse-ember-1.1:free`, `variant: "max"` | Preferred for bounded reviews and rechecks while it performs better than the others (owner, 11 Dec: "use ember … if this is better"), plus documentation, fixtures and small mechanical edits |

- Never use the personal `codex` instance (`~/.codex`). All Codex subagent runs go through `codex_hub` with `model: "gpt-6.3-astra"` and `serviceTier: "priority"`.
- Design, UI and copy work goes to Codex Hub `gpt-6.3-astra` (`serviceTier: "priority"`, `medium`/`high`/`xhigh` matched to scope), with Kimi K3.1 Pro (`high`/`max`) as its fallback and independent reviewer.
- Route each task by its type. A reviewer is never the route that wrote the change. Two required approvals come from two different routes. Give Ember a diff file and exact questions. Remind `gpt-6.3-astra` in implementation briefs to search for and reuse existing helpers and kit components before writing new ones. On a money change, the two approvals come from two different routes, neither of which wrote the change: Ember first (unless Ember wrote it), then Kimi, SubQ or Codex Hub (`gpt-6.3-astra`). Design and UI reviews follow the design rule (`gpt-6.3-astra` on `codex_hub` + Kimi K3.1 Pro as fallback and independent reviewer).
- Set the expected time before dispatch, and a timer at double it: documentation 12 min, bounded review 20 min, implementation 50 min. A child that overruns, errors or stalls is cancelled (`task_cancel`). Its checkpoint goes to the next route suited to the same task type. Record the route, the reason, the elapsed time and the verdict.
- The review, verification and delivery gates above still apply in full.

## Subagent models and effort — owner rule, 6 December 2026 (updated 13 December 2026)

> **Superseded for route and Codex model choice by the 13 December rule above.** The Claude (`claudeAgent`), Antigravity, GitHub Copilot, personal `codex`, and older Codex Hub models (`gpt-6.2-*`, `gpt-6.1-*`, `gpt-6-*`, `gpt-5.6-*`) are no longer allowed for subagents. For Codex subagents, use **`gpt-6.3-astra` alone** on `codex_hub` with `serviceTier: "priority"` and task-matched effort (`low` / `medium` / `high` / `xhigh`). Keep the operational discipline below that fits the four allowed routes: effort selection, `serviceTier: "priority"` on Codex Hub, pre-packed briefs, deadlines and checking non-GPT findings in code.

Every agent MUST make subagent routing **availability-aware, task-matched, and transparent**. Call `orchestrator_capabilities` before the first dispatch in a thread (and after any provider error) so disabled, unauthenticated, or quota-exhausted routes are skipped immediately instead of burning turns.

- **Sole Codex subagent model — `gpt-6.3-astra` via `codex_hub` in Fast/Speed mode (`serviceTier: "priority"`).**
  - Every Codex subagent task (**design, UI/copy, code reviews, PR reviews, implementation, debugging, auth/money/persistence/deployment audits, QA, docs/research**) uses **`codex_hub`** (`providerInstanceId: "codex_hub"`, display name `"Codex Hub (auto seat failover)"`) with **`model: "gpt-6.3-astra"`** alone and Speed/Fast mode active (`serviceTier: "priority"`).
  - **Strict GPT instance isolation:** **NEVER** route Fastship agents to T3 Code's personal device-app instance (`codex`, display name `"Codex (Personal - Device App)"`, `~/.codex`), which is reserved strictly for the owner's personal ChatGPT account on this device (and never sign any of the 5 Hub Business seats into the personal app, which invalidates hub OAuth tokens), and never route GPT models to third-party/metered API wrappers (`cometapi`, `openrouter`, `freemodel`, `digitalocean`, etc.).
- **Design / UI / UX / layout / copy / styling.** Design and UI subagent work, implementation or review, goes to **`gpt-6.3-astra`** on `codex_hub` (`serviceTier: "priority"`, `medium`/`high`/`xhigh` matched to scope). Its fallback and independent reviewer is **Kimi K3.1 Pro on the NVIDIA pool** (`opencode`, `nvidia-kimi/kimi-k3.1-pro`, `variant: "high"` or `"max"` only). Record the route transparently.
- **Pre-packed multi-account parallel reviews & lead discipline (speed with max quality).**
  - Keep the owner's selected lead model (this rule governs **subagent** delegation; Codex subagents use `codex_hub` `gpt-6.3-astra` in Fast mode, while the lead performs direct orchestration, diff assembly, and Docker cloud sandbox runs).
  - **Pre-pack every review brief (2–5 turns instead of 20+):** Paste pinned `base..head` SHAs, exact changed files + unified diff (or scoped slices), requirements, affected callers/tests, and verification evidence directly into the brief so per-stream Business seats do not burn turns rediscovering context. For implementation briefs, explicitly remind `gpt-6.3-astra` to reuse existing helpers and kit components (`src/wind-kit.tsx`, shared domain modules) before introducing new helpers.
  - **Concurrency pacing across Business seats:** `codex_hub` is shared cleanly with Accounting across the 5 Business seats (`round-robin` + `session-affinity: true` + `session-affinity-subagents: false`, with `codex_hub_guard` v2 pacing global concurrency at `max_inflight=4` and 200 ms dispatch spacing on `:8318` → `:8317`). The two required approvals for authentication, money, persistence and deployment follow the 11/13 Dec rule (two different routes, neither the writer — e.g., `codex_hub` `gpt-6.3-astra` + `Ember 1.1` or `Kimi K3.1 Pro` or `SubQ Savant 1.4`). Cap parallel `codex_hub` workers at **3** (or **1–2** when Accounting agents are running concurrently or fewer healthy seats remain).
- **Match `gpt-6.3-astra` effort (`reasoningEffort`) to the task (`serviceTier: "priority"` always active):**
  - *`low` — Narrow bounded checks & mechanical edits:* documentation/pointer checks, tiny focused rechecks of 1–3 fixes, small mechanical edits (or route to Ember 1.1 first for bounded non-design reviews/rechecks and docs while Ember performs better).
  - *`medium` — Default sweet spot:* routine feature implementation, standard single-scope code reviews, everyday UI/design adjustments, and targeted bug fixes (optimal quality-to-latency balance for `gpt-6.3-astra`).
  - *`high` — Complex cross-file work:* cross-file feature reviews, multi-file implementation, design system changes, and standard security/persistence/deployment reviews.
  - *`xhigh` — Big or risky tasks:* large multi-milestone architecture/refactors, high-risk authentication/money/persistence/migration/deployment audits, and deep root-cause investigations. Reserve `max`/`ultra` only for a narrow disputed root-cause question after `xhigh` proved insufficient.
- **Failover stays inside the four allowed routes.**
  - *Single-seat 429 or transient 503:* The local `codex_hub` proxy handles seat rotation automatically across the 5 Business seats (`session-affinity-rebind-on: "any"`); no lead action is needed if the turn succeeds.
  - *Partial-seat exhaustion (1–4 Business seats out of 5h/7d quota):* CLIProxyAPI cools exhausted seats until `resets_at` and automatically rebinds onto remaining healthy seats. Lower parallel `codex_hub` concurrency to 1–2 and stay on `codex_hub` (`gpt-6.3-astra`) while at least 1 healthy seat can serve.
  - *Timeout, stall, missed deadline, or `gpt-6.3-astra` unavailable/503/429 on `codex_hub`:* Do not sleep or retry indefinitely on the stuck run, and do not switch to older Codex models or personal `codex`. **Cancel** cleanly (`task_cancel`), preserve partial findings/checkpoint, and fail over to the next allowed cross-family route suited to the task type: **Design/UI** → Kimi K3.1 Pro (NVIDIA, `high`/`max`); **bounded non-design review/recheck/docs** → Ember 1.1 (`max`), then SubQ Savant 1.4 (`max`); **long read-and-test audit** → Kimi K3.1 Pro (NVIDIA, `high`/`max`); **bounded implementation slice** → SubQ Savant 1.4 (`max`). A reviewer is never the route that wrote the change.
  - If every allowed route fails, report the exact failures and reset times while continuing independent work. No other provider is a fallback.
  - Verify every non-GPT finding in code before acting on it. Never fabricate or self-approve a missing required review.
- **The lead owns the clock and transparency.** Before dispatch, set the expected time and a one-shot timer at double it (documentation 12 min, bounded review 20 min, implementation 50 min; the 11 December rule). On an error, stall or missed deadline, cancel and move to the next suited allowed route; this replaces the history-based choice in the recovery section below. Record transparently for every subagent run: **task role, `providerInstanceId` + model + effort + speed tier, primary vs. fallback reason (timeout/503/429/unavailable), elapsed time, and verified verdict**.
- Do not stop until a change is merged, pushed and verified. An open PR you own is unfinished work. Every change gets an independent review from this rule before merge, and the lead checks each finding in code before acting on it.
- Start subagents through T3 Code (`delegate_task`, or `t3 thread start <project> - --provider codex_hub --model gpt-6.3-astra --option reasoningEffort=<low|medium|high|xhigh> --option serviceTier=priority --wait --json` from another harness). Set model, effort and speed (`serviceTier: "priority"` for `codex_hub`) explicitly, and keep the selected lead. Exchange only the brief, relevant files and evidence. For two required approvals, use two separate read-only review tasks with fresh briefs on two different routes. Check for active writers before taking over a worktree.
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

## Test device and remote Docker workflow

- Use the connected physical OPPO CPH2127 for Android acceptance. Verify the current device ID each time. If unavailable, report the limitation. Never substitute an emulator or simulator. Use an SSH loopback tunnel and `adb reverse` for the remote QA backend. Preserve the phone's Chrome profile and production apps.
- In this checkout use `git wind-docker info` and `git wind-docker ps` to check the remote engine and active jobs. The repository-local alias pins the SSH endpoint. In a fresh clone with the same SSH configuration, set it with `git config --local alias.wind-docker '!docker --host ssh://sbx_001m7pgka55ta1nnb9bb9ah8yrr@sbx_cloud'`. Plain `docker` follows the machine context. Leave other projects' contexts unchanged.
- Use `ssh sbx_001m7pgka55ta1nnb9bb9ah8yrr@sbx_cloud` for the Android worker. The existing test sandbox is `sbx_001m7sknp49sr4g8bytx182r0z2@sbx_cloud`. Check the SSH certificate in `~/.docker-sandbox/sbx-cert.pub` if access fails. Renew it through the sandbox connection page when needed. Never copy private keys into the workspace.
- Transfer a clean `git archive <commit>` over SSH for candidate checks. Verify its revision remotely and record the SHA, workspace, selected suites, logs and exit status. Label uncommitted checks separately. Exclude secrets, private evidence, generated files and local dependencies. Use remote paths for bind mounts. Avoid the older `test-cloud.ps1` and `sbx_sync.sh` defaults that rely on WSL and a shared workspace.
- Use Node 24.12.0 and prepared Linux dependencies matching the lockfile. Verify vendor links for `decode-uri-component`, `deepmerge` and both `node-forge` locations. Never run `npm ci` or `npm install` in the sandbox because npm fails on the local vendor overrides. Use standalone Bicep 0.48.1 at `/home/agent/bicep/bicep` for infrastructure checks.
- Run the selected project commands inside the remote sandbox. Check lint and both typechecks, then applicable suites, export and builds sequentially. Isolate PostgreSQL 18 sidecars for unit and persistence runs and keep PostgreSQL 16 parity separate. Use a dedicated test database. Require a passing exit status for each requested suite.

## Agent recovery and provider failover (owner rule, 10 Nov 2026)

> Failover moves only between the routes in "Subagent routes — owner instruction, 23 December 2026".

- Monitor delegated work through the harness's Monitor tool where supported, or completion/failure/timeout notifications. Honor its `next` instruction; use supported waits and retry scheduling, not sleep/status-poll loops. Set the time limit and deadline timer described in "Active 4-role workflow — owner instruction, 29 December 2026" before dispatch; a one-shot deadline timer is not a poll loop.
- On a stall, an error, a rate limit or a missed deadline, preserve the task ID, exact error and useful checkpoint, then cancel and move the brief to the next model on the list at once. Skip a model or pool whose quota is exhausted until its reported reset window (`resets_at` / `Retry-After`) — never let a worker sleep silently inside a long `Retry-After` loop; fail fast and advance down the ladder. A wait returning early does not by itself prove the child is stuck.
- The owner authorizes automatic provider/model failover for this repo. Follow the list in "Subagent models and effort" above; skip a model whose pool is exhausted or in cooldown. Discover exact IDs. Use the effort that section names for the task. Record and report the old/new model, provider, effort and reason. Task-specific owner restrictions still win.
- Cancel a still-running task before replacing it; preserve its files and pass a concise checkpoint plus remaining acceptance checks to the replacement. Reviews and rechecks use a new delegated task. Keep one writer per file.
- Apply the same move-on policy to replacements. Track attempted provider/model pairs to avoid cycling through exhausted pools. Continue until the work passes its original checks or all viable alternatives are exhausted; then report exact failures and the owner action needed while continuing independent work.
- Failover never relaxes review/test gates, changes task scope, or grants permission for paid infrastructure, production migrations, service activation or data deletion.

## CodeScene

Owner's rule, 1 January 2027: every new code file scores at least 9.5, aiming for 9.9 or more, and no existing file scores lower than before. When two options are open, take the one with the better result for users, not the quicker one. CodeScene's pull request gate for new code has no score setting, so it stays on at its strictest and the 9.5 minimum is checked here before each commit.

After changing code, run `code_health_review` on the changed files. If Code Health drops, fix the issues, run the review again, and use `code_health_score` to confirm the result. Before finishing, run `pre_commit_code_health_safeguard` and only stop when it passes.
