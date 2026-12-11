# 09 · ADDR-03: Account → Saved places

Status: ready-for-agent
Blocked by: None
Gap: G-U-01 + G-H-11 (catalogue.md)
Size: S · Gates: design; persistence (a new write route) → two reviews

SRS ADDR-03 (line 209): an address book screen MUST allow rename, edit pin and delete outside any booking. The design
system already lists "Saved places" under Account settings (`docs/design/system-2026-12/SCREENS.md:118`), but Account
has no such row (`src/parts.tsx:591-619`): code drift, which the design rule treats as a bug. Today re-saving the same
note updates label and pin (`server/main.ts:1891-1894`), but a note cannot change without deleting the place and losing
its pin.

**Simplicity:** implements a row the system already specifies. The screen lists the existing place rows; each opens the
same fields used when saving (label, note) and the existing pin-confirm step; delete reuses the existing route.

## Acceptance criteria

- [ ] Account shows "Saved places" where SCREENS.md puts it; it opens a list of the caller's places.
- [ ] `PATCH /api/me/places/:id` (owner only) changes label, note and/or pin; the pin is kept when omitted; the
      one-Home/one-Work rule still holds; another user gets 404.
- [ ] Orders already placed keep their own snapshot (an edit never changes them).

## Verification

- Persistence test (SQLite and PG): owner edits; another user 404; relabel to Home replaces the old Home; pin kept
  when omitted; a placed order's note unchanged.
- `npm run screens` refreshed; A53 Arabic and English.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, A53 check. Two
  reviews, neither the writer: design by Codex Hub `gpt-6.2-astra` (Kimi as fallback), persistence by another route.

## Files likely touched (5)

server/main.ts, src/app/places.tsx (new), src/parts.tsx, src/copy.ts, tests/saved-places-edit.test.mjs
