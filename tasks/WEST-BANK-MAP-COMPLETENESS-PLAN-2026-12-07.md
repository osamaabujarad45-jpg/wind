# West Bank map completeness execution plan

**Date:** 7 December 2026
**Status:** Proposed implementation and operations plan
**Evidence basis:** [West Bank map completeness report](../reports/West%20Bank%20map%20completeness.md), [West Bank place coverage report](../reports/West%20Bank%20place%20coverage.md), [place coverage plan](WEST-BANK-PLACE-COVERAGE-PLAN-2026-12-07.md), and the four dated research notes under research_notes/West Bank map completeness/.

## Objective, non-goals, and claims allowed

Build a reproducible, field-verifiable West Bank locality and public-place directory for all 11 OCHA governorates. The first release will make locality identity, Arabic and English discovery, authorized public contacts, branch and entrance evidence, operating state, access uncertainty, corrections, withdrawal, and source freshness inspectable by field and release owners.

The work has two linked products with separate denominators:

1. A dated locality roster and crosswalk that reports how PCBS, OCHA, UNRWA, GeoNames, MoLG, and Wind identities relate.
2. A public directory whose place, branch, entrance, contact, hours, access, and operating assertions each have their own provenance, rights decision, verifier, and expiry.

The work does not establish a complete census of inhabitants, businesses, facilities, current roads, safe routes, phone ownership, opening status, booking eligibility, or service availability. It does not turn a map tag, satellite footprint, historic report, nearby branch, model output, or unverified phone into a published fact. It does not create a new app navigation flow, emergency dispatch test, live checkpoint feed, public shelter-capacity feed, or unrestricted merchant import.

Allowed claims must name the denominator, source vintage, geography, field, and verification state. The plan may say that a dated release contained 18,385 loaded rows inside the 11-governorate OCHA frame, that a source published a value on a checked page, that an independently selected reference was or was not found in a tested snapshot, or that a field is unknown, stale, withdrawn, inaccessible, referred elsewhere, or rights-held. It may not say that a locality has no service because a proximity query returned no row, that a route is safe or permitted, that a building is a public venue, or that a phone was confirmed by calling when no call occurred.

## Recorded baseline and live-versus-release distinction

The audit is a 7 December 2026 research snapshot. It used git blobs, release records, public documents, and bounded geometry and field-presence probes. It did not run app acceptance, cloud tests, field visits, partner interviews, phone calls, live route probes, or paid provider queries.

The documented release at commit 5b81664c contains a 29 November gzip with 24,172 ten-field rows across the broader build outlines, SHA-256 47032276b8094a6c967e1a6d1401af776b586d3473959c3377918a9b5bbe0c31. Its loader yields 18,949 non-street rows, including 18,385 inside the 11 OCHA West Bank governorates. The integrated audit snapshot is 3bb285c7. The recorded signed APK is Wind 1.1.14, version code 70. A separate feature checkout at d83b0d2d and the current dirty checkout are not evidence of the live app. Record the agreed clean implementation base, target release revision, APK or web revision, endpoint, source manifest, and physical-device build separately before implementation.

The baseline counts are field presence before verification. Raw / loaded means archive rows and canonical loaded rows. Phone / site / hours counts non-empty strings. Locality gap is the number of sampled positive-population GeoNames P points without a nearby loaded town or area, divided by sampled points. It is not a census of missing settlements.

| OCHA governorate | Code | Raw / loaded | Phone / site / hours | Locality gap | Grid outside import / service rule |
| --- | --- | ---: | ---: | ---: | ---: |
| Jenin | PS0101 | 1,970 / 1,971 | 166 / 44 / 143 | 2 / 71 | 2 / 0 of 553 |
| Tubas and Northern Valleys | PS0105 | 490 / 491 | 27 / 5 / 33 | 4 / 14 | 0 / 4 of 385 |
| Tulkarm | PS0110 | 1,531 / 1,529 | 129 / 41 / 124 | 0 / 35 | 2 / 0 of 238 |
| Nablus | PS0115 | 2,768 / 2,769 | 240 / 92 / 218 | 5 / 63 | 0 / 0 of 579 |
| Qalqilya | PS0120 | 697 / 695 | 72 / 14 / 65 | 3 / 35 | 0 / 0 of 159 |
| Salfit | PS0125 | 605 / 605 | 26 / 2 / 32 | 10 / 28 | 0 / 0 of 190 |
| Ramallah and Al-Bireh | PS0130 | 3,976 / 3,975 | 309 / 173 / 298 | 9 / 78 | 31 / 26 of 818 |
| Jericho and Al-Aghwar | PS0135 | 550 / 552 | 37 / 18 / 31 | 4 / 11 | 18 / 13 of 566 |
| Jerusalem | PS0140 | 1,865 / 1,875 | 96 / 79 / 66 | 8 / 42 | 3 / 0 of 330 |
| Bethlehem | PS0145 | 1,369 / 1,366 | 126 / 99 / 125 | 9 / 42 | 0 / 138 of 627 |
| Hebron | PS0150 | 2,566 / 2,557 | 185 / 64 / 171 | 24 / 88 | 2 / 50 of 942 |
| **West Bank total** |  | **18,387 / 18,385** | **1,413 / 631 / 1,306** | **78 / 507** | **58 / 231 of 5,387** |

The release is a dated named-place inventory, not a public-contact or service-status directory. In the 11-governorate raw set, 63.6% of rows have both name slots, 7.7% have a phone, 3.4% have a website, and 7.1% have hours. The loaded set has **1,594 / 18,385 rows (8.7%) with a non-empty phone or a URL-validator-accepted website**. This is field presence and URL syntax only, not contact ownership, reachability, currentness, or service availability. The audit found 1,104 raw rows inside the OCHA governorates but outside the checked-in OSRM polygon, including 1,089 in Jerusalem, and 231 of 5,387 grid centres outside the deployed service rule. OCHA geometry, import outline, servedCity, and OSRM are distinct boundaries.

The companion [names-only locality checklist](../reports/west-bank-locality-checklist.csv) has 507 unique GeoNames IDs across all 11 governorates. It records 78 of 507 locality points with no loaded town or area row within 1 km and 16 of 507 with no loaded non-town or area POI within 2 km. These are distance diagnostics, not enumeration, absence, no-service, safety, or currentness findings. Companion CSV SHA-256 is d43fac3c1e9b890e62fa32f21db7dc61b37e894ab995bdc64778dc676df61590. Reproduction inputs were GeoNames PS.txt retrieved 2026-12-07 with SHA-256 a0ed653dc26ab1ce3443941d36436da68caf90c7fab0d2c61733d3a713dc4664, OCHA COD-AB v01 GeoJSON with SHA-256 b2fb9ea8d2919aa645fae115519e3ec732f8e17a6fdb0b6e3e34a59fdc3b6b1d, and the release archive above.

## Denominator, 11-governorate crosswalk, and queue

Use [OCHA COD-AB v01](https://data.humdata.org/dataset/cod-ab-pse) as the reporting frame. It has 11 West Bank ADM1/ADM2 governorates and dated geometry, but it is not a complete locality register. Keep these source universes separate:

- PCBS 2017 ArcGIS locality layer, observed as 580 West Bank polygon rows with GOVCODE and LOCCODE.
- OCHA Palestinian Communities workbook, observed as 850 West Bank rows and 848 distinct P-code strings with camp, East Jerusalem, and herder or Bedouin flags.
- OCHA point view, a different snapshot with 829 grouped West Bank records and a different exposed schema.
- GeoNames PS.txt, including the 507 names-only diagnostic sample selected by spatial join and positive-population P filter.
- UNRWA's distinct roster of 19 recognized camps, including East Jerusalem.
- MoLG or local-council records when an authorized export is obtained.

Crosswalk each source observation to a Wind locality ID while preserving source IDs, original Arabic and English names, aliases, parent and child relations, camp status, East Jerusalem definition, geometry role, vintage, and rights. Report per governorate and per roster valid IDs, exact matches, candidate matches, parent or child records, duplicates, unmatched records, withdrawn records, source-unavailable records, and records with no current status. Do not population-weight until a dated PCBS population frame and explicit East Jerusalem treatment are obtained.

| Stage | Evidence | Decision |
| --- | --- | --- |
| Authority exact | PCBS LOCCODE, OCHA P-code, MoLG council ID, UNRWA camp ID, or stable source ID with matching parent and version | Auto-link only when the authority key and parent agree. |
| Bilingual and parent exact | Folded Arabic and English names plus governorate or parent | Candidate link requiring review. |
| Curated alias plus geometry | Local-speaker alias and consistent distance to authoritative geometry | Candidate link requiring reviewer and retained observations. |
| Fuzzy name plus geometry | Name similarity and measured distance without authority key | Review queue only. Never auto-publish. |
| Insufficient evidence | Conflict, missing parent, duplicate branch, geometry conflict, or rights hold | unresolved, rights_hold, or needs_field_check. |

Calibrate proposed scores of 1.00 for authority key, 0.85 for exact name plus parent, 0.75 for name plus 50 m, and 0.55 for fuzzy name plus 250 m on at least 500 labelled pairs spanning all 11 governorates, urban and rural localities, camps, East Jerusalem, Arabic-only rows, transliterations, same-name branches, and boundary cases. A score never overrides a rights or safety hold.

The queue has one row per source-locality observation and a separate row for each place and branch candidate. Statuses are unseen, fetched, normalized, matched_exact, candidate_review, rights_hold, field_pending, verified, published, stale, disputed, withdrawn, superseded, and blocked. Issue codes include missing_arabic, same_name_branch, wrong_locality, no_local_service, referral_only, closed, relocated, inaccessible, private_contact, license_unresolved, geometry_uncertain, source_expired, and operator_unconfirmed. no_local_service is valid only after a responsible reference was checked and its referral locality is confirmed. Unknown, inaccessible, and source-unavailable remain visible in denominators.

## Source and rights matrix with fallbacks

Create a source-manifest row before acquisition. A public page is not a bulk redistribution grant. Every field receives its own decision for analysis, publish, cache/offline, redistribute, and upstream, each set to permitted, pending, or denied.

| Source and direct link | Intended contribution | Rights and freshness gate | Fallback when unavailable or uncleared |
| --- | --- | --- | --- |
| [OCHA COD-AB v01](https://data.humdata.org/dataset/cod-ab-pse), [CKAN API](https://data.humdata.org/api/3/action/package_show?id=cod-ab-pse), [CC BY 3.0 IGO](https://creativecommons.org/licenses/by/3.0/igo/) | Reporting polygons, ADM codes, names, dates | Save package JSON, exact GeoJSON, hashes, attribution, change notice, CRS and geometry tests. Recheck monthly. | Retain last verified snapshot with vintage visible. If no permitted polygon exists, report sources by their own named universe and hold geographic aggregation. |
| [PCBS locality layer](https://services8.arcgis.com/x3OYmfTujNHGdoex/arcgis/rest/services/Palestinian_Localities_2017/FeatureServer/0), [item metadata](https://www.arcgis.com/sharing/rest/content/items/4e35918dd3fe402ebe5843d84eb4d0a6?f=json), [terms](https://www.pcbs.gov.ps/en/reference/terms-of-use/), [contact](https://www.pcbs.gov.ps/en/about-pcbs/contact-us/) | Coded polygons, Arabic and English names, GOVCODE, LOCCODE | Site terms suggest attribution reuse, but ArcGIS item credits are unclear. Analysis/reference until PCBS confirms coverage or provides first-party export. | Use PCBS tables or an authorized response as identity evidence. Keep geometry internal if rights remain unresolved. |
| [PCBS statistics](https://www.pcbs.gov.ps/en/statistics/) and [projection index](https://microdata.pcbs.gov.ps/site/lang__en/803/default.aspx?lang=en) | Future dated population weighting frame | Require first-party export, vintage, units, locality IDs, and East Jerusalem definition. | Report unweighted counts and equal-governorate summaries. |
| [OCHA communities package](https://data.humdata.org/api/3/action/package_show?id=state-of-palestine-admin-level-2-boundaries) and [point view](https://gis.unocha.org/server/rest/services/Hosted/PalestinianCommunity_view/FeatureServer/0) | Community names, P-codes, camp and herder flags, points | Metadata says Other or has blank terms. Use for analysis and case selection until permission is confirmed. | Link to source or use OCHA COD-AB and PCBS crosswalks for permitted reporting. |
| [MoLG](https://molg.pna.ps/EN), [GeoMOLG](https://geomolg.ps/L5/index.html?viewer=A3.V1), [APLA](https://www.apla.ps/en/contact-us/), [Ramallah GIS](https://service.ramallah-gis.ps/arcgis/rest/services/GEOMOLG?f=pjson) | Council IDs, public offices, parents, hours, correction channels | Request dated export, field allowlist, licence, safe precision, cadence, and withdrawal route. Do not scrape or republish viewer tiles without permission. | Use link-out and manual verification. Hold copied geometry and contacts internal. |
| [OSM Geofabrik extract](https://download.geofabrik.de/asia/israel-and-palestine.html), [ODbL](https://opendatacommons.org/licenses/odbl/1-0/), [OSMF attribution](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines), [map features](https://wiki.openstreetmap.org/wiki/Map_features) | Roads, amenities, names, categories, source elements, public tags | Pin PBF timestamp and SHA-256, preserve type, ID, version, and changeset where available, ship attribution and applicable database or derivative offer. Recheck daily or weekly by cost. | Keep last pinned ODbL snapshot for analysis and show its date. Do not claim current access from stale roads. |
| [PNIPH health centres](https://data.humdata.org/dataset/state-of-palestine-government-health-centers/resource/19d1c457-da40-461f-b679-49e255574d36), [HDX metadata](https://data.humdata.org/api/3/action/package_show?id=state-of-palestine-government-health-centers), [MoH primary care](https://www.moh.gov.ps/primary-health-centers/) | Clinic IDs, identity, service type, archival contacts and hours | Dataset is dated 1 January 2019. Publish only with exact notice and current operator confirmation. Exclude personal, editor and fax fields. | Use as identity lead and link to MoH. Mark status, phone, hours, and entrance unknown until current evidence exists. |
| [MoH hospitals](https://www.moh.gov.ps/hospital-report/), [WHO HeRAMS](https://www.who.int/initiatives/herams), [August 2026 report](https://www.who.int/publications/m/item/herams-opt-west-bank-infographics-2026-08) | Facility category, functionality, service and barrier context | Require provider confirmation and dated operational source. HeRAMS is preliminary operational context, not an unrestricted public register. | Link to provider material and report unknown or stale rather than copying uncleared fields. |
| [Schools on HDX](https://data.humdata.org/dataset/state-of-palestine-west-bank-schools) and [health package](https://data.humdata.org/api/3/action/package_show?id=state-of-palestine-health-0) | Older facility identity and locality leads | Inspect dates and exact terms. Do not infer open status or safe access from archival rows. | Keep internal and request current Ministry exports. |
| [UNRWA locations](https://www.unrwa.org/where-we-work/our-locations/occupied-west-bank-including-east-jerusalem) and [West Bank context](https://www.unrwa.org/where-we-work/west-bank) | 19 camp references, facilities, service links, operational notices | Bulk rights unverified. Date every operational assertion and request safe precision, licence, and takedown process. | Link to UNRWA and retain camp identity only when permitted. Do not publish household, beneficiary, shelter, or staff locations. |
| [PRCS 101 call centre](https://www.palestinercs.org/en/Article/11233/101-Call-Center) and [EMS](https://www.palestinercs.org/en/Category/9/emergency-medical-services) | Provider jurisdiction and emergency channel | Obtain provider approval before exposing jurisdiction-specific emergency claims. Never make a test call. | Publish provider link or omit the field. |
| [GeoNames PS dump](https://download.geonames.org/export/dump/PS.zip) and [readme/licence](https://download.geonames.org/export/dump/readme.txt) | Names, alternates, feature/admin codes and sampling | CC BY 4.0 attribution and changes. No phone, hours, branch, or current service evidence. Recheck each release. | Use last hashed dump as labelled gazetteer and diagnostic sample only. |
| [Overture Places collection](https://stac.overturemaps.org/2026-11-18.0/places/place/collection.json), [schema](https://docs.overturemaps.org/schema/reference/places/place/), [notices](https://docs.overturemaps.org/attribution/#places) | Independent candidate places, source lineage, category, phone, website, confidence | Record release and upstream notices per feature. Measure bounded yield before promotion. | Use for internal comparison and gap selection. Do not import contacts or publish joined records without rights review. |
| [Municipal and institutional pages](https://www.beitjala-city.org/en/contact-us), [St John contacts](https://www.stjohneyehospital.org/get-in-touch/), [APLA channels](https://www.apla.ps/en/contact-us) | Public office and institution identity, switchboards, hours, link-outs | Page visibility is not bulk permission. Preserve URL, page date, branch scope, and terms. | Link to page or request written export permission. |
| [Hebron Chamber](https://www.hebroncci.org/) and [Economic Directory](https://catalog.hebroncci.org/) | Business discovery, Arabic and English search, sector and company lead | Link-out or partnership lead. Validate Palestine identity, freshness, consent, and branch authority. | Keep link-out and contact chamber for licensed or opt-in export. |
| [UPU Palestine addressing PDF](https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/PSEEn.pdf) and [Addressing Systems hub](https://www.upu.int/en/Postal-Solutions/Programmes-Services/Addressing-Solutions/Addressing-Systems) | Postal format and published postcode or PO box reference | Store publication metadata. Postal format does not prove entrance or current postcode. | Link out. Do not promise a live postcode API while [Palestine Post](https://www.palpost.ps/) is unverified. |
| [PMA banks](https://www.pma.ps/en/BankingSector/Banks) and [PWA](https://www.pwa.ps/ar) | Bank, ATM, and water-service leads | Require authorized feed, public-use terms, last-updated field, branch purpose, and separate stock, schedule, cash, or access assertions. | Use operator links and local field references for other ordinary errands. Keep infrastructure geometry internal. |
| [ODK Collect](https://docs.getodk.org/collect-intro/), [QField](https://docs.qfield.org/get-started/), [HOT tools](https://www.hotosm.org/en/tools-resources/) | Offline forms, GPS accuracy, entrance roles, provenance and sync | Tools confer no evidence or publication right. Collect minimum data with consent and safety review. | Use approved paper or encrypted offline form with same provenance fields. |
| [Building footprints](https://github.com/microsoft/GlobalMLBuildingFootprints), [ESA WorldCover](https://esa-worldcover.org/en/data-access), [Copernicus](https://dataspace.copernicus.eu/), [LandsatLook](https://landsatlook.usgs.gov/) | Internal survey targeting and built-up omission signals | Preserve tile or product ID, date, confidence, checksum and licence. Never infer named venue, occupancy, phone, entrance, safe access, or booking eligibility. | Use only as bounded internal QA or omit when terms are unresolved. |
| [Google Maps terms](https://cloud.google.com/maps-platform/terms/), [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies), [Apple MapKit JS](https://developer.apple.com/maps/mapkitjs/) | Coverage and terms review only | Do not scrape, copy, or use provider APIs as bulk directory seed. | Use permitted OSM, official, partner, or field evidence. |

## Manifest, provenance, and canonical data model

Each manifest row contains manifest ID, publisher, source name, canonical URL, API query or file, source version or replication, retrieval UTC, geography, schema, CRS, source record ID field, byte count, SHA-256, licence URL, attribution, allowed uses, field allowlist, retention and withdrawal terms, cadence, owner, next recheck, access result, and fallback. Store immutable raw payloads and HTTP status, then normalized staging without overwriting raw values.

Every promoted field carries source observation ID, source record and version, raw and normalized values, evidence URL, rights decision, verifier, method, observed/imported/verified timestamps, valid-from, valid-to, expiry, confidence, review decision, and withdrawal or supersession link. Provenance remains field-level when one record combines OSM geometry, PCBS identity, MoH category, and merchant-confirmed phone.

Minimum entities are governorate, locality, locality_alias, place, branch, entrance, source_observation, contact_assertion, operating_assertion, access_assertion, crosswalk_edge, change_event, withdrawal, release_snapshot, and field_observation. Localities retain source codes and dated geometry. Aliases retain original script, language, normalized key, source, reviewer, and generated transliteration as an additional alias. Branches separate same-name or multi-site operations. Entrances separate public, vehicle, pickup, emergency, gate, and step-free roles with accuracy and evidence. Contact assertions separate switchboard, appointment, public desk, website, fax, personal, and emergency purposes. Operating assertions separate ordinary, holiday, closure, relocated, provider-confirmed, unknown, and stale states. Access assertions retain mode, segment, direction, observed and received time, source class, expiry, uncertainty, and conflict.

Issue UUIDv5 only from a proven authority key after adjudication. Use UUIDv4 plus all source IDs where no authority key exists. Never derive identity from display name, array position, or rounded coordinates. Keep append-only observations and bitemporal validity. Merges and splits create a redirect or supersession ledger.

## Ingestion, normalization, conflation, and change detection

Run import:source, crosswalk:localities, conflate:places, detect:changes, verify:contacts, publish:snapshot, propagate:withdrawals, and metrics:coverage. Each validates schema and CRS, writes immutable artifacts, records manifest ID, emits a review queue, and reports accepted, rejected, ambiguous, stale, and rights-held counts by governorate.

Normalize Unicode NFKC, Arabic diacritics, tatweel, alef and hamza, ya and alif-maqsura, ta-marbuta, Arabic-Indic digits, punctuation, whitespace, and Latin case. Preserve source strings. Add local-speaker aliases and transliterations only with source or reviewer evidence. Fold al and el for matching without replacing a source spelling. Ranking is exact normalized alias, exact transliteration, prefix, token match, fuzzy match, locality, category intent, distance, verified contact, then freshness.

Deduplicate source IDs first. For candidates without stable IDs, compare category, source names, locality, branch, geometry distance, contact purpose, hours, and entrance role. Preserve distinct branches and entrances. Review the 19 same-name pairs within 100 m found in the audit. A missing record becomes stale and then reviewed. It is not silently deleted. Rebuild twice from pinned inputs and compare normalized content, stable IDs, row order, gzip bytes, loss reasons, and redirect ledger. Validate WGS84 coordinates, holes, bounds, place-to-entrance links, legacy six or ten-field loading, malformed values, caps, aliases, and old-client compatibility.

## Field collection, phone and hours verification

Select independent reference rows before querying Wind. Include provider-authorized clinics, hospitals, pharmacies, public offices, council counters, transport meeting points, markets, and recognizable public landmarks. Record identity, category, locality, branch, entrance role, observed sign, public address or landmark, GPS accuracy, source URL, observation time, collector, consent, safety status, and next recheck.

ODK, QField, or an approved equivalent may collect offline forms and sync later. Never ask collectors to cross restrictions, visit unsafe places, collect while driving, or record private homes, beneficiary locations, staff routines, children, faces, plates, private interiors, or security arrangements. A field observation is evidence with uncertainty, not automatic publication.

For phones, start with a licensed clinic or council identity, then use the responsible operator's public switchboard, service desk, or booking channel. Record branch purpose, authority to publish, source date, method, verifier, jurisdiction, expiry, and correction route. Normalize display and dial forms without inventing country codes. Do not call emergency dispatch for testing.

The report's institutional examples remain marked **site-published, not call-confirmed**. Ramallah Municipality publishes 02 2945555, fax 02 2963214, info@ramallah.ps, and emergency 115 on its page. Al-Quds University publishes (+970) 2 2756200, its Main Campus and Abu Dis address, and pr@alquds.edu. These examples do not prove current hours, branch scope, emergency routing, partnership, or phone ownership. Keep them as source-page examples until an operator authorizes and verifies the intended field.

For hours, separate ordinary, holiday or exceptional, counter, building, duty schedule, closure, relocated, unknown, and provider-confirmed status. Recheck clinic contacts within 30 days during the pilot, ordinary municipal and merchant hours within 90 days, locality identity quarterly or on source change, OSM extracts daily or weekly by cost, and dynamic access or emergency assertions on an operator-defined short expiry.

Postal discovery is a link-out first. Store postal_source, postcode, publication date, and terms separately from entrance geometry. The UPU Palestine addressing PDF is a format reference, not proof of a building entrance or live postcode API. The Hebron Chamber homepage and Economic Directory are business discovery and partnership links. A catalog page does not grant bulk copying, prove business identity, establish branch authority, or confirm freshness.

## Product behavior and safe separation

The directory read path returns stable Wind ID, canonical names, locality, category, point role, confidence, freshness, source attribution, and capabilities such as searchable, entrance_known, routable, contact_verified, and booking_eligible. Keep directory presence, entrance resolution, operating status, access advisory, route result, and booking eligibility as separate fields and tests.

Arabic-first search supports original scripts, English, local aliases, transliteration where supported, categories, locality, same-name branch disambiguation, Plus Code, coordinate and map-link input. Preserve bounded suggestion and nearby limits, explicit wider search, private favourites and recents, and user-confirmed coordinates when delayed reverse lookup returns a nearby label. A map tile or reverse label with only name, class, and coordinate cannot borrow another branch's phone or hours.

A searchable place can be outside booking eligibility. A route may snap to a nearby road without proving the correct entrance, current access, legal permission, or safety. Booking uses existing endpoint checks, service rule, provider response, snap limits, and restrictions. Expose route_unavailable, outside_service, access_unknown, stale_advisory, approximate, and entrance_unresolved distinctly. Do not turn servedCity, OCHA boundary, or OSRM polygon into a directory or safety claim.

For low connectivity, return text before imagery, cap payloads, cancel superseded requests, preserve typed query and selected pin, and distinguish no_results, network_failed, source_unavailable, stale, inaccessible, and no_local_service. A map is not the only selection path. Test Arabic RTL with English names and left-to-right phone digits, TalkBack focus and announcements, 320 and 390 pixel widths, 200% text, and color-independent state.

An offline public pack is later and separately licensed. It needs a signed manifest, SHA-256, version, generated-at time, source dates, size, update and delete controls, attribution, and expiry. Apply withdrawal tombstones before inserts. Expire dynamic hours and access assertions. Never present a cached phone, opening claim, closure, or route as current. Private saved pins may reopen offline without entering the public index. PMTiles or MBTiles is a delivery container, not a licence or freshness guarantee.

## Moderation, withdrawal, privacy, and conflict-sensitive rules

All new or changed public fields remain pending until authorized review. Moderation states are pending, needs_evidence, approved, rejected, withdrawn, and superseded. Corrections carry target ID or entrance, proposed value, evidence URL or metadata, language, consent, reason, actor, reviewer, and revision. Two-person independent review is required for emergency numbers, closures, relocations, ownership disputes, sensitive-location release, substantial entrance movement, rights-holder withdrawals, and conflict-sensitive access claims.

Keep private saved places, delivery pins, recipient contacts, handover notes, exact journey traces, reporter identities, and unnecessary raw query text out of the public index, analytics, source exports, and training corpora. Separate permission to collect, publish, and license. Provide Arabic and English correction, appeal, and urgent harmful-disclosure channels. Privacy containment comes before ordinary factual adjudication. Photos require consent, rights, redaction, EXIF removal, and deletion controls.

Publish ordinary public entrances only at safe precision with provider or field evidence. Do not publish private homes, household displacement locations, protection or survivor services, medical visits, aid convoys, beneficiary distribution schedules, staff routines, or covert bypass guidance. Do not infer access or eligibility from identity, name, ethnicity, or religion. Do not label absence of road, report, or tag as proof of no access.

Withdrawal writes a durable tombstone and propagates to API, search, nearby, reverse, detail, viewport, CDN keys, packaged artifacts, offline manifests, and caches. Verify the old snapshot is expired. If an old offline copy cannot be remotely erased, minimize sensitive offline data, enforce expiry on next use or sync, and record residual risk. A stale worker or previous release must not republish a withdrawn phone.

## Phases, owners, dependencies, deliverables, timeboxes, and checklists

| Phase and timebox | Owner and dependencies | Deliverables | Exit checklist |
| --- | --- | --- | --- |
| 0. Baseline, days 1–3 | Release owner and data steward. Agreed clean base, target release, archive, OCHA and GeoNames inputs | Baseline manifest, hashes, code and release SHAs, current-versus-live statement, reproduction command, drift report | Reproduce 24,172 archive rows, 18,387 OCHA-frame raw rows, 18,949 loaded total, and 18,385 OCHA-frame loaded rows. Record field and boundary counts. Preserve no-behavior-change comparison. |
| 1. Rights and source register, week 1 | Rights owner and source adapter owners | Field-level rights matrix, attribution bundle, quarantine list, fallback links, recheck dates, partner requests | Every row has hash, version, fields, rights, owner, cadence, fallback. Uncleared sources remain reference-only. No restricted provider seed. |
| 2. Crosswalk, week 2 | Locality registrar and Arabic reviewer | Crosswalk schema, 500-pair labelled set, 11-governorate queue, parent or child, camp, East Jerusalem and unresolved rules | Separate source universes. Report exact, candidate, duplicate, unmatched, withdrawn, and source-unavailable. Review same-name and boundary cases. |
| 3. Shadow ingestion, week 3 | Source adapters and data steward | Canonical shadow artifact, source IDs, aliases, geometry roles, field provenance, deterministic rebuild, loss report, redirect ledger | Rebuild twice identically. Validate geometry, IDs, branches, entrances, aliases, legacy loading, and rollback. Apply rights gate. |
| 4. Search and directory contract, week 4 | Mobile and search owner | Additive ID, locality, freshness, status, capability fields; Arabic fixtures; wrong-branch, no-service, stale, and offline tests | Preserve old payload compatibility and limits. Keep directory and booking tests separate. Verify list and text paths. |
| 5. Contact, hours, entrance, week 5 | Verification lead and field lead | Verified clinic or public-office pair, purpose-correct contact, entrance evidence, hours state, correction and withdrawal rehearsal | Every displayed pilot field has source and expiry. Institutional examples remain site-published unless separately call-confirmed. No emergency test calls. |
| 6. Field and resilience, week 6 | Field lead, Arabic reviewer, safety owner | Two-governorate batch, task evidence, low-bandwidth and TalkBack results, inaccessible and no-service outcomes | Test urban, rural, and camp strata. Record denominators and omitted or unsafe strata. Do not send participants into unsafe areas. |
| 7. Pilot gate, week 7 | Release owner and independent reviewers | Release candidate or hold, rollback package, manifest, migration, device and cloud evidence | Rights, identity, directory, safety, mobile, regression, and delivery gates pass. Reviewer verdicts recorded against exact diff. |
| 8. Waves B–D, two weeks per wave after gate, with a one-day checkpoint between waves | Governorate liaisons and source owners | All-governorate dashboard, field batches, rechecks, per-stratum metrics and unresolved queue | Every governorate remains represented. No expansion during a stop condition. Recheck and withdrawal queues are staffed. Checkpoint reviews denominators, safety, capacity, rights, and rollback readiness before the next wave. |

### Pilot waves and strata

Each wave includes at least one urban locality, one rural or small locality, and one camp or camp-adjacent or displaced-community stratum where safe and authorized. Sampling is fixed before Wind lookup and reported as a dated independent reference.

| Wave | Governorates and strata | Initial focus |
| --- | --- | --- |
| A | Two owner-selected governorates, each with six localities and urban, rural, and camp or camp-adjacent strata | Clinic, hospital, pharmacy, council office, transport meeting point, market or landmark, aliases, same-name branches, and true no-service referral. |
| B | Bethlehem, Jerusalem, Ramallah and Al-Bireh | Boundary and routing mismatch, East Jerusalem definition, rural and camp cases, public-office and health verification. |
| C | Jenin, Tulkarm, Nablus, Qalqilya | Dense and rural contrast, northern valleys links, Arabic aliases, clinic and council crosswalk. |
| D | Tubas and Northern Valleys, Jericho and Al-Aghwar, Salfit, Hebron | Jordan Valley sparse coverage, access uncertainty, Salfit locality gap, Hebron absolute-gap cases, and camp or rural strata. |

The dashboard retains all 11 governorates during every wave. Safe omission or source unavailability is reported, never replaced with fabricated coverage.

## Data and product acceptance metrics

Do not collapse measures into one completeness score. Show numerator, denominator, sample selection, source vintage, missing observations, uncertainty, and splits by governorate, urban or rural or camp stratum, language, and accessibility condition. Do not population-weight until a current dated population frame is accepted.

| Metric | Denominator | Required outcome and split |
| --- | --- | --- |
| Locality identity | Valid distinct PCBS IDs, separately valid OCHA community IDs, by governorate and stratum | Arabic or English match, bilingual match, geometry match, exact, candidate, parent or child, unresolved, withdrawn, and source-unavailable. |
| Essential-place recall | Independently selected provider or field references with confirmed identity and category | Correct Wind record, absent from tested release, wrong branch, stale, inaccessible, no local service, or not applicable. |
| Public phone | Independently selected applicable reference branches, including records with no published phone | Any phone, authorized public phone, purpose-correct phone, missing, stale, unconfirmed, withdrawn, and known unauthorized. Report coverage and correctness separately. |
| Hours and operation | Independently selected applicable reference branches, including records with no hours assertion | Current within policy window, stale or unknown, provider-confirmed closed, relocated, unconfirmed, and missing. Report coverage and correctness separately. |
| Entrance | Independently selected applicable public-place references, including unresolved entrances | Within 25 m and correct public side, vehicle approach known, step-free evidence, unresolved, and unknown. Distance alone cannot pass. |
| Search | Valid Arabic, English, alias, category, and same-name-branch queries | Correct top three, wrong locality, wrong branch, empty, timeout, connection failure, stale cache, and source unavailable. |
| Tasks and resilience | Assigned tasks by role, language, locality stratum, and accessibility condition | Unassisted completion, false confident choice, correction, offline saved-pin recovery, bytes, p95 time to useful text, and failure reason. |
| Moderation and rights | Submissions, high-impact decisions, withdrawals, and source fields | Review age, appeals, overturned decisions, disclosure incidents, audit completeness, and withdrawal propagation. |
| Routing separation | Route fixtures linked to confirmed entrances and independent endpoint eligibility tests | Snap distance, route result, outside-service, access-unknown, entrance unresolved, and booking decision shown separately. |

Initial proposed pilot gates require 90% essential-place identity recall per governorate, 90% correct top-three search results, 90% entrances within 25 m and correct side, 95% correctly attributed published non-emergency phones with zero known unauthorized private numbers, 85% unassisted core tasks, and zero unresolved critical privacy, emergency misinformation, or unsafe-direction failures. These are proposed calibration targets, not measured results, standards, or SLAs. A stricter engineering search fixture may use locality recall at five at least 0.95, POI recall at five at least 0.90, and local p95 under 150 ms. Confirm thresholds after the labelled benchmark.

## Cloud, device, release, and rollback gates

Implementation verification runs in the default Docker cloud sandbox one job at a time. Never run npm ci or npm install there. Use the repository cloud runner with a separate remote workspace for each checkout, enforce timeout and resource limits, and retain env.txt and summary.txt. Run affected lint, app and server typechecks, unit, contract, persistence, parity, export, and design checks. Documentation-only changes use documentation gates, not unrelated app rebuilds.

Use the connected physical Android phone SM-A5360, adb serial R5CTB0FJP9Z, for required acceptance. Do not use an emulator. Test Arabic and English search, TalkBack, 200% text, 320 and 390 pixel widths, airplane-mode saved pins, low-bandwidth profile, list or text selection, and route or booking separation. Record device build, app revision, data manifest, pack hash, and test date.

Before rollout, package a dry run with immutable source manifest, schema or migration version, build commit, generated-at time, prior release pointer, attribution, checksums, and rollback artifact. Atomically switch the active snapshot. Verify actual target revision, health checks, critical search and directory smoke paths, withdrawal propagation, and one ineligible routing case after rollout. A green build or push is not deployment evidence.

If any gate fails, keep the current public snapshot. Fix evidence or implementation and rerun affected checks. If withdrawal cannot be honored, disable the affected read surface and roll back to the last known-good snapshot with a durable suppression. Retain two prior manifests and migrations. Never force-push, silently replace a shared branch, or publish a rights-held field.

## Staffing and capacity arithmetic

Minimum roles are data steward, locality registrar, source adapter owner, rights and publication owner, field lead, verification lead, Arabic and English reviewer, trust and safety moderator, mobile and search owner, routing owner, release owner, and one council or operator liaison per wave. Roles may be combined in a small pilot, but nobody may self-approve a high-impact change.

Capacity planning for two governorates with six localities each and ten reference places per locality is 2 × 6 × 10 = 120 rows. At 8 minutes per initial identity and field review, this is 16 hours. If 25% need a second 12-minute verification, add 6 hours. Crosswalking 580 PCBS plus 850 OCHA observations at 1.5 minutes per uncomplicated row is 35.75 hours before ambiguous cases. The small first batch therefore needs about 58 reviewer hours plus rights and field coordination. Moderating 50 submissions per day at 6 minutes each is 5 hours per day. If 20% require another 12-minute check, add 2 hours per day. Measure actual minutes, translation time, escalation rate, oldest pending age, appeals, and recheck load before widening intake.

## Monitoring, recheck cadence, open decisions, and stop conditions

Monitor daily during a wave and weekly between waves. The dashboard includes source fetch failures, hash drift, stale fields, rights holds, queue age, unresolved and disputed counts, duplicate and wrong-branch rate, search recall and latency, route and entrance mismatch, phone and hours expiry, moderation backlog, withdrawal propagation, offline pack hash or expiry failures, disclosure reports, and per-governorate or per-stratum denominators. Review source and field ages monthly or at source cadence. Recheck locality identity quarterly or on source change, clinic contacts within 30 days, ordinary municipal and merchant hours within 90 days, OSM daily or weekly, and dynamic access or emergency assertions on a short operator-defined expiry.

Open owner decisions are the current PCBS locality and population export, ArcGIS rights, OCHA community reuse, MoLG or council roster and correction route, current MoH or health register, UNRWA public-service layer and safe precision, operator-authorized emergency jurisdiction, Overture promotion, offline pack scope and licence, current Palestinian postal lookup, independent urban or rural or camp sample, legal review, staffing budget, and threshold calibration. Keep each as a named queue item with owner, due date, response, terms, and fallback.

Stop acquisition or publication immediately when source rights are denied or missing for the field, a privacy or safety risk cannot be contained, an emergency or closure assertion lacks responsible-provider evidence, an ambiguous identity would cause a merge, a branch or entrance is unsafe to verify, withdrawal does not propagate, a critical device or cloud gate fails, staffing cannot review the queue, or a source change invalidates the denominator. Stop broader contributions when high-impact decisions cannot receive independent review. Stop a wave when any governorate or required stratum is represented only by convenience data and the gap is not explicitly reported.

No names, locations, phone numbers, partnerships, safety or route claims, or publication rights may be invented. The next concrete work is to approve the clean base and live-versus-release record, obtain source terms and operator-authorized reference rosters, and choose the independent urban, rural, and camp sampling frame before implementation.
