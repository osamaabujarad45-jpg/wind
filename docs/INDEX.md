# Wind Documentation Index (Canonical Agent Map)

Start here to find the **single canonical file** for any question. Rules in [`AGENTS.md`](../AGENTS.md) override everything else.

| Question | Canonical file | Notes |
| --- | --- | --- |
| Rules & Delivery | [`AGENTS.md`](../AGENTS.md) | Remote Docker sandbox rule (18 Dec), subagent routing, standing delivery approval, design & competitor-pattern rules. |
| Current Status | [`docs/CURRENT-WORK.md`](CURRENT-WORK.md) | Latest live release (`/opt/wind-releases/20261222150615`, `99454248`, PR #344; APK `1.1.18`), APK acceptance, active blockers, and recent merged PRs. |
| UI & Design System | [`docs/design/SYSTEM.md`](design/SYSTEM.md) | Canonical **Wind 4** design system, tokens (`src/theme.ts` / `design/tokens.json`), kit (`src/wind-kit.tsx`), and `.agents/skills/wind-design/SKILL.md`. |
| Engineering priorities | [Wind v5.1](../tasks/wind-v5.1-plan.md) | [58-requirement audit](../tasks/wind-v5.1-audit.md), 50-phase roadmap reconciliation and [active queue](../tasks/todo.md). |
| Pilot Scope & Gaps | [`tasks/pilot-gap-register.md`](../tasks/pilot-gap-register.md) | Reconciled C73 controlled-pilot scope, capability matrix, PG schema version (`63`), and open invitation blockers. |
| Backend & DB | [`server/main.ts`](../server/main.ts) | Node 24 HTTP + SQLite (`user_version=3`) runtime; gated PostgreSQL schema in [`server/db/postgres-schema.ts`](../server/db/postgres-schema.ts) (`63`). |
| Deploy & Rollback | [`docs/operations/deploy.md`](operations/deploy.md) | Israel Central VM runbook (`https://20.217.202.98.sslip.io`), release checkpoints, rollback paths, and EAS APK/OTA records. |
| Device QA | [`.agents/skills/wind-real-user-qa/SKILL.md`](../.agents/skills/wind-real-user-qa/SKILL.md) | Real-user geometry/obstruction QA and physical OPPO `CPH2127` acceptance (verify device ID; Galaxy A53 is historical). |
| Specs & Historical Archive | [`docs/PRODUCT.md`](PRODUCT.md) | Product vision, market context, and historical handoffs/reports (`docs/SYSTEM.md`, `docs/PLAN-2026-11-26-CONTINUE.md`, `reports/`). |

## Key disambiguations

- **`docs/design/SYSTEM.md` vs `docs/SYSTEM.md`:**
  - [`docs/design/SYSTEM.md`](design/SYSTEM.md) is the **canonical UI design system** (Wind 4 tokens, components, map contract, §7.5 screen-frame rules, accessibility, verification checklist).
  - [`docs/SYSTEM.md`](SYSTEM.md) is the **historical system requirements / licensing / delivery-plan document**. For live behaviour, check the SRS (`docs/requirements/`) and current code.
- **3-line product vision vs parcel-only controlled pilot:**
  - Wind is designed as **one app for three lines** (`ride`, `send`, `shop`; Arabic first, English second) — see `AGENTS.md` and `docs/design/SYSTEM.md`.
  - The **selected controlled-pilot runtime scope** (owner decision C73, 17 Dec 2026) is **parcel-only SQLite** (`WIND_ENABLED_SERVICES=parcel`). Ride and shop remain excluded from the controlled pilot until a new owner decision authorizes a multi-line PostgreSQL cutover (`tasks/pilot-gap-register.md`).
- **Live origin & versioning (20 December 2026):**
  - Web/API origin: `https://20.217.202.98.sslip.io` (release `/opt/wind-releases/20261222150615`, `master` `99454248`, PR #344, web `1.1.19`, SQLite `user_version=3`; fallback `/opt/wind-releases/20261220140128` at `a50ceeec`).
  - Signed Android APK `1.1.18` `vc77` passed in-place upgrade acceptance on physical OPPO `CPH2127` and is published live at `/download/wind.apk` and `/download/latest.json` (`publishedAt: 1797756676000`), unchanged by PR #316 (`1.1.18` JS-only OTA deferred to follow-up release), with `wind-1.1.17-vc76.apk` retained on disk as rollback.
  - Older hosts (Railway, `4.223.118.16.sslip.io`) are retired/historical.
