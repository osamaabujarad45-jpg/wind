# 04b · SHIP-01 (app): the piece-count stepper and where it shows

Status: ready-for-agent
Blocked by: 04a (owner question G-U-55 answered 11 Dec 2026)
Gap: G-U-55 (catalogue.md)
Size: S · Gates: design

## Acceptance criteria

- [ ] A stepper (1–9, default 1) beside the existing size choice (`src/parcel-pricing-views.tsx:48-52`).
- [ ] The count shows on the captain's job card (`src/app/driver/index.tsx`) and the order screen
      (`src/app/order/[id].tsx`) only when it is more than 1.
- [ ] One string pair; `node scripts/design-check.mjs` passes without raising the budget.

## Verification

- `npm run screens` refreshed; A53 Arabic and English; 04a's test covers the API. Design review: Codex Hub
  `gpt-6.2-astra` (Kimi as fallback), not the writer.

## Files likely touched (5)

src/model.ts, src/parcel-pricing-views.tsx, src/app/driver/index.tsx, src/app/order/[id].tsx, src/copy.ts
