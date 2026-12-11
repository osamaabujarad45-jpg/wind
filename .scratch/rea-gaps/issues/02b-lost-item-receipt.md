# 02b · TRK-11 (app): "Lost item" on a finished order's receipt

Status: ready-for-agent
Blocked by: 02a
Gap: G-U-11 (catalogue.md)
Size: S · Gates: design (one string pair)

The receipt offers a generic report action (`src/receipt-actions.ts:9-15`, `/support?order=`). Add a lost-item choice
that opens the same support composer with the topic set.

**Simplicity:** one row on the existing receipt report path, the existing support thread for the conversation; no new
screen, no direct contact with the captain.

## Acceptance criteria

- [ ] A customer's finished order shows "Lost item" beside the existing report action; other states and other roles
      do not.
- [ ] It opens `/support` with the order and `topic=lost_item`; the composer sends the topic; a 409 shows the
      existing error line.
- [ ] One string pair; `node scripts/design-check.mjs` passes without raising the budget.

## Verification

- Unit test of `receiptActions` per status and role; `npm run screens` refreshed; A53 Arabic and English.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, A53 check.
  Design review: Codex Hub `gpt-6.2-astra` (Kimi as fallback), not the writer.

## Files likely touched (5)

src/receipt-actions.ts, src/app/receipt/[id].tsx, src/app/support.tsx, src/copy.ts, tests/receipt-actions.test.mjs
