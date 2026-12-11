# Spec: in-flight parcel statement (Wind)

Status: **draft, waiting for owner decisions Q1–Q4** (money-adjacent). Origin: REA ledger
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
- The fare is frozen at quote or booking. The cash payer (sender or recipient) is fixed
  at booking.
- The return request (`server/domain/order-recipient.ts`) changes state only. **No rule
  says who pays a sender-requested return leg.** DRV-17 pays the captain the return leg for
  a *failed* parcel; a return the *sender asked for* is not covered.
- Goods COD is off (`WIND_GOODS_COD`, `server/domain/payments.ts:68`), so no collected
  goods money appears on a parcel today.

## Proposed (read-only, no new money rule)

1. A statement view for the sender's own parcel in `assigned`, `at_pickup`, `in_transit`,
   `on_hold` or `returning`. It reuses the receipt line builder: the existing
   `lines`/`fareLines`/`paymentLine` move into a shared pure function in
   `src/receipt-payment.ts`, used by both the receipt and the statement, so the two can
   never disagree.
2. Lines: statement no. (the order code), route, size, frozen fare, who pays and when
   ("Recipient pays ₪ 20 at delivery"), recipient (masked phone), state. Marked "Not
   final" until completed; a completed parcel opens the existing receipt.
3. Returning parcels show the return state and the frozen original fare only. A return
   amount appears **only after Q1 is decided.**
4. No server change: the data comes from `GET /api/orders/:id` (sender-only, existing
   access rules). Share is text-only, like the receipt, and carries "Not final · not a
   tax invoice".
5. Layout and copy follow the design system (receipt layout, kit `MoneyLine`). Design
   review by Codex Hub `gpt-6.2-astra`; the design-check budget may not rise, so the view
   reuses existing receipt strings plus at most two new pairs.

## Owner decisions needed

| # | Question | Recommendation |
|---|---|---|
| Q1 | Who pays the return leg of a **sender-requested** return (not a failed delivery)? | The sender pays a return fare equal to the original fare, collected from the sender at hand-back. This is a new money rule, so the owner must approve it; until then the statement shows no return amount. |
| Q2 | May the statement be shared outside the app (text share)? | Yes, text-only, with "Not final · not a tax invoice". |
| Q3 | A sender dashboard total ("₪ X owed on 3 moving parcels")? | Not now: Wind has no prepaid balance (cash settlement); a total implies one. |
| Q4 | Price edit during delivery (the Shiply listing claims it)? | No. Wind freezes the fare at quote (`SPEC-change-destination.md` has its own accept flow). |

## Testing

- Pure unit test of the shared line builder: completed and in-flight orders give
  identical fare, payer and total lines; returning shows no return amount.
- Access: a sender sees the statement; the recipient, a captain or another customer gets
  the existing 404/403.
- Screens refreshed (`npm run screens`), and an A53 check in Arabic and English.
- Gates: both typechecks, expo lint, design-check, and the affected suites in the Docker
  cloud sandbox. Two reviews from different routes, neither the writer, because the
  feature is money-adjacent.
