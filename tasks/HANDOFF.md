# Start here: finish Wind safely

For current work, read `AGENTS.md`, [release status](../docs/CURRENT-WORK.md), the [v5.1 execution plan](wind-v5.1-plan.md) and [active queue](todo.md). Use the [audit](wind-v5.1-audit.md) for the source and verification record. The November continuation plan is historical. Routine delivery follows the standing review gates in `AGENTS.md`.

## Historical handoff — 29 October 2026

The material below was prepared against `85b5a3a`. Use it as historical requirements/evidence, reconciling each task with the current continuation plan before implementation. It is not authorization to deploy, commit, push, charge money or send messages.

## Paste this prompt into the implementing agent

> Implement the next unblocked task in tasks/todo.md following tasks/plan.md. First inspect current HEAD and git status, then re-read the named source symbols and current tests. Do not treat historical reviews as current bugs. Keep each change to five files or fewer; if necessary, create numbered child tasks before expanding. Reproduce a defect before fixing it. Preserve authorization, idempotency, custody, money and provider feature gates. Use the existing libraries and patterns; read SDK 57 documentation before Expo/React Native API changes. Run focused tests, lint and both typechecks. Record actual commands, host, revision and results in tasks/evidence.md. Mark a task complete only when every acceptance criterion has evidence; a skipped device/provider test means blocked acceptance. Continue to the next eligible task. Ask only for access, credentials, necessary business decisions or final approval of a concrete irreversible/outward action. Never use an emulator or simulator, never clear Chrome's profile, and never mistake mocks for field evidence.

## Session handback template

- Revision and files changed:
- Task IDs completed / partially complete / blocked:
- Issue → change → verification:
- Commands, exit codes, execution host:
- Physical-device evidence and native build ID, if applicable:
- Provider evidence (fixture / staging / real approved test):
- Remaining risk or dependency:
- Next exact task and first command:

No secrets, phone numbers, tracking tokens or customer GPS in the handback. Preserve concurrent edits. A command that failed or was skipped must remain visible in the evidence.
