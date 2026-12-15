# Qira: find the locality without setting a pickup point

14 December 2026 · One-record candidate against Wind `377909b6` · Documentation only, not published or runtime tested.

## What is verified

- **Identity.** The [PCBS 2017 locality classification, p. 51](https://pcbs.gov.ps/Portals/_PCBS/Class/English/Geography/localities-2017-class.pdf#page=51) and [CEC 2025 Salfit table, p. 25](https://www.elections.ps/Portals/0/dalel2025.pdf#page=25) identify Qira / قيرة as Salfit locality **251290**. A public [PCBS 2017 GIS layer](https://services8.arcgis.com/x3OYmfTujNHGdoex/ArcGIS/rest/services/Palestinian_Localities_2017/FeatureServer/0) point-intersection query in EPSG:4326 at longitude 35.17173, latitude 32.12214 returned exactly one polygon: OBJECTID 100, GOVCODE `1125`, LOCCODE `11251290`, Qira / قيرة. The prefixed GIS key is not a second locality. The [layer item](https://www.arcgis.com/home/item.html?id=4e35918dd3fe402ebe5843d84eb4d0a6) has no stated reuse terms: this check corroborates identity only. Do not copy its polygon or derive a point from it.
- **Reference point.** [GeoNames 282342](https://www.geonames.org/282342/qirah.html) lists Qīrah / قيرة in Salfit as `P/PPL`, WGS84 latitude **32.12214**, longitude **35.17173**. This is a populated-place reference with no stated positional accuracy, not a surveyed centroid, entrance, access check or pickup. The [GeoNames extract is CC BY 4.0](https://download.geonames.org/export/dump/readme.txt). Before publication, record source ID, date, point role, reuse decision and name normalization; carry GeoNames credit, source/record link, [CC BY 4.0 link](https://creativecommons.org/licenses/by/4.0/) and modification notice in the app's data attribution. Keep existing OSM attribution. Do not copy unrelated GeoNames or PCBS fields.
- **Wind gap.** At the pinned revision, the gzip blob `5398bfa4` has 31,693 raw places and the curated blob `a74d855b` has 139 anchors. There is no Qira place/alias row; the street index has `قيرة` (25 samples) and `طريق كفل حارس - قيرة` (12). Kifl Haris is a distinct raw town (`n432356295`), about 1.37 km from the reference. The [checklist](west-bank-locality-checklist.csv) already links GeoNames 282342 to Salfit PS0125. Do not merge a street, neighbouring town or similarly spelled place into the locality.
- **Current limit.** [TripSearch](../src/trip-search.tsx) `pickHit` passes a served hit's coordinates as a stop to [Book](../src/app/book.tsx) `applyPlace`. Even Book's ordinary GEO-03 `openPin` seeds a confirmable point. Neither is a safe direct path for an approximate reference. Keep the existing [place-index exclusion fixture](../tests/place-index.test.mjs) for the booking API.

## Smallest safe implementation

| Approach | Decision |
| --- | --- |
| Add an ordinary `town` anchor to the curated index | Reject. Existing clients can commit its coordinate as a stop; no metadata flag protects old clients. |
| Add one locally matched, typed preview-only row to P-Search | Recommend after rights/design review. No API, packed-index, routing or old-client change. One public record and one entry point; no bulk import or nearby layer. |

Use `kind: locality_reference`, `id: pcbs:251290`, display Qira / قيرة, Qirah as a folded alias, and a separate `viewportCenter` sourced only from GeoNames. Resolve exact folded matches locally in the active field after coordinate/link recognition, without replacing the ordinary street results or the existing explicit wider search. Use the existing row and full-screen map, labelled **Area preview / معاينة المنطقة**, without calling `onPick` or `applyPlace`. Keep the reference center separate from the draft and pin candidate. Require a deliberate map tap or settled pan placement, then the usual enabled Confirm. Zoom, boot, GPS and recenter alone do not count: the [current bridge](../src/map-bridge.ts) receives a generic gesture for zoom as well. Use a distinct placement signal for the preview and keep Confirm unavailable if the renderer cannot prove that intent. Adopt the selected point only after usual map-ready and served-area checks. Exit restores the previous draft and invalidates this preview's callbacks. Follow the [P-Search and pin design](../docs/design/system-2026-12/SCREENS.md) and [directory plan](../tasks/WEST-BANK-PLACE-COVERAGE-PLAN-2026-12-07.md).

## Acceptance before handoff

| Case | Required result |
| --- | --- |
| Arabic/English | `قيرة`, `قيره`, `Qira`, `Qirah` find one reference ID. Kifl Haris and actual street results remain distinct. RTL and spoken names verified on the existing row. |
| Placement | Opening, zooming, recentering or a programmatic center cannot enable Confirm; intentional settled placement plus explicit Confirm commits only the chosen, served point. Failed map or outside area cannot commit. No automatic fare, route or pickup claim. |
| Cancel / stale | Back clears preview intent and preserves both original stops; late suggest/wider or map events across query A → B → A, field or language changes, or a new preview cannot reopen it, enable Confirm or alter the draft. |
| Privacy / compatibility | The reference match adds no autocomplete request and does not need to wait for ordinary search. No new analytics containing typed text, GPS or point coordinates; do not reverse-geocode or route the seed. Ordinary search, links, existing pin validation and old clients remain unchanged. |

Extend [search races](../tests/trip-search-race.test.mjs) and [booking map checks](../tests/booking-map-feedback.test.mjs) in the implementation. Use the approved Docker gate and EN/AR physical-phone walk; no behaviour or device gate was run for this brief.
