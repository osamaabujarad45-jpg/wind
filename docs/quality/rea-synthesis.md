# REA pattern decisions for Wind

[O] records an observation and [I] an interpretation. C numbers point to
the [claims ledger](../REA/LEDGER.md). The decisions below use the
[completeness review](../REA/COMPLETENESS.md) and the
[quality checklist](../../tasks/quality-todo.md). Each test is a requirement
for Wind, independent of how a reference app behaves at runtime.

| Observation or inference | Decision and reason | Wind verification |
|---|---|---|
| [I] Provider separation in the [earlier Uber map study](../KNOWLEDGE-2026-11-01-uber-app-maps-deep-dive.md) | Keep MapLibre and one camera owner. Separate road availability from renderer availability so a timeout leaves the booking usable. | Q08–Q09, `tests/map-policy.test.mjs` and physical drag, recenter and failed tiles |
| [I] Uber route and ETA presentation in the same study | Use a time-limited range. An expired estimate can mislead a waiting recipient. Preserve installed client behavior for fresh estimates. | Q04/Q10, `tests/route.test.mjs` and `tests/journey-contracts.test.mjs` |
| [O] [Uber](../REA/uber.md) C2–C3 distinguish the December 4.660.10000 partial inventory from 4.654.10002 in October | Audit Wind’s own exported components and share payloads. Names alone cannot establish access controls. | Q06/Q18, signed manifest review, `tests/authz-matrix.test.mjs` and `tests/share.test.mjs` |
| [O] [HAAT](../REA/haat.md) saved places and checkout component names, C4 | Keep a landmark and a saved pin as reusable inputs. Keep note, payment and confirmation in their own steps to limit re-entry and clutter. | Q12, 320 dp Arabic and English booking, denied GPS, address without a street number, TalkBack |
| [O] HAAT lifecycle messages, current tasks and location services, C5–C6 | Reuse Wind live updates and push with authoritative reads after reconnect. A second messaging stack would create another subscription lifecycle. | Q05/Q11/Q14, `tests/push-server.test.mjs`, `tests/background-location.test.mjs`, disconnect and terminal stop |
| [O] HAAT scheduling and fee progress classes, C4 | Keep [scheduling](../../SPEC-scheduled-shop-delivery.md) and [shop-funded fee progress](../../SPEC-free-delivery-progress.md) outside this parcel pilot. C19 records decisions, implementation and capacity evidence remain separate. | Future shop work must test windows, cancellation and threshold repricing before activation. |
| [O] [Shiply Palestine](../REA/shiply.md) listing claims, C7–C10 | Retain search, pending, moving and returned counts, saved presets and sender controls. Respect custody on edit, return and resend. A request alone cannot transfer goods. | Q04/Q07/Q12, `tests/order-recipient-return.test.mjs`, `tests/pg-order-recipient.mjs` and physical sender flow |
| [O] Shiply listing mentions balance, price edits and invoices, C8 | Skip prepaid funds and price edits to preserve cash settlement and the frozen fare. C19 defines a [parcel statement](../../SPEC-parcel-inflight-statement.md) without a return fare. No tax invoice is implied. | Q07, `tests/contracts-money.test.mjs`. Revisit statements in their own scope. |

[U] Competitor pricing, dispatch, billing, refunds, native splits, service
levels and operating costs remain unknown. The study covers the five recorded
packages. UK Shiply and HAAT web services are outside this scope. Do not
add wallets, surge, pooling, providers or operating regions on this evidence.
