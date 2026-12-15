# Spec: money-custody

## Objective

Keep quotes, cash collection, commissions, remittances, refunds, credits and
COD boundaries correct, replay-safe and auditable in every enabled runtime.

## Fit with Wind

Preserve one cash total and one receipt. Protect the frozen fare without introducing another payment choice.

## Tech stack

Integer minor-unit money, TypeScript payment and ledger domains, SQLite and
PostgreSQL adapters, append-only journals and approval records.

## Commands

```text
npm run test:persistence
npm run test:contracts
npm test -- --filter=ledger
npm run check:audit
```

## Project structure

Money logic lives in `server/domain/payments.ts`, `ledger.ts`, `cash-ops.ts`,
quote modules and their database schemas. Screens are under driver earnings,
receipts and admin cash operations.

## Code style

Money is represented in integer minor units. Every journal entry records actor,
time, reason, source command and replay identity. Approval-required actions
reject unsupported backends.

## Testing strategy

Test quote consumption, commission, discounts, cash variance, handover,
forgiveness approval, refund uncertainty, COD states, concurrency and schema
parity against disposable fixtures.

## Boundaries

- Always fail closed on uncertain outcomes and preserve append-only custody.
- Ask first before enabling digital payments, goods COD, taxes or new fees.
- Never edit journals, double-post money, or treat a UI balance as authority.

## Success criteria

- Duplicate and concurrent commands produce one financial effect.
- SQLite pilot and PostgreSQL gates agree for enabled money paths.
- Every adjustment has an authorized actor, reason and approval evidence.
- Provider-gated payments remain unavailable until their contract and controls
  are approved.

## Open questions

- What separate evidence would allow goods COD after the cash pilot?
- Whether PostgreSQL cutover is required before any additional money capability.
