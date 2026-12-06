# Wind design system — canonical entry (6 December 2026)

One place that tells any agent (Claude, Codex/GPT, Gemini/Neon, Copilot, Kimi) or person what the Wind design system is, where each part lives, and how to change the UI without breaking it. It links to the detailed sources; it does not copy them. **This system is the source of truth for the UI (owner rule, 6 December 2026; see `AGENTS.md`).** Code that differs from it is a bug, unless the same PR changes the system. Audits, skill checklists and older boards are proposals until they are written into it. When two sources disagree: **the SRS decides behaviour; `.agents/skills/wind-design/SKILL.md` decides words, required text and verification; this file and `system-2026-12/` decide layout and components; a shipped token or kit value in `src/theme.ts` or `src/wind-kit.tsx` stands until the slice that changes it ships; older reviews come last**.

- Machine-readable tokens: [`design/tokens.json`](../../design/tokens.json) (generated from `src/theme.ts` by `node scripts/export-design-tokens.mjs`; `tests/design-tokens.test.mjs` fails if it drifts).
- Visual boards: Design canvas "Wind Design System 4 (canonical)" on claude.ai (artifact `AGVVwx6eJTXJJRV7hwrL8R`, private to the owner account). Older boards: design system `RStqwTQ9eqkKgo5k5i7Y6u`, canvas `WnPQQhPMucVDXmipsSCuhJ`.
- Brand is **evolved, not replaced**: forest `#12342A`, lime `#D3F27A`, clay `#CB6845`, warm paper, Readex Pro. The "Wind 4" rebrand (limestone/ink/clay) is parked on `backup/wind-brand-4-20261203`.

## 1. Quick start for an agent

1. Read this file, then `.agents/skills/wind-design/SKILL.md` (rules for words, layout, Arabic, verification).
2. For a screen, read its entry in [`system-2026-12/SCREENS.md`](system-2026-12/SCREENS.md). For a map screen, also [`MAP.md`](system-2026-12/MAP.md). For a new component, check [§6](#6-components) first.
3. Use tokens from `src/theme.ts` through `useTheme()` / `themedStyles` (never import the static Day `palette` in a screen), and primitives from `src/ui.tsx` and `src/wind-kit.tsx`.
4. Verify with [§10](#10-verification-checklist). A change is not done until the checklist is true, in Arabic and English.

## 2. Principles

1. **A road sign, not a brochure.** One hero (ETA, fare, the decision), one primary action pinned at the bottom, few words.
2. **Transparent by layout.** Price, who pays, "cash only", the breakdown, what happens next and when a countdown ends are visible before the person commits (the SKILL's "never cut" table). Honesty comes from layout and required facts, not extra sentences; the text budget only goes down.
3. **State is a mark and a word.** Five journey states (wait, live, attention, problem, done), each a fixed word plus an icon; colour is the third signal.
4. **Accessible by default.** 44 px touch targets (48 for primary controls), 200% text, TalkBack, RTL, reduced motion and contrast are part of done.
5. **Arabic first.** Compose in Arabic, then check English. Readex Pro draws both scripts.
6. **Feels good.** Soft depth, one calm motion language, skeletons instead of spinners, immediate press feedback, no animation just to be seen.

## 3. Colour

Source: `src/theme.ts` (`colors` v2 roles, `palettes` v1 keys screens use, `lines`, `stateLook`). Day and Night; Night is automatic for captains after sunset (`resolveTheme`).

| Role | Day | Use |
| --- | --- | --- |
| ground / surface | `#F3F2EC` / `#FFFFFF` | page / cards, sheets |
| ink / inkSecondary / inkFaint | `#0E1F19` / `#56635C` / `#606B65` | text (all AA on ground and surface) |
| action | forest `#12342A` fill, white `#FFFFFF` label, lime `#D3F27A` for a trailing figure | the one primary button |
| clay | `#CB6845` | logo pin and destination marker only; too light for text (`clayInk` for text) |
| lines | Ride `#2F5E8C`, Send `#2F6F54`, Shop `#8A3D6A` | service glyphs only, never state or action |
| states | wait grey, live forest/lime, attention ochre, problem red, done grey | badges, dots, ETA figure |

Rules: service hues only on service glyphs; clay only on logo pin and destination; amber waits on a person; solid red is a real problem; lime only on forest. Contrast is computed for every key pair in `design/tokens.json` (`contrast`) and enforced by `tests/design-theme.test.mjs` and `tests/design-tokens.test.mjs`.

## 4. Type

Readex Pro, one file per weight (`face.regular|medium|semibold|bold`); never `fontWeight`. Roles in `src/theme.ts` `type` (mirrors `src/ui.tsx`): display 28/48, h1 22/38, h2 18/31, title 16/28, body 15/26, label 14/24, caption 13/23, micro 12/22. **Line height is at least 1.7× the size** (Arabic dots under a final ي). Nothing under 12 except the drawn route diagram (11). Money and times use tabular figures. Android 14+ non-linear text scaling is handled in `src/text-scale.ts` and `theme-context.tsx`.

## 5. Space, shape, depth, motion

- **Space** 4-px scale `space` {4, 8, 12, 16, 20, 24, 32, 48}: 8 inside a group, 16–24 between groups. Off-scale 6/10/14 are drift; new code uses the scale.
- **Radius** `radius` {8, 12, 16, 24, pill}. Pill = primary button and controls floating on the map; 12 = fields and selectable values; underline = switching a view.
- **Sizes** `sizes`: touch 44, control 48, large control 56, row 56 (tall 64), tab bar 64, pin panel 196, content max 640.
- **Depth** `shadows.{day,night}`: `card`, `float` (controls over the map), `sheet`; Night uses a 1-px edge instead of a shadow. `sheetDepth` is the dim and rim of an open sheet.
- **Motion** `motion`: press scale .97 / 120 ms, choice 160, appear 240 with 40 stagger (max 8), sheet spring 26/240/.9, pin lift 14 px / 160, camera fit 600, live pulse 900. Ease `cubic-bezier(.23,1,.32,1)`. A change of state is explained, never performed; every use respects `useReducedMotion`.
- **Layers** `layers`: map 0 … toast 8 (see `theme.ts`).

## 6. Components

Primitives live in `src/ui.tsx`: `Screen, Header, Row, Section, Card, ListGroup, Stat, Txt, Button, IconButton, Press, Check, Choices, Stepper, FilterChips, Field, CodeField, Badge, Pulse, Radar, Empty, Loading, ErrorText, Reason, Avatar, Logo, ListRow, TabBar, SideRail`. Map and flow components: `src/map-sheet.tsx` (`MapSheet`), `src/scene-map.tsx`, `src/parts.tsx` (`RouteLine`, `OrderRow`, `AccountScreen`), `src/shop-ui.tsx`. The design-system-3 kit is `src/wind-kit.tsx`: `MapControls, MapChip, ServiceTabs, SearchPill, StateMark, LiveStrip, OptionRow, PersonRow, JourneyRail, Countdown, Banner, Note, Skeleton, CodeCells, ProfileChip` (specs in [`system-2026-12/COMPONENTS.md`](system-2026-12/COMPONENTS.md)). Use a kit component where one exists, and never draw a local copy; a new shared component goes in the kit with anatomy, states and accessibility written in COMPONENTS.md.

## 7. The map contract

Four rules ([`MAP.md`](system-2026-12/MAP.md)): padding is the resting peek; nothing moves under a finger; the pin panel has one height; the camera has one owner. Edits to `public/map.html` need a new CSP `sha256` for the inline script (`tests/booking-map-feedback.test.mjs`), or every map goes blank.

## 8. Accessibility contract

- Every interactive element has a role, a name that adds to (never replaces) visible text, and its state (`selected`, `disabled`, `busy`, `expanded`).
- Spinners and status changes are announced (`accessibilityLiveRegion="polite"` or `AccessibilityInfo.announceForAccessibility`); a countdown states what happens when it ends.
- Fixed heights never clip text at 200%: use `minHeight`; check at 390 and 320 wide.
- Text pairs ≥ 4.5:1, non-text marks (control edges, grips, focus) ≥ 3:1; `focus` colour is visible on web.
- Reduced motion: nothing moves, the state still reads. RTL: Wind does not force the OS direction, so take `rtl`/`row`/`align` from `useCopy()` and write explicit `rtl ?` edges (never `start`/`end`, which follow the device locale), mirrored directional icons, numbers/codes/plates/phones left-to-right, user text wrapped with `isolate()`.
- The map is never the only way to know a status: the route card and status text carry it.

## 9. Flows

[`system-2026-12/FLOWS.md`](system-2026-12/FLOWS.md) draws the scenarios with tap budgets (ride to a saved place = 2 taps). [`FLOWS-2026-11-26-one-app-profiles.md`](FLOWS-2026-11-26-one-app-profiles.md) is the behaviour; the SRS (`docs/requirements/`) wins on facts.

## 10. Verification checklist

1. `node scripts/design-check.mjs` (text budget only ratchets down), `node tests/design-tokens.test.mjs`, `tests/design-theme.test.mjs`, `tests/type-face.test.mjs`.
2. `npx tsc --noEmit`, `npx expo lint`, affected tests — run in the Docker cloud sandbox (`AGENTS.md`), one job at a time.
3. `npm run screens` in the sandbox; open the Arabic and English PNGs and read the Arabic for lost dots; check 390 and 320 wide, 200% text, Night.
4. Galaxy A53 (physical, never an emulator): the affected flow at 200% text with TalkBack.
5. Walk the screen's inventory again; every "never cut" row that applies is still visible.
6. Independent review with the SKILL and the inventory in the brief.

## 11. Decision log

| Date | Decision |
| --- | --- |
| 2026-11-27 | Skill rules override the older design system on words and boxes (`DIRECTION-2026-11-27.md`). |
| 2026-12-03 | Design system 3: map contract, kit, SCREENS for every mode (`system-2026-12/`). |
| 2026-12-06 | Canonical entry + `design/tokens.json` + cross-agent entry files. Brand evolves (no Wind 4 switch). Day olive darkened `#34765A`→`#2F6F54` (olive text on muted failed 4.5:1); sheet grip uses `field` (was `dash`, 1.9:1). Every screen is in scope; one PR per slice. |

## 12. Known gaps (tracked in [`AUDIT-2026-12-06.md`](AUDIT-2026-12-06.md))

Scales exist (`space`, `radius`, `sizes`, `motion`, `layers`) and new code adopts them, while older screens still carry literal spacing/radii (A18, A19, S4, S5); kit adoption on remaining non-Home/Book screens (`PersonRow`, `Banner`, `Note`, `Countdown`, `Skeleton`, `JourneyRail`) continues slice by slice; `MapSheet` full-detent/radius/grip values (`0.92 / 24 / 36`) remain to be aligned with `sheet` tokens. Closed since 6 Dec: map colours (`mapColors` + `tests/map-ground-parity.test.mjs`), RTL/reduced-motion/spoken-marks guards (`tests/design-rtl-motion.test.mjs`), web keyboard focus rings (`A16`), full-screen pin (`#188`), and `Button` `secondary`/`lg` (`COMPONENTS.md §3`).
