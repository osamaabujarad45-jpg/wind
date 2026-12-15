# Spec: test-release-operations

## Objective

Provide a truthful release gate from source revision through Docker checks,
physical-device acceptance, artifact identity, staged rollout, monitoring and
rollback.

## Fit with Wind

Verify existing journeys on the release artifact without exposing test controls to customers.

## Tech stack

Docker cloud runner, npm scripts, Expo/EAS artifacts, physical SM-A5360,
GitHub checks, deployment runbook and support diagnostics.

## Commands

```text
npm run typecheck
npm run lint
npm test
npm run test:contracts
npm run test:persistence
npm run test:scenarios
npm run test:readiness
npm run phone:check
```

## Project structure

CI and runners are under `.github/`, `scripts/`, `infra/` and `test.ps1`.
Release and rollback procedures live in `docs/operations/deploy.md`.

## Code style

Each gate names the exact revision, host, artifact, command, result and
limitation. A platform status is reported separately when a required device or
provider is unavailable.

## Testing strategy

Run the complete serialized gate in Docker. Use the SM-A5360 for Android
acceptance and record install, update, Arabic/English, maps, tracking,
permissions, notifications, cash, recovery and rollback cases. Keep iOS
evidence separate.

## Boundaries

- Always review the exact diff, use independent reviewers and preserve rollback.
- Ask first for credentials, new spending, a new production target, destructive
  migration, store submission or a missing physical device.
- Never bypass checks, force-push shared history, use an emulator, or call a
  release ready from a partial gate.

## Success criteria

- All required automated, persistence, design, security and readiness gates are
  green for the exact candidate.
- The physical Android matrix passes for the enabled parcel pilot.
- The artifact, configuration, deployment revision, monitoring, backup and
  rollback evidence are linked in the release record.
- Independent reviewers approve the final diff and every finding is resolved.

## Open questions

- Which EAS signing, FCM/APNs, support and store credentials are available?
- Whether an iPhone and a second field device are required for this release.
