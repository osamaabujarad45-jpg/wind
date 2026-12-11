# 06 · Remember "messages only" across trips, per account

Status: ready-for-agent
Blocked by: None
Gap: G-U-hearing (catalogue.md)
Size: XS · Gates: none (device storage only; no server or schema change)

A rider who cannot take calls must turn on "messages only" on every order: it is screen state
(`src/app/order/[id].tsx:146,399`).

**Decision (lead):** keep it on the device, keyed by account, like the home places cache
(`homePlacesCacheKey`, `src/home-places-cache.ts:10`): key `wind.messagesOnly.v1.<accountId>` through `storage`
(`src/storage.ts:17-21`). It survives sign-out; another account on the same phone never inherits it; no profile
column. It is still persisted state, so it gets two reviews.

**Simplicity:** remembers an existing toggle; no new control or settings page.

## Acceptance criteria

- [ ] Turning "messages only" on or off is stored under the account-keyed key and applies to that account's next order.
- [ ] Signing in as another account on the same device starts with it off.
- [ ] The captain sees the same hint as today when it is on.

## Verification

- Unit test: key per account, two accounts isolated, survives a sign-out and sign-in. A53 check that a new order
  starts with it on.
- Gates: both typechecks, expo lint, design-check, the affected suites in the Docker cloud sandbox, A53 check. Two
  reviews from two routes, neither the writer (persisted state).

## Files likely touched (3)

src/app/order/[id].tsx, src/messages-only.ts (new, small), tests/messages-only.test.mjs
