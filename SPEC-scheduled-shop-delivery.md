# Spec: scheduled shop delivery (Wind)

Status: **draft, waiting for owner decisions Q1–Q6.** No code until they are answered.
Origin: REA ledger C4 (HAAT client `ComponentOrderForLater`, a pattern only) and C12
(the shop domain has no `scheduled_for` handling). Requirement: SRS BOOK-05 ("scheduling
MUST be available per service: … shop delivery window", status P).

## Objective

A customer can place a shop order now for delivery at a chosen later time, for example
breakfast groceries ordered at night. Rides and parcels already have this
(`SPEC-scheduled-booking.md`). Shop orders follow a different path: the shop accepts the
order, prepares it, then releases it to captains. Scheduling has to fit that path.
It is not a toggle on the booking screen.

## Today (current code, `93d082ff`)

| Step | Where | Behaviour |
|---|---|---|
| Place | `server/domain/shop.ts:486` `place()` | Refuses a closed shop (`shop_closed`). Prices the lines from current item prices. Stores fees in `shop_orders`. Sets `accept_deadline = now + shopAcceptMinutes`. Status `requested`. |
| Entry | `server/main.ts:2692` | Takes the shop branch before any quote logic. `body.scheduledFor` is **silently ignored**: the order is placed for now. |
| Accept | `shop.ts:704` | The shop gives prep minutes. `dispatch_at = now + max(0, prep − shopDispatchLeadMinutes)` (DLV-12). |
| Release | `shop.ts:889` `release()` + sweep `shop.ts:922` | At `dispatch_at` the order moves `requested → searching` and dispatch starts. |
| Expiry | sweep `shop.ts:903` | An unaccepted order past `accept_deadline` is cancelled with `accept_expired`. |
| Caps | `main.ts:2690` / `main.ts:2661` | `SEARCHING_LIMIT` counts orders where `scheduled_for IS NULL`. `guardScheduledCap` (10) counts scheduled ones. |
| Driver visibility | `main.ts:582`, `main.ts:2140` | Hidden while `scheduled_for > now + RELEASE_BEFORE` (30 min). |

## Proposed design

Behind a server flag `shopScheduling`, off in production until the owner turns it on. With
the flag off, a shop order with `scheduledFor` is refused: 400 `schedule_unavailable`,
instead of the silent "now".

1. **Slot.** `scheduledFor` is the start of the delivery window, an epoch-ms integer on a
   30-minute grid. It must be at least *lead* ahead (Q1) and inside the shop's opening
   hours. Opening hours are checked at the planned prep start (`scheduledFor − prep −
   delivery leg`), not at placement, so a closed shop can take orders for later only if
   the shop has opted in (Q6). It is stored in the existing `orders.scheduled_for` column.
2. **Price freeze.** Identical to today. Lines, the goods estimate and cap, and both fees
   are frozen at placement in `shop_lines` / `shop_orders`. Weight and substitution changes
   still go through the existing consent flow (`shop_changes`). **No new money rule** (Q4
   confirms).
3. **Shop accept deadline** (Q2). This is the later of placement and the shop's next
   opening, plus `shopAcceptMinutes`. If that deadline falls after the planned prep start,
   the slot is refused at placement: 400 `slot_too_soon`. Expiry stays the existing sweep
   (`accept_expired`, the customer pays nothing).
4. **Dispatch timing.** On accept, `ready_target = scheduledFor − deliveryLegMinutes`, and
   `dispatch_at = ready_target − shopDispatchLeadMinutes`, so the captain arrives as the
   order is ready (DLV-12 unchanged in spirit). The existing `release()` moves the order
   to `searching` at `dispatch_at`. The `RELEASE_BEFORE` visibility filter must not hide
   it once released (see test 6).
5. **Shop reminder.** At `ready_target − prep`, the shop gets one push: "start
   preparing". This needs one additive column (Q5).
6. **Customer cancel** (Q3). Free until the shop accepts, as today. Whether a free cancel
   is also allowed after accept, until prep starts, is an owner decision.
7. **Money guards kept.**
   - The cash ceiling (`over_cash_ceiling`), the goods cap and the PAY-09 cash pause are
     all checked at placement, as today.
   - `guardScheduledCap` applies to scheduled shop orders.
   - Shop pause or licence expiry after accept does not cancel the order (MER-02). If the
     licence has expired by prep start, the order goes to support; no automatic money
     movement.
8. **Client.** A Now / Later choice in shop checkout, using kit components only. The order
   card shows "Scheduled for <day, time>". Copy and layout come from the Wind design system
   and go through design review (Codex Hub `gpt-6.2-astra`). It must stay inside the
   design-check budget.

## API / data

- `POST /api/orders` (service `shop`): optional `scheduledFor`. New errors:
  `schedule_unavailable` (flag off), `invalid_schedule` (bounds or grid), `slot_closed`
  (outside opening hours at prep start), `slot_too_soon` (accept cannot happen in time).
- Order view: `scheduledFor` (already exposed at `main.ts:419`).
- Schema (Q5): `shop_orders.prep_alerted_at INTEGER NULL`. SQLite additive; PostgreSQL
  migration v57 and the fresh schema. `schema.json` re-recorded.

## Testing (`tests/shop-schedule.test.mjs`, SQLite and PostgreSQL)

1. Flag off: refused with `schedule_unavailable`; immediate shop orders unchanged.
2. Bounds and grid; outside opening hours; `slot_too_soon`.
3. Fees and lines are frozen: a merchant price edit after placement does not change the
   order.
4. Accept deadline from the next opening; expiry cancels with no money movement.
5. `dispatch_at` comes from the slot, not from accept time; `release()` at `dispatch_at`
   (sweep with a chosen `now`).
6. Hidden from captains before release, visible after.
7. The prep reminder fires once, and is idempotent across sweeps.
8. Caps: `guardScheduledCap`; `SEARCHING_LIMIT` not consumed.
9. The cash ceiling and PAY-09 are checked at placement.
10. Customer cancel rules per Q3.

Gates: both typechecks, expo lint, design-check, the affected suites plus parity in the
Docker cloud sandbox, an A53 walk of Now / Later. This is a money and persistence change:
two reviews from two different routes, neither of them the writer.

## Owner decisions needed (money / schema, per AGENTS.md)

| # | Question | Recommendation |
|---|---|---|
| Q1 | Slot horizon and lead | Today plus 2 days, 30-minute windows, at least 60 minutes ahead (groceries; rides use 7 days). |
| Q2 | Shop accept deadline | `max(placement, next opening) + shopAcceptMinutes`; refuse a slot the shop could not accept before prep start. |
| Q3 | Free customer cancel after the shop accepts, before prep starts? | Yes, free. The shop has spent nothing yet; the reminder (Q5) marks prep start. |
| Q4 | Keep the placement-time price freeze, including both fees? | Yes. It is today's rule, so nothing new. |
| Q5 | Add `shop_orders.prep_alerted_at` (SQLite additive + PG v57)? | Yes. It is the only schema change. |
| Q6 | Per-shop opt-in ("accept orders for later"), default off? | Yes. Shops with perishables or short hours can stay off. |

## Rollback

The previous build ignores `scheduled_for` on shop orders. It would apply today's accept
and dispatch timing, which would send captains early. Roll back only when no future
scheduled shop orders exist, or turn the flag off first and let them drain.
