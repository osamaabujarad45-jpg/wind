# 10b · Pickup correction after booking (app)

Status: ready-for-agent
Blocked by: 10a
Gap: G-U-03 (catalogue.md)
Size: S · Gates: design → design review (Codex Hub `gpt-6.2-astra`, Kimi as fallback), not the writer

## Acceptance criteria

- [ ] On the rider's order screen before the captain arrives, "Fix pickup" opens the existing pin-confirm map step
      limited to 150 m around the booked pin; the fare line stays as it is.
- [ ] The captain sees the proposal on the job the way a destination change shows (accept / decline), using kit
      components only; at most two new ar/en string pairs, inside the text budget.
- [ ] Arabic and English, RTL, reduced motion respected.

## Verification

- `npm run screens` refreshed; design-check and design-tokens pass; A53 walk in both languages (rider moves the pin
  while searching, and again after a captain accepts).

## Files likely touched (4)

src/app/order/[id].tsx, src/copy.ts, docs/design/text-budget.json, docs/screens (regenerated)
