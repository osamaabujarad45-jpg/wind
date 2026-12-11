# 02 · TRK-11: report a lost item on a finished order

Status: ready-for-agent
Blocked by: None
Gap: G-U-04 (catalogue.md)
Size: S · Gates: schema

A rider or sender cannot report a lost item as such; support takes only free text (`server/domain/support.ts:96`), and pushes are `support_reply`/`attention` only (`support.ts:24`). SRS TRK-11 (line 274, N): report on a finished order, the captain is notified, support mediates.

**Simplicity:** one "Lost item" choice on the existing receipt report path (`src/receipt-actions.ts:9`, `/support?order=`), the existing support thread for the conversation, and one captain push. No direct contact is opened: support mediates.

## Acceptance criteria

- [ ] On a finished order's receipt, the customer can open a support case typed `lost_item` (the existing support composer, prefilled order).
- [ ] The assigned captain gets one push and sees the case on the order; replies go through support only (no phone numbers exposed).
- [ ] Admin support inbox shows the type; resolving works as for other cases.

## Verification

- Persistence test: case type stored; only the order's customer can open it; only the order's captain is notified; another customer gets 404.
- Screens refreshed; A53 Arabic and English.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, and an A53 check. Reviews from routes other than the writer (two for schema or money).

## Files likely touched

server/domain/support.ts, server/main.ts (route), schema (case type), src/receipt-actions.ts, src/app/support.tsx, src/copy.ts, tests/*
