# Q1 source inventory · 0ec1ee44

18 December 2026. Source references only unless the [evidence log](evidence.md) records execution. The [audit matrix](systematic-quality-audit.md) defines the full states and device grid. A dash marks a missing literal match. Dynamic callers and shared helpers need tracing before treating a surface as unused.


## Screens and entry points

Every row includes cold and returning entry, language/direction change, 200% text, interruption and Back. For data screens add loading, empty, partial, success, stale, offline, timeout, permission denial, expired session, forbidden, missing, conflict, server failure and retry. Q3 owns shell entries. Q4–Q8 own their respective journeys. Use `npm run screens -- --only=<id>` for listed IDs. Where absent use the named manual case on the physical OPPO after C74. Root guard is src/app/_layout.tsx. A route can use shared transport beyond its direct references.

| Source under src/app | Owner and guard | Extra states | Entry or caller | Screen ID or manual case | Direct path candidates |
|---|---|---|---|---|---|
| `(customer)/_layout` | Q3 shell | restore, wrong role, back | (customer) navigator | manual (customer)/_layout | — |
| `(customer)/account` | Q5 customer | empty, active, updated | (customer) navigator | manual (customer)/account | — |
| `(customer)/index` | Q5 customer | empty, active, updated | (customer) navigator | home | /drivers/nearby, /me/places, /orders, /places/nearby, /roads |
| `(customer)/orders` | Q5 customer | empty, active, updated | (customer) navigator | orders, orders-night | /orders |
| `+native-intent` | Q3 shell | cold link, malformed, replay | OS share | manual +native-intent | — |
| `_layout` | Q3 shell | restore, wrong role, back | root stack | manual _layout | — |
| `admin/_layout` | Q3 shell | restore, wrong role, back | admin navigator | admin-desktop, admin-desktop-night | /admin/stats |
| `admin/approvals` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-approvals, admin-approvals-desktop | /admin/merchants, /admin/place-suggestions, /admin/stats, /admin/subscriptions, /admin/subscriptions/:id, /admin/users, /admin/users/:id/approve |
| `admin/cash` | Q8 staff | search, paging, role change, confirm | admin navigator | manual admin/cash | /admin/cash, /admin/cash/:id/resolve, /admin/cash/commands/([^/]+), /admin/cash/pending |
| `admin/index` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-dashboard | /admin/approvals, /admin/stats, /admin/support |
| `admin/merchants` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-shops | /admin/merchants, /admin/merchants/:id, /admin/merchants/:id/payout, /admin/shop/attention |
| `admin/more` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-more | /admin/cash, /admin/merchants, /admin/settings, /admin/users |
| `admin/orders` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-orders | /admin/disputes, /admin/disputes/:id/resolve, /admin/incidents, /admin/incidents/:id/resolve, /orders |
| `admin/places` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-places | /admin/place-suggestions |
| `admin/settings` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-settings | /admin/promos, /admin/promos/:id/deactivate, /admin/settings, /me, /roads |
| `admin/subscriptions` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-subscriptions | /admin/subscriptions, /admin/subscriptions/:id |
| `admin/support` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-support, admin-support-desktop | /admin/support, /admin/support/:id, /admin/support/:id/close, /admin/support/:id/reopen, /admin/support/:id/reply, /admin/support/:id/tags, /admin/support/tags |
| `admin/users` | Q8 staff | search, paging, role change, confirm | admin navigator | admin-users | /admin/users, /admin/users/:id/identity-check, /admin/users/:id/identity-code, /admin/users/:id/password |
| `auth` | Q4 guest/shared | register, sign in, recovery, wrong/expired code | welcome | sign-in, sign-up, sign-up-customer | /auth/entra, /auth/login, /auth/options, /auth/register, /auth/reset, /auth/reset/code, /auth/reset/link, /auth/reset/link/code |
| `book` | Q5 customer | permission, pin, stale quote, edit, replay | home, order, receipt | book-again, book-calculating, book-freight, book-parcel, book-pin, book-ride, book-send-another | /me/places, /me/places/:id, /me/recipients, /me/recipients/remove, /me/referral, /orders, /orders/:id, /orders/commands/([^/]+), /places/resolve-link, /price, /promos/check, /roads |
| `captain-apply` | Q4 profile | apply, pending, rejected | profiles | manual captain-apply | /captain/application |
| `driver/_layout` | Q3 shell | restore, wrong role, back | driver navigator | manual driver/_layout | — |
| `driver/account` | Q6 captain | offline, busy, custody, reconnect | driver navigator | manual driver/account | — |
| `driver/earnings` | Q6 captain | offline, busy, custody, reconnect | driver navigator | driver-earnings, driver-earnings-night | /driver/cash, /driver/cash/:id/confirm, /driver/earnings |
| `driver/index` | Q6 captain | offline, busy, custody, reconnect | driver navigator | driver-idle, driver-jobs, driver-jobs-night, driver-offer-range, driver-pending | /driver/earnings, /driver/heading, /driver/presence, /jobs, /jobs/:id/accept, /jobs/:id/offer, /offers/([0-9a-f-]{36})/decline, /orders/:id, /roads |
| `driver/trips` | Q6 captain | offline, busy, custody, reconnect | driver navigator | driver-run-sheet, driver-trips | /orders |
| `help` | Q4 guest/shared | signed out, password, tour | root stack | help | /auth/options, /orders |
| `merchant/_layout` | Q3 shell | restore, wrong role, back | merchant navigator | manual merchant/_layout | — |
| `merchant/account` | Q7 shop profile | disabled, open, busy, rejected | merchant navigator | manual merchant/account | /merchant |
| `merchant/catalogue` | Q7 shop profile | disabled, open, busy, rejected | merchant navigator | merchant-catalogue | /merchant, /merchant/catalogue, /merchant/items, /merchant/items/:id |
| `merchant/index` | Q7 shop profile | disabled, open, busy, rejected | merchant navigator | merchant-inbox | /merchant, /merchant/apply, /merchant/catalogue, /merchant/orders |
| `merchant/order/[id]` | Q7 shop profile | disabled, open, busy, rejected | merchant inbox | merchant-new-order, merchant-preparing | /merchant, /merchant/catalogue, /merchant/orders/:id/accept, /merchant/orders/:id/extend, /merchant/orders/:id/lines/:line, /merchant/orders/:id/preparing, /merchant/orders/:id/ready, /merchant/orders/:id/reject, /orders/:id, /orders/:id/shop/rate |
| `merchant/shop` | Q7 shop profile | disabled, open, busy, rejected | merchant navigator | merchant-settings | /merchant |
| `order/[id]` | Q5 signed in | search, offers, pickup, proof, cancel, return | orders, trips, push | admin-order, driver-order, driver-order-night, order-done, order-live, order-parcel-live, order-scheduled, order-searching, shop-on-hold | /admin/orders/:id/block-review, /admin/orders/:id/pickup-pay-review, /admin/orders/:id/proof-reset, /admin/orders/:id/resolve, /jobs/:id/accept, /orders/:id/advance, /orders/:id/arrive, /orders/:id/cancel, /orders/:id/dispatch/retry, /orders/:id/dispute, /orders/:id/exception, /orders/:id/live, /orders/:id/messages, /orders/:id/offers/:driver/accept, /orders/:id/offers/:driver/decline, /orders/:id/pickup, /orders/:id/pickup/decision, /orders/:id/rate, /orders/:id/recipient, /orders/:id/release, /orders/:id/resend-request, /orders/:id/return-request, /orders/:id/ride/grace-extension, /orders/:id/ride/no-show, /orders/:id/schedule, /orders/:id/share, /orders/:id/share/revoke, /roads |
| `place-suggest` | Q5 customer | empty, active, updated | root stack | manual place-suggest | — |
| `places` | Q5 customer | create, edit, hardware Back | root stack | manual places | /me/places, /me/places/:id |
| `profile` | Q4 profile | empty, active, updated | root stack | profile | /driver/ride-offer-settings, /me, /me/email, /me/email/challenge, /me/email/code, /me/email/link, /me/email/link/confirm, /me/email/verify |
| `profiles` | Q4 profile | switch, busy, locked | root stack | profiles | /merchant, /session/notifications, /session/other-phones |
| `receipt/[id]` | Q5 signed in | receipt, reorder, unauthorized | order | driver-receipt, receipt | /orders/:id, /orders/:id/rate |
| `roads` | Q5 signed in | empty, active, updated | root stack | manual roads | /admin/roads, /admin/roads/:id/place, /admin/roads/:id/remove, /roads, /roads/:id/report |
| `shop/[id]` | Q7 customer | hidden, enabled, stale stock | shop list | shop-store | /shop/merchants/:id |
| `shop/cart` | Q7 customer | change quantity, submit, replay | store | shop-cart | /me/places, /orders, /orders/:id, /orders/commands/([^/]+), /shop/merchants/:id |
| `shop/index` | Q7 customer | hidden, enabled, stale stock | shop navigator | shop-list | /shop/merchants |
| `support` | Q5 signed in | empty, active, updated | root stack | support | /support/messages, /support/thread |
| `tour` | Q4 guest/shared | each slide, swipe both ways, skip, finish | help | tour | — |
| `track/[token]` | Q5 public | fresh, stale, uppercase, revoked | public link | track | /track/([a-f0-9]{64}), /track/([a-f0-9]{64})/eta, /track/([a-f0-9]{64})/live |
| `wallet` | Q5 customer | ledger, pending, refund | root stack | manual wallet | /me/wallet |
| `welcome` | Q4 guest/shared | new user, start, rotate | root guard | welcome | — |

## Q1.1b dynamic caller and booking-write trace

This slice traces the highest-risk customer command from the UI through the API boundary and both database receipt tables. It does not close the full endpoint inventory.

The direct literal extraction is recorded in [q1-direct-callers.md](q1-direct-callers.md). It found 32 direct UI API calls across 26 normalized paths and 274 route declarations across 253 normalized paths. Thirty route declarations match a direct caller. The remaining template and helper-mediated action families are reconciled in [q1-action-family-matrix.md](q1-action-family-matrix.md). State, worker, schema, index and executable-result reconciliation remains open in Q1.1.

| UI caller | Request | Server seam | Durable effect | Replay or race evidence |
|---|---|---|---|---|
| `src/app/book.tsx` submit | `POST /api/orders` with `requestId`, payload hash and command deadline | `server/main.ts` booking route, `readBookingReceipt`, customer-demand lock, quote/routing validation | `orders` plus exactly one `order_commands` row, or one `order_command_rejections` row for a terminal refusal | `booking-retry-receipt.test.mjs`, `pg-booking-races.mjs` |
| `src/app/book.tsx` pending recovery | `GET /api/orders/commands/:requestId` | `server/domain/booking-receipts.ts`, account-owned receipt lookup | committed order ID, terminal rejection, or unknown absence | same SQLite and PostgreSQL suites |
| `src/app/book.tsx` retry after transport failure | same `POST /api/orders` and same request ID | replay checks authority before returning a stored result, then compares payload hash | no duplicate order or ledger effect | SQLite committed-receipt, expired-replay and searching-cap cases |
| `src/app/book.tsx` release saved command | client storage clear after a durable absence | `pendingOutcome` only permits release for an explicit terminal absence | local draft remains editable; unknown receipt stays locked | `booking-retry-receipt.test.mjs` pending-outcome assertions |

The trace found no unguarded second booking path in the customer screen. The remaining action-level caller and write mapping is recorded in [q1-action-family-matrix.md](q1-action-family-matrix.md). Those rows retain their evidence tier and blocker until the focused commands execute in Q2–Q13.

## API boundaries

Q10 owns all method/path pairs. Run `npm run test:contracts` for the frozen anonymous status below, then `npm test -- --filter=authz-matrix` for role checks. Q11 owns side effects, Q12 SQLite and Q13 PostgreSQL. For each row validation, permission and scope beyond the anonymous boundary, error/retry envelope and durable effects remain unverified until individual assertions are linked. Check replay and conflict for writes, paging and stale reads for collections. Literal file matches are leads, may share verbs or navigation paths and do not prove an exchange. Installed role hints come from endpoints.json. Additive packet names identify the owning protocol, not roles. Use the current source line for each guard.

| Method and path | Handler | Anonymous status | Role or packet | src literal candidates | Registered test path candidates or baseline suites |
|---|---|---|---|---|---|
| `POST /api/admin/approvals` | server/domain/ops.ts:108 | 401 | WP15 | app/admin/index.tsx | cash.test.mjs, ops-sqlite.mjs, ops.mjs, pg-cash.mjs |
| `POST /api/admin/approvals/:id/decide` | server/domain/ops.ts:109 | 401 | WP15 | — | ops-sqlite.mjs, ops.mjs, pg-cash.mjs |
| `GET /api/admin/cash` | server/main.ts:5061 | 401 | admin | app/admin/cash.tsx, app/admin/more.tsx | admin-review.test.mjs, authz-matrix.test.mjs, cash.test.mjs, courier-block.test.mjs, credit.test.mjs, pg-cash.mjs |
| `POST /api/admin/cash/:id/resolve` | server/domain/cash-ops.ts:39 | 401 | T25-cash-ops | app/admin/cash.tsx | admin-review.test.mjs, cash.test.mjs, commands.mjs, pg-cash.mjs |
| `POST /api/admin/cash/adjustment` | server/main.ts:5157 | 401 | admin | — | admin-review.test.mjs, cash.test.mjs, courier-block.test.mjs, credit.test.mjs, events.mjs, ledger.mjs, pg-cash.mjs, promo.test.mjs, push-server.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/admin/cash/commands/([^/]+)` | server/domain/cash-receipts.ts:15 | 401 | a01-admin-cash-receipts | app/admin/cash.tsx | admin-review.test.mjs, cash.test.mjs, pg-cash.mjs |
| `GET /api/admin/cash/pending` | server/domain/cash-ops.ts:31 | 401 | T25-cash-ops | app/admin/cash.tsx | admin-review.test.mjs, pg-cash.mjs |
| `POST /api/admin/cash/remittance` | server/main.ts:5156 | 401 | admin | — | admin-review.test.mjs, cash.test.mjs, commands.mjs, contracts.test.mjs, credit.test.mjs, ledger.mjs, pg-cash.mjs, pg-contracts.mjs, profile-switching.test.mjs, push-server.test.mjs, shop-flow.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/admin/disputes` | server/main.ts:3552 | 401 | admin | app/admin/orders.tsx | credit.test.mjs, exceptions.test.mjs, push-server.test.mjs |
| `POST /api/admin/disputes/:id/resolve` | server/main.ts:3559 | 401 | admin | app/admin/orders.tsx | credit.test.mjs, exceptions.test.mjs, push-server.test.mjs |
| `GET /api/admin/eligibility` | server/domain/eligibility.ts:479 | 401 | WP05 | — | coverage.mjs |
| `POST /api/admin/eligibility` | server/domain/eligibility.ts:487 | 401 | WP05 | — | coverage.mjs |
| `POST /api/admin/eligibility/areas` | server/domain/eligibility.ts:497 | 401 | WP05 | — | coverage.mjs |
| `POST /api/admin/eligibility/checks` | server/domain/eligibility.ts:555 | 401 | WP05 | — | eligibility.mjs |
| `POST /api/admin/eligibility/drivers/:id` | server/domain/eligibility.ts:539 | 401 | WP05 | — | — |
| `POST /api/admin/eligibility/orders/:id` | server/domain/eligibility.ts:580 | 401 | WP05 | — | — |
| `POST /api/admin/eligibility/orders/:id/recovery` | server/domain/eligibility.ts:668 | 401 | WP05 | — | pg-cash.mjs |
| `POST /api/admin/eligibility/routes` | server/domain/eligibility.ts:507 | 401 | WP05 | — | — |
| `POST /api/admin/eligibility/vehicles` | server/domain/eligibility.ts:521 | 401 | WP05 | — | — |
| `PATCH /api/admin/eligibility/vehicles/:id` | server/domain/eligibility.ts:528 | 401 | WP05 | — | dispatch-races.mjs, dispatch.mjs, eligibility-review.mjs, eligibility.mjs |
| `GET /api/admin/incidents` | server/main.ts:3630 | 401 | admin | app/admin/orders.tsx | contracts.test.mjs, courier-block.test.mjs, driver-recovery-api.test.mjs, pg-contracts.mjs, pooling.test.mjs, push-server.test.mjs, ride-lifecycle.mjs, safety.test.mjs, shop-flow.test.mjs, solid-ground-regressions.test.mjs |
| `POST /api/admin/incidents/:id/resolve` | server/main.ts:3641 | 401 | admin | app/admin/orders.tsx | contracts.test.mjs, courier-block.test.mjs, driver-recovery-api.test.mjs, pg-contracts.mjs, pooling.test.mjs, push-server.test.mjs, ride-lifecycle.mjs, safety.test.mjs, shop-flow.test.mjs |
| `GET /api/admin/ledger` | server/domain/ledger.ts:201 | 401 | WP13-ledger | — | ledger-sqlite.mjs, ledger.mjs |
| `POST /api/admin/ledger/import` | server/domain/ledger.ts:200 | 401 | WP13-ledger | — | ledger-sqlite.mjs, ledger.mjs, pg-cash.mjs |
| `GET /api/admin/merchants` | server/domain/shop.ts:1144 | 401 | shop-delivery | app/admin/approvals.tsx, app/admin/merchants.tsx, app/admin/more.tsx | wire-contracts.test.mjs |
| `POST /api/admin/merchants/:id` | server/domain/shop.ts:1153 | 401 | shop-delivery | app/admin/merchants.tsx | order-payment-method.test.mjs, pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, requeue-price-ceiling.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs |
| `POST /api/admin/merchants/:id/payout` | server/domain/shop.ts:1178 | 401 | shop-delivery | app/admin/merchants.tsx | shop-flow.test.mjs |
| `GET /api/admin/office` | server/domain/office.ts:80 | 401 | ship-office-returns | office-ui.tsx | custody.test.mjs |
| `POST /api/admin/orders/:id/arrival/override` | server/domain/ride-lifecycle.ts:346 | 401 | WP11 | — | ride-lifecycle-sqlite.mjs, ride-lifecycle.mjs |
| `POST /api/admin/orders/:id/assign` | server/domain/admin-assign.ts:64 | 401 | WP-02-admin-assign | admin-assign.tsx | admin-assign.test.mjs, eligibility.mjs, pooling.test.mjs, requeue-price-ceiling.test.mjs |
| `GET /api/admin/orders/:id/assignable-drivers` | server/domain/admin-assign.ts:42 | 401 | WP-02-admin-assign | admin-assign.tsx | admin-assign.test.mjs, eligibility.mjs, pooling.test.mjs |
| `POST /api/admin/orders/:id/block-review` | server/domain/block-review.ts:6 | 401 | DRV-17 | app/order/[id].tsx | courier-block.test.mjs, pg-cash.mjs, ride-lifecycle.mjs, shop-flow.test.mjs |
| `POST /api/admin/orders/:id/boarding-reset` | server/domain/ride-lifecycle.ts:347 | 401 | WP11 | — | journey.mjs, ride-lifecycle-sqlite.mjs, ride-lifecycle.mjs |
| `GET /api/admin/orders/:id/office` | server/domain/office.ts:68 | 401 | ship-office-returns | office-ui.tsx | capacity.mjs, courier-block.test.mjs, custody.test.mjs, profile-switching.test.mjs, shop-flow.test.mjs |
| `POST /api/admin/orders/:id/office` | server/domain/office.ts:41 | 401 | ship-office-returns | office-ui.tsx | capacity.mjs, courier-block.test.mjs, custody.test.mjs, profile-switching.test.mjs, shop-flow.test.mjs |
| `POST /api/admin/orders/:id/pickup-pay-review` | server/domain/pickup-pay-review.ts:7 | 401 | DRV-18 | app/order/[id].tsx | api.test.mjs, courier-block.test.mjs, pg-cash.mjs |
| `POST /api/admin/orders/:id/proof-reset` | server/main.ts:5178 | 401 | admin | app/order/[id].tsx | api.test.mjs, cash.test.mjs, exceptions.test.mjs, pg-review-hardening.mjs, pickup.test.mjs, pooling.test.mjs, push-server.test.mjs |
| `POST /api/admin/orders/:id/resolve` | server/main.ts:4293 | 401 | admin | app/order/[id].tsx | capacity.mjs, cash.test.mjs, contracts.test.mjs, courier-block.test.mjs, custody.test.mjs, driver-multi-recipient.test.mjs, exceptions.test.mjs, order-recipient-return.test.mjs, pg-cash.mjs, pg-contracts.mjs, pickup.test.mjs, push-server.test.mjs, referral.test.mjs, resource-scope.mjs, ride-lifecycle-races.mjs, route.test.mjs, shop-flow.test.mjs, shop-rules.test.mjs |
| `POST /api/admin/orders/:id/shop/cancel` | server/domain/shop.ts:1201 | 401 | shop-delivery | shop-ui.tsx | shop-flow.test.mjs, shop-rules.test.mjs |
| `POST /api/admin/orders/:id/shop/fault` | server/domain/shop.ts:1230 | 401 | shop-delivery | shop-ui.tsx | shop-rules.test.mjs |
| `POST /api/admin/orders/:id/shop/lines/:line/remove` | server/domain/shop.ts:764 | 401 | shop-delivery | shop-ui.tsx | shop-flow.test.mjs |
| `POST /api/admin/orders/:id/shop/refund` | server/domain/shop.ts:1263 | 401 | shop-delivery | shop-ui.tsx | shop-rules.test.mjs |
| `POST /api/admin/orders/:id/shop/reset-pickup` | server/domain/shop.ts:1294 | 401 | shop-delivery | shop-ui.tsx | shop-flow.test.mjs |
| `POST /api/admin/orders/:id/shop/unsellable` | server/domain/shop.ts:1242 | 401 | shop-delivery | shop-ui.tsx | shop-rules.test.mjs |
| `POST /api/admin/phone/mappings` | server/domain/phone-identity.ts:462 | 401 | WP06 | — | phone-identity-deletion.mjs, phone-identity.mjs |
| `GET /api/admin/phone/review` | server/domain/phone-identity.ts:461 | 401 | WP06 | — | phone-identity-authority.mjs, phone-identity.mjs |
| `GET /api/admin/place-suggestions` | server/domain/place-contributions.ts:188 | 401 | WP18-place-contributions | app/admin/approvals.tsx, app/admin/places.tsx | admin-places-error.test.mjs, place-contributions.test.mjs |
| `POST /api/admin/place-suggestions/:id/approve` | server/domain/place-contributions.ts:225 | 401 | WP18-place-contributions | — | pg-contracts.mjs, place-contributions.test.mjs, place-withdrawals.test.mjs |
| `POST /api/admin/place-suggestions/:id/decision` | server/domain/place-contributions.ts:227 | 401 | WP18-place-contributions | — | — |
| `POST /api/admin/place-suggestions/:id/hide` | server/domain/place-contributions.ts:226 | 401 | WP18-place-contributions | — | pg-contracts.mjs, place-contributions.test.mjs |
| `GET /api/admin/place-withdrawals` | server/domain/place-withdrawals.ts:120 | 401 | WP20-place-withdrawals | — | pg-place-withdrawals.mjs, place-withdrawals.test.mjs |
| `POST /api/admin/place-withdrawals` | server/domain/place-withdrawals.ts:128 | 401 | WP20-place-withdrawals | — | pg-place-withdrawals.mjs, place-withdrawals.test.mjs |
| `POST /api/admin/place-withdrawals/:id/restore` | server/domain/place-withdrawals.ts:169 | 401 | WP20-place-withdrawals | — | place-withdrawals.test.mjs |
| `GET /api/admin/promos` | server/main.ts:2086 | 401 | admin | app/admin/settings.tsx | admin-audit.test.mjs, cash.test.mjs, change-destination.test.mjs, credit.test.mjs, offers.test.mjs, pg-cash.mjs, pg-offers.mjs, promo.test.mjs, referral.test.mjs, requeue-price-ceiling.test.mjs, review-fixes.test.mjs |
| `POST /api/admin/promos` | server/main.ts:2087 | 401 | admin | app/admin/settings.tsx | admin-audit.test.mjs, cash.test.mjs, change-destination.test.mjs, credit.test.mjs, offers.test.mjs, pg-cash.mjs, pg-offers.mjs, promo.test.mjs, referral.test.mjs, requeue-price-ceiling.test.mjs, review-fixes.test.mjs |
| `POST /api/admin/promos/:id/deactivate` | server/main.ts:2098 | 401 | admin | app/admin/settings.tsx | admin-audit.test.mjs, promo.test.mjs |
| `POST /api/admin/roads` | server/main.ts:3764 | 401 | admin | app/roads.tsx | admin-audit.test.mjs, change-destination.test.mjs, offers.test.mjs, pg-offers.mjs, quotes.mjs, roads.test.mjs, route-corpus-calibration.test.mjs, route-quality.test.mjs, route.test.mjs |
| `POST /api/admin/roads/:id/place` | server/main.ts:3806 | 401 | admin | app/roads.tsx | quotes.mjs, roads.test.mjs, route.test.mjs |
| `POST /api/admin/roads/:id/remove` | server/main.ts:3813 | 401 | admin | app/roads.tsx | roads.test.mjs, route.test.mjs |
| `GET /api/admin/routing` | server/domain/routing-status.ts:7 | 401 | T05-routing | — | authz-matrix.test.mjs, route.test.mjs |
| `GET /api/admin/runtime` | server/domain/runtime-readiness.ts:105 | 401 | adoption-runtime-policy | — | driver-recovery-api.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `POST /api/admin/settings` | server/main.ts:5737 | 401 | admin | app/admin/more.tsx, app/admin/settings.tsx | admin-assign.test.mjs, admin-audit.test.mjs, admin-review.test.mjs, admin-settings.test.mjs, api.test.mjs, cash-ceiling.test.mjs, cash.test.mjs, change-destination.test.mjs, contracts.test.mjs, credit.test.mjs, journey.mjs, pg-cash.mjs, pg-contracts.mjs, promo.test.mjs, quotes.mjs, referral.test.mjs, requeue-price-ceiling.test.mjs, shop-flow.test.mjs, shop-rules.test.mjs, sqlite-quotes.test.mjs |
| `GET /api/admin/shop/attention` | server/domain/shop.ts:1317 | 401 | shop-delivery | app/admin/merchants.tsx, wire-contracts.ts | shop-flow.test.mjs, shop-rules.test.mjs, wire-contracts.test.mjs |
| `GET /api/admin/staff-actions` | server/domain/ops.ts:110 | 401 | WP15 | — | ops-sqlite.mjs, ops.mjs |
| `POST /api/admin/staff/:id/role` | server/domain/ops.ts:107 | 401 | WP15 | — | ops-sqlite.mjs, ops.mjs, pg-review-hardening.mjs, pg-support-inbox.mjs |
| `GET /api/admin/stats` | server/main.ts:5202 | 401 | admin | app/admin/_layout.tsx, app/admin/approvals.tsx, app/admin/index.tsx | admin-places-error.test.mjs, admin-stats-daily.test.mjs, api.test.mjs, authz-matrix.test.mjs, backup.test.mjs, courier-block.test.mjs, exceptions.test.mjs, pg-dialect.mjs, pg-support-inbox.mjs, pooling.test.mjs, promo.test.mjs, safety.test.mjs, support-inbox.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/admin/subscriptions` | server/main.ts:5698 | 401 | admin | app/admin/approvals.tsx, app/admin/subscriptions.tsx | admin-places-error.test.mjs, api.test.mjs, flow-views.test.mjs, pg-dialect.mjs, phone-ui.test.mjs |
| `POST /api/admin/subscriptions/:id` | server/main.ts:5704 | 401 | admin | app/admin/approvals.tsx, app/admin/subscriptions.tsx | admin-audit.test.mjs, api.test.mjs, pg-dialect.mjs, push-server.test.mjs, registration.test.mjs |
| `GET /api/admin/support` | server/domain/support.ts:175 | 401 | SUPPORT-inbox | app/admin/index.tsx, app/admin/support.tsx | pg-support-inbox.mjs, support-inbox.test.mjs, support-lost-item.test.mjs |
| `GET /api/admin/support/:id` | server/domain/support.ts:218 | 401 | SUPPORT-inbox | app/admin/support.tsx | support-inbox.test.mjs |
| `POST /api/admin/support/:id/close` | server/domain/support.ts:255 | 401 | SUPPORT-inbox | app/admin/support.tsx | support-inbox.test.mjs |
| `POST /api/admin/support/:id/reopen` | server/domain/support.ts:270 | 401 | SUPPORT-inbox | app/admin/support.tsx | support-inbox.test.mjs |
| `POST /api/admin/support/:id/reply` | server/domain/support.ts:220 | 401 | SUPPORT-inbox | app/admin/support.tsx | pg-support-inbox.mjs, pilot50-logic-fixes.test.mjs, support-inbox.test.mjs |
| `POST /api/admin/support/:id/tags` | server/domain/support.ts:284 | 401 | SUPPORT-inbox | app/admin/support.tsx | support-inbox.test.mjs |
| `GET /api/admin/support/tags` | server/domain/support.ts:295 | 401 | SUPPORT-inbox | app/admin/support.tsx | support-inbox.test.mjs, support-lost-item.test.mjs |
| `GET /api/admin/users` | server/main.ts:5303 | 401 | admin | app/admin/approvals.tsx, app/admin/more.tsx, app/admin/users.tsx | admin-places-error.test.mjs, admin-review.test.mjs, api-focus.test.mjs, api.test.mjs, courier-block.test.mjs, deployment.test.mjs, pg-dialect.mjs, pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, registration.test.mjs, unblock-custody.test.mjs |
| `DELETE /api/admin/users/:id` | server/main.ts:5621 | 401 | admin | — | account-profiles.test.mjs, account-status.test.mjs, admin-assign.test.mjs, admin-audit.test.mjs, admin-review.test.mjs, api.test.mjs, authz-matrix.test.mjs, booking-auth.test.mjs, booking-retry-receipt.test.mjs, cash.test.mjs, contracts.test.mjs, courier-block.test.mjs, deployment.test.mjs, dispatch.mjs, email.test.mjs, events.mjs, native-push-sqlite.mjs, native-push.mjs, pg-booking-races.mjs, pg-cash.mjs, pg-contracts.mjs, pg-dialect.mjs, pg-email.mjs, pg-review-hardening.mjs, phone-identity-deletion.mjs, phone-test-state.test.mjs, profile-switching.test.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, review-fixes.test.mjs, ride-lifecycle.mjs, shop-flow.test.mjs, unblock-custody.test.mjs |
| `PATCH /api/admin/users/:id` | server/main.ts:5579 | 401 | admin | — | account-profiles.test.mjs, account-status.test.mjs, admin-assign.test.mjs, admin-audit.test.mjs, admin-review.test.mjs, api.test.mjs, authz-matrix.test.mjs, booking-auth.test.mjs, booking-retry-receipt.test.mjs, cash.test.mjs, contracts.test.mjs, courier-block.test.mjs, deployment.test.mjs, dispatch.mjs, email.test.mjs, events.mjs, native-push-sqlite.mjs, native-push.mjs, pg-booking-races.mjs, pg-cash.mjs, pg-contracts.mjs, pg-dialect.mjs, pg-email.mjs, pg-review-hardening.mjs, phone-identity-deletion.mjs, phone-test-state.test.mjs, profile-switching.test.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, review-fixes.test.mjs, ride-lifecycle.mjs, shop-flow.test.mjs, unblock-custody.test.mjs |
| `POST /api/admin/users/:id` | server/main.ts:5578 | 401 | admin | — | account-profiles.test.mjs, account-status.test.mjs, admin-assign.test.mjs, admin-audit.test.mjs, admin-review.test.mjs, api.test.mjs, authz-matrix.test.mjs, booking-auth.test.mjs, booking-retry-receipt.test.mjs, cash.test.mjs, contracts.test.mjs, courier-block.test.mjs, deployment.test.mjs, dispatch.mjs, email.test.mjs, events.mjs, native-push-sqlite.mjs, native-push.mjs, pg-booking-races.mjs, pg-cash.mjs, pg-contracts.mjs, pg-dialect.mjs, pg-email.mjs, pg-review-hardening.mjs, phone-identity-deletion.mjs, phone-test-state.test.mjs, profile-switching.test.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, review-fixes.test.mjs, ride-lifecycle.mjs, shop-flow.test.mjs, unblock-custody.test.mjs |
| `POST /api/admin/users/:id/approve` | server/main.ts:5580 | 401 | admin | app/admin/approvals.tsx | account-profiles.test.mjs, account-status.test.mjs, active-gps.mjs, admin-assign.test.mjs, admin-audit.test.mjs, api.test.mjs, authz-matrix.test.mjs, cancel-race.test.mjs, cash-ceiling.test.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, commands.mjs, contracts.test.mjs, courier-block.test.mjs, credit.test.mjs, custody.test.mjs, customer-rating.test.mjs, deployment.test.mjs, driver-destination.test.mjs, driver-multi-recipient.test.mjs, driver-recovery-api.test.mjs, driver-scope.test.mjs, events.mjs, exceptions.test.mjs, flow-views.test.mjs, jobs-pagination.test.mjs, live-order-sync.test.mjs, map.test.mjs, native-push-sqlite.mjs, native-push.mjs, offers.test.mjs, order-recipient-return.test.mjs, parcels.test.mjs, pg-cash.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-dialect.mjs, pg-live-commit.mjs, pg-offers.mjs, phone-test-state.test.mjs, pickup-change.test.mjs, pickup.test.mjs, pilot50-logic-fixes.test.mjs, pooling.test.mjs, profile-switching.test.mjs, promo.test.mjs, push-server.test.mjs, quotes-routing.mjs, quotes.mjs, realtime-auth.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, roads.test.mjs, route.test.mjs, safety.test.mjs, schedule.test.mjs, share.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs, sqlite-quotes.test.mjs, sqlite-review.test.mjs, support-lost-item.test.mjs, telemetry-dr-rehearsal.test.mjs, unblock-custody.test.mjs, wallet-contract.test.mjs |
| `POST /api/admin/users/:id/identity-check` | server/main.ts:5688 | 401 | admin | app/admin/users.tsx | email.test.mjs, pg-email.mjs |
| `POST /api/admin/users/:id/identity-code` | server/main.ts:5680 | 401 | admin | app/admin/users.tsx | email.test.mjs, pg-email.mjs |
| `POST /api/admin/users/:id/password` | server/main.ts:5653 | 401 | admin | app/admin/users.tsx | admin-audit.test.mjs, admin-recovery-ui.test.mjs, api.test.mjs, courier-block.test.mjs, deployment.test.mjs, email.test.mjs, native-push.mjs, pg-booking-races.mjs, pg-dialect.mjs, pg-review-hardening.mjs, phone-test-state.test.mjs, registration.test.mjs |
| `POST /api/admin/users/:id/shop-review` | server/domain/shop.ts:1304 | 401 | shop-delivery | — | profile-switching.test.mjs, shop-rules.test.mjs |
| `POST /api/auth/entra` | server/domain/entra.ts:157 | 503 | WP17-entra | app/auth.tsx | entra-exchange.test.mjs, firebase-reset.test.mjs |
| `POST /api/auth/login` | server/main.ts:1134 | 401 | anonymous | app/auth.tsx, session.tsx | account-profiles.test.mjs, account-status.test.mjs, active-gps.mjs, admin-assign.test.mjs, admin-audit.test.mjs, admin-settings.test.mjs, admin-stats-daily.test.mjs, api.test.mjs, authz-matrix.test.mjs, backup.test.mjs, booking-auth.test.mjs, booking-retry-receipt.test.mjs, cancel-race.test.mjs, cash-ceiling.test.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, commands.mjs, contracts.test.mjs, courier-block.test.mjs, credit.test.mjs, custody.test.mjs, customer-rating.test.mjs, db-api.test.mjs, deployment.test.mjs, dispatch-sqlite.mjs, driver-destination.test.mjs, driver-multi-recipient.test.mjs, driver-recovery-api.test.mjs, driver-scope.test.mjs, driver-signup-alert.test.mjs, eligibility.mjs, email.test.mjs, entra-exchange.test.mjs, events.mjs, exceptions.test.mjs, firebase-reset.test.mjs, flow-views.test.mjs, jobs-pagination.test.mjs, ledger-sqlite.mjs, live-order-sync.test.mjs, map.test.mjs, native-push-sqlite.mjs, native-push.mjs, offers.test.mjs, opencode.test.mjs, ops-sqlite.mjs, order-payment-method.test.mjs, order-recipient-return.test.mjs, parcel-piece-count.test.mjs, parcels.test.mjs, payments-sqlite.mjs, pg-booking-races.mjs, pg-cash.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-dialect.mjs, pg-email.mjs, pg-live-commit.mjs, pg-offers.mjs, pg-place-withdrawals.mjs, phone-identity-deletion.mjs, phone-identity-recovery.mjs, phone-identity.mjs, phone-provider.mjs, phone-test-state.test.mjs, pickup-change.test.mjs, pickup.test.mjs, pilot50-logic-fixes.test.mjs, place-contributions.test.mjs, place-withdrawals.test.mjs, pooling.test.mjs, profile-switching.test.mjs, profiles-focus-refresh.test.mjs, promo.test.mjs, push-server.test.mjs, quotes-routing.mjs, quotes.mjs, realtime-auth.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, resource-scope-sqlite.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, ride-lifecycle-sqlite.mjs, roads.test.mjs, route-corpus-calibration.test.mjs, route-quality.test.mjs, route.test.mjs, safety.test.mjs, schedule.test.mjs, session-idle.test.mjs, share.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs, sqlite-quotes.test.mjs, sqlite-review.test.mjs, support-inbox.test.mjs, support-lost-item.test.mjs, telemetry-dr-rehearsal.test.mjs, unblock-custody.test.mjs, wallet-contract.test.mjs |
| `POST /api/auth/logout` | server/main.ts:1542 | 401 | customer, driver, admin | session.tsx | active-gps.mjs, admin-audit.test.mjs, api.test.mjs, booking-auth.test.mjs, contracts.test.mjs, courier-block.test.mjs, db-api.test.mjs, deployment.test.mjs, driver-presence-api.mjs, events.mjs, firebase-reset.test.mjs, map.test.mjs, native-push-sqlite.mjs, native-push.mjs, pg-booking-races.mjs, pg-contracts.mjs, pg-review-hardening.mjs, phone-identity-authority.mjs, presence.mjs, profile-switching.test.mjs, push-server.test.mjs, realtime-auth.mjs, registration.test.mjs, session-recovery.test.mjs |
| `GET /api/auth/options` | server/main.ts:1056 | 200 | anonymous | app/auth.tsx, app/help.tsx | api.test.mjs, courier-block.test.mjs, deployment-probe.test.mjs, deployment.test.mjs, email.test.mjs, firebase-reset.test.mjs, pg-email.mjs, phone-ui.test.mjs, registration.test.mjs |
| `POST /api/auth/phone/recovery/challenges` | server/domain/phone-identity.ts:459 | 400 | WP06 | phone/requests.ts | phone-identity-deletion.mjs, phone-identity-limits.mjs, phone-identity-recovery.mjs, phone-identity.mjs, phone-provider.mjs, review-security-admission.mjs |
| `POST /api/auth/phone/recovery/verify` | server/domain/phone-identity.ts:460 | 400 | WP06 | phone/requests.ts | phone-identity-deletion.mjs, phone-identity-recovery.mjs, phone-identity.mjs |
| `POST /api/auth/register` | server/main.ts:1079 | 400 | anonymous | app/auth.tsx | account-profiles.test.mjs, account-status.test.mjs, active-gps.mjs, admin-assign.test.mjs, admin-audit.test.mjs, admin-settings.test.mjs, admin-stats-daily.test.mjs, api.test.mjs, authz-matrix.test.mjs, backup.test.mjs, booking-auth.test.mjs, booking-retry-receipt.test.mjs, cancel-race.test.mjs, captain-signup.test.mjs, cash-ceiling.test.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, contracts.test.mjs, courier-block.test.mjs, credit.test.mjs, custody.test.mjs, customer-rating.test.mjs, db-api.test.mjs, deployment.test.mjs, driver-destination.test.mjs, driver-multi-recipient.test.mjs, driver-recovery-api.test.mjs, driver-scope.test.mjs, driver-signup-alert.test.mjs, email.test.mjs, entra-exchange.test.mjs, events.mjs, exceptions.test.mjs, firebase-reset.test.mjs, flow-views.test.mjs, jobs-pagination.test.mjs, live-order-sync.test.mjs, map.test.mjs, native-push-sqlite.mjs, native-push.mjs, offers.test.mjs, order-payment-method.test.mjs, order-recipient-return.test.mjs, parcel-piece-count.test.mjs, parcels.test.mjs, pg-booking-races.mjs, pg-cash.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-dialect.mjs, pg-email.mjs, pg-live-commit.mjs, pg-offers.mjs, pg-place-withdrawals.mjs, phone-test-state.test.mjs, phone-ui.test.mjs, pickup-change.test.mjs, pickup.test.mjs, pilot50-logic-fixes.test.mjs, place-contributions.test.mjs, place-withdrawals.test.mjs, places.test.mjs, pooling.test.mjs, profile-switching.test.mjs, promo.test.mjs, push-server.test.mjs, quotes-routing.mjs, quotes.mjs, realtime-auth.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, roads.test.mjs, route-corpus-calibration.test.mjs, route-quality.test.mjs, route.test.mjs, safety.test.mjs, saved-places-edit.test.mjs, schedule.test.mjs, scheduled-unaccepted.test.mjs, session-idle.test.mjs, share.test.mjs, shop-flow.test.mjs, shop-gate.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs, sqlite-quotes.test.mjs, sqlite-review.test.mjs, support-inbox.test.mjs, support-lost-item.test.mjs, unblock-custody.test.mjs, wallet-contract.test.mjs |
| `POST /api/auth/reset` | server/main.ts:1517 | 400 | anonymous | app/auth.tsx | admin-audit.test.mjs, backup.test.mjs, email.test.mjs, firebase-reset.test.mjs, pg-email.mjs, phone-ui.test.mjs |
| `POST /api/auth/reset/code` | server/main.ts:1421 | 503 | anonymous | app/auth.tsx | admin-audit.test.mjs, backup.test.mjs, email.test.mjs, firebase-reset.test.mjs, pg-email.mjs |
| `POST /api/auth/reset/link` | server/domain/firebase-email.ts:178 | 503 | verified-email-reset | app/auth.tsx | firebase-reset.test.mjs, phone-ui.test.mjs |
| `POST /api/auth/reset/link/code` | server/domain/firebase-email.ts:177 | 503 | verified-email-reset | app/auth.tsx | firebase-reset.test.mjs, phone-ui.test.mjs |
| `POST /api/captain/application` | server/domain/session-mode.ts:159 | 401 | F4-account-modes | app/captain-apply.tsx | captain-signup.test.mjs, profile-switching.test.mjs |
| `GET /api/commands/([^/]+)` | server/domain/command-receipts.ts:18 | 401 | command-receipts | — | commands.mjs |
| `GET /api/driver/cash` | server/main.ts:5037 | 401 | driver | app/driver/earnings.tsx | captain-earnings-layout.test.mjs, cash.test.mjs, change-destination.test.mjs, commands.mjs, contracts.test.mjs, courier-block.test.mjs, credit.test.mjs, ledger-sqlite.mjs, payments-sqlite.mjs, pg-cash.mjs, pg-contracts.mjs, pg-dialect.mjs, pg-import.mjs, profile-switching.test.mjs, promo.test.mjs, referral.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `POST /api/driver/cash/:id/confirm` | server/main.ts:5049 | 401 | driver | app/driver/earnings.tsx | captain-earnings-layout.test.mjs, cash.test.mjs, commands.mjs, contracts.test.mjs, credit.test.mjs, ledger.mjs, pg-cash.mjs, pg-contracts.mjs, profile-switching.test.mjs, push-server.test.mjs, shop-flow.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/driver/earnings` | server/main.ts:4876 | 401 | driver | app/driver/earnings.tsx, app/driver/index.tsx | api.test.mjs, cancel-race.test.mjs, captain-night-slice3.test.mjs, cash.test.mjs, contracts.test.mjs, driver-multi-recipient.test.mjs, exceptions.test.mjs, native-push-navigation.test.mjs, pg-cancel-race.mjs, pg-cash.mjs, pg-contracts.mjs, pg-import.mjs |
| `GET /api/driver/eligibility` | server/domain/eligibility.ts:463 | 401 | WP05 | — | eligibility.mjs |
| `POST /api/driver/eligibility/activate` | server/domain/eligibility.ts:470 | 401 | WP05 | — | eligibility-legacy.mjs, eligibility.mjs |
| `POST /api/driver/heading` | server/main.ts:1687 | 401 | driver | app/driver/index.tsx | driver-destination.test.mjs, jobs-pagination.test.mjs, pooling.test.mjs |
| `GET /api/driver/ledger` | server/domain/ledger.ts:202 | 401 | WP13-ledger | — | ledger-sqlite.mjs, ledger.mjs |
| `GET /api/driver/presence` | server/domain/presence.ts:189 | 401 | WP07 | app/driver/index.tsx, driver-presence.ts | dispatch-sqlite.mjs, dispatch.mjs, driver-presence-api.mjs, driver-presence.test.mjs, presence.mjs |
| `POST /api/driver/presence/heartbeat` | server/domain/presence.ts:192 | 401 | WP07 | driver-presence.ts | presence.mjs |
| `POST /api/driver/presence/location` | server/domain/presence.ts:193 | 401 | WP07 | driver-presence.ts | dispatch-races.mjs, pg-pooling.mjs, presence.mjs |
| `POST /api/driver/presence/offline` | server/domain/presence.ts:191 | 401 | WP07 | driver-presence.ts | driver-presence.test.mjs, pg-pooling.mjs, presence.mjs |
| `POST /api/driver/presence/online` | server/domain/presence.ts:190 | 401 | WP07 | driver-presence.ts | dispatch-races.mjs, driver-presence.test.mjs, pg-pooling.mjs, presence.mjs |
| `POST /api/driver/ride-offer-settings` | server/domain/dispatch.ts:571 | 401 | WP10 | app/profile.tsx | dispatch-sqlite.mjs, dispatch.mjs |
| `GET /api/drivers/nearby` | server/domain/nearby.ts:43 | 401 | RIDE-14-nearby-cars | app/(customer)/index.tsx | api-focus.test.mjs, personal-home.test.mjs, pooling.test.mjs |
| `GET /api/health` | server/main.ts:1055 | 200 | anonymous | — | api.test.mjs, commands-sqlite.mjs, commands.mjs, db-api.test.mjs, deployment-probe.test.mjs, registration.test.mjs, runtime-dependencies.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/jobs` | server/main.ts:3820 | 401 | driver | app/driver/index.tsx, wire-contracts.ts | admin-assign.test.mjs, api.test.mjs, authz-matrix.test.mjs, cancel-race.test.mjs, captain-night-slice3.test.mjs, contracts.test.mjs, customer-rating.test.mjs, driver-destination.test.mjs, driver-scope.test.mjs, eligibility-review.mjs, eligibility.mjs, jobs-pagination.test.mjs, journey.mjs, map.test.mjs, offers.test.mjs, order-history-serialization.test.mjs, parcel-piece-count.test.mjs, parcels.test.mjs, payments.mjs, pg-cancel-race.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-jobs-pagination.mjs, pg-offers.mjs, pilot50-logic-fixes.test.mjs, pooling.test.mjs, profile-switching.test.mjs, push-server.test.mjs, quotes.mjs, recipient.test.mjs, registration.test.mjs, resource-scope.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, schedule.test.mjs, shop-flow.test.mjs, sqlite-quotes.test.mjs, sqlite-review.test.mjs |
| `POST /api/jobs/:id/accept` | server/main.ts:3899 | 401 | driver | app/driver/index.tsx, app/order/[id].tsx | active-gps.mjs, admin-assign.test.mjs, api.test.mjs, authz-matrix.test.mjs, cancel-race.test.mjs, capacity.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, commands.mjs, contracts.test.mjs, courier-block.test.mjs, coverage.mjs, credit.test.mjs, custody.test.mjs, customer-rating.test.mjs, dispatch-races.mjs, dispatch-sqlite.mjs, dispatch.mjs, driver-multi-recipient.test.mjs, driver-recovery-api.test.mjs, driver-scope.test.mjs, eligibility-legacy.mjs, eligibility-review.mjs, eligibility.mjs, events.mjs, exceptions.test.mjs, flow-views.test.mjs, jobs-pagination.test.mjs, ledger-sqlite.mjs, ledger.mjs, map.test.mjs, native-push-sqlite.mjs, offers.test.mjs, order-recipient-return.test.mjs, parcel-piece-count.test.mjs, parcels.test.mjs, payments-sqlite.mjs, pg-cancel-race.mjs, pg-cash.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-dialect.mjs, pg-live-commit.mjs, pg-offers.mjs, pickup-change.test.mjs, pickup.test.mjs, pilot50-logic-fixes.test.mjs, pooling.test.mjs, presence.mjs, private-objects.mjs, profile-switching.test.mjs, promo.test.mjs, push-server.test.mjs, quotes.mjs, realtime-auth.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, resource-scope-sqlite.mjs, resource-scope.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, ride-lifecycle-races.mjs, ride-lifecycle-sqlite.mjs, ride-lifecycle.mjs, route.test.mjs, safety.test.mjs, schedule.test.mjs, share.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs, sqlite-quotes.test.mjs, sqlite-review.test.mjs, telemetry-dr-rehearsal.test.mjs, unblock-custody.test.mjs |
| `DELETE /api/jobs/:id/offer` | server/domain/offers.ts:25 | 401 | WP19-cash-offers | app/driver/index.tsx | admin-assign.test.mjs, cash-ceiling.test.mjs, driver-scope.test.mjs, eligibility-review.mjs, eligibility.mjs, live-order-sync.test.mjs, offers.test.mjs, parcels.test.mjs, payments.mjs, pg-offers.mjs, pilot50-logic-fixes.test.mjs, pooling.test.mjs, push-server.test.mjs, requeue-price-ceiling.test.mjs, resource-scope.mjs, review-fixes.test.mjs |
| `POST /api/jobs/:id/offer` | server/main.ts:3994 | 401 | driver | app/driver/index.tsx | admin-assign.test.mjs, cash-ceiling.test.mjs, driver-scope.test.mjs, eligibility-review.mjs, eligibility.mjs, live-order-sync.test.mjs, offers.test.mjs, parcels.test.mjs, payments.mjs, pg-offers.mjs, pilot50-logic-fixes.test.mjs, pooling.test.mjs, push-server.test.mjs, requeue-price-ceiling.test.mjs, resource-scope.mjs, review-fixes.test.mjs |
| `POST /api/location` | server/main.ts:4474 | 401 | driver | driver-work.tsx | active-gps-native.test.mjs, active-gps.mjs, api.test.mjs, authz-matrix.test.mjs, contracts.test.mjs, driver-presence-runtime.test.mjs, driver-presence.test.mjs, exceptions.test.mjs, map.test.mjs, parcels.test.mjs, pg-contracts.mjs, pg-live-commit.mjs, pickup.test.mjs, registration.test.mjs, ride-lifecycle-races.mjs, route.test.mjs, safety.test.mjs, share.test.mjs, sqlite-review.test.mjs |
| `POST /api/location/session` | server/domain/active-gps-routes.ts:2 | 401 | WP07-active-gps-test-only | — | active-gps.mjs |
| `GET /api/markets` | server/domain/markets.ts:14 | 200 | horizon1-markets | session.tsx | market-pack.test.mjs, perf-and-ios-pwa.test.mjs, session-recovery.test.mjs |
| `GET /api/markets/([^/]+)` | server/domain/markets.ts:22 | 404 | horizon1-markets | — | — |
| `GET /api/me` | server/main.ts:1556 | 401 | customer, driver, admin | app/admin/settings.tsx, app/profile.tsx, native-push.ts, session.tsx, wire-contracts.ts | account-profiles.test.mjs, account-status.test.mjs, admin-audit.test.mjs, admin-review.test.mjs, admin-settings.test.mjs, api.test.mjs, authz-matrix.test.mjs, backup.test.mjs, cash-ceiling.test.mjs, contracts.test.mjs, db-api.test.mjs, deployment.test.mjs, dispatch.mjs, driver-destination.test.mjs, email.test.mjs, entra-exchange.test.mjs, firebase-reset.test.mjs, native-push-navigation.test.mjs, offers.test.mjs, pg-contracts.mjs, pg-dialect.mjs, pg-email.mjs, pg-import.mjs, pg-offers.mjs, phone-identity.mjs, phone-test-state.test.mjs, pooling.test.mjs, profile-switching.test.mjs, profiles-focus-refresh.test.mjs, registration.test.mjs, session-idle.test.mjs, session-recovery.test.mjs, shop-flow.test.mjs, shop-gate.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `POST /api/me` | server/main.ts:1694 | 401 | customer, driver, admin | app/admin/settings.tsx, app/profile.tsx, native-push.ts, session.tsx, wire-contracts.ts | account-profiles.test.mjs, account-status.test.mjs, admin-audit.test.mjs, admin-review.test.mjs, admin-settings.test.mjs, api.test.mjs, authz-matrix.test.mjs, backup.test.mjs, cash-ceiling.test.mjs, contracts.test.mjs, db-api.test.mjs, deployment.test.mjs, dispatch.mjs, driver-destination.test.mjs, email.test.mjs, entra-exchange.test.mjs, firebase-reset.test.mjs, native-push-navigation.test.mjs, offers.test.mjs, pg-contracts.mjs, pg-dialect.mjs, pg-email.mjs, pg-import.mjs, pg-offers.mjs, phone-identity.mjs, phone-test-state.test.mjs, pooling.test.mjs, profile-switching.test.mjs, profiles-focus-refresh.test.mjs, registration.test.mjs, session-idle.test.mjs, session-recovery.test.mjs, shop-flow.test.mjs, shop-gate.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `POST /api/me/delete` | server/main.ts:1855 | 401 | customer, driver, admin | parts.tsx | account-delete-ui.test.mjs, admin-stats-daily.test.mjs, api.test.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, courier-block.test.mjs, credit.test.mjs, deployment.test.mjs, entra-exchange.test.mjs, exceptions.test.mjs, firebase-reset.test.mjs, native-push.mjs, pg-cash.mjs, pg-dialect.mjs, phone-identity-deletion.mjs, phone-test-state.test.mjs, pickup-change.test.mjs, place-contributions.test.mjs, places.test.mjs, quotes.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, registration.test.mjs, roads.test.mjs, sqlite-quotes.test.mjs, support-inbox.test.mjs |
| `POST /api/me/delete/challenge` | server/domain/entra.ts:158 | 401 | WP17-entra | parts.tsx | entra-exchange.test.mjs |
| `POST /api/me/email` | server/main.ts:1378 | 401 | customer, driver, admin | app/profile.tsx | admin-audit.test.mjs, backup.test.mjs, email.test.mjs, entra-exchange.test.mjs, firebase-reset.test.mjs, pg-dialect.mjs, pg-email.mjs |
| `POST /api/me/email/challenge` | server/domain/firebase-email.ts:174 | 401 | verified-email-reset | app/profile.tsx | entra-exchange.test.mjs |
| `POST /api/me/email/code` | server/main.ts:1365 | 401 | customer, driver, admin | app/profile.tsx | admin-audit.test.mjs, backup.test.mjs, email.test.mjs, firebase-reset.test.mjs, pg-email.mjs |
| `POST /api/me/email/link` | server/domain/firebase-email.ts:175 | 401 | verified-email-reset | app/profile.tsx | firebase-reset.test.mjs, phone-ui.test.mjs |
| `POST /api/me/email/link/confirm` | server/domain/firebase-email.ts:176 | 401 | verified-email-reset | app/profile.tsx | firebase-reset.test.mjs, phone-ui.test.mjs |
| `POST /api/me/email/verify` | server/main.ts:1393 | 401 | customer, driver, admin | app/profile.tsx | admin-audit.test.mjs, backup.test.mjs, email.test.mjs, firebase-reset.test.mjs, pg-email.mjs, phone-ui.test.mjs |
| `POST /api/me/password` | server/main.ts:1717 | 401 | customer, driver, admin | parts.tsx | account-delete-ui.test.mjs, admin-audit.test.mjs, api.test.mjs, email.test.mjs, entra-exchange.test.mjs, native-push.mjs, phone-test-state.test.mjs, profile-switching.test.mjs |
| `POST /api/me/password/challenge` | server/domain/entra.ts:159 | 401 | WP17-entra | parts.tsx | entra-exchange.test.mjs |
| `GET /api/me/phone` | server/domain/phone-identity.ts:456 | 401 | WP06 | phone/requests.ts | phone-identity.mjs, phone-provider.mjs |
| `POST /api/me/phone/challenges` | server/domain/phone-identity.ts:457 | 401 | WP06 | phone/requests.ts | phone-identity-limits.mjs, phone-identity.mjs, phone-provider.mjs, phone-ui.test.mjs |
| `POST /api/me/phone/verify` | server/domain/phone-identity.ts:458 | 401 | WP06 | phone/requests.ts | — |
| `GET /api/me/place-suggestions` | server/domain/place-contributions.ts:154 | 401 | WP18-place-contributions | place-suggestion.tsx | pg-contracts.mjs, place-contributions.test.mjs, place-withdrawals.test.mjs |
| `POST /api/me/place-suggestions` | server/domain/place-contributions.ts:185 | 401 | WP18-place-contributions | place-suggestion.tsx | pg-contracts.mjs, place-contributions.test.mjs, place-withdrawals.test.mjs |
| `GET /api/me/places` | server/main.ts:1919 | 401 | customer | app/(customer)/index.tsx, app/book.tsx, app/places.tsx, app/shop/cart.tsx | personal-home.test.mjs, pg-dialect.mjs, places.test.mjs, saved-places-edit.test.mjs, shop-checkout-retry.test.mjs, wire-contracts.test.mjs |
| `POST /api/me/places` | server/main.ts:1935 | 401 | customer | app/(customer)/index.tsx, app/book.tsx, app/places.tsx, app/shop/cart.tsx | personal-home.test.mjs, pg-dialect.mjs, places.test.mjs, saved-places-edit.test.mjs, shop-checkout-retry.test.mjs, wire-contracts.test.mjs |
| `DELETE /api/me/places/:id` | server/main.ts:1986 | 401 | customer | app/book.tsx, app/places.tsx | google-map-lifecycle.test.mjs, places.test.mjs, saved-places-edit.test.mjs, wire-contracts.test.mjs |
| `PATCH /api/me/places/:id` | server/main.ts:1955 | 401 | customer | app/book.tsx, app/places.tsx | google-map-lifecycle.test.mjs, places.test.mjs, saved-places-edit.test.mjs, wire-contracts.test.mjs |
| `GET /api/me/places/suggestions` | server/domain/place-contributions.ts:155 | 401 | WP18-place-contributions | — | — |
| `POST /api/me/places/suggestions` | server/domain/place-contributions.ts:186 | 401 | WP18-place-contributions | — | — |
| `GET /api/me/recipients` | server/domain/recent-recipients.ts:66 | 401 | rea-recent-recipients | app/book.tsx, wire-contracts.ts | recent-recipients.test.mjs, wire-contracts.test.mjs |
| `POST /api/me/recipients/remove` | server/domain/recent-recipients.ts:74 | 401 | rea-recent-recipients | app/book.tsx, wire-contracts.ts | recent-recipients.test.mjs, wire-contracts.test.mjs |
| `GET /api/me/referral` | server/main.ts:2070 | 401 | customer | app/book.tsx, parts.tsx | booking-session-actions.test.mjs, credit.test.mjs, pg-dialect.mjs, referral.test.mjs |
| `GET /api/me/wallet` | server/domain/wallet.ts:49 | 401 | horizon2-wallet | app/wallet.tsx, parts.tsx, wire-contracts.ts | wallet-contract.test.mjs, wallet-screen.test.mjs, wire-contracts.test.mjs |
| `GET /api/merchant` | server/domain/shop.ts:229 | 401 | shop-delivery | app/merchant/account.tsx, app/merchant/catalogue.tsx, app/merchant/index.tsx, app/merchant/order/[id].tsx, app/merchant/shop.tsx, app/profiles.tsx, native-push.ts, parts.tsx | phone-ui.test.mjs, shop-accept-deadline.test.mjs, shop-gate.test.mjs |
| `POST /api/merchant/apply` | server/domain/shop.ts:204 | 401 | shop-delivery | app/merchant/index.tsx | order-payment-method.test.mjs, pilot50-logic-fixes.test.mjs, pooling.test.mjs, profile-switching.test.mjs, requeue-price-ceiling.test.mjs, shop-flow.test.mjs, shop-gate.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs |
| `GET /api/merchant/catalogue` | server/domain/shop.ts:237 | 401 | shop-delivery | app/merchant/catalogue.tsx, app/merchant/index.tsx, app/merchant/order/[id].tsx | shop-flow.test.mjs |
| `POST /api/merchant/items` | server/domain/shop.ts:243 | 401 | shop-delivery | app/merchant/catalogue.tsx | order-payment-method.test.mjs, pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, requeue-price-ceiling.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs |
| `POST /api/merchant/items/:id` | server/domain/shop.ts:258 | 401 | shop-delivery | app/merchant/catalogue.tsx | phone-ui.test.mjs, shop-flow.test.mjs |
| `GET /api/merchant/orders` | server/domain/shop.ts:702 | 401 | shop-delivery | app/merchant/index.tsx | pilot50-logic-fixes.test.mjs, shop-accept-deadline.test.mjs, shop-flow.test.mjs |
| `POST /api/merchant/orders/:id/accept` | server/domain/shop.ts:712 | 401 | shop-delivery | app/merchant/order/[id].tsx | pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, requeue-price-ceiling.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs |
| `POST /api/merchant/orders/:id/extend` | server/domain/shop.ts:730 | 401 | shop-delivery | app/merchant/order/[id].tsx | shop-rules.test.mjs |
| `POST /api/merchant/orders/:id/lines/:line` | server/domain/shop.ts:756 | 401 | shop-delivery | app/merchant/order/[id].tsx | pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, shop-flow.test.mjs, shop-rules.test.mjs |
| `POST /api/merchant/orders/:id/preparing` | server/domain/shop.ts:746 | 401 | shop-delivery | app/merchant/order/[id].tsx | pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, requeue-price-ceiling.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs |
| `POST /api/merchant/orders/:id/ready` | server/domain/shop.ts:826 | 401 | shop-delivery | app/merchant/order/[id].tsx | pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, requeue-price-ceiling.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs |
| `POST /api/merchant/orders/:id/reject` | server/domain/shop.ts:737 | 401 | shop-delivery | app/merchant/order/[id].tsx | shop-flow.test.mjs, shop-rules.test.mjs |
| `POST /api/merchant/settings` | server/domain/shop.ts:273 | 401 | shop-delivery | merchant-settings.tsx | pilot50-logic-fixes.test.mjs, profile-switching.test.mjs |
| `GET /api/merchant/statement` | server/domain/shop.ts:853 | 401 | shop-delivery | merchant-settings.tsx | shop-flow.test.mjs |
| `POST /api/offers/([0-9a-f-]{36})/decline` | server/domain/dispatch.ts:572 | 404 | WP10 | app/driver/index.tsx | dispatch-sqlite.mjs, dispatch.mjs |
| `GET /api/opencode` | server/domain/opencode.ts:101 | 401 | opencode-admin | — | authz-matrix.test.mjs, opencode.test.mjs |
| `GET /api/opencode/([^/]+)` | server/domain/opencode.ts:100 | 401 | opencode-admin | — | opencode.test.mjs |
| `POST /api/opencode/run` | server/domain/opencode.ts:99 | 401 | opencode-admin | — | opencode.test.mjs |
| `GET /api/orders` | server/main.ts:3332 | 401 | customer owner, assigned driver, admin; eligible marketplace driver for searching detail | app/(customer)/index.tsx, app/(customer)/orders.tsx, app/admin/orders.tsx, app/book.tsx, app/driver/trips.tsx, app/help.tsx, app/shop/cart.tsx, driver-work.tsx | active-gps.mjs, admin-assign.test.mjs, admin-audit.test.mjs, api-focus.test.mjs, api.test.mjs, authz-matrix.test.mjs, backup.test.mjs, booking-auth.test.mjs, booking-recovery-actions.test.mjs, booking-retry-receipt.test.mjs, booking-session-actions.test.mjs, booking-submit-guards.test.mjs, cancel-race.test.mjs, cash-ceiling.test.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, commands-sqlite.mjs, commands.mjs, contracts.test.mjs, courier-block.test.mjs, credit.test.mjs, custody.test.mjs, customer-rating.test.mjs, dispatch-sqlite.mjs, driver-destination.test.mjs, driver-multi-recipient.test.mjs, driver-recovery-api.test.mjs, driver-scope.test.mjs, events.mjs, exceptions.test.mjs, flow-views.test.mjs, jobs-pagination.test.mjs, ledger-sqlite.mjs, live-order-sync.test.mjs, map.test.mjs, native-push-sqlite.mjs, native-push.mjs, offers.test.mjs, ops-sqlite.mjs, order-history-serialization.test.mjs, order-payment-method.test.mjs, order-recipient-return.test.mjs, parcel-piece-count.test.mjs, parcel-priority.test.mjs, parcels.test.mjs, payments-sqlite.mjs, personal-home.test.mjs, pg-cash.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-dialect.mjs, pg-import.mjs, pg-jobs-pagination.mjs, pg-live-commit.mjs, pg-offers.mjs, pg-review-hardening.mjs, phone-test-state.test.mjs, pickup-change.test.mjs, pickup.test.mjs, pilot50-logic-fixes.test.mjs, places.test.mjs, pooling.test.mjs, profile-switching.test.mjs, promo.test.mjs, push-server.test.mjs, quotes-routing.mjs, quotes.mjs, realtime-auth.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, resource-scope-sqlite.mjs, resource-scope.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, ride-lifecycle-sqlite.mjs, route.test.mjs, safety.test.mjs, saved-places-edit.test.mjs, schedule.test.mjs, share.test.mjs, shop-checkout-retry.test.mjs, shop-flow.test.mjs, shop-gate.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs, sqlite-quotes.test.mjs, sqlite-review.test.mjs, support-inbox.test.mjs, support-lost-item.test.mjs, telemetry-dr-rehearsal.test.mjs, unblock-custody.test.mjs |
| `POST /api/orders` | server/main.ts:3092 | 401 | customer | app/(customer)/index.tsx, app/(customer)/orders.tsx, app/admin/orders.tsx, app/book.tsx, app/driver/trips.tsx, app/help.tsx, app/shop/cart.tsx, driver-work.tsx | active-gps.mjs, admin-assign.test.mjs, admin-audit.test.mjs, api-focus.test.mjs, api.test.mjs, authz-matrix.test.mjs, backup.test.mjs, booking-auth.test.mjs, booking-recovery-actions.test.mjs, booking-retry-receipt.test.mjs, booking-session-actions.test.mjs, booking-submit-guards.test.mjs, cancel-race.test.mjs, cash-ceiling.test.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, commands-sqlite.mjs, commands.mjs, contracts.test.mjs, courier-block.test.mjs, credit.test.mjs, custody.test.mjs, customer-rating.test.mjs, dispatch-sqlite.mjs, driver-destination.test.mjs, driver-multi-recipient.test.mjs, driver-recovery-api.test.mjs, driver-scope.test.mjs, events.mjs, exceptions.test.mjs, flow-views.test.mjs, jobs-pagination.test.mjs, ledger-sqlite.mjs, live-order-sync.test.mjs, map.test.mjs, native-push-sqlite.mjs, native-push.mjs, offers.test.mjs, ops-sqlite.mjs, order-history-serialization.test.mjs, order-payment-method.test.mjs, order-recipient-return.test.mjs, parcel-piece-count.test.mjs, parcel-priority.test.mjs, parcels.test.mjs, payments-sqlite.mjs, personal-home.test.mjs, pg-cash.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-dialect.mjs, pg-import.mjs, pg-jobs-pagination.mjs, pg-live-commit.mjs, pg-offers.mjs, pg-review-hardening.mjs, phone-test-state.test.mjs, pickup-change.test.mjs, pickup.test.mjs, pilot50-logic-fixes.test.mjs, places.test.mjs, pooling.test.mjs, profile-switching.test.mjs, promo.test.mjs, push-server.test.mjs, quotes-routing.mjs, quotes.mjs, realtime-auth.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, resource-scope-sqlite.mjs, resource-scope.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, ride-lifecycle-sqlite.mjs, route.test.mjs, safety.test.mjs, saved-places-edit.test.mjs, schedule.test.mjs, share.test.mjs, shop-checkout-retry.test.mjs, shop-flow.test.mjs, shop-gate.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs, sqlite-quotes.test.mjs, sqlite-review.test.mjs, support-inbox.test.mjs, support-lost-item.test.mjs, telemetry-dr-rehearsal.test.mjs, unblock-custody.test.mjs |
| `GET /api/orders/:id` | server/main.ts:3358 | 401 | customer owner, assigned driver, admin; eligible marketplace driver for searching detail | app/book.tsx, app/driver/index.tsx, app/merchant/order/[id].tsx, app/receipt/[id].tsx, app/shop/cart.tsx, driver-recovery.ts, native-push.ts, order-announcements.ts | active-gps.mjs, admin-assign.test.mjs, api.test.mjs, authz-matrix.test.mjs, backup.test.mjs, cancel-race.test.mjs, capacity.mjs, cash-ceiling.test.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, commands-sqlite.mjs, commands.mjs, contracts.test.mjs, courier-block.test.mjs, credit.test.mjs, custody.test.mjs, customer-cancel-recovery.test.mjs, customer-rating.test.mjs, dispatch.mjs, driver-multi-recipient.test.mjs, driver-recovery-api.test.mjs, driver-scope.test.mjs, eligibility-review.mjs, eligibility.mjs, exceptions.test.mjs, jobs-pagination.test.mjs, journey.mjs, ledger-sqlite.mjs, ledger.mjs, live-order-sync.test.mjs, map.test.mjs, offers.test.mjs, order-payment-method.test.mjs, order-recipient-return.test.mjs, parcel-piece-count.test.mjs, parcel-priority.test.mjs, parcels.test.mjs, payments-sqlite.mjs, payments.mjs, perf-and-ios-pwa.test.mjs, pg-cancel-race.mjs, pg-cash.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-live-commit.mjs, pg-offers.mjs, phone-test-state.test.mjs, pickup-change.test.mjs, pickup.test.mjs, pilot50-logic-fixes.test.mjs, pooling.test.mjs, profile-switching.test.mjs, promo.test.mjs, quotes.mjs, realtime-auth.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, requeue-price-ceiling.test.mjs, resource-scope-sqlite.mjs, resource-scope.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, ride-lifecycle-races.mjs, ride-lifecycle.mjs, route.test.mjs, safety.test.mjs, schedule.test.mjs, share.test.mjs, shop-checkout-retry.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs, sqlite-quotes.test.mjs, sqlite-review.test.mjs, telemetry-dr-rehearsal.test.mjs, unblock-custody.test.mjs |
| `GET /api/orders/:id/actions/([^/]+)` | server/domain/driver-receipts.ts:9 | 401 | adoption-driver-recovery | driver-recovery.ts | driver-recovery-api.test.mjs |
| `POST /api/orders/:id/advance` | server/main.ts:4383 | 401 | driver | app/order/[id].tsx | admin-assign.test.mjs, api.test.mjs, cancel-race.test.mjs, capacity.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, commands.mjs, contracts.test.mjs, courier-block.test.mjs, credit.test.mjs, custody.test.mjs, customer-rating.test.mjs, driver-multi-recipient.test.mjs, driver-recovery-api.test.mjs, eligibility-legacy.mjs, eligibility.mjs, exceptions.test.mjs, journey.mjs, ledger-sqlite.mjs, ledger.mjs, live-order-sync.test.mjs, offers.test.mjs, order-recipient-return.test.mjs, parcel-piece-count.test.mjs, payments-sqlite.mjs, pg-cancel-race.mjs, pg-cash.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-dialect.mjs, pg-offers.mjs, pickup.test.mjs, pooling.test.mjs, profile-switching.test.mjs, promo.test.mjs, push-server.test.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, resource-scope-sqlite.mjs, resource-scope.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, ride-lifecycle-races.mjs, ride-lifecycle-sqlite.mjs, ride-lifecycle.mjs, route.test.mjs, safety.test.mjs, share.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs, telemetry-dr-rehearsal.test.mjs, unblock-custody.test.mjs |
| `POST /api/orders/:id/arrive` | server/domain/ride-lifecycle.ts:343 | 401 | WP11 | app/order/[id].tsx | journey.mjs, ride-lifecycle-races.mjs, ride-lifecycle-sqlite.mjs, ride-lifecycle.mjs |
| `POST /api/orders/:id/cancel` | server/main.ts:3384 | 401 | customer owner, admin | app/order/[id].tsx, shop-ui.tsx | active-gps.mjs, admin-audit.test.mjs, api.test.mjs, authz-matrix.test.mjs, booking-retry-receipt.test.mjs, cancel-race.test.mjs, capacity.mjs, cash-ceiling.test.mjs, change-destination.test.mjs, chat.test.mjs, commands.mjs, contracts.test.mjs, courier-block.test.mjs, credit.test.mjs, custody.test.mjs, customer-cancel-recovery.test.mjs, dispatch-races.mjs, dispatch.mjs, exceptions.test.mjs, flow-views.test.mjs, jobs-pagination.test.mjs, live-order-sync.test.mjs, map.test.mjs, native-push-sqlite.mjs, offers.test.mjs, order-recipient-return.test.mjs, pg-cancel-race.mjs, pg-cash.mjs, pg-contracts.mjs, pg-offers.mjs, pg-review-hardening.mjs, phone-test-state.test.mjs, pickup.test.mjs, places.test.mjs, profile-switching.test.mjs, promo.test.mjs, push-server.test.mjs, quotes.mjs, recent-recipients.test.mjs, recipient.test.mjs, referral.test.mjs, registration.test.mjs, resource-scope.mjs, ride-for-someone.test.mjs, ride-lifecycle-races.mjs, schedule.test.mjs, shop-flow.test.mjs, shop-rules.test.mjs, sqlite-quotes.test.mjs, support-inbox.test.mjs |
| `GET /api/orders/:id/cash-receipt` | server/domain/ledger.ts:198 | 401 | WP13-ledger | — | ledger-sqlite.mjs, ledger.mjs |
| `POST /api/orders/:id/cash-receipt` | server/domain/ledger.ts:197 | 401 | WP13-ledger | — | ledger-sqlite.mjs, ledger.mjs |
| `POST /api/orders/:id/cash-receipt/collect` | server/domain/ledger.ts:199 | 401 | WP13-ledger | — | ledger-sqlite.mjs, ledger.mjs |
| `GET /api/orders/:id/cod` | server/domain/payments.ts:352 | 401 | WP14 | — | payments-sqlite.mjs |
| `POST /api/orders/:id/cod` | server/domain/payments.ts:351 | 401 | WP14 | — | payments-sqlite.mjs |
| `POST /api/orders/:id/cod/collect` | server/domain/payments.ts:353 | 401 | WP14 | — | payments-sqlite.mjs |
| `POST /api/orders/:id/cod/remit` | server/domain/payments.ts:354 | 401 | WP14 | — | payments-sqlite.mjs |
| `POST /api/orders/:id/cod/resolve` | server/domain/payments.ts:355 | 401 | WP14 | — | — |
| `GET /api/orders/:id/custody` | server/domain/custody.ts:26 | 401 | ship-custody-chain | custody.tsx | cash.test.mjs, courier-block.test.mjs, custody.test.mjs, pg-cash.mjs, resource-scope-sqlite.mjs, resource-scope.mjs |
| `POST /api/orders/:id/custody` | server/domain/resource-scope.ts:485 | 401 | WP12-resource-scope | custody.tsx | cash.test.mjs, courier-block.test.mjs, custody.test.mjs, pg-cash.mjs, resource-scope-sqlite.mjs, resource-scope.mjs |
| `POST /api/orders/:id/destination/decision` | server/domain/destination-change.ts:169 | 401 | SPEC-change-destination | — | cash-ceiling.test.mjs, journey.mjs, pg-contracts.mjs, requeue-price-ceiling.test.mjs, sqlite-quotes.test.mjs |
| `POST /api/orders/:id/destination/propose` | server/domain/destination-change.ts:146 | 401 | SPEC-change-destination | — | journey.mjs, pg-contracts.mjs, requeue-price-ceiling.test.mjs, sqlite-quotes.test.mjs |
| `POST /api/orders/:id/destination/quote` | server/domain/destination-change.ts:103 | 401 | SPEC-change-destination | — | cash-ceiling.test.mjs, journey.mjs, pg-contracts.mjs, pooling.test.mjs, requeue-price-ceiling.test.mjs, sqlite-quotes.test.mjs, wire-contracts.test.mjs |
| `POST /api/orders/:id/destination/withdraw` | server/domain/destination-change.ts:210 | 401 | SPEC-change-destination | — | — |
| `POST /api/orders/:id/dispatch/retry` | server/domain/dispatch.ts:573 | 401 | WP10 | app/order/[id].tsx | dispatch-races.mjs, dispatch-sqlite.mjs, dispatch.mjs, journey.mjs, pg-pooling.mjs, ride-lifecycle-races.mjs, ride-lifecycle.mjs |
| `POST /api/orders/:id/dispute` | server/main.ts:3527 | 401 | customer owner | app/order/[id].tsx | contracts.test.mjs, credit.test.mjs, exceptions.test.mjs, pg-contracts.mjs, profile-switching.test.mjs, push-server.test.mjs |
| `POST /api/orders/:id/exception` | server/main.ts:4286 | 401 | driver | app/order/[id].tsx | capacity.mjs, cash.test.mjs, contracts.test.mjs, courier-block.test.mjs, custody.test.mjs, driver-multi-recipient.test.mjs, exceptions.test.mjs, order-recipient-return.test.mjs, pg-cash.mjs, pg-contracts.mjs, pickup.test.mjs, push-server.test.mjs, referral.test.mjs, ride-lifecycle-races.mjs, route.test.mjs, safety.test.mjs, shop-flow.test.mjs, shop-rules.test.mjs |
| `GET /api/orders/:id/live` | server/main.ts:3370 | 401 | customer owner, assigned driver, admin; eligible marketplace driver for searching detail | app/order/[id].tsx | active-gps.mjs, admin-assign.test.mjs, api-focus.test.mjs, api.test.mjs, authz-matrix.test.mjs, deployment-probe.test.mjs, eligibility.mjs, live-order-sync.test.mjs, map.test.mjs, pg-live-commit.mjs, realtime-auth.mjs, route.test.mjs, share.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/orders/:id/messages` | server/main.ts:3676 | 401 | customer owner, assigned driver, admin | app/order/[id].tsx | authz-matrix.test.mjs, chat.test.mjs, live-order-sync.test.mjs, profile-switching.test.mjs, push-server.test.mjs |
| `POST /api/orders/:id/messages` | server/main.ts:3681 | 401 | customer owner, assigned driver | app/order/[id].tsx | authz-matrix.test.mjs, chat.test.mjs, live-order-sync.test.mjs, profile-switching.test.mjs, push-server.test.mjs |
| `GET /api/orders/:id/objects` | server/domain/private-objects.ts:161 | 401 | WP12-private-objects | — | private-objects.mjs, resource-scope-sqlite.mjs |
| `POST /api/orders/:id/objects` | server/domain/private-objects.ts:160 | 401 | WP12-private-objects | — | private-objects.mjs, resource-scope-sqlite.mjs |
| `GET /api/orders/:id/objects/([0-9a-f-]{36})/content` | server/domain/private-objects.ts:163 | 404 | WP12-private-objects | — | private-objects.mjs |
| `POST /api/orders/:id/objects/([0-9a-f-]{36})/read` | server/domain/private-objects.ts:162 | 404 | WP12-private-objects | — | private-objects.mjs |
| `POST /api/orders/:id/offers/:driver/accept` | server/main.ts:4018 | 401 | customer | app/order/[id].tsx | authz-matrix.test.mjs, cash-ceiling.test.mjs, eligibility-review.mjs, eligibility.mjs, live-order-sync.test.mjs, offers.test.mjs, payments.mjs, pg-offers.mjs, pooling.test.mjs, push-server.test.mjs, requeue-price-ceiling.test.mjs, resource-scope.mjs, review-fixes.test.mjs, sqlite-review.test.mjs |
| `POST /api/orders/:id/offers/:driver/decline` | server/domain/offers.ts:35 | 401 | WP19-cash-offers | app/order/[id].tsx | offers.test.mjs, pg-offers.mjs |
| `GET /api/orders/:id/payments` | server/domain/payments.ts:348 | 401 | WP14 | — | payments-sqlite.mjs, payments.mjs, pg-review-hardening.mjs |
| `POST /api/orders/:id/payments` | server/domain/payments.ts:347 | 401 | WP14 | — | payments-sqlite.mjs, payments.mjs, pg-review-hardening.mjs |
| `POST /api/orders/:id/payments/refund` | server/domain/payments.ts:349 | 401 | WP14 | — | payments-sqlite.mjs, payments.mjs |
| `POST /api/orders/:id/pickup` | server/domain/pickup-change.ts:52 | 401 | pickup-correction | app/order/[id].tsx | pickup-change.test.mjs |
| `POST /api/orders/:id/pickup-check` | server/domain/resource-scope.ts:486 | 401 | WP12-resource-scope | — | resource-scope-sqlite.mjs, resource-scope.mjs |
| `POST /api/orders/:id/pickup/decision` | server/domain/pickup-change.ts:79 | 401 | pickup-correction | app/order/[id].tsx | — |
| `POST /api/orders/:id/rate` | server/main.ts:3428 | 401 | customer owner, assigned driver | app/order/[id].tsx, app/receipt/[id].tsx | api.test.mjs, contracts.test.mjs, customer-rating.test.mjs, offers.test.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-offers.mjs |
| `GET /api/orders/:id/realtime` | server/domain/realtime.ts:141 | 401 | WP09-realtime | — | native-push-sqlite.mjs, realtime-auth.mjs |
| `POST /api/orders/:id/recipient` | server/domain/order-recipient.ts:25 | 401 | rea-order-recipient | app/order/[id].tsx | authz-matrix.test.mjs, order-recipient-return.test.mjs |
| `POST /api/orders/:id/release` | server/main.ts:4123 | 401 | driver | app/order/[id].tsx | admin-assign.test.mjs, api.test.mjs, chat.test.mjs, commands.mjs, contracts.test.mjs, custody.test.mjs, dispatch.mjs, events.mjs, exceptions.test.mjs, flow-views.test.mjs, jobs-pagination.test.mjs, map.test.mjs, offers.test.mjs, payments.mjs, pg-contracts.mjs, pg-offers.mjs, pickup.test.mjs, presence.mjs, profile-switching.test.mjs, push-server.test.mjs, realtime-auth.mjs, registration.test.mjs, requeue-price-ceiling.test.mjs, resource-scope.mjs, review-fixes.test.mjs, ride-lifecycle-races.mjs, ride-lifecycle.mjs, safety.test.mjs, shop-flow.test.mjs |
| `POST /api/orders/:id/resend-request` | server/domain/order-recipient.ts:59 | 401 | rea-order-recipient | app/order/[id].tsx | order-recipient-return.test.mjs |
| `POST /api/orders/:id/return-request` | server/domain/order-recipient.ts:40 | 401 | rea-order-recipient | app/order/[id].tsx | authz-matrix.test.mjs, order-recipient-return.test.mjs |
| `POST /api/orders/:id/ride/grace-extension` | server/domain/ride-lifecycle.ts:345 | 401 | WP11 | app/order/[id].tsx | ride-lifecycle.mjs |
| `POST /api/orders/:id/ride/no-show` | server/domain/ride-lifecycle.ts:344 | 401 | WP11 | app/order/[id].tsx | ride-lifecycle.mjs |
| `POST /api/orders/:id/schedule` | server/main.ts:3415 | 401 | customer owner | app/order/[id].tsx | cancel-race.test.mjs, pg-cancel-race.mjs, schedule.test.mjs |
| `GET /api/orders/:id/scope` | server/domain/resource-scope.ts:484 | 401 | WP12-resource-scope | — | eligibility.mjs, resource-scope-sqlite.mjs, resource-scope.mjs |
| `POST /api/orders/:id/scope` | server/domain/resource-scope.ts:483 | 401 | WP12-resource-scope | — | eligibility.mjs, resource-scope-sqlite.mjs, resource-scope.mjs |
| `POST /api/orders/:id/scope/resolve` | server/domain/resource-scope.ts:487 | 401 | WP12-resource-scope | — | resource-scope-sqlite.mjs, resource-scope.mjs |
| `POST /api/orders/:id/share` | server/main.ts:3473 | 401 | customer owner | app/order/[id].tsx | authz-matrix.test.mjs, cash.test.mjs, change-destination.test.mjs, chat.test.mjs, contracts.test.mjs, courier-block.test.mjs, dispatch.mjs, live-order-sync.test.mjs, parcel-piece-count.test.mjs, parcels.test.mjs, pg-contracts.mjs, profile-switching.test.mjs, realtime-auth.mjs, recipient.test.mjs, ride-for-someone.test.mjs, route.test.mjs, safety.test.mjs, share.test.mjs, shop-flow.test.mjs |
| `POST /api/orders/:id/share/revoke` | server/main.ts:3480 | 401 | customer owner | app/order/[id].tsx | authz-matrix.test.mjs, contracts.test.mjs, live-order-sync.test.mjs, pg-contracts.mjs, profile-switching.test.mjs, realtime-auth.mjs, route.test.mjs, share.test.mjs |
| `POST /api/orders/:id/shop/again` | server/domain/shop.ts:664 | 401 | shop-delivery | shop-reorder.ts | pilot50-3in1-flows.test.mjs, shop-flow.test.mjs, wire-contracts.test.mjs |
| `POST /api/orders/:id/shop/consent` | server/domain/shop.ts:634 | 401 | shop-delivery | shop-ui.tsx | pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, shop-flow.test.mjs, shop-rules.test.mjs |
| `POST /api/orders/:id/shop/edit` | server/domain/shop.ts:547 | 401 | shop-delivery | shop-ui.tsx | profile-switching.test.mjs, shop-flow.test.mjs |
| `POST /api/orders/:id/shop/handover` | server/domain/shop.ts:1119 | 401 | shop-delivery | shop-ui.tsx | profile-switching.test.mjs, shop-flow.test.mjs, shop-pricing.test.mjs, shop-rules.test.mjs |
| `POST /api/orders/:id/shop/rate` | server/domain/shop.ts:682 | 401 | shop-delivery | app/merchant/order/[id].tsx, shop-ui.tsx | shop-flow.test.mjs |
| `POST /api/orders/:id/sos` | server/main.ts:3601 | 401 | customer owner, assigned driver | order-announcements.ts | contracts.test.mjs, courier-block.test.mjs, driver-recovery-api.test.mjs, pg-contracts.mjs, pooling.test.mjs, push-server.test.mjs, ride-lifecycle-races.mjs, ride-lifecycle.mjs, safety.test.mjs, shop-flow.test.mjs |
| `GET /api/orders/commands/([^/]+)` | server/domain/booking-receipts.ts:21 | 401 | audit-booking-receipts | app/book.tsx, app/shop/cart.tsx | api.test.mjs, booking-auth.test.mjs, booking-retry-receipt.test.mjs, pg-booking-races.mjs, quotes.mjs, shop-flow.test.mjs |
| `GET /api/partner/config` | server/main.ts:3223 | 401 | partner-key | — | api.test.mjs, contracts.test.mjs, exceptions.test.mjs, pg-contracts.mjs |
| `POST /api/partner/orders` | server/main.ts:3245 | 401 | partner-key | — | api.test.mjs, contracts.test.mjs, exceptions.test.mjs, live-order-sync.test.mjs, offers.test.mjs, order-payment-method.test.mjs, parcel-piece-count.test.mjs, parcels.test.mjs, pg-cancel-race.mjs, pg-contracts.mjs, pg-offers.mjs, pickup.test.mjs |
| `GET /api/partner/orders/:id` | server/main.ts:3298 | 401 | partner-key | — | api.test.mjs, contracts.test.mjs, exceptions.test.mjs, pg-contracts.mjs |
| `POST /api/partner/orders/:id/cancel` | server/main.ts:3311 | 401 | partner-key | — | api.test.mjs, exceptions.test.mjs, live-order-sync.test.mjs, offers.test.mjs, pg-cancel-race.mjs, pg-contracts.mjs, pg-offers.mjs, pickup.test.mjs |
| `POST /api/partner/orders/:id/share` | server/main.ts:3479 | 401 | partner-key | — | api.test.mjs, exceptions.test.mjs, live-order-sync.test.mjs |
| `GET /api/partner/orders/by-reference` | server/main.ts:3292 | 401 | partner-key | — | api.test.mjs, contracts.test.mjs, exceptions.test.mjs, pg-contracts.mjs |
| `POST /api/partner/quotes` | server/main.ts:3228 | 401 | partner-key | — | api.test.mjs, cash-ceiling.test.mjs, contracts.test.mjs, exceptions.test.mjs, offers.test.mjs, parcel-piece-count.test.mjs, parcels.test.mjs, pg-cancel-race.mjs, pg-contracts.mjs, pg-offers.mjs, pickup.test.mjs |
| `GET /api/payments/methods` | server/domain/markets.ts:28 | 200 | horizon1-markets | session.tsx | payment-rails.test.mjs, perf-and-ios-pwa.test.mjs, session-recovery.test.mjs |
| `POST /api/payments/webhook` | server/domain/payments.ts:350 | 401 | WP14 | — | payments-sqlite.mjs |
| `GET /api/phone/capabilities` | server/domain/phone-identity.ts:455 | 200 | WP06 | phone/requests.ts | eligibility-review.mjs, phone-provider.mjs |
| `GET /api/places/nearby` | server/domain/place-index.ts:955 | 401 | WP18-place-index | app/(customer)/index.tsx | pg-contracts.mjs, place-withdrawals.test.mjs |
| `GET /api/places/resolve-link` | server/domain/place-link.ts:66 | 401 | GEO-03-shared-locations | app/book.tsx, trip-search.tsx | trip-search-race.test.mjs |
| `GET /api/places/reverse` | server/domain/place-index.ts:976 | 401 | WP18-place-index | reverse-place.ts | place-contributions.test.mjs, place-withdrawals.test.mjs |
| `GET /api/places/search` | server/domain/place-search.ts:75 | 401 | maps-real-data | trip-search.tsx | route.test.mjs, trip-search-race.test.mjs |
| `GET /api/places/suggest` | server/domain/place-index.ts:925 | 401 | WP18-place-index | trip-search.tsx | pg-contracts.mjs, pg-place-withdrawals.mjs, place-contributions.test.mjs, place-withdrawals.test.mjs, trip-search-race.test.mjs |
| `POST /api/price` | server/main.ts:2673 | 401 | customer | app/book.tsx, wire-contracts.ts | admin-audit.test.mjs, api.test.mjs, authz-matrix.test.mjs, booking-auth.test.mjs, cash-ceiling.test.mjs, contracts.test.mjs, customer-rating.test.mjs, driver-destination.test.mjs, driver-multi-recipient.test.mjs, driver-scope.test.mjs, jobs-pagination.test.mjs, live-order-sync.test.mjs, map.test.mjs, offers.test.mjs, order-payment-method.test.mjs, order-recipient-return.test.mjs, parcel-piece-count.test.mjs, parcel-priority.test.mjs, parcels.test.mjs, pg-booking-races.mjs, pg-contracts.mjs, pg-customer-rating.mjs, pg-offers.mjs, pickup-change.test.mjs, pooling.test.mjs, quotes-routing.mjs, quotes.mjs, recent-recipients.test.mjs, recipient.test.mjs, resource-scope.mjs, review-fixes.test.mjs, ride-for-someone.test.mjs, route.test.mjs, shop-gate.test.mjs, sqlite-quotes.test.mjs, telemetry-dr-rehearsal.test.mjs, unblock-custody.test.mjs |
| `POST /api/promos/check` | server/main.ts:2020 | 401 | customer | app/book.tsx | booking-session-actions.test.mjs, booking-submit-guards.test.mjs, credit.test.mjs, promo.test.mjs, referral.test.mjs |
| `GET /api/push/key` | server/main.ts:2571 | 200 | anonymous | push.ts | push-server.test.mjs |
| `POST /api/push/native/preferences` | server/domain/native-push.ts:178 | 401 | WP09-native-push | — | native-push-sqlite.mjs, native-push.mjs |
| `POST /api/push/native/register` | server/domain/native-push.ts:176 | 401 | WP09-native-push | native-push.ts | backup.test.mjs, cancel-race.test.mjs, eligibility.mjs, native-push-channel-list.test.mjs, native-push-session.test.mjs, native-push-sqlite.mjs, native-push.mjs, pg-cancel-race.mjs, pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, shop-flow.test.mjs, support-lost-item.test.mjs |
| `POST /api/push/native/unregister` | server/domain/native-push.ts:177 | 401 | WP09-native-push | native-push.ts | native-push-sqlite.mjs, native-push.mjs, profile-switching.test.mjs |
| `POST /api/push/subscribe` | server/main.ts:2572 | 401 | customer, driver, admin | push.ts | account-status.test.mjs, change-destination.test.mjs, driver-destination.test.mjs, driver-scope.test.mjs, driver-signup-alert.test.mjs, events.mjs, parcels.test.mjs, profile-switching.test.mjs, push-server.test.mjs, scheduled-unaccepted.test.mjs, session-recovery.test.mjs |
| `POST /api/push/unsubscribe` | server/main.ts:2594 | 401 | customer, driver, admin | push.ts | push-server.test.mjs, session-recovery.test.mjs |
| `GET /api/ready` | server/main.ts:1058 | 200 | anonymous | — | api.test.mjs, db-api.test.mjs, deployment-probe.test.mjs, deployment.test.mjs, order-payment-method.test.mjs, route.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/roads` | server/main.ts:3751 | 401 | customer, driver, admin | app/(customer)/index.tsx, app/admin/settings.tsx, app/book.tsx, app/driver/index.tsx, app/order/[id].tsx, app/roads.tsx, parts.tsx, wire-contracts.ts | design-rtl-motion.test.mjs, personal-home.test.mjs, pg-import.mjs, pilot50-logic-fixes.test.mjs, roads.test.mjs, route.test.mjs, solid-ground-regressions.test.mjs, wire-contracts.test.mjs |
| `POST /api/roads/:id/report` | server/main.ts:3752 | 401 | driver, admin | app/roads.tsx | change-destination.test.mjs, offers.test.mjs, pg-offers.mjs, quotes.mjs, roads.test.mjs, route-corpus-calibration.test.mjs, route-quality.test.mjs, route.test.mjs |
| `GET /api/route` | server/main.ts:4800 | 401 | customer, driver, admin | map-math.ts | map.test.mjs, route-corpus-calibration.test.mjs, route-quality.test.mjs, route.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/route/google` | server/domain/google-routing.ts:262 | 401 | T07-google-routing | map-provider.ts | api-focus.test.mjs, map.test.mjs, road-approach.test.mjs |
| `GET /api/runtime/capabilities` | server/domain/runtime-readiness.ts:89 | 401 | adoption-runtime-policy | wire-contracts.ts | driver-recovery-api.test.mjs |
| `GET /api/runtime/configuration` | server/domain/runtime-readiness.ts:88 | 401 | adoption-runtime-policy | session.tsx, wire-contracts.ts | perf-and-ios-pwa.test.mjs, profiles-focus-refresh.test.mjs, session-recovery.test.mjs |
| `POST /api/runtime/diagnostics` | server/domain/runtime-readiness.ts:94 | 401 | adoption-runtime-policy | api-client.ts, diagnostic-client.ts | — |
| `POST /api/session/captain/availability` | server/domain/session-mode.ts:157 | 401 | F4-account-modes | session.tsx | pilot50-logic-fixes.test.mjs, profile-switching.test.mjs |
| `POST /api/session/mode` | server/domain/session-mode.ts:156 | 401 | F4-account-modes | session.tsx | pilot50-logic-fixes.test.mjs, profile-switching.test.mjs, session-recovery.test.mjs |
| `GET /api/session/notifications` | server/domain/session-mode.ts:160 | 401 | F4-account-modes | app/profiles.tsx | profile-switching.test.mjs |
| `POST /api/session/other-phones` | server/domain/session-mode.ts:158 | 401 | F4-account-modes | app/profiles.tsx | profile-switching.test.mjs |
| `GET /api/shop/merchants` | server/domain/shop.ts:300 | 401 | shop-delivery | app/shop/index.tsx | profile-switching.test.mjs, shop-flow.test.mjs, shop-gate.test.mjs, wire-contracts.test.mjs |
| `GET /api/shop/merchants/:id` | server/domain/shop.ts:330 | 401 | shop-delivery | app/shop/[id].tsx, app/shop/cart.tsx, shop-reorder.ts | pilot50-3in1-flows.test.mjs, profile-switching.test.mjs, shop-checkout-retry.test.mjs, shop-flow.test.mjs, wire-contracts.test.mjs |
| `POST /api/subscriptions` | server/main.ts:5160 | 401 | customer, driver | parts.tsx | admin-audit.test.mjs, api.test.mjs, pg-dialect.mjs, pg-import.mjs, push-server.test.mjs, registration.test.mjs |
| `GET /api/support/cases` | server/domain/ops.ts:103 | 401 | WP15 | — | ops-sqlite.mjs, ops.mjs |
| `POST /api/support/cases` | server/domain/ops.ts:102 | 401 | WP15 | — | ops-sqlite.mjs, ops.mjs |
| `POST /api/support/cases/:id/assign` | server/domain/ops.ts:104 | 401 | WP15 | — | ops-sqlite.mjs, ops.mjs |
| `POST /api/support/cases/:id/escalate` | server/domain/ops.ts:105 | 401 | WP15 | — | ops-sqlite.mjs, ops.mjs |
| `POST /api/support/cases/:id/resolve` | server/domain/ops.ts:106 | 401 | WP15 | — | ops-sqlite.mjs, ops.mjs |
| `POST /api/support/messages` | server/domain/support.ts:106 | 401 | SUPPORT-inbox | app/support.tsx | pg-support-inbox.mjs, pilot50-logic-fixes.test.mjs, support-inbox.test.mjs, support-lost-item.test.mjs |
| `GET /api/support/thread` | server/domain/support.ts:99 | 401 | SUPPORT-inbox | app/support.tsx | pg-support-inbox.mjs, support-inbox.test.mjs |
| `GET /api/track/([a-f0-9]{64})` | server/main.ts:3490 | 404 | public-tracking | app/track/[token].tsx | chat.test.mjs, live-order-sync.test.mjs, parcel-piece-count.test.mjs, route.test.mjs, share.test.mjs, shop-flow.test.mjs |
| `GET /api/track/([a-f0-9]{64})/eta` | server/main.ts:4839 | 404 | public-tracking | app/track/[token].tsx | deployment.test.mjs, parcels.test.mjs, route.test.mjs, share.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/track/([a-f0-9]{64})/live` | server/main.ts:3494 | 404 | public-tracking | app/track/[token].tsx | live-order-sync.test.mjs, route.test.mjs, share.test.mjs, telemetry-dr-rehearsal.test.mjs |
| `GET /api/track/([a-f0-9]{64})/realtime` | server/domain/realtime.ts:142 | 404 | WP09-realtime | — | — |

## Shared frontend and command modules

Q2 owns shared UI and Q9 owns state. Q11 owns domain and worker code. Named exports and methods are entry points for tracing. A module without a named match still requires checking its default export and side effects.

| Module | Functions, classes and exported values |
|---|---|
| src/active-gps-session.ts | acquireActiveGps |
| src/admin-assign.tsx | AdminAssign |
| src/admin-cash-command.ts | ambiguousLegacy, cashCommandBody, cashCommandKey, formAfter, legacyCashCommandKey, newCashCommand, parseCashSlot, readCashCommand, receiptMatches, recoverCashCommand, refusedForGood, sendCashCommand |
| src/admin-layout.tsx | AdminActions, AdminDisclosure, AdminFields, AdminLine, AdminStatus, AdminTabs, useAdminColumns |
| src/announcements.tsx | AnnouncementRegion, announce, useAnnouncement |
| src/api-client.ts | ApiError, CLIENT_BUILD, apiModeRevision, apiSessionCredential, apiSessionRevision, apiSessionSigningOut, clientUpdateRequired, configureApi, configureApiModeRevision, configureOwnerDeviceToken, errorCode, invalidateApiSessionActions, parseRetryAfterMs, request, setApiSessionSigningOut, subscribeApiSessionRevision, subscribeClientUpdate |
| src/api-clock.ts | deadlineMilliseconds, deadlineSeconds, noteResponseClock, noteServerDate, serverNow, serverOffset |
| src/api.ts | API_URL, SUPPORT_URL, TERMS_URL, UPDATE_URL, api, isOwnerControlAndroidApp, nextPollDelayMs, privacyUrl, useApi, useLiveFix |
| src/background-location.ts | activeGpsTestEnabled, backgroundLocationDiagnostics, backgroundLocationState, startBackgroundLocation, stopBackgroundLocation |
| src/background-permission.ts | requestBackgroundTracking |
| src/booking.ts | BOOKING_COMMAND_TTL_MS, HEBRON, againForm, canOrderAgain, canSendAnother, dayKey, isBookingRejection, newBooking, orderRequest, pendingKey, pendingOutcome, pendingReleasable, pendingSettlesAt, pickupForm, readBooking, scheduleSlots |
| src/captain-disclosure.tsx | CaptainDisclosure |
| src/captain-next-stop.tsx | CaptainNextStop, nextCaptainStop |
| src/captain-signup-views.tsx | CaptainCarStep, CaptainPapersStep, CaptainSignupSteps, DocCameraModal |
| src/captain-signup.ts | CAPTAIN_VEHICLE_ORDER, REQUIRED_CAPTAIN_PAPERS, carStepReady, clampSeats, evaluatePaperImage, missingCaptainPapers, seatBounds, supportsSharedRides, validCarYear |
| src/cash-code-views.tsx | CaptainCollectCard, CaptainDigitalPaymentCard, CaptainTripCodePanel, SenderPickupCodeCard |
| src/cash-lines.ts | cashLines |
| src/chat-outbox.ts | MAX_UNSENT, UNSENT_TTL_MS, delivered, outboxKey, outboxStore, queue, readOutbox, sendText, undeliverable, without |
| src/client-diagnostics.ts | clientDiagnostics, createDiagnosticBuffer, diagnosticCategories, readDiagnostics |
| src/command-id.ts | newRequestId |
| src/copy.ts | copy, errorText, fill, statusText |
| src/custody.tsx | CustodyChain |
| src/customer-location.ts | HERE_PICKUP_MS, browserPickupWatch, cachedPickup, findPickup, pickupErrorKey, pickupFromFix, pickupHintMs, pickupMemory, pickupPermission, watchPickupHint, withPickupPermission |
| src/deadline-recovery.ts | createDeadlineReconciler |
| src/deadline-wake.ts | deadlineWake |
| src/destination-change.tsx | DestinationChangeCard, function |
| src/diagnostic-client.ts | startDiagnosticDelivery |
| src/driver-command.ts | advanceRequest, commandMatches, driverCommandBody, earlierOutcome, newDriverCommand, otherOrderNotice, readDriverCommand, resumeDriverCommand, settleOtherOrder |
| src/driver-location-diagnostics.ts | driverLocationDiagnostics, sameDiagnostics |
| src/driver-map.tsx | DriverMap |
| src/driver-offer-clock.tsx | OfferClock |
| src/driver-presence-card.tsx | BackgroundLocationAction, PRESENCE_CONSENT_VERSION, function, useDriverPresencePanel |
| src/driver-presence-runtime.ts | deliverPresenceFix, heartbeatPresence, markPresenceReconnecting, presenceState, startPresence, stopPresence, subscribePresence, subscribePresenceError, suspendPresence, validatePresenceContextOnLaunch |
| src/driver-presence.ts | createPresenceController |
| src/driver-recovery.ts | recoverDriverAction |
| src/driver-support-card.tsx | DriverSupportCard |
| src/driver-work.tsx | DriverWorkProvider, acceptPosition, useDriverWork |
| src/entra-auth.ts | entraConfigured, prepareEntraRequest, signInWithEntra |
| src/entra-result.ts | ENTRA_SCOPES, cancelledEntraResult |
| src/flow-views.tsx | CANCEL_REASONS, CAPTAIN_RELEASE_REASONS, CancelOrderCard, NoShowDecisionCard, ProblemSheetCard, TripCallModal, formatMmSs |
| src/format-money.ts | formatMoney |
| src/freight-details.tsx | FreightDetails, FreightScopeForm |
| src/freight-scope.ts | emptyFreightDraft, freightDraftFromScope, freightFieldProblem, freightScope, validFreightScope |
| src/google-map.native.tsx | PinMap, RouteMap, canPin |
| src/google-map.web.tsx | PinMap, RouteMap |
| src/google-maps-loader.ts | loadGoogleMaps |
| src/guide-coach.tsx | CaptainOnlineGuide, IosInstallSheet, PinDragCoach |
| src/guides.ts | GUIDES_KEY, guideIds, hasSeenGuide, markGuideSeen, parseGuides, readGuides, resetGuides, useGuide |
| src/home-places-cache.ts | HOME_PLACES_CACHE_MAX_AGE_MS, buildHomePlacesCache, clearHomePlacesCache, homePlacesCacheKey, loadHomePlacesCache, readHomePlacesCache, saveHomePlacesCache |
| src/install-link.tsx | InstallLink |
| src/intro.tsx | Intro, TILE |
| src/journey-contracts.ts | JOURNEY_COMMAND_CONTRACTS, PARCEL_JOURNEY_TRANSITIONS, canTransitionParcel, isTerminalJourneyStatus |
| src/local-alert.ts | localAlert, useChange, useNewIds |
| src/location-delivery.ts | MIN_GAP, deliverDriverFix, locationCadence, movingHeading |
| src/location-permission-timeout.ts | boundedPermission |
| src/location-state.ts | LIVE_FIX_FRESH_MS, LIVE_FIX_STALE_MS, PUBLIC_FIX_RETENTION_MS, locationState, newerFix, publicEtaRemainingMs, publicFixAgeMs, publicFixClock, retainedPublicFix |
| src/location-web-clock.ts | createLocationWebClock |
| src/map-bridge.ts | changedFields, useMapBridge |
| src/map-failures.ts | failedRenderers, mapGeneration, recordMapFailure, retryMapProviders, subscribeMapFailures |
| src/map-host-state.ts | currentMapHost, mapHostActive, registerMapHost |
| src/map-host.tsx | HANDOVER_MS, IDLE_MS, MapHostProvider, mapHostSupported |
| src/map-math.ts | MERCATOR_LATITUDE_LIMIT, arrivingNow, backtracks, bearing, ease, etaBucket, etaRange, farJump, fitBounds, fromDriver, fromLngLat, glideMs, glider, kmLabel, labelField, metersPerPixelAtCoordinate, nearLine, onRoad, overviewFrame, pinFrame, roadPath, routeFramePoints, shownApproach, toLngLat, turn, validPrivateApproach |
| src/map-mode.ts | currentMapMode, storeMapMode, useMapMode |
| src/map-page.native.tsx | MAP_GROUND, MAP_GROUND_NIGHT, MapPage |
| src/map-page.tsx | MAP_GROUND, MAP_GROUND_NIGHT, MapPage, webMapPath |
| src/map-provider-boundary.tsx | MapProviderBoundary, useMapRenderer |
| src/map-provider.ts | SIGNIFICANT_MOVEMENT_METRES, approachKey, canShowOnRenderer, effectiveMapProvider, googleApproachPath, googlePreviewPath, platformRenderers, resolveMapProvider, routeProvider, selectRenderer |
| src/map-sheet.tsx | MapSheet, SIDE_SHEET, useSideSheet |
| src/market-pack.ts | DEFAULT_MARKET_ID, activeMarket, fromMinorUnits, isMarketId, isValidMarketPhone, marketById, marketPacks, normalizeMarketPhone, publicMarketSummary, resolveMarketForPoint, resolveSessionMarket, sameDayOpenForMarket, toMinorUnits |
| src/merchant-catalogue.ts | HOURS_PRESETS, filterCatalogueItems, filterMerchants, normalizeSearch, resolveItemNames, sectionSuggestions |
| src/merchant-input.ts | MAX_WEIGHT_GRAMS, MIN_TYPICAL_WEIGHT_GRAMS, MIN_WEIGHT_GRAMS, assessWeight, licenceExpiryError, licenceExpiryText |
| src/merchant-offline.ts | cacheMerchantOrders, savedMerchantOrders |
| src/merchant-orders.ts | MERCHANT_SNAPSHOT_ROWS, bucketCounts, filterOrders, merchantBucket, merchantFilters, merchantSnapshot, readMerchantSnapshot |
| src/merchant-settings.tsx | MerchantControls, MerchantHours, MerchantPrep, MerchantStatement, function, merchantStatus, useMerchantStatement |
| src/messages-only.ts | loadMessagesOnly, messagesOnlyKey, saveMessagesOnly |
| src/model.ts | HISTORY_PAGE, IN_CITY_DELIVERY_FARE, OFFER_BAND, OFFER_TTL_MS, PARCEL_LOAD, PARCEL_PIECE_MAX, PARCEL_PIECE_MIN, RIDE_MIN_FARE, SHARED_RIDE_CORRIDORS, SHARED_SEAT_MIN_FARE, SHOP_DELIVERY_MIN_FARE, SLOW_MINUTES, activeStatuses, adminShopCancels, alongTheWay, aloud, bookedAhead, canTake, captainEarningsBreakdown, cashMeter, city, clampParcelPieceCount, collectCashSummary, commissionOn, counterOfferBounds, counterPresets, currentRank, defaultSettings, distanceKm, doorCashMaxCents, exceptionNextAction, exceptionReasons, finishedStatuses, foldPlace, fractionSettings, freeSeats, goodsCapFor, handoverExceptions, hhmm, holdsPhoneNumber, invalidSetting, isCity, isLocalParcel, isNight, isOpen, isServiceCity, isServiceStop, isValidPhone, isolate, keepOlder, latinDigits, licenceExpiryFromText, lineAgorot, listSep, ltr, merchantRejects, minorFromText, minuteFromText, nearestCity, nextStatus, normalizeEmail, normalizePhone, offerCustomerCash, offerRange, offerRangeChips, onTheWay, optionsFor, orderCode, overCashCeiling, parcelFare, parcelPieceCountText, parcelPriorities, paymentSettlementStates, pickupPayCents, pickupRefusal, pickupRefusalDetails, planForRole, poolable, pricePartKeys, quote, rideSeatDemand, rideVehiclesFor, roadAlerts, roundHalfUp, runSheet, safetyKinds, sameDayBookingOpen, samePlace, seatsFor, seatsOf, servedCity, services, settingCeilings, sharedRideAllowed, sharedRideSummary, shopCategories, shopDeliveryBreakdown, shopDeliveryFeeChips, shopExceptionReasons, shopPolicies, smartPrice, smartPriceParts, statusFlow, suggestedNextAction, tariffNumber, typedNumber, validParcelPieceCount, validParcelPriority, varianceAllowed, varianceReasons, vehicleServices, vehicles, withOlder, withinCityRange, withinPickupCorrection |
| src/motion.native.ts | FadeIn, FadeInDown, FadeInUp, FadeOut, LinearTransition, ZoomIn, css, cubicBezier, useReducedMotion |
| src/motion.tsx | FadeIn, FadeInDown, FadeInUp, FadeOut, LinearTransition, ZoomIn, css, cubicBezier, useReducedMotion |
| src/native-push-row.tsx | NativePushRow, function |
| src/native-push.ts | nativePushState, registerNativePush, syncNativePushNavigation, unregisterNativePush |
| src/nav-pass-through.tsx | — |
| src/nav-steps.ts | maneuverDistance, maneuverIcon, maneuverText, nextManeuver |
| src/offer-pricing-views.tsx | CaptainOfferBreakdown, CustomerOffersPanel, ReassignedHigherOfferCard, sortOffersByCash |
| src/office-clock.ts | holdClock |
| src/office-ui.tsx | OfficePanel, OfficeShelf |
| src/offline-recovery.ts | cacheOrderSummaries, configureRecoveryActor, savedOfflineSummary |
| src/offline-summary.ts | offlineSummary, readOfflineSummary |
| src/order-announcements.ts | orderDetailPath, sendSafetyReport, useOrderAnnouncements |
| src/order-live-state.ts | isLiveWatchableStatus, orderLiveStateTag, trackLiveStateTag |
| src/order-recovery-banner.ts | orderRecoveryBanner |
| src/owner-device.ts | OWNER_CONTROL_PACKAGE, OWNER_DEVICE_LOCK, OWNER_DEVICE_TOKEN_KEY, OWNER_DEVICE_TOKEN_RE, OWNER_PROVISION_PREFIX, isOwnerControlAndroidTarget, loadOrProvisionOwnerDeviceToken, parseOwnerProvisionUrl, provisionOwnerDeviceTokenFromUrl |
| src/parcel-pricing-views.tsx | ParcelPinNeededCard, ParcelPinOverlay, ParcelPriceSection, RouteUnavailableCard, parcelCashTerms, pinSupportDraft, routeSupportDraft |
| src/parts.tsx | AccountScreen, EtaLine, HelpLinks, MoreOrders, OrderRow, PasswordCard, PlanCard, PushRow, RouteLine, ServiceIcon, SlotPicker, VerifyEmailNudge, etaShort, function, serviceMeta, tripTitle, useEntraReauth, useFormat, useOrders |
| src/payment-method-selector.tsx | PaymentMethodSelector |
| src/payment-rails.ts | activePaymentRails, canSettleWithRail, effectivePaymentRail, hasMultiplePaymentRails, isPaymentRailId, paymentRailById, paymentRailLabel, paymentRails, resolveMarketPaymentRails, resolveSessionPaymentMethods, validateOrderPaymentRail, validatePaymentAmountMinor |
| src/personal-services.ts | bookingService, clearHomeDestination, lastShopAddress, personalServices, readHomeDestination, rememberHomeDestination, shopAddressForOrder |
| src/phone-card.tsx | PhoneCard, function |
| src/phone-recovery.tsx | PhoneRecovery, function |
| src/phone-test.ts | phoneTestConfig |
| src/phone/client.ts | digest, keyValue, newUuid, phoneApi |
| src/phone/command.ts | DEVICE_KEY, commandSlot, memorySlot, sessionScope, stableDeviceId, storedSlot |
| src/phone/flow.ts | awaitingProvider, clock, codeInput, codeUsable, deliveryKey, gateOf, gateReasonKey, issueKey, latestChallenge, normalizePhoneInput, outcomeOf, phoneInputOk, secondsUntil |
| src/phone/notice.ts | setAuthNotice, takeAuthNotice |
| src/phone/requests.ts | issueBody, phoneRequests, proveBody, recoveryIssueBody, recoveryProveBody |
| src/pickup-location.ts | pickupLocation, rememberHere, rememberedHere |
| src/pin-sheet.tsx | PIN_SHEET_FLOAT, PinSheet, function |
| src/place-detail.ts | categoryLabel, placeDetail, placeHours, placeOpenLabel, placeOpenState, placePhone, placeWebsite, websiteHost |
| src/place-rules.ts | PLACE_LIMITS, hasMarkup, looksLikeWebsite, parsedWebsiteLength, placeFormProblems, placePhoneDigits, validPlaceHours, validPlacePhone, visibleText, writtenInArabic |
| src/place-search.ts | confirmPlace, mapChoices, pinCaption, placeAt, proposePlace, searchPlaces |
| src/place-sheet.tsx | PlaceSheet, placeDistance, placeFacts |
| src/place-suggestion.tsx | PlaceSuggestionForm, function |
| src/presence-start-guard.ts | createPresenceStartGuard |
| src/pricing-areas.ts | PRICING_AREAS_V1, classifyParcel, classifyParcelForPricing, datasetServedCity, isSameTownParcel |
| src/profile-switch.tsx | ProfileButton, ProfileDot, captainStateLabel, openProfiles, profilesLabel, shopStateLabel, useProfileUpdates |
| src/protected-recovery.ts | createProtectedRecovery |
| src/push-channels.ts | DEFAULT_PUSH_CHANNEL, PUSH_CHANNELS, PUSH_CHANNEL_SET, isSupportedPushChannelSet, pushChannelFor |
| src/push-state.ts | nativePushRegistered, setNativePushRegistered |
| src/push.ts | disablePush, dropLocalPush, enablePush, pushState, pushSupported, refreshPush |
| src/receipt-actions.ts | receiptActions |
| src/receipt-payment.ts | digitalSettlement, doorCashStep, doorMoment, fareLines, isCashOrder, paymentLine, railStatusLine, receiptPaymentSummary, receiptTotal |
| src/recovery-storage.ts | acknowledgeRecoveryWake, pendingRecoveryWake, recoveryStorage |
| src/reverse-place.ts | REVERSE_CACHE, cachedPlace, clearPlaceCache, rememberPlace, reverseKey, reversePlace |
| src/ride-flow.ts | PARCEL_PICKUP_FAR_KM, RIDE_ARRIVAL_RADIUS_METERS, arrivalDistanceKm, capacityCommand, dispatchAcceptance, parcelPickupFarKm, rideStep, secondsUntil |
| src/ride-pricing-views.tsx | CaptainSharedJobCard, ReceiptCashHeader, ReceiptRatingCard, ReceiptTipNote, RideReviewSection |
| src/road.tsx | RouteCheckpoints, useRoad |
| src/roads-utils.ts | filterRoadsByCity, roadCityIds, sortRoadsByUrgency |
| src/route-map.android.tsx | PinMap, RouteMap, canPin, usePinZoom |
| src/route-map.native.tsx | Car, PinMap, RouteMap, canPin, usePinZoom |
| src/route-map.tsx | PinMap, RouteMap, canPin, usePinZoom |
| src/route-preview.tsx | RoutePreview |
| src/runtime-config.ts | configureRuntime, defaultRuntimeValues, effectiveRuntime, mapReadyMs, readRuntimeConfiguration, resetRuntime, runtimeRegistry, runtimeValues, subscribeRuntime |
| src/scene-map.tsx | BaselinePin, BaselineRoute, SceneMap, SceneMapView |
| src/screen-content-view.tsx | ScreenContentView |
| src/serial-lock.ts | inProcess |
| src/service-area.ts | SERVICE_KM, WEST_BANK_BORDER_POCKETS, WEST_BANK_POCKET_MAX_KM, cities, crowKm, serviceCities |
| src/session.tsx | SessionProvider, useSession |
| src/share-message.ts | sendToRecipient, shareMessage, shareableCode, whatsappLink |
| src/shared-location.ts | LINK_INPUT_LIMIT, decodePlusCode, encodePlusCode, incomingShareBookPath, isAllowedMapHost, isPlainMapUrl, parseIncomingShareText, parseSharedLocation, placeInputValue, plusCodeArea, recoverPlusCode, sharedSearchInput |
| src/shop-cart.ts | cartGoods, clearCart, clearShopCartForSignOut, currentCart, otherShop, qtyOf, readCart, refreshCart, replaceCart, setPolicy, setQuantity, setShopCartUser, shopCartKey, storedCart, useCart |
| src/shop-checkout.ts | basketIdentity, newShopCheckout, readShopCheckout, readShopDelivery, shopCheckoutBody, shopCheckoutKey, shopCheckoutLimits |
| src/shop-edit.ts | canEditShopLines, canEditShopNote, draftQty, setDraftQty, shopEditBody |
| src/shop-places.ts | selectedShopPlace, shopPlaceChoices |
| src/shop-pricing-views.tsx | CaptainShopFeePanel, ShopCartLowerNote, ShopDriverLoweredCard |
| src/shop-reorder.ts | fetchReorder, reorderCart, reorderChanges |
| src/shop-ui.tsx | QtyControl, SealToggles, ShopAdminPanel, ShopCustomerPanel, ShopHandover, ShopLines, function, qtyLabel, reorderShop, sealsBody, sealsReady, shopAcceptDeadline, shopAcceptable, shopExtensionLabel, todayHours, useCountdown |
| src/storage.ts | storage |
| src/text-scale.ts | curvedScale, lineHeightFor, linesFor, maxScale, spToDp, tailRoom, wrapAbove |
| src/theme-context.tsx | ThemeProvider, themeKits, themedStyles, usePalette, useTheme |
| src/theme.ts | afterDark, colors, face, journeyState, layers, lineOf, lines, mapColors, motion, palettes, radius, resolveTheme, shadows, sheet, sheetDepth, sizes, space, stateLook, sunTimes, themeChoices, type |
| src/track-shop.ts | publicShopState, shopStepOpen, trackShopKey, trackShopStates |
| src/trip-search.tsx | TripSearch, formatSearchDistance, sharedMessage |
| src/ui.tsx | Appear, Avatar, Badge, BoundedFooter, Button, Card, Check, Choices, CodeField, Empty, ErrorText, Field, FilterChips, Header, IconButton, ListGroup, ListRow, Loading, Logo, LogoGust, Press, Pulse, Radar, Rail, Reason, Row, Screen, Section, SideRail, Stat, Stepper, TabBar, Txt, WideContext, confirm, focusRing, haptic, headingFont, iconSize, isKeyboardFocus, logoHeadStyle, logoHoleStyle, logoMark, logoStreakStyle, logoTurnArcStyle, logoTurnClipStyle, palette, shadow, sheetShadow, size, stateIcon, statusTone, tabIcon, tones, useCopy, useLines, webNoOutline |
| src/use-driver-recovery.ts | useDriverRecovery |
| src/use-once.ts | guarded, makeOnce, useOnce |
| src/use-second-tick.ts | useSecondTick |
| src/wallet-contract.ts | buildCustomerWalletSummary, classifyWalletCredit, maxApplicableWalletMinor, validateWalletApplication |
| src/web-storage.ts | webGet, webSet |
| src/welcome-carousel.tsx | STAGE, WelcomeCarousel, stageSize, swipeStep, tourSlides |
| src/wind-kit.tsx | Banner, CodeCells, Countdown, JourneyRail, LiveStrip, MapChip, MapControls, MoneyLine, Note, OptionRow, PersonRow, ProfileChip, SafetyRow, SearchPill, ServiceTabs, Skeleton, SkeletonCard, SkeletonList, StateMark |
| src/wire-contracts.ts | readDriverReceipt, readEta, readJourney, readOrder, readPriceQuote, validateApiResponse |
| server/domain/account-profiles.ts | previewProfiles |
| server/domain/active-gps-routes.ts | registerActiveGpsRoutes |
| server/domain/admin-assign.ts | registerAdminAssignRoutes |
| server/domain/block-review.ts | custodyBlockFrom, registerBlockReviewRoutes |
| server/domain/booking-receipts.ts | readBookingReceipt, registerBookingReceiptRoutes |
| server/domain/cash-ops.ts | registerCashOpsRoutes |
| server/domain/cash-receipts.ts | registerCashReceiptRoutes |
| server/domain/client-address.ts | clientAddress |
| server/domain/command-receipts.ts | registerCommandReceiptRoutes |
| server/domain/commands.ts | versionedCommand |
| server/domain/custody.ts | registerCustodyRoutes |
| server/domain/destination-change.ts | destinationAvailable, destinationEligible, destinationOriginal, pendingDestination, registerDestinationRoutes |
| server/domain/diagnostics.ts | logServerError |
| server/domain/dispatch.ts | DISPATCH_SHORTLIST_LIMIT, Dispatch, acceptOffer, available, cancelForOrder, candidates, decline, deferIfBusy, dispatchAvailable, hasOpenOffer, idleCreditSeconds, issueNext, issueNextLocked, leaseNonceFor, leaseNonceHash, lockOrderAndRound, offerSeconds, offerSettingsAvailable, offerVehicleCompatible, processExpiries, rankCandidates, rankScore, recordRelease, registerDispatchRoutes, requireAvailable, retireOffer, retry, setOfferSeconds, startRound, startRoundLocked, straightLineEta, summary, verifyVehiclePooling |
| server/domain/door-cash.ts | doorCash |
| server/domain/dr-rehearsal.ts | EXPECTED_SQLITE_SCHEMA_VERSION, REQUIRED_SQLITE_TABLES, runSqliteDrRehearsal |
| server/domain/driver-receipts.ts | registerDriverReceiptRoutes |
| server/domain/driver-refusal.ts | driverRefusal |
| server/domain/eligibility.ts | Eligibility, approach, approachMaxAgeMs, audit, available, base, checked, coverage, coverageDeclared, dispatchEnabled, documentExpired, driverDocumentRefusal, eligibilityDefaults, geometry, guard, lockCaptain, lockPolicy, lockResources, markInspection, measuredCapability, measuredScopes, openToDriver, permit, registerEligibilityRoutes, unknown |
| server/domain/entra.ts | EntraUnavailableError, entraConfig, registerEntraRoutes, resetEntraJwksCache, verifyEntraIdToken |
| server/domain/eta-calibration.ts | MIN_CALIBRATION_SAMPLES, WEST_BANK_GOVERNORATES, auditRouteCorpus, routeDeviationRatio, summarizeEtaCalibration |
| server/domain/events.ts | durableProtocolAvailable, enqueuePush, expoDestination, publicEvent, subscriptionKey |
| server/domain/firebase-email.ts | firebaseContinuationUrl, firebaseEmailService, function, recordRecoveryEmailProof, recoveryEmailVerified, registerRecoveryEmailRoutes, retireFirebaseEmail, validMailboxProof |
| server/domain/firebase-reset.ts | FirebaseCreateRejected, createFirebaseReset, firebaseReset, function |
| server/domain/google-routing.ts | COMPUTE_ROUTES_PATH, FIELD_MASK, GOOGLE_ROUTES_ORIGIN, GoogleRoutesError, SIGNIFICANT_MOVEMENT_METRES, coordinate, createGoogleRoutes, decodePolyline, latLngQuery, registerGoogleRouteRoutes, routesDisabled, shouldReroute |
| server/domain/journey.ts | acceptedFareChange, etaProjection, fareAmounts, journeyOrder, offerFailure, storedFareAmounts, validFareChange |
| server/domain/ledger.ts | Ledger, PROJECTED_CASH_CAP_MINOR, RETURN_NO_FARE, adminBalances, cashJournal, collect, createReceipt, driverBalance, driverLedger, ensureAccount, gate, getReceipt, guardAcceptance, importLegacy, isCaptainPay, ledgerAvailable, ledgerConfig, order, postJournal, projectedExposure, registerLedgerRoutes, tx |
| server/domain/locality-crosswalk.ts | evaluateLocalityCrosswalk, parseCsv |
| server/domain/markets.ts | registerMarketRoutes |
| server/domain/money.ts | cashOwed |
| server/domain/native-push.ts | NONESSENTIAL_KINDS, NativePush, PUSH_KINDS, URGENT_KINDS, actor, available, defaultPrefs, isUrgentPushKind, nativeDeviceHash, nativePushAvailable, nativeSuppression, nativeTokenHash, parsePrefs, preferences, register, registerNativePushRoutes, unregister |
| server/domain/nearby.ts | NEARBY_TTL_MS, clearNearby, forgetDriver, registerNearbyRoutes, sawDriver |
| server/domain/offers.ts | registerOfferRoutes |
| server/domain/office.ts | OFFICE_HOLD, isSupportTransfer, officeState, registerOfficeRoutes, remindOffice, returnCustody |
| server/domain/opencode.ts | OpencodeService, available, cliEnvironment, createOpencode, getJob, listJobs, registerOpencodeRoutes, runJob |
| server/domain/ops.ts | Ops, audit, createCase, decideApproval, event, gate, grantRole, listCases, listStaffActions, mutate, needStaff, opsAvailable, registerOpsRoutes, requestApproval, staffActor, staffRoleOf, tx |
| server/domain/order-recipient.ts | DELIVERY_ATTEMPT_LIMIT, registerOrderRecipientRoutes |
| server/domain/owner-control.ts | adminRequestAllowed, privateAdminEnabled, suppressAdminPush |
| server/domain/passwords.ts | PasswordBusyError, closePasswordHasher, hashPassword, passwordKdfStatus, verifyPassword |
| server/domain/payments.ts | COD_LIMIT_MINOR, FakePaymentsProvider, Payments, applyProviderEvent, capture, codEvent, codGoodsMinor, codGoodsMinorBatch, collectCod, create, createCod, createIntent, createPayments, gate, getCod, getIntent, order, orderPaymentSettlement, orderPaymentSettlementBatch, paymentSettlementField, paymentsAvailable, paymentsConfig, providerGate, query, reconcileRefunds, recordQueryResult, recordRefund, refund, refundOrder, registerPaymentsRoutes, remitCod, resolveCod, settlementFromIntent, settlementGate, tx, void |
| server/domain/phone-identity.ts | PhoneIdentity, actor, admitPublicChallenge, audit, authority, available, capabilities, command, dispatch, drain, forget, issue, lock, loginAccount, map, mapping, phonePolicy, phoneSchemaAvailable, prove, rate, reconcileStale, registerPhoneRoutes, reserveBudget, review, self, serialize |
| server/domain/phone-number.ts | parsePhoneNumber |
| server/domain/phone-provider.ts | AcsCommunication, OoredooCommunication, phoneConfig, send, token |
| server/domain/pickup-change.ts | bookedPickup, pendingPickup, registerPickupRoutes |
| server/domain/pickup-pay-review.ts | registerPickupPayRoutes |
| server/domain/place-contributions.ts | approvedPlaceSuggestions, contributionDetail, registerPlaceContributionRoutes |
| server/domain/place-index.ts | areaName, nearbyPlaces, pinLabel, placeNameKeys, registerPlaceIndexRoutes, streetName, suggestPlaces |
| server/domain/place-link.ts | LinkError, registerPlaceLinkRoutes, resolveSharedLink |
| server/domain/place-search.ts | registerPlaceSearchRoutes |
| server/domain/place-withdrawals.ts | WITHDRAWAL_SCOPES, activePlaceWithdrawals, applyPlaceWithdrawals, placeWithdrawalKey, registerPlaceWithdrawalRoutes, withdrawalMatches |
| server/domain/presence.ts | Presence, actor, available, command, heartbeat, location, offline, online, registerPresenceRoutes, status, sweep, valid |
| server/domain/priority.ts | bookingPriority, checkPriorityCutoff, priorityIdentity |
| server/domain/private-objects.ts | InMemoryObjectStore, OBJECT_READ_TTL_MS, PRIVATE_OBJECT_CONTENT_TYPES, PRIVATE_OBJECT_MAX_BYTES, PRIVATE_OBJECT_PURPOSES, PURPOSE_RETENTION_DAYS, PrivateObjects, content, createPrivateObjects, fakeObjectScanner, gate, get, list, mintRead, objectsConfig, orderFor, privateObjectsAvailable, put, registerPrivateObjectRoutes, scan, upload |
| server/domain/public-url.ts | MAX_PUBLIC_WEBSITE, publicWebsite |
| server/domain/quotes.ts | buildCrossings, consumeQuote, createQuoteRecord, evaluateQuoteFeasibility, fetchQuote, fetchQuoteForUpdate, itineraryHash, minorUnits, quotesAvailable, tariffBasisPoints, tariffSnapshotFor, tariffVersionFor |
| server/domain/realtime.ts | REALTIME_TTL_MS, Realtime, available, cursor, forShare, forUser, issue, registerRealtimeRoutes, verify |
| server/domain/recent-recipients.ts | RECENT_RECIPIENT_DAYS, RECENT_RECIPIENT_LIMIT, recentRecipients, registerRecentRecipientRoutes |
| server/domain/resource-scope.ts | DECLARED_DIM_MAX_MM, DECLARED_ITEM_MAX, DECLARED_MASS_MAX_GRAMS, ResourceScope, appendCustody, assertScheduleKept, assertVehicleFits, custodyFor, declaredScopeRow, effective, getScope, lockVehicle, orderFor, pausedActual, pickupCheck, putScope, registerResourceScopeRoutes, reissueAndResume, requireAvailable, requireReissue, resolveScope, resume, saveDeclaredScope, scopeAvailable, scopePayloadHash, serializeScope, summary, validateDeclaredScope |
| server/domain/restriction-geometry.ts | denseLinesWithinDistance, densifyGreatCircle, forwardMatch, isPosition, isValidLineString, lineLocateFraction, linesIntersect, linesWithinDistance, parseLineString, segmentsIntersect |
| server/domain/ride-lifecycle.ts | RIDE_ARRIVAL_FIX_MAX_AGE_MS, RIDE_ARRIVAL_RADIUS_METERS, RIDE_GRACE_EXTENSION_MS, RIDE_GRACE_MS, RideLifecycle, arrive, available, boardingEnabled, boardingInfo, clearAssignment, dispatchAssigned, ensureAssignment, ensureRow, extendGrace, graceExtensionAvailable, guardAdvance, invalidateBoardingProof, latestFix, loadRideForArrival, markVerified, metadataAvailable, noShow, noteIssued, overrideArrival, registerRideLifecycleRoutes, requireAvailable, resetBoarding, resetGraceExtension, rideLifecycleAvailable, summary |
| server/domain/route-quality.ts | bestRoute, checkpointDelaySeconds, expectedMinutes, expectedSeconds |
| server/domain/routing-policy.ts | evaluateRoutingEvidence |
| server/domain/routing-status.ts | registerRoutingStatusRoutes |
| server/domain/runtime-readiness.ts | capabilityMigrations, capabilityState, cashClientFenced, cashProtocolBuild, clientConfiguration, clientUpdateRequired, registerRuntimeRoutes, schemaMigrations, tripCodeBuild, tripCodeClientTooOld |
| server/domain/session-mode.ts | captainActivity, captainGrant, captainHasWork, captainIdleMs, captainOfflineReason, captainOnline, defaultMode, expireCaptainAvailability, hasCaptainProfile, modeAuthority, registerModeRoutes, rideDue, setCaptainAvailability, setCaptainOffline, supportedMode, switchSessionMode |
| server/domain/session-policy.ts | SESSION_DAYS, SESSION_DAY_MS, SESSION_IDLE_DAYS |
| server/domain/shop.ts | defaultSubstituteQtyMilli, evaluateChange, function, goodsOf, localClock, openAt, pendingShopRequests, registerShop, shopTables |
| server/domain/statistics.ts | customerStatistics, driverStatistics |
| server/domain/support.ts | SUPPORT_TAGS, function, maskPhone, registerSupportRoutes |
| server/domain/telemetry.ts | OperationalTelemetry, isLongPollRoute, normalizeRouteGroup |
| server/domain/wallet.ts | customerWalletSummary, registerWalletRoutes |
| server/http/database-errors.ts | databaseUnavailable |
| server/main.ts | UNACCEPTED_NOTICE_BEFORE, alertMissedBackup, alertReleasedJobs, db, dispatchPickupEta, dispatchPickupEtas, eligibility, expireStaleDemand, liveWatcherCount, loginCheck, persistence, phoneIdentity, promote, pruneExpired, purgeExpiredQuotes, recoverBlockReviews, remindOfficeJobs, rewardReferral, scrubDeletedQuotes, seedCheckpoints, server, shopSweep, shutdown, sweepFirebaseResets, webCspFor |
| server/migrate.ts | NON_LEGACY_TABLES, importSnapshot, minor, readSnapshot, reconcile, snapshotSqlite |
| server/push.ts | b64url, encrypt, expoChannelId, expoPushDelivering, isDeviceNotRegistered, pushEndpoint, pushSubject, sendExpoPush, vapid, webPushKind |
| server/worker.ts | DurableWorker, claim, expoTarget, finish, processDispatchExpiries, processRefundReconciliation, run, runOnce, subscription, validate, webPush |

## Storage and migrations

Q12 owns SQLite DDL and runtime upgrades. Q13 owns postgres-schema.ts and its ordered SQL inputs. Check both on isolated fixtures. Counts here are literal DDL names, excluding implicit indexes and runtime-generated identifiers. Worker delivery, timeline, web push, Expo push, dispatch expiry, refund reconciliation, lease expiry and dead-letter recovery require the PostgreSQL gate.

| DDL source | Tables created | Explicit indexes |
|---|---|---|
| server/db/account-profiles.sql | captain_profiles | — |
| server/db/account-profiles.ts | — | merchant_items_request, sessions_one_captain |
| server/db/email-recovery.sql | firebase_email_attempts, recovery_email_proofs | firebase_email_account, firebase_email_cleanup, firebase_email_one_live_recipient, firebase_email_recipient |
| server/db/postgres-accepted-offer-revision.sql | — | — |
| server/db/postgres-active-gps.sql | driver_active_gps_generations, driver_active_gps_session_ids, driver_active_gps_sessions | driver_active_gps_session_ids_driver |
| server/db/postgres-audit.sql | — | — |
| server/db/postgres-block-reviews.sql | courier_block_reviews | courier_block_reviews_open |
| server/db/postgres-boarding-metadata.sql | — | — |
| server/db/postgres-captain-pay.sql | — | cash_entries_source_order, security_events_order_action |
| server/db/postgres-cash-resolution.sql | — | — |
| server/db/postgres-destinations.sql | destination_changes | destination_changes_order |
| server/db/postgres-dispatch.sql | assignment_history, dispatch_offers, dispatch_rounds | assignment_history_order, dispatch_offers_one_open_driver, dispatch_offers_one_open_round, dispatch_offers_open_expiry, dispatch_offers_order, dispatch_rounds_one_open, dispatch_rounds_open_deadline, dispatch_rounds_order |
| server/db/postgres-door-cash.sql | — | — |
| server/db/postgres-eligibility-repairs.sql | order_approaches | order_approaches_candidate |
| server/db/postgres-eligibility.sql | capacity_reservations, capacity_stops, driver_eligibility, driver_vehicles, eligibility_audit, eligibility_offers, eligibility_policy, order_requirements, route_permissions, service_areas, vehicle_runs, vehicles, verification_checks | capacity_reservations_vehicle, route_permissions_corridor_gist, service_areas_geometry_gist |
| server/db/postgres-entra.sql | entra_replay | users_entra_oid_unique |
| server/db/postgres-events.sql | consumer_inbox, domain_events, event_projection, event_sequences, outbox | domain_events_order, outbox_due |
| server/db/postgres-firebase-reset.sql | firebase_resets | — |
| server/db/postgres-freight-crew.sql | — | — |
| server/db/postgres-guards.sql | command_results, driver_run_resources, service_zone_geometries | driver_locations_point_gist, orders_exclusive_driver, orders_open_driver, service_zone_geometries_gist |
| server/db/postgres-ledger.sql | cash_receipt_events, cash_receipts, ledger_accounts, ledger_entries, ledger_journals | cash_receipt_events_receipt, cash_receipts_driver, ledger_accounts_owner, ledger_entries_account, ledger_entries_journal, ledger_journals_cash_entry, ledger_journals_order |
| server/db/postgres-native-push-channels.sql | — | — |
| server/db/postgres-native-push.sql | native_push_tokens | native_push_tokens_enabled, native_push_tokens_user |
| server/db/postgres-offer-revision.sql | — | — |
| server/db/postgres-ops-repairs.sql | — | — |
| server/db/postgres-ops.sql | financial_approvals, staff_actions, support_case_events, support_cases | — |
| server/db/postgres-parcel-priority.sql | order_command_rejections | — |
| server/db/postgres-payment-method.sql | — | — |
| server/db/postgres-payments-repairs.sql | END | — |
| server/db/postgres-payments.sql | END, merchant_cod, merchant_cod_events, payment_attempts, payment_events, payment_intents, refunds | — |
| server/db/postgres-phone.sql | phone_aliases, phone_audit, phone_challenges, phone_command_results, phone_mappings, phone_profiles, phone_provider_budget, phone_rate_windows | phone_challenge_device, phone_challenge_number, phone_challenge_scope, phone_challenge_stale, phone_verified_mapping_per_user, users_phone_group_review |
| server/db/postgres-pickup-change.sql | pickup_changes | pickup_changes_pending |
| server/db/postgres-pickup-refusal.sql | — | — |
| server/db/postgres-piece-count.sql | — | — |
| server/db/postgres-place-suggestions.sql | place_suggestion_audit, place_suggestions | place_suggestion_audit_suggestion, place_suggestions_author, place_suggestions_dedupe, place_suggestions_status |
| server/db/postgres-place-withdrawals.sql | place_withdrawal_audit, place_withdrawals | place_withdrawal_audit_withdrawal, place_withdrawals_active_target, place_withdrawals_status |
| server/db/postgres-pooling-guard.sql | — | orders_exclusive_driver |
| server/db/postgres-presence.sql | driver_latest_locations, driver_presence_audit, driver_presence_sessions | driver_latest_positions, driver_presence_lease, sessions_presence_owner |
| server/db/postgres-quote-privacy.sql | — | — |
| server/db/postgres-quotes.sql | quotes, road_restriction_policy, road_restrictions | orders_quote, quotes_consumed_order, quotes_customer_created, quotes_expires, road_restrictions_geometry_gist, road_restrictions_key |
| server/db/postgres-recent-recipients.sql | hidden_recipients | — |
| server/db/postgres-resource-scope.sql | custody_records, order_declared_scope, order_scope_checks, private_object_reads, private_objects | custody_records_order, order_declared_scope_source_ref, order_scope_checks_order, private_object_reads_object, private_objects_order |
| server/db/postgres-review-security.sql | — | — |
| server/db/postgres-ride-lifecycle.sql | ride_boarding_attempts, ride_lifecycle | ride_lifecycle_driver |
| server/db/postgres-saved-place-points.sql | — | — |
| server/db/postgres-schema-parity.sql | — | security_events_action_id, sessions_user, subscriptions_user_status |
| server/db/postgres-schema.sql | cash_entries, checkpoint_reports, checkpoints, driver_locations, email_codes, order_actions, order_commands, order_disputes, order_messages, order_offers, order_releases, orders, partner_orders, promo_codes, promo_owners, promo_redemptions, proof_attempts, push_keys, push_subscriptions, referral_codes, referrals, request_limits, safety_incidents, saved_places, security_events, sessions, settings, subscriptions, users | cash_entries_driver, cash_entries_request, checkpoint_reports_recent, order_messages_order, order_messages_request, orders_customer, orders_customer_stats, orders_driver, orders_driver_stats, orders_share_token, orders_status, promo_redemptions_promo, push_subscriptions_user, referrals_order, referrals_referrer, safety_incidents_open, safety_incidents_order, users_email_unique |
| server/db/postgres-schema.ts | schema_migrations | — |
| server/db/postgres-scope-resync.sql | — | — |
| server/db/postgres-sessions-repairs.sql | — | sessions_user |
| server/db/postgres-sessions.sql | — | — |
| server/db/postgres-shop-restaurants.sql | — | — |
| server/db/postgres-shop.sql | merchant_hours, merchant_items, merchants, shop_changes, shop_faults, shop_handover_checks, shop_ledger, shop_lines, shop_orders, shop_seals, shop_snapshots | merchant_items_merchant, orders_exclusive_driver, shop_changes_pending, shop_ledger_driver, shop_ledger_merchant, shop_lines_order, shop_orders_merchant, shop_snapshots_order |
| server/db/postgres-subscriptions.sql | — | subscriptions_pending |
| server/db/postgres-support.sql | support_messages, support_threads | support_messages_request, support_messages_thread, support_threads_closed, support_threads_one_open, support_threads_queue, support_threads_user |
| server/db/postgres-unaccepted-notice.sql | — | — |
| server/db/sqlite-schema.ts | cash_entries, checkpoint_reports, checkpoints, courier_block_reviews, destination_changes, driver_locations, email_codes, entra_replay, firebase_resets, hidden_recipients, native_push_tokens, opencode_jobs, order_actions, order_command_rejections, order_commands, order_disputes, order_messages, order_offers, order_releases, orders, partner_orders, pickup_changes, place_suggestion_audit, place_suggestions, place_withdrawal_audit, place_withdrawals, promo_codes, promo_owners, promo_redemptions, proof_attempts, push_keys, push_subscriptions, quotes, referral_codes, referrals, request_limits, road_restriction_policy, road_restrictions, safety_incidents, saved_places, security_events, security_events_audit_upgrade, sessions, settings, subscriptions, support_messages, support_threads, users, users_vehicle_upgrade | cash_entries_driver, cash_entries_request, cash_entries_source_order, checkpoint_reports_recent, courier_block_reviews_open, destination_changes_order, idx_orders_customer_status_id, idx_orders_driver_status_id, idx_orders_status_completed, native_push_tokens_user, order_messages_order, order_messages_request, orders_customer, orders_customer_stats, orders_driver, orders_driver_stats, orders_share_token, orders_status, pickup_changes_pending, place_suggestion_audit_suggestion, place_suggestions_author, place_suggestions_dedupe, place_suggestions_status, place_withdrawal_audit_withdrawal, place_withdrawals_active_target, place_withdrawals_status, promo_redemptions_promo, push_subscriptions_user, quotes_customer_created, quotes_expires, referrals_order, referrals_referrer, safety_incidents_open, safety_incidents_order, security_events_action_id, security_events_order_action, sessions_token_user, sessions_user, subscriptions_pending, subscriptions_user_status, support_messages_request, support_messages_thread, support_threads_closed, support_threads_one_open, support_threads_queue, support_threads_user, users_email_unique, users_entra_oid_unique |
| server/db/sqlite-shop.ts | IF, merchant_hours, merchant_items, shop_changes, shop_faults, shop_handover_checks, shop_ledger, shop_lines, shop_orders, shop_seals, shop_snapshots | merchant_items_merchant, shop_changes_pending, shop_ledger_driver, shop_ledger_merchant, shop_lines_order, shop_orders_merchant, shop_snapshots_order |

## Runner registration

U = npm test. P = npm run test:persistence. L = legacy parity called by P. Filter by suite name with --filter, removing .test.mjs for legacy. These are selections, not pass counts.

| Suite under tests | U | P | L |
|---|---|---|---|
| account-delete-ui.test.mjs | yes | — | — |
| account-profiles.test.mjs | yes | yes | — |
| account-status.test.mjs | yes | — | — |
| activation-gates.mjs | yes | — | — |
| active-gps-client.test.mjs | yes | — | — |
| active-gps-native.test.mjs | yes | — | — |
| active-gps.mjs | — | yes | — |
| admin-assign.test.mjs | yes | — | — |
| admin-audit.test.mjs | yes | — | — |
| admin-cash-command.test.mjs | yes | — | — |
| admin-dashboard-map-polish.test.mjs | yes | — | — |
| admin-places-error.test.mjs | yes | — | — |
| admin-push-suppressed.test.mjs | yes | — | — |
| admin-recovery-ui.test.mjs | yes | — | — |
| admin-review.test.mjs | yes | — | — |
| admin-settings.test.mjs | yes | — | — |
| admin-stats-daily.test.mjs | yes | — | — |
| android-map-touch.test.mjs | yes | — | — |
| api-client.test.mjs | yes | — | — |
| api-focus.test.mjs | yes | — | — |
| api.test.mjs | yes | — | — |
| audit-gate.test.mjs | yes | — | — |
| authz-matrix.test.mjs | yes | — | — |
| azure-infra.test.mjs | yes | — | — |
| background-location.test.mjs | yes | — | — |
| background-permission.test.mjs | yes | — | — |
| background-registration.test.mjs | yes | — | — |
| backup.test.mjs | yes | — | — |
| booking-auth.test.mjs | yes | — | yes |
| booking-controls.test.mjs | yes | — | — |
| booking-freight-fields.test.mjs | yes | — | — |
| booking-gps-gesture.test.mjs | yes | — | — |
| booking-map-feedback.test.mjs | yes | — | — |
| booking-map-sheet.test.mjs | yes | — | — |
| booking-recovery-actions.test.mjs | yes | — | — |
| booking-retry-receipt.test.mjs | yes | — | — |
| booking-schedule-restore.test.mjs | yes | — | — |
| booking-session-actions.test.mjs | yes | — | — |
| booking-submit-guards.test.mjs | yes | — | — |
| brand-mark.test.mjs | yes | — | — |
| cancel-race.test.mjs | yes | — | — |
| capacity.mjs | — | yes | — |
| captain-earnings-layout.test.mjs | yes | — | — |
| captain-night-slice3.test.mjs | yes | — | — |
| captain-signup.test.mjs | yes | — | — |
| cash-ceiling.test.mjs | yes | — | — |
| cash-lines.test.mjs | yes | — | — |
| cash.test.mjs | yes | — | — |
| change-destination.test.mjs | yes | — | yes |
| chat-outbox.test.mjs | yes | — | — |
| chat.test.mjs | yes | — | yes |
| check-test-apk.test.mjs | yes | — | — |
| clean-typecheck.test.mjs | yes | — | — |
| client-address.test.mjs | yes | — | — |
| client-diagnostics.test.mjs | yes | — | — |
| commands-sqlite.mjs | — | yes | — |
| commands.mjs | — | yes | — |
| confirmation-layout.test.mjs | yes | — | — |
| contracts-money.test.mjs | yes | — | — |
| contracts.test.mjs | yes | — | — |
| courier-block.test.mjs | yes | — | yes |
| coverage.mjs | — | yes | — |
| credit.test.mjs | yes | — | yes |
| cross-process-claims.test.mjs | yes | yes | — |
| custody.test.mjs | yes | — | — |
| customer-cancel-recovery.test.mjs | yes | — | — |
| customer-location.test.mjs | yes | — | — |
| customer-rating.test.mjs | yes | — | — |
| database-logging.test.mjs | yes | yes | — |
| db-api.test.mjs | — | yes | — |
| db-persistence.test.mjs | — | yes | — |
| deadline-recovery.test.mjs | yes | — | — |
| dependencies.test.mjs | yes | — | — |
| dependency-security.test.mjs | yes | — | — |
| deploy-script.test.mjs | yes | — | — |
| deployment-probe.test.mjs | yes | — | — |
| deployment.test.mjs | yes | — | — |
| design-budget.test.mjs | yes | — | — |
| design-rtl-motion.test.mjs | yes | — | — |
| design-theme.test.mjs | yes | — | — |
| design-tokens.test.mjs | yes | — | — |
| digital-settlement-ui.test.mjs | yes | — | — |
| dispatch-migration.mjs | — | yes | — |
| dispatch-races.mjs | — | yes | — |
| dispatch-ranking.test.mjs | yes | — | — |
| dispatch-sqlite.mjs | yes | — | — |
| dispatch.mjs | — | yes | — |
| driver-command.test.mjs | yes | — | — |
| driver-destination.test.mjs | yes | — | yes |
| driver-location-diagnostics.test.mjs | yes | — | — |
| driver-multi-recipient.mjs | — | yes | — |
| driver-multi-recipient.test.mjs | yes | — | — |
| driver-presence-api.mjs | — | yes | — |
| driver-presence-card.test.mjs | yes | — | — |
| driver-presence-runtime.test.mjs | yes | — | — |
| driver-presence.test.mjs | yes | — | — |
| driver-recovery-api.test.mjs | yes | — | — |
| driver-scope.test.mjs | yes | — | yes |
| driver-signup-alert.test.mjs | yes | — | yes |
| eligibility-legacy.mjs | — | yes | — |
| eligibility-review.mjs | — | yes | — |
| eligibility.mjs | — | yes | — |
| email.test.mjs | yes | — | — |
| entra-exchange.test.mjs | yes | — | — |
| entra-result.test.mjs | yes | — | — |
| entra.test.mjs | yes | — | — |
| error-text.test.mjs | yes | — | — |
| events.mjs | — | yes | — |
| exceptions.test.mjs | yes | — | yes |
| f0-baseline.test.mjs | yes | — | — |
| firebase-reset.test.mjs | yes | yes | — |
| flow-views.test.mjs | yes | — | — |
| google-map-lifecycle.test.mjs | yes | — | — |
| google-map-web-framing.test.mjs | yes | — | — |
| google-maps-loader.test.mjs | yes | — | — |
| google-routing.test.mjs | yes | — | — |
| home-places-cache.test.mjs | yes | — | — |
| home-tracking-slice2.test.mjs | yes | — | — |
| install-locale.test.mjs | yes | — | — |
| israel-scripts.test.mjs | yes | — | — |
| job-alert-migration.test.mjs | yes | — | — |
| jobs-pagination.test.mjs | yes | — | — |
| journey-contracts.test.mjs | yes | — | — |
| journey.mjs | — | yes | — |
| large-text.test.mjs | yes | — | — |
| ledger-sqlite.mjs | yes | — | — |
| ledger.mjs | — | yes | — |
| legacy-restore.test.mjs | yes | — | — |
| live-order-sync.test.mjs | yes | — | — |
| locale-format.test.mjs | yes | — | — |
| location-permission-timeout.test.mjs | yes | — | — |
| location-web-clock.test.mjs | yes | — | — |
| map-cache.test.mjs | yes | — | — |
| map-cancel-ui-qa.test.mjs | yes | — | — |
| map-ground-parity.test.mjs | yes | — | — |
| map-host-3d.test.mjs | yes | — | — |
| map-policy.test.mjs | yes | — | — |
| map-security.test.mjs | yes | — | — |
| map.test.mjs | yes | — | yes |
| market-pack.test.mjs | yes | — | — |
| merchant-design-polish.test.mjs | yes | — | — |
| merchant-universal-ux.test.mjs | yes | — | — |
| messages-only.test.mjs | yes | — | — |
| model.test.mjs | yes | — | — |
| native-push-channel-list.test.mjs | yes | — | — |
| native-push-channel-set.test.mjs | yes | — | — |
| native-push-channels.test.mjs | yes | — | — |
| native-push-navigation.test.mjs | yes | — | — |
| native-push-session.test.mjs | yes | — | — |
| native-push-sqlite.mjs | yes | — | — |
| native-push.mjs | — | yes | — |
| native-runtime.test.mjs | yes | — | — |
| nav-steps.test.mjs | yes | — | — |
| offers.test.mjs | yes | — | — |
| offline-snapshot.test.mjs | yes | — | — |
| offline-view.test.mjs | yes | — | — |
| onboarding-guides.test.mjs | yes | — | — |
| opencode.test.mjs | yes | — | — |
| ops-sqlite.mjs | yes | — | — |
| ops.mjs | — | yes | — |
| order-announcements.test.mjs | yes | — | — |
| order-history-serialization.test.mjs | yes | — | — |
| order-payment-method.test.mjs | yes | yes | — |
| order-recipient-return.test.mjs | yes | — | — |
| order-recovery-banner.test.mjs | yes | — | — |
| order-support-takeover.test.mjs | yes | — | — |
| outbox.mjs | — | yes | — |
| parcel-pickup-far.test.mjs | yes | — | — |
| parcel-piece-count-ui.test.mjs | yes | — | — |
| parcel-piece-count.test.mjs | yes | yes | — |
| parcel-priority.mjs | — | yes | — |
| parcel-priority.test.mjs | yes | — | — |
| parcels.test.mjs | yes | — | yes |
| payment-rails.test.mjs | yes | — | — |
| payments-sqlite.mjs | yes | — | — |
| payments.mjs | — | yes | — |
| perf-and-ios-pwa.test.mjs | yes | — | — |
| persistence-cleanup.test.mjs | yes | yes | — |
| personal-home.test.mjs | yes | — | — |
| pg-booking-races.mjs | — | yes | — |
| pg-cancel-race.mjs | — | yes | — |
| pg-cash.mjs | — | yes | — |
| pg-claims.mjs | — | yes | — |
| pg-contracts.mjs | — | yes | — |
| pg-customer-rating.mjs | — | yes | — |
| pg-dialect.mjs | — | yes | — |
| pg-email.mjs | — | yes | — |
| pg-import.mjs | — | yes | — |
| pg-jobs-pagination.mjs | — | yes | — |
| pg-live-commit.mjs | — | yes | — |
| pg-memo.mjs | — | yes | — |
| pg-migration-lock.mjs | — | yes | — |
| pg-native-push-channel-set.mjs | — | yes | — |
| pg-offers.mjs | — | yes | — |
| pg-order-recipient.mjs | — | yes | — |
| pg-place-withdrawals.mjs | — | yes | — |
| pg-pooling.mjs | — | yes | — |
| pg-review-hardening.mjs | — | yes | — |
| pg-scheduled-unaccepted.mjs | — | yes | — |
| pg-shop.mjs | — | yes | — |
| pg-staff-roles.mjs | — | yes | — |
| pg-support-inbox.mjs | — | yes | — |
| pg-support-lost-item.mjs | — | yes | — |
| phone-acs.test.mjs | yes | — | — |
| phone-evidence.test.mjs | yes | — | — |
| phone-identity-authority.mjs | — | yes | — |
| phone-identity-deletion.mjs | — | yes | — |
| phone-identity-limits.mjs | — | yes | — |
| phone-identity-recovery.mjs | — | yes | — |
| phone-identity.mjs | — | yes | — |
| phone-provider.mjs | yes | — | — |
| phone-test-build.test.mjs | yes | — | — |
| phone-test-state.test.mjs | yes | — | — |
| phone-test.test.mjs | yes | — | — |
| phone-ui.test.mjs | yes | — | — |
| pickup-change.test.mjs | yes | yes | — |
| pickup.test.mjs | yes | — | yes |
| pilot50-3in1-flows.test.mjs | yes | — | — |
| pilot50-logic-fixes.test.mjs | yes | — | — |
| place-contributions.test.mjs | yes | — | — |
| place-detail.test.mjs | yes | — | — |
| place-index.test.mjs | yes | — | — |
| place-link.test.mjs | yes | — | — |
| place-recall.test.mjs | yes | — | — |
| place-search.test.mjs | yes | — | — |
| place-withdrawals.test.mjs | yes | — | — |
| places.test.mjs | yes | — | yes |
| pooling.test.mjs | yes | — | — |
| post-review-ui-regressions.test.mjs | yes | — | — |
| presence-migration.mjs | — | yes | — |
| presence.mjs | — | yes | — |
| presentation.test.mjs | yes | — | — |
| pricing-areas-v2-input.test.mjs | yes | — | — |
| pricing-areas.test.mjs | yes | — | — |
| privacy-location.test.mjs | yes | — | — |
| private-objects.mjs | — | yes | — |
| profile-switching.test.mjs | yes | — | — |
| profiles-focus-refresh.test.mjs | yes | — | — |
| promo.test.mjs | yes | — | yes |
| protected-recovery.test.mjs | yes | — | — |
| push-server.test.mjs | yes | — | yes |
| push-unaccepted.test.mjs | yes | — | — |
| push.test.mjs | yes | — | — |
| quotes-routing.mjs | — | yes | — |
| quotes.mjs | — | yes | — |
| rea-harness.test.mjs | yes | — | — |
| realtime-auth.mjs | — | yes | — |
| receipt-actions.test.mjs | yes | — | — |
| receipt-payment.test.mjs | yes | — | — |
| recent-recipients.test.mjs | yes | yes | — |
| recipient.test.mjs | yes | — | yes |
| recovery-storage.test.mjs | yes | — | — |
| referral.test.mjs | yes | — | yes |
| registration.test.mjs | yes | — | — |
| requeue-price-ceiling.test.mjs | yes | — | — |
| resource-scope-sqlite.mjs | yes | — | — |
| resource-scope.mjs | — | yes | — |
| restaurant-migration.test.mjs | yes | — | — |
| restriction-geometry.test.mjs | yes | — | — |
| review-fixes.test.mjs | yes | — | — |
| review-security-admission.mjs | — | yes | — |
| review-security-lease.mjs | — | yes | — |
| review-security-migration.mjs | — | yes | — |
| ride-for-someone.test.mjs | yes | yes | — |
| ride-lifecycle-races.mjs | — | yes | — |
| ride-lifecycle-sqlite.mjs | yes | — | — |
| ride-lifecycle.mjs | — | yes | — |
| ride-pricing.test.mjs | yes | — | — |
| road-approach.test.mjs | yes | — | — |
| roads-utils.test.mjs | yes | — | — |
| roads.test.mjs | yes | — | yes |
| route-corpus-calibration.test.mjs | yes | — | — |
| route-inventory.test.mjs | yes | — | — |
| route-quality.test.mjs | yes | — | — |
| route.test.mjs | yes | — | yes |
| routing-policy.test.mjs | yes | — | — |
| runtime-config.test.mjs | yes | — | — |
| runtime-dependencies.test.mjs | yes | yes | — |
| safety.test.mjs | yes | — | yes |
| saved-places-edit.test.mjs | yes | yes | — |
| schedule.test.mjs | yes | — | yes |
| scheduled-unaccepted.test.mjs | yes | — | — |
| schema-parity.test.mjs | yes | — | — |
| second-tick.test.mjs | yes | — | — |
| serial-lock.test.mjs | yes | — | — |
| session-idle.test.mjs | yes | — | — |
| session-recovery.test.mjs | yes | — | — |
| share.test.mjs | yes | — | yes |
| shared-location.test.mjs | yes | — | — |
| shop-accept-deadline.test.mjs | yes | — | — |
| shop-checkout-retry.test.mjs | yes | — | — |
| shop-flow.test.mjs | yes | — | — |
| shop-gate.test.mjs | yes | — | — |
| shop-pricing.test.mjs | yes | — | — |
| shop-rules.test.mjs | yes | — | — |
| shutdown-keepalive.test.mjs | yes | — | — |
| solid-ground-regressions.test.mjs | yes | — | — |
| sqlite-quotes.test.mjs | yes | — | — |
| sqlite-review.test.mjs | yes | — | — |
| subscription-migration.test.mjs | yes | — | — |
| support-inbox.test.mjs | yes | — | — |
| support-lost-item.test.mjs | yes | — | — |
| telemetry-dr-rehearsal.test.mjs | yes | — | — |
| theme-context.test.mjs | yes | — | — |
| trip-search-race.test.mjs | yes | — | — |
| type-face.test.mjs | yes | — | — |
| unblock-custody.test.mjs | yes | — | — |
| url-decoder.test.mjs | yes | — | — |
| use-once.test.mjs | yes | — | — |
| vehicle-migration.test.mjs | yes | — | — |
| wallet-contract.test.mjs | yes | yes | — |
| wallet-screen.test.mjs | yes | — | — |
| wire-contracts.test.mjs | yes | — | — |
