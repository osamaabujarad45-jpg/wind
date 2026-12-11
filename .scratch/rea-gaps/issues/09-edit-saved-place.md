# 09 · ADDR-02/03: edit a saved place's landmark note and label

Status: ready-for-agent
Blocked by: None
Gap: G-U-06 + G-H-11 (catalogue.md)
Size: S · Gates: none

In addressless neighbourhoods the landmark note is the address. Today a saved place can only be created or deleted
(`server/main.ts:1884-1907`): fixing a note means deleting the place and saving it again, which loses its confirmed pin.
Uber and HAAT both let people edit a saved place.

**Simplicity:** an edit action on the existing saved-place row that opens the same fields used when saving (label, note,
pin). No new screen beyond that form, no new fields.

## Acceptance criteria

- [ ] `PATCH /api/me/places/:id` (owner only) changes the note and/or label and keeps the pin unless a new one is given;
      the one-Home/one-Work rule still holds.
- [ ] The saved-place row has an edit action that reuses the save form, prefilled.
- [ ] Orders already placed keep their own snapshot of the place (unchanged by an edit).

## Verification

- Persistence test on SQLite and PG: owner edits; another user gets 404; label change to Home replaces the old Home; pin
  kept when omitted; a placed order's pickup note is unchanged after the edit.
- Screens refreshed; A53 Arabic and English.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, and an A53 check.
  Reviews from routes other than the writer.

## Files likely touched

server/main.ts, src/api-client.ts or the places helper, src/app/book.tsx (saved-place row) or the account places list, tests/*
