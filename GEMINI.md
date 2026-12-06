# Gemini / Antigravity / Neon instructions for Wind

This repository is an Expo/React Native app. Read [`AGENTS.md`](AGENTS.md) (project rules, test sandbox, delivery gates) and [`DESIGN.md`](DESIGN.md) (design entry) before any change.

- Design source of truth (owner rule in `AGENTS.md`): `docs/design/SYSTEM.md`, `docs/design/system-2026-12/`, `.agents/skills/wind-design/SKILL.md`, tokens in `src/theme.ts` and `design/tokens.json`, and the kit in `src/wind-kit.tsx`. Audits and skill checklists are proposals until written into it.
- You may explore visual directions and review captures (`docs/screens/`, `npm run screens` in the Docker sandbox). Keep the brand: forest `#12342A`, lime `#D3F27A`, clay `#CB6845`, warm paper `#F3F2EC`, Readex Pro. Do not introduce the parked "Wind 4" palette.
- Arabic is the primary language; judge right-to-left order and clipped letters only from a render with the two strings in different colours, not by eye on a screenshot.
- One writer per file. Check other worktrees (`git worktree list`) before editing. Never use an emulator: acceptance runs on the physical Galaxy A53.
- Report findings as file:line with the minimal fix; do not raise `docs/design/text-budget.json`.
