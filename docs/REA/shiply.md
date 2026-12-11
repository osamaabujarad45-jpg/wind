# Shiply Palestine — REA gap knowledge vs Wind

Provenance: REA pass 2026-12-11 on the phone's
`com.shiplypalestinemobileapp` **v1.8533** (base.apk SHA-256 `c2f761ae…`;
58 components complete, 9 exported-true) plus its public Play listing
facts (ledger C8). This app is a React Native/Expo client [O] — class
probe counts are therefore library-dominated and treated as floors.

## Observations [O]

- Listing-promised sender tools: main-page balance and
  pending/arriving/returned counts; **modify parcel during delivery**
  (recipient number, package price); **request return or re-send**
  during delivery; parcel **search and classify** by state, recipient
  name and number; **invoices** for arriving/returning parcels with
  reviewable detail.
- Explicitly not the UK Shiply marketplace (shiply.com quote marketplace
  for carriers) — different product; recorded as ambiguity C15.

## Wind gaps found [O] and shipped in this change

| Shiply pattern | Wind before | Now |
|---|---|---|
| In-flight recipient edit | Booking-time only | `POST /api/orders/:id/recipient` (sender-only, validated, conditional update) + order-screen edit fields |
| Return/resend request during delivery | Driver exception + admin decide only | `POST /api/orders/:id/return-request` (sender, parcel, at_pickup/in_transit/on_hold, idempotent, `return_requested_at` v56/SQLite additive) + screen action/state |
| Search + classify parcels | Period + service filters only | Orders search (recipient name/phone, cities, code) + moving/returned counts strip |
| Balance + counts dashboard | No counts | Counts strip shipped; **balance differs**: Wind is cash-settlement (`SPEC-cash-settlement.md`), no prepaid sender balance — skip by model, not oversight |
| Arriving/returning invoices | Receipts for completed orders (`src/app/receipt/[id].tsx`) | Unchanged; per-parcel invoice generation for in-flight parcels deferred (needs invoicing rules, money-adjacent — spec first) |

## Inferences [I]

- Shiply's sender model is account-balance prepaid; Wind's is
  cash-on-pickup/delivery with commission settlement. Porting the
  *operations* (edit/return/search) fits; porting the *balance* does not
  without a payments decision (ledger C13).

## Unknowns [U]

- Price-edit during delivery: listing claims it [O-as-listing]; Wind
  deliberately does **not** allow fare edits post-quote (change-destination
  has its own accept dance, `SPEC-change-destination.md`) — phone/name
  edit only. Whether price edit should exist is an owner decision.
- UK Shiply patterns (C15); server rules (C14); split code (C16).

## Tests

`tests/order-recipient-return.test.mjs` (sender-only edit, validation,
clearing, pickup-gated idempotent return, finished-order closure) +
`tests/recipient.test.mjs` regression. Both registered in the gate.
