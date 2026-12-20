# Gemini / Antigravity / Neon instructions for Wind

This repository is an Expo/React Native app. Read [`AGENTS.md`](AGENTS.md) (project rules, test sandbox, delivery gates), [`docs/INDEX.md`](docs/INDEX.md) (canonical agent docs map), and [`DESIGN.md`](DESIGN.md) (design entry) before any change.

- Design source of truth (owner rule in `AGENTS.md`): `docs/design/SYSTEM.md`, `docs/design/system-2026-12/`, `.agents/skills/wind-design/SKILL.md`, tokens in `src/theme.ts` and `design/tokens.json`, and the kit in `src/wind-kit.tsx`. Audits and skill checklists are proposals until written into it.
- You may explore visual directions and review captures (`docs/screens/`, `npm run screens` in the Docker sandbox). Keep the canonical **Wind 4** brand: limestone `#F5EFE5`, warm ink `#1A1612`, clay `#E05A2B`, night ember `#FF9466`, Safety Sky `#2A5FBF`, and Readex Pro.
- Arabic is the primary language; judge right-to-left order and clipped letters only from a render with the two strings in different colours, not by eye on a screenshot.
- One writer per file. Check other worktrees (`git worktree list`) before editing. Never use an emulator: acceptance runs on the physical OPPO `CPH2127` (verify current device ID each time; Galaxy A53 is historical).
- Report findings as file:line with the minimal fix; do not raise `docs/design/text-budget.json`.
