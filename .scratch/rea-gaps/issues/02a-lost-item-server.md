# 02a · TRK-11 (server and inbox): a lost-item support case on a finished order

Status: ready-for-agent
Blocked by: None
Gap: G-U-11 (catalogue.md)
Size: S · Gates: none (no schema: reuses the thread's staff tags) → two reviews (ownership checks)

Support takes free text only (`server/domain/support.ts:97`). It checks that the order is the caller's (`:110`) but
not that it is finished, and pushes only `support_reply`/`attention` (`support.ts:24`). SRS TRK-11 (line 274, N):
report a lost item on a finished order; the captain is notified; support mediates.

**Simplicity:** threads already carry staff tags (`SUPPORT_TAGS`, `server/domain/support.ts:38`; stored as text,
`server/db/postgres-support.sql:7`), and the admin inbox already filters and shows them
(`src/app/admin/support.tsx:18-26`). A lost item is one more tag, set by the server; no new column.

## Acceptance criteria

- [ ] `POST /api/support/messages` accepts `topic: "lost_item"` with an `orderId`. The server refuses it unless the
      order is the caller's **and** finished (`completed` or `returned`, `finishedStatuses`, `src/model.ts:95`):
      409 `not_finished`. It adds the tag `lost_item` to the thread.
- [ ] `lost_item` joins `SUPPORT_TAGS` and the inbox's `TAGS`, with an Arabic and English label; staff can filter by it.
- [ ] The order's captain gets one push that support has a lost-item case on that order; no phone number in any
      payload; replies go through support only.

## Verification

- Test (SQLite and PG): tag set; another customer's order → 404; an active order → 409; one captain push; a resend
  with the same request id replays and does not push twice.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox. Two reviews from two routes, neither the writer.

## Files likely touched (4)

server/domain/support.ts, src/app/admin/support.tsx, src/copy.ts, tests/support-lost-item.test.mjs
