# Tulkarm v2 pricing input provenance

## Method

This is a proposed input dataset only. It does not change the v1 pricing rule or application behaviour. I selected the Tulkarm locality, its two refugee-camp localities, and six nearby locality candidates for an initial lane discussion. Area membership is represented as a locality assignment. A future reviewed polygon dataset can replace that method without reusing area IDs.

PCBS locality codes were taken first from the public `Palestinian_Localities_2017` ArcGIS layer. The Tulkarm governorate query returned codes for Tulkarm, Tulkarm Camp, Nur Shams Camp, Iktaba, Far'un and Anabta. Shuweika, Dhannaba and Irtah were present in the GeoNames gazetteer but did not have a separate PCBS row in that query, so their PCBS fields remain null. Their GeoNames IDs are retained as the available authoritative locality identifiers. No OSM identifiers were asserted because no OSM object was needed to establish this proposal.

Representative points are public locality-level GeoNames points, except Tulkarm Camp. GeoNames 281576 places the camp at 32.31847, 35.05926, which lies inside the PCBS Nur Shams Camp polygon about 2.3 km east of the camp. Its point is therefore the centroid of PCBS polygon 11100635 (32.31382, 35.03507). Representative points are for map review only and are not boundaries. Pricing membership needs reviewed locality polygons before activation. They are not household or individual addresses. `PS0110` is the OCHA/GeoNames governorate p-code for Tulkarm. The two camps are members of the single `tulkarm` zone by the 11 December owner decision. Every other candidate locality is provisionally its own zone. Fares are stored in ILS agorot. `withinZoneFaresMinorUnits` applies when both pins are in the same zone: 1,000 for small/medium and 2,000 for large, for every zone, because the owner's same-town rule applies to each locality zone. A parcel between zones uses the lane fare: 2,000 and 3,000.

A fix whose GPS radius is over 150 m is unavailable rather than given a guessed zone. Otherwise the customer confirms the area when the pin is closer to a zone boundary than 100 m plus the fix's GPS radius. These are operational proposals and require field validation.

## Sources and attribution

| File or service | Retrieval | Licence and attribution | SHA-256 |
| --- | --- | --- | --- |
| PCBS `Palestinian_Localities_2017` FeatureServer query `where=GOVCODE=1110`, `outFields=LOCCODE,NAMEEN`, `returnGeometry=true`, `outSR=4326`, `f=geojson` (the full URL is in the JSON). It returned 38 polygons. | 2026-12-11 | Public PCBS ArcGIS service. Confirm reuse terms before production publication. | `54781dc0059ac03a9c70cef800c2f2c7bab487ffad94111daf5f71c50d8ade36` |
| GeoNames `PS.zip` / `PS.txt` | 2026-12-11 | GeoNames CC BY 4.0. Preserve attribution and identify changes. | `9a7fbd96864edda37817d0ce862bf6bd16a485efb552cd654ad5d0e14c36bf80` |
| `reports/west-bank-locality-checklist.csv` | 2026-12-11 | Derived from GeoNames CC BY 4.0 and OCHA COD-AB CC BY-IGO. | `d43fac3c1e9b890e62fa32f21db7dc61b37e894ab995bdc64778dc676df61590` |
| `server/data/places-wb-curated.json` | 2026-12-11 | OpenStreetMap ODbL attribution and notice obligations, with Wind curation. | `b31eb09b3b5a287394081f251dba544608d3742c103bbc6abc43877458fcb5e0` |

The OCHA COD-AB source used by the locality checklist is CC BY-IGO. Preserve the OCHA notice and changes when the boundary layer is redistributed. OpenStreetMap data remains subject to the ODbL attribution and notice requirements.

## Decisions and unresolved points

- Tulkarm city, Tulkarm Camp and Nur Shams Camp share the `tulkarm` zone.
- Shuweika, Iktaba, Dhannaba, Irtah, Far'un and Anabta are separate provisional zones.
- The first lane set is one same-zone lane plus one lane from Tulkarm to each candidate locality. `directions: "both"` is an assumption for discussion. Every lane carries `directionsConfirmed: false` until operations confirm route access.
- No checkpoint, barrier, permit or direction claim is inferred from locality proximity. Operations must confirm those conditions before activation.
- Annexation into the Tulkarm municipality remains unresolved. In particular, operations must decide whether Shuweika, Iktaba, Dhannaba, Irtah and Khirbet at-Tayyiba belong to the city zone. Khirbet at-Tayyiba was not added because no matching authoritative locality record was sourced.

## Checks

- `node tests/pricing-areas-v2-input.test.mjs`. It checks ids, zone membership (each area in exactly one zone), the owner's fares, Tulkarm PCBS code prefixes, unique authoritative ids, lane uniqueness and completeness, and a 400 m minimum spacing between representative points (which catches a misplaced point such as the GeoNames camp point).
- Review (Ember 1.1, 11 Dec 2026): GeoNames ids and points, PCBS codes and Arabic names were checked against geonames.org and the live PCBS layer. The Tulkarm Camp point was the one error.
- `git diff --check`
- JSON parse check with Node.js

Raw downloads were stored under the system temporary directory and are not committed.
