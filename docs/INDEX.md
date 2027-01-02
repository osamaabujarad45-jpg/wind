# Wind Documentation Index (Canonical Agent Map)

Start here to find the **single canonical file** for any question. Rules in [`AGENTS.md`](../AGENTS.md) override everything else.

| Question | Canonical file | Notes |
| --- | --- | --- |
| Rules & Delivery | [`AGENTS.md`](../AGENTS.md) | Remote Docker sandbox rule (18 Dec), subagent routing, standing delivery approval, design & competitor-pattern rules. |
| Current Status | [`docs/CURRENT-WORK.md`](CURRENT-WORK.md) | Latest live release (`/opt/wind-releases/20261224004430`, `a1391f40`, PR #376; APK `1.1.20`), APK acceptance, active blockers, and recent merged PRs. |
| UI & Design System | [`docs/design/SYSTEM.md`](design/SYSTEM.md) | Canonical **Wind 5 ("the sign")** design system, tokens (`src/theme.ts` / `design/tokens.json`), kit (`src/wind-kit.tsx`), and `.agents/skills/wind-design/SKILL.md`. |
| Engineering priorities | [Wind v5.1](../tasks/wind-v5.1-plan.md) | [58-requirement audit](../tasks/wind-v5.1-audit.md), 50-phase roadmap reconciliation and [active queue](../tasks/todo.md). |
| Pilot Scope & Gaps | [`tasks/pilot-gap-register.md`](../tasks/pilot-gap-register.md) | Reconciled C73 controlled-pilot scope, capability matrix, PG schema version (`67`), and open invitation blockers. |
| Backend & DB | [`server/main.ts`](../server/main.ts) | Node 24 HTTP + SQLite (`user_version=3`) runtime; gated PostgreSQL schema in [`server/db/postgres-schema.ts`](../server/db/postgres-schema.ts) (`67`). |
| Deploy & Rollback | [`docs/operations/deploy.md`](operations/deploy.md) | Israel Central VM runbook (`https://windapp-ps.israelcentral.cloudapp.azure.com`), release checkpoints, rollback paths, and EAS APK/OTA records. |
| Device QA | [`.agents/skills/wind-real-user-qa/SKILL.md`](../.agents/skills/wind-real-user-qa/SKILL.md) | Real-user geometry/obstruction QA and physical OPPO `CPH2127` acceptance (verify device ID; Galaxy A53 is historical). |
| Specs & Historical Archive | [`docs/PRODUCT.md`](PRODUCT.md) | Product vision, market context, and historical handoffs/reports (`docs/SYSTEM.md`, `docs/PLAN-2026-11-26-CONTINUE.md`, `reports/`). |

## Key disambiguations

- **`docs/design/SYSTEM.md` vs `docs/SYSTEM.md`:**
  - [`docs/design/SYSTEM.md`](design/SYSTEM.md) is the **canonical UI design system** (Wind 5 tokens, components, map contract, §7.5 screen-frame rules, accessibility, verification checklist).
  - [`docs/SYSTEM.md`](SYSTEM.md) is the **historical system requirements / licensing / delivery-plan document**. For live behaviour, check the SRS (`docs/requirements/`) and current code.
- **Three lines, all on (owner instruction, 23 December 2026):**
  - Wind is designed as **one app for three lines** (`ride`, `send`, `shop`; Arabic first, English second) — see `AGENTS.md` and `docs/design/SYSTEM.md`.
  - The owner asked for the full app with every line on. Production runs `WIND_ENABLED_SERVICES=parcel,ride,shop` on SQLite. This replaces decision C73 of 17 December 2026 (parcel only). What still needs PostgreSQL stays off and is listed in `tasks/pilot-gap-register.md`.
- **Live origin & versioning (24 December 2026):**
  - Web/API origin: `https://windapp-ps.israelcentral.cloudapp.azure.com` (release `/opt/wind-releases/20261224004430`, `master` `a1391f40`, PR #376, web `1.1.20`, SQLite `user_version=3`, profile switching on; previous release `20261224000915`).
  - Signed Android APK `1.1.20` `vc79` is published at `/download/wind.apk` and `/download/latest.json` (`publishedAt: 1798073178000`). Installed `1.1.17` to `1.1.19` apps take the new address through EAS Update.
  - Older hosts (Railway, `4.223.118.16.sslip.io`, `20.217.202.98.sslip.io`) are retired/historical.
