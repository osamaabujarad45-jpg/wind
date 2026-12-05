# Copilot instructions for Wind

Expo/React Native app (ride, send, shop; Arabic first). Read `AGENTS.md` for project rules and `DESIGN.md` for UI work.

- UI changes follow `docs/design/SYSTEM.md` and `.agents/skills/wind-design/SKILL.md`. Tokens: `src/theme.ts`, read through `useTheme()`; no hard-coded colours, sizes or `fontWeight`; fonts via `face.*`; line height ≥ 1.7× size.
- One hero and one primary action per screen. State = a word plus an icon, never colour alone. Touch targets ≥ 44 px. Support 200% text, TalkBack, RTL (take `rtl`/`row`/`align` from `useCopy()`; never `start`/`end`, which follow the device locale) and reduced motion.
- Run `node scripts/design-check.mjs` and `node tests/design-tokens.test.mjs`; tests and builds run in the Docker sandbox described in `AGENTS.md`, not locally.
- Use `npx expo install` for packages. Check Expo docs for the installed SDK before using any Expo or React Native API.
