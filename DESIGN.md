# Wind design — start here (any agent)

Wind is one Expo/React Native app (ride, send, shop; Arabic first, English second; customer, captain, shop owner, admin). Before you add or change a screen, component, string, status, notification or map overlay:

1. Read [`docs/design/SYSTEM.md`](docs/design/SYSTEM.md): the canonical map of tokens, components, rules and sources.
2. Read [`.agents/skills/wind-design/SKILL.md`](.agents/skills/wind-design/SKILL.md): the rules for words, layout, Arabic and verification. The design system is the source of truth for the UI (owner rule in `AGENTS.md`); conflicts follow the order in `SYSTEM.md`.
3. Tokens: `src/theme.ts` (source) and [`design/tokens.json`](design/tokens.json) (generated; `node scripts/export-design-tokens.mjs`). Never hard-code a colour, size or font weight; read the theme with `useTheme()`.
4. Screens and flows: [`docs/design/system-2026-12/`](docs/design/system-2026-12/) (SCREENS, FLOWS, COMPONENTS, MAP). Open problems: [`docs/design/AUDIT-2026-12-06.md`](docs/design/AUDIT-2026-12-06.md).

Non-negotiables: one hero and one primary action per screen; state is a word plus an icon, never colour alone; IBM Plex Sans Arabic via `face.*` with line height ≥ 1.7× size; 48 px touch targets (44 px minimum on compact web map credits); 200% text, TalkBack, RTL and reduced motion must work; the on-screen text budget (`docs/design/text-budget.json`) only goes down.

Done means: `node scripts/design-check.mjs`, `node tests/design-tokens.test.mjs`, typecheck, lint, affected tests (Docker sandbox, one job at a time), `npm run screens` captures opened and the Arabic read, and a check on the physical OPPO `CPH2127` (verify current device ID each time; Galaxy A53 is historical). Project rules, test sandbox, review and delivery gates are in [`AGENTS.md`](AGENTS.md).
