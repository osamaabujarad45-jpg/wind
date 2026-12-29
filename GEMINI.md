# Gemini / Antigravity / Neon instructions for Wind

This repository is an Expo/React Native app. Read [`AGENTS.md`](AGENTS.md) (project rules, test sandbox, delivery gates), [`docs/INDEX.md`](docs/INDEX.md) (canonical agent docs map), and [`DESIGN.md`](DESIGN.md) (design entry) before any change.

- Design source of truth (owner rule in `AGENTS.md`): `docs/design/SYSTEM.md`, `docs/design/system-2026-12/`, `.agents/skills/wind-design/SKILL.md`, tokens in `src/theme.ts` and `design/tokens.json`, and the kit in `src/wind-kit.tsx`. Audits and skill checklists are proposals until written into it.
- You may explore visual directions and review captures (`docs/screens/`, `npm run screens` in the Docker sandbox). Keep the canonical **Wind 6 Monochrome** brand: cool-light ground `#F5F6F8` (Night `#0C0E12`), obsidian ink & action `#111318` (Night `#F4F6FA`), white hero cards (`SignPanel`), taxi yellow `#FFC72C` reserved for live vehicles/marks and the waw head, graphite Ride line `#2F3542`, IBM Plex Sans Arabic (`WindSans` on web), and Wind 4's pre-rendered 3D service models (`assets/art/service/`, scheduled to be recoloured to monochrome/graphite in Slice 3).
- Arabic is the primary language; judge right-to-left order and clipped letters only from a render with the two strings in different colours, not by eye on a screenshot.
- One writer per file. Check other worktrees (`git worktree list`) before editing. Never use an emulator: acceptance runs on the physical OPPO `CPH2127` (verify current device ID each time; Galaxy A53 is historical).
- Report findings as file:line with the minimal fix; do not raise `docs/design/text-budget.json`.
