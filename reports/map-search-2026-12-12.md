# Shared pins and West Bank locality search · 12 December 2026

## Scope and design

P-Search (Wind 4, GEO-03): a rider or sender chooses the pickup or destination. The only action for a pasted location is to **preview the point on the map**. The user still has to confirm the pin. No automatic booking or new GPS prompt.

Keep back, both route fields, location and permission feedback, retry, the saved/recent lists and removal, ordinary name suggestions, offline towns, wider search, a public-name suggestion and the manual map action. For a private shared point, do not send autocomplete requests or offer a public submission. Show just the point, the link-resolution wait, or existing input feedback. No new controls, copy, or design tokens.

An explicit Google search coordinate outranks a conflicting camera position. Directions use the destination, never an origin or a waypoint. Apple place coordinates, Apple directions destinations and OpenStreetMap markers are read locally. No additional hosts are fetched. Keep the existing Google camera-only and legacy ll previews for compatibility; a camera center alone is not evidence of an entrance. Long local map pastes are bounded separately from 100-character names and the resolver's 300-character limit. Short-link responses are scoped to their request even when the same text recurs after a change and cancellation fails.

## Verification and limits

On Wind base `30761516`, a synthetic Google link with a Ramallah camera and a Tulkarm query returned the wrong town. Apple place and OSM marker links returned no point. The new branch checks those same cases, Arabic numeral input, missing/ambiguous coordinates, range and service limits, map confirmation, and a delayed short-link reply. See `tests/shared-location.test.mjs` and `tests/trip-search-race.test.mjs`. The latter exercises the actual component through a deterministic mock, not a phone.

| Same 467-query West Bank roster | Before | Candidate |
| --- | ---: | ---: |
| Locality in first five | 386 (82.7%) | 406 (86.9%) |
| Exact by the existing name-key rule | 352 | 353 |
| Other locality candidates | 34 | 53 |
| POI only | 32 | 20 |
| No hits | 49 | 41 |

Identical stored index, checklist, 11 governorates, English query, no proximity bias, top five, 40 STLMT rows kept separate. See `node scripts/places-audit.mjs --recall`. Every previously matched query retained an original locality identity in the first five in the candidate comparison. The 20 gains are discoverability gains, **not** new towns, addresses, entrances or service coverage. The older 507-row distance audit is unchanged. No changes to dispatch, road eligibility, pricing, coordinates, map tiles or the underlying archive. Qira and other unverified pins stay unpublished.

## Provenance

37 alternate spellings for 21 existing town IDs in the shipped OpenStreetMap archive. Each variant is an alternate transcription of a public locality name, not a copied provider record. Verified against Arabic identities, locality spellings and governorates, not nearest-neighbour proximity. The source labels and geometry stay intact. `tests/place-index.test.mjs` verifies both languages, exact OSM IDs, original labels, town kind and unmoved coordinates for every variant. Review these assertions against any new extract before updating the index.

- [Jenin, PCBS](https://microdata.pcbs.gov.ps/statisticsIndicatorsTables.aspx?lang=en&table_id=695): Zabda, Ti'innik, At Tarem, Birqin, Misliya, Anza and Dhaher al Abed. [Arabic corroboration](https://www.pcbs.gov.ps/Portals/_PCBS/Class/English/Geography/localities-1997-class.pdf#page=8).
- [Tulkarm, PCBS](https://www.pcbs.gov.ps/Downloads/book619.pdf#page=113): Dhinnaba. [Nablus, PCBS](https://www.pcbs.gov.ps/portals/_rainbow/documents/nabls.htm): Yasid, Nisf Jubeil and Asira al Qibliya.
- [Qalqiliya, PCBS](https://www.pcbs.gov.ps/Portals/_PCBS/Class/Arabic/Geography/localities-2017-class.pdf#page=47): An Nabi Elyas. [Salfit, PCBS](https://www.pcbs.gov.ps/Portals/_PCBS/Class/English/Geography/localities-2017-class.pdf#page=53): Kifl Haris and Haris are separate identities.
- [Ramallah, PCBS](https://www.pcbs.gov.ps/Downloads/book623.pdf#page=191): Shabtin and Abwein; [Dura al Qar](https://www.pcbs.gov.ps/Portals/_PCBS/Class/English/Geography/localities-1997-class.pdf#page=22). [Jerusalem, PCBS](https://www.pcbs.gov.ps/Downloads/book1672.pdf#page=132): An Nabi Samwil.
- [Bethlehem, PCBS](https://www.pcbs.gov.ps/Downloads/book626.pdf#page=164): Umm Salamuna and Al Ma'sara. [Hebron, PCBS](https://www.pcbs.gov.ps/Portals/_PCBS/Class/English/Geography/localities-1997-class.pdf#page=32): Beit ar Rush at Tahta, not the upper locality.

PCBS references verify names, **not** contemporary road access. Adapted spelling variants and checks use the repository's [GeoNames / OCHA checklist and attribution record](west-bank-locality-checklist-source.md). [GeoNames](https://www.geonames.org/export/) names: CC BY 4.0, normalized for search. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. No external contacts, precise customer locations, Google Places listings or new data feeds are imported.

Format references: [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started), [Apple unified Maps URLs](https://developer.apple.com/documentation/mapkit/unified-map-urls), [OSM markers](https://wiki.openstreetmap.org/wiki/Browsing). The existing local index remains the typeahead source; [the public Nominatim service](https://operations.osmfoundation.org/policies/nominatim/) is not an autocomplete backend. Verify deployment-specific upstream policy separately.
