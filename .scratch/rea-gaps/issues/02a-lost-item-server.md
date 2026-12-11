# 02a · TRK-11 (server): a lost-item support case on a finished order

Status: ready-for-agent
Blocked by: None
Gap: G-U-11 (catalogue.md)
Size: S · Gates: schema (thread topic) → persistence review, two routes

Support takes free text only (`server/domain/support.ts:97`). It checks that the order is the caller's (`:110`) but
not that it is finished, and pushes only `support_reply`/`attention` (`support.ts:24`). SRS TRK-11 (line 274, N):
report a lost item on a finished order; the captain is notified; support mediates.

## Acceptance criteria

- [ ] `POST /api/support/messages` accepts `topic: "lost_item"` with an `orderId`. The server refuses it unless the
      order is the caller's **and** finished (`completed` or `returned`, `finishedStatuses` in `src/model.ts:95`):
      409 `not_finished`.
- [ ] The topic is stored on the thread (`support_threads.topic TEXT NULL`) and shown in the admin support inbox.
- [ ] The order's captain gets one push that support has a lost-item case on that order; no phone numbers are added
      to any payload; replies go through support only.

## Verification

- Persistence test (SQLite and PG): stored topic; another customer's order → 404; an active order → 409; one
  captain push; a resend with the same request id replays.
- Gates: both typechecks, expo lint, the affected suites in the Docker cloud sandbox. Two reviews from two routes
  other than the writer (persistence).

## Files likely touched (4)

server/domain/support.ts, server/db/sqlite-schema.ts, a PG migration in server/db/, tests/support-lost-item.test.mjs
