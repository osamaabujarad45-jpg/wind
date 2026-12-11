# Tulkarm v2 pricing input provenance

## Method

This is a proposed input dataset only. It does not change the v1 pricing rule or application behaviour. I selected the Tulkarm locality, its two refugee-camp localities, and six nearby locality candidates for an initial lane discussion. Area membership is represented as a locality assignment. A future reviewed polygon dataset can replace that method without reusing area IDs.

PCBS locality codes were taken first from the public `Palestinian_Localities_2017` ArcGIS layer. The Tulkarm governorate query returned codes for Tulkarm, Tulkarm Camp, Nur Shams Camp, Iktaba, Far'un and Anabta. Shuweika, Dhannaba and Irtah were present in the GeoNames gazetteer but did not have a separate PCBS row in that query, so their PCBS fields remain null. Their GeoNames IDs are retained as the available authoritative locality identifiers. No OSM identifiers were asserted because no OSM object was needed to establish this proposal.

Representative points are public locality-level GeoNames points. They are not household or individual addresses. `PS0110` is the OCHA/GeoNames governorate p-code for Tulkarm. The two camps are members of the single `tulkarm` zone by the 11 December owner decision. Every other candidate locality is provisionally its own zone. Zone fares are stored in ILS agorot. Same-zone fares are 1,000 agorot for small/medium and 2,000 for large. Between-zone fares are 2,000 and 3,000.

The proposed 100 m edge-confirmation band asks the customer to confirm the area before pricing. The 150 m maximum GPS radius rejects a low-precision fix rather than guessing a zone. These are operational proposals and require field validation.

## Sources and attribution

| File or service | Retrieval | Licence and attribution | SHA-256 |
| --- | --- | --- | --- |
| PCBS `Palestinian_Localities_2017` ArcGIS query for `GOVCODE=1110` | 2026-12-11 | Public PCBS ArcGIS service. Confirm reuse terms before production publication. | `5e64857ab4249ddaf9b5f9060b3a6564c412f09727e721bdad299c8ed2668b87` |
| GeoNames `PS.zip` / `PS.txt` | 2026-12-11 | GeoNames CC BY 4.0. Preserve attribution and identify changes. | `9a7fbd96864edda37817d0ce862bf6bd16a485efb552cd654ad5d0e14c36bf80` |
| `reports/west-bank-locality-checklist.csv` | 2026-12-11 | Derived from GeoNames CC BY 4.0 and OCHA COD-AB CC BY-IGO. | `d43fac3c1e9b890e62fa32f21db7dc61b37e894ab995bdc64778dc676df61590` |
| `server/data/places-wb-curated.json` | 2026-12-11 | OpenStreetMap ODbL attribution and notice obligations, with Wind curation. | `b31eb09b3b5a287394081f251dba544608d3742c103bbc6abc43877458fcb5e0` |

The OCHA COD-AB source used by the locality checklist is CC BY-IGO. Preserve the OCHA notice and changes when the boundary layer is redistributed. OpenStreetMap data remains subject to the ODbL attribution and notice requirements.

## Decisions and unresolved points

- Tulkarm city, Tulkarm Camp and Nur Shams Camp share the `tulkarm` zone.
- Shuweika, Iktaba, Dhannaba, Irtah, Far'un and Anabta are separate provisional zones.
- The first lane set is one same-zone lane plus one bidirectional lane from Tulkarm to each candidate locality.
- No checkpoint, barrier, permit or direction claim is inferred from locality proximity. Operations must confirm those conditions before activation.
- Annexation into the Tulkarm municipality remains unresolved. In particular, operations must decide whether Shuweika, Iktaba, Dhannaba, Irtah and Khirbet at-Tayyiba belong to the city zone. Khirbet at-Tayyiba was not added because no matching authoritative locality record was sourced.

## Checks

- `node tests/pricing-areas-v2-input.test.mjs`
- `git diff --check`
- JSON parse check with Node.js

Raw downloads were stored under the system temporary directory and are not committed.
