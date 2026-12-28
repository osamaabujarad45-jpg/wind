# Spec: experience-accessibility

## Objective

Make every enabled journey feel coherent with Wind 4 and usable in Arabic and
English by customers and captains with large text, RTL, reduced motion,
keyboard access or TalkBack.

## Fit with Wind

Use the existing kit to keep essential actions reachable in Arabic and English without a separate mode or a larger text budget.

## Tech stack

`src/theme.ts`, `src/ui.tsx`, `src/wind-kit.tsx`, Expo Router, Readex Pro,
React Native accessibility APIs and web focus behavior.

## Commands

```text
node scripts/design-check.mjs
node tests/design-tokens.test.mjs
npm test -- --filter=design
npm run screens
```

## Project structure

Canonical rules are in `docs/design/SYSTEM.md`, `docs/design/system-2026-12/`
and `.agents/skills/wind-design/SKILL.md`. Screens are under `src/app/` and
shared components stay in the kit.

## Code style

Compose Arabic first. Use tokens and kit components, one primary action, named
states, explicit RTL edges and accessibility labels that add to visible text.

## Testing strategy

Check contrast, text budget, 320 dp width, 200 percent text, RTL, reduced
motion, keyboard focus and spoken labels. Open Arabic and English captures and
verify them visually. Use only the physical OPPO CPH2127 for native acceptance.

## Boundaries

- Always keep required money, safety, privacy and next-step text visible.
- Ask first before changing the canonical design system or adding a dependency.
- Never draw local copies of kit components or hide required facts in labels.

## Success criteria

- All affected screens pass the canonical inventory and design checks.
- Text remains readable at 320 dp and 200 percent without clipping or
  horizontal scrolling. Vertical scrolling must reach every action.
- Interactive targets are at least 44 dp, with 48 dp for primary controls.
- TalkBack, RTL, reduced motion, contrast and keyboard evidence is recorded.

## Open questions

- Which remaining screens are release-critical after the baseline inventory?
- Whether a physical iPhone is available for the separate iOS gate.
