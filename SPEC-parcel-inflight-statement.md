# Spec: in-flight parcel statement (Wind)

Status: **approved by the owner on 11 Dec 2026: build it, with no return fare** (Q1 decided against the
recommendation; Q2–Q4 as recommended; money-adjacent). Origin: REA ledger
C8. The Shiply Palestine listing promises "invoices" for arriving and returning parcels;
that is a listing claim, not a code read. `docs/REA/shiply.md` deferred this item.

## Naming: a statement, not an invoice

A receipt that serves as a tax invoice is gated (SRS TRK-13 under G-LEGAL: it must follow
the accountant's requirements once a VAT position is decided). This feature is a
**statement** of what an in-flight parcel will cost, and who pays. It must never be
labelled or shared as an invoice ("فاتورة"). Copy uses "Parcel statement" / "كشف الطرد".

## Today

- `src/app/receipt/[id].tsx` renders only completed orders. Any other status redirects to
  the order (`receipt/[id].tsx:38`). The lines come from `fareLines`, `paymentLine` and
  `receiptTotal` in `src/receipt-payment.ts`.
- The fare set at quote or booking stands unless an accepted offer or a consented
  destination change reprices it (`SPEC-change-destination.md`); the statement shows
  the order's current fare. The cash payer (sender or recipient) is fixed at booking.
- `paymentLine` (`src/receipt-payment.ts:13-19`) does not read `cashPayer`: for a
  customer without a collection record it always gives the generic delivery-payment
  wording. Sender-paid parcels collect at pickup (`server/main.ts:3972-3974`).
- The return request (`server/domain/order-recipient.ts`) changes state only. **No rule
  says who pays a sender-requested return leg.** DRV-17 pays the captain the return leg for
  a *failed* parcel; a return the *sender asked for* is not covered.
- A sender's return request only sets `orders.return_requested_at`
  (`order-recipient.ts:46`). It is not the `returning` status, which a failed delivery
  enters. The statement shows the two differently.
- Goods COD is off by default (`WIND_GOODS_COD`, `server/domain/payments.ts:68`). The
  code for it exists, though (`merchant_cod`, read by `getCod` at `payments.ts:230`). The
  statement shows no goods COD line in this version, and says so in a test, so that
  turning the flag on later is a deliberate spec change.

## Proposed (read-only, no new money rule)

1. A statement view for the **sender's** own parcel in `assigned`, `at_pickup`,
   `in_transit`, `on_hold` or `returning` (a pending return request can only exist in
   `at_pickup`, `in_transit` or `on_hold`, `order-recipient.ts:44-46`). It reuses the receipt line builder: the existing
   `lines`/`fareLines` move into a shared pure function in `src/receipt-payment.ts`, used
   by both the receipt and the statement, so the fare can never disagree. Payment
   wording is a **new payer-aware pure function** (it reads `cashPayer`, the status and
   any collection record), never implying a payment that has not been recorded.
2. Lines: statement no. (the order code), route, size, frozen fare, who pays and when
   ("Recipient pays ₪ 20 at delivery"), recipient (masked phone), state. Marked "Not
   final" until completed; a completed parcel opens the existing receipt.
3. Returning parcels show the return state and the frozen original fare only. There is
   **no return amount** (owner, 11 Dec 2026: no return fare).
4. No server change: the data comes from `GET /api/orders/:id`. That endpoint also
   serves the assigned captain and admins (`getOrder`, `server/main.ts:574`), so the
   **screen** is gated: it renders only when the viewer is the order's customer in
   personal mode (the same `personal` test as `getOrder`). Otherwise it redirects to the
   order screen, as the receipt does. The captain and admins keep their existing views.
   No new endpoint. Share is text-only, like the receipt, and carries "Not final · not a
   tax invoice".
5. Layout and copy follow the design system (receipt layout, kit `MoneyLine`). Design
   review by Codex Hub `gpt-6.2-astra`; the design-check budget may not rise, so the view
   reuses existing receipt strings plus at most two new pairs.

## Owner decisions (11 Dec 2026)

Q1: **no return fare.** A sender-requested return adds no charge, and the statement never shows a return amount.
Q2–Q4: as recommended below.

| # | Question | Recommendation |
|---|---|---|
| Q1 | Who pays the return leg of a **sender-requested** return (not a failed delivery)? | The sender pays a return fare equal to the original fare, collected from the sender at hand-back. This is a new money rule, so the owner must approve it; until then the statement shows no return amount. |
| Q2 | May the statement be shared outside the app (text share)? | Yes, text-only, with "Not final · not a tax invoice". |
| Q3 | A sender dashboard total ("₪ X owed on 3 moving parcels")? | Not now: Wind has no prepaid balance (cash settlement); a total implies one. |
| Q4 | A free price edit during delivery (the Shiply listing claims it)? | No. The fare changes only through an accepted offer or a consented destination change (`SPEC-change-destination.md`); the statement always shows the current stored fare. |

## Testing

- Pure unit test of the shared line builder: completed and in-flight orders give
  identical fare and total lines; `returning` and a pending return request each show no
  return amount, with their own state wording.
- Payment wording, one test each, with new statement wording rather than the
  receipt's issue or proof lines: sender pays cash at pickup (before and after pickup);
  recipient pays at delivery; a legacy order with no recorded payer shows no payer line
  rather than a guess. No goods COD line in any case.
- Access: the sender sees the statement. The assigned captain and an admin are
  redirected to the order screen, even though the API returns them the order. The
  recipient and another customer get the existing 404/403.
- Screens refreshed (`npm run screens`), and an A53 check in Arabic and English.
- Gates: both typechecks, expo lint, design-check, and the affected suites in the Docker
  cloud sandbox. Two reviews from different routes, neither the writer, because the
  feature is money-adjacent.
