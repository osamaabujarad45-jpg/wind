# Spec: performance-resilience

## Objective

Measure and improve startup, API, database, map, GPS, battery, offline and
recovery behavior so the enabled release remains responsive under realistic
fixtures and degraded networks.

## Fit with Wind

Bound work behind the existing screens so network loss and slow devices do not require manual refresh loops.

## Tech stack

Node and Expo performance probes, disposable PostgreSQL fixtures, load scripts,
timing instrumentation, structured logs and the physical OPPO CPH2127.

## Commands

```text
npm run test:load
npm run test:scenarios
npm run typecheck
npm run test:persistence
npm run phone:check
```

## Project structure

Performance checks live in `scripts/check-load.mjs`, scenario scripts, server
query and cache domains, and device runners under `scripts/`.

## Code style

Measure at observable boundaries. Use bounded timeouts, finite retries and
structured error context. Never hide a slow or uncertain provider behind a
fake success.

## Testing strategy

Record cold and warm startup, booking p95, first map state, route response,
tracking freshness, query timings, battery impact and offline recovery with
repeatable fixtures. Run one heavy job at a time in Docker.

## Boundaries

- Always keep budgets versioned with the evidence and compare like fixtures.
- Ask first before adding paid load, telemetry or production profiling.
- Never run load tests against production or use retries that can duplicate a
  command.

## Success criteria

- Provisional budgets from the initiative spec are measured and met or have a
  documented, approved exception.
- No unbounded query, timer, retry, GPS loop or map rerender remains in enabled
  flows.
- Degraded provider and network paths remain explicit and recoverable.

## Open questions

- What traffic profile represents the first pilot?
- Which diagnostics and alert provider are available for production?
