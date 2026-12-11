# Shiply gap report (Ember 1.1 max, fallback from SubQ which returned no result) — 11 Dec 2026

## Gaps
| id | capability | competitor evidence | Wind today | SRS | value | gates | size | verdict |
|---|---|---|---|---|---|---|---|---|
| G-S-01 | Favourite recipients, one-tap pick | v1.8530 `additional-name` [O]; Dec UI [U] | missing (grep favourite/recent recipient none); saved places are places `src/model.ts:75-77`, `src/app/book.tsx:235` | SHIP-02 N | High | none | S | adapt: presets from past orders |
| G-S-02 | Scan parcel QR/barcode to look up; QR identity | Dec ML Kit `GmsBarcodeScanningDelegateActivity` [O]; Nov `/parcels/findByQRCode` [O] | missing (grep findByQR/barcode none); numeric code `server/main.ts:3346`, `src/model.ts:674`; digit proofs `server/main.ts:413-415,4023-4024` | SHIP-06 N | High | native | M | adapt: scan-to-lookup first, label second |
| G-S-03 | Public status from short code link `/p/<code>` | Dec manifest https `/p` intent filters, 10 domains [O] | partial: token share `server/main.ts:3295-3336`, `src/app/track/[token].tsx:44`; no code lookup | TRK-04 P | Med | none | S | adapt: code lookup beside token |
| G-S-04 | Attempt 1/2/3 sub-state, cap 3 then return | Nov `attempttodeliver_three_step` [O]; cap [I] | partial: attempt counted `server/domain/custody.ts:70-75`, `server/main.ts:430-431`; no cap/sender step | SHIP-08 N | Med | schema | S | adapt |
| G-S-05 | Per-parcel money differences expected vs collected | Nov `/app/*/financial-differences` routes [O]; math [I] | partial: door cash + variance `server/main.ts:3975,4007-4009,425`; ledger `server/domain/ledger.ts:144-174`; no sender view | SHIP-11 E; DRV-09 P | High | money | M | adapt: read-only from ledger |
| G-S-06 | Invoice for arriving/returning parcel | listing C8 [O-listing]; probe 0 [U] | partial: receipts for completed only; grep invoice none | TRK-13 N (G-LEGAL) | Med | legal+money | M | adapt: statement spec (SPEC-parcel-inflight-statement.md) |
| G-S-07 | Prepaid sender balance on home | listing C8 | missing by design (cash settlement) `server/domain/ledger.ts:114-117,194` | none | Low | money | L | skip (D-1 cash; G-PAY) |
| G-S-08 | Order type Pay/Buy/Return/Replace + collected cash at booking | Nov `is_payment_parcel` + order-type strings [O] | partial: goods-COD server behind `WIND_GOODS_COD` `server/domain/payments.ts:29,67-68,216-227`; no sender UI; only cash payer `server/main.ts:2811,2868` | SHIP-12 E-off | High | money | M | adapt: sender UI on gated path |
| G-S-09 | Card payment, sender covers card commission | Nov `save-paymentCard`, `enable-visa-commision` [O] | missing; D-1 cash only | none (G-PAY) | Low now | provider+money | L | skip for pilot |
| G-S-10 | Guest parcel without account | Nov `/auth/guest-parcel` [O]; semantics [I] | missing (grep guest none); recipient-side no-account only `server/main.ts:3295-3347` | SHIP-13 P | Med | none (auth) | M | adapt: phone-verified guest |
| G-S-11 | Drafts + 7-day deleted-parcel recovery | Nov `createParcelDraft`, "stored for 7 days" [O] | missing; quotes scrubbed `server/main.ts:1713` | none | Low-Med | schema | S | adapt: persisted draft first |
| G-S-12 | Driver free-text note (≥10 chars) on custody scan | Nov "Driver Notes … at least 10 characters" [O] | partial: typed reasons (SHIP-07 E); 10-char attestation elsewhere `server/main.ts:5385` | SHIP-07 E | Med | none | XS | adapt |
| G-S-13 | Biometric app lock | Dec perms `USE_BIOMETRIC`, `USE_FINGERPRINT` [O] | missing (grep biometric/localauthentication none) | none | Low | native | S | adapt behind a setting |
| G-S-14 | Receive preferences | Nov `receive_preferences.*` [O]; meaning [I] | missing | none | Low | none | S | skip (unverified meaning) |
| G-S-15 | Edit package price in flight | listing C8 | missing by design (`server/domain/destination-change.ts:10,132`) | none | Low | money | M | skip (owner rule) |
| G-S-16 | Sender sees custody chain in app | Nov custody vocabulary [O]; behaviour [I] | partial: server chain `server/domain/custody.ts:8-10,26` (`GET /api/orders/:id/custody`); no sender screen verified | SHIP-10 P | Med | design | S | adapt: read-only custody on order screen |

## Already in Wind (false gaps)
In-flight recipient edit `server/domain/order-recipient.ts:25`; return request `order-recipient.ts:40` + `sqlite-schema.ts:256`; search+counts `src/app/(customer)/orders.tsx:23,35-38,47-48`; same-day attribute refused when scheduled `server/domain/priority.ts:10,16`, `src/app/book.tsx:1062`; custody scans server `custody.ts:8-10,26`; door cash variance `server/main.ts:3975,4007-4009`; public tracking token `server/main.ts:3302-3347`, `src/app/track/[token].tsx:44`; push `server/push.ts:93`; landmark-first addresses `src/app/book.tsx:235,259-260`; pickup/delivery codes with lockout `server/main.ts:413-415,4023-4024`.

## Unknowns
RN JS bundle not in Dec evidence (sender home, courier board, chat, ratings, earnings, documents, shifts) [U]; server pricing/commission/dispatch/invoice [U]; permission purposes (SYSTEM_ALERT_WINDOW, RECORD_AUDIO, DETECT_SCREEN_CAPTURE, SCHEDULE_EXACT_ALARM) [U]; Nov substrings = vocabulary not behaviour; Wind client offline-queue UX not verified.

## Top 10
G-S-01, G-S-08, G-S-02, G-S-05, G-S-04, G-S-16, G-S-10, G-S-06, G-S-03, G-S-11.

COVERAGE: Dec summary + raw report/package/components; shiply.md; Nov STUDY/SPEC/REA-GAP-FIX/VERIFY-PARCEL/REA-SHIPLY-EVIDENCE/LEDGER/CROSS-APP. Not read: RN bundle, split APKs.

## Lead verification (Claude, in code at 93d082ff)
- G-S-16 REJECTED (false gap): sender custody chain exists — `src/custody.tsx:1-12` (SHIP-10 "for the sender and support"), shown at `src/app/order/[id].tsx:851` for customer/admin on parcel/freight.
- G-S-04 NARROWED: the sender already sees the attempt number (`src/custody.tsx:35`, `c.custodyAttempt`; counted in `server/domain/custody.ts:70-75`). Only the cap (max attempts, then return) is missing.
- G-S-02 confirmed: no barcode/camera module in `package.json` or `src/` (adds a native module → new runtime, see P5).
- G-S-04 REJECTED on recheck (Codex Hub, 11 Dec): the cap exists. A fourth reattempt is refused with `reattempt_limit` (`server/main.ts:4132-4133`); row 9's "no cap" is superseded.
- G-S-01 evidence tag: `additional-name` is an observed identifier, but one-tap recipient history is inferred, so the capability is [I], not [O] (row 6).
- Code lockouts: pickup `server/main.ts:4025-4029`, delivery `server/main.ts:3991-3997` (the false-gap line above cites older anchors).
