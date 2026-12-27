# Gemini / Antigravity / Neon instructions for Wind

This repository is an Expo/React Native app. Read [`AGENTS.md`](AGENTS.md) (project rules, test sandbox, delivery gates), [`docs/INDEX.md`](docs/INDEX.md) (canonical agent docs map), and [`DESIGN.md`](DESIGN.md) (design entry) before any change.

- Design source of truth (owner rule in `AGENTS.md`): `docs/design/SYSTEM.md`, `docs/design/system-2026-12/`, `.agents/skills/wind-design/SKILL.md`, tokens in `src/theme.ts` and `design/tokens.json`, and the kit in `src/wind-kit.tsx`. Audits and skill checklists are proposals until written into it.
- You may explore visual directions and review captures (`docs/screens/`, `npm run screens` in the Docker sandbox). Keep the canonical **Wind 5 ("the sign")** brand: cool white ground `#F3F5FA`, blue-black ink `#0D1730`, cobalt `#143FC4`, taxi yellow `#FFC72C`, IBM Plex Sans Arabic (`WindSans` on web), and Wind 4's pre-rendered 3D service models in Wind 5 colours (`assets/art/service/`).
- Arabic is the primary language; judge right-to-left order and clipped letters only from a render with the two strings in different colours, not by eye on a screenshot.
- One writer per file. Check other worktrees (`git worktree list`) before editing. Never use an emulator: acceptance runs on the physical OPPO `CPH2127` (verify current device ID each time; Galaxy A53 is historical).
- Report findings as file:line with the minimal fix; do not raise `docs/design/text-budget.json`.
