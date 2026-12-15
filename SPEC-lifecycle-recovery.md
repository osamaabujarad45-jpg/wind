# Spec: lifecycle-recovery

## Objective

Make retries, offline recovery, push and live updates safe across booking,
assignment, pickup, delivery, return, support and account journeys.

## Fit with Wind

Recover the existing order after a dropped response so the sender never has to book it again.

## Tech stack

TypeScript command handlers, order event/live endpoints, web service worker,
Expo notifications and client recovery helpers.

## Commands

```text
npm run typecheck
npm test -- --filter=recovery
npm run test:contracts
npm run test:scenarios
npm run test:readiness
```

## Project structure

Server lifecycle and event logic lives in `server/domain/` and `server/main.ts`.
Client recovery is under `src/` and notification behavior is covered in
`server/push.ts` and `public/sw.js`.

## Code style

Commands are explicit, replay-safe and post-commit for notifications. A stale
or unavailable update is represented as a named state with a next action.

## Testing strategy

Use fake clocks and providers for offline, timeout, duplicate, reconnect,
notification revocation, app relaunch and stop-after-completion cases.

## Boundaries

- Always fail closed on uncertain money, proof and authorization outcomes.
- Ask first before changing notification providers or delivery guarantees.
- Never retry a create or cash command automatically after an unknown response.

## Success criteria

- Every enabled command resolves after lost acknowledgement without duplication.
- Terminal orders stop location and push updates.
- Offline and stale states explain the next safe action in Arabic and English.
- Revoked or unrelated updates cannot mutate the current journey.

## Compatibility

Use [the tracking and push rules](docs/quality/contracts.md). Closed links
expire 24 hours after the last order update. Revocation wins immediately.
