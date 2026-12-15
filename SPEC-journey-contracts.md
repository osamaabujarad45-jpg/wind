# Spec: journey-contracts

## Objective

Define the server-authoritative contracts for customer, driver, courier, shop
and admin journeys. Every command must have explicit states, actors, allowed
transitions, replay behavior and terminal behavior.

## Fit with Wind

Shared transitions let every order screen show the same next action without adding controls.

## Tech stack

TypeScript domain models, route handlers, SQLite and PostgreSQL adapters, JSON
contract fixtures and Expo client models.

## Commands

```text
npm run typecheck
npm run test:contracts
npm test -- --filter=order
npm run test:persistence
```

## Project structure

Contracts belong in `server/domain/`, shared types in `src/model.ts`, endpoint
fixtures in `tests/`, and module notes in `docs/implementation/contracts/`.

## Code style

Represent state transitions as named commands with actor and request identity.
Reject an invalid transition with a stable error and leave state unchanged.

## Testing strategy

Test every allowed and rejected transition, duplicate request, changed-payload
replay, timeout after commit, concurrent command and terminal-state read.

## Boundaries

- Always keep role and state checks on the server and preserve compatibility.
- Ask first before changing a public response or database state machine.
- Never let client state or map display data decide money or custody state.

## Success criteria

- Each enabled journey has a transition table and contract fixture.
- Idempotent commands return the original result for the same identity.
- Changed payloads return a conflict and never create a second effect.
- Uncertain responses can be resolved with a fresh authoritative read.

## Compatibility

Use [the timing rules](docs/quality/contracts.md). Keep scheduling under
[SPEC-scheduled-shop-delivery.md](SPEC-scheduled-shop-delivery.md) and goods
COD outside this pilot.
