# West Bank locality aliases: six existing identities

Base a189f8895775c97795f6e3fbf0ebd6ce637eaba3. Search-only spellings attached to canonical keys already in the shipped OSM archive. No new place, alternate geometry, label rewrite, pin move, changed source roster or claim about a pickup entrance. Qira stays separate.

| Existing OSM key | Arabic and official governorate identity | GeoNames roster spelling and ID | Search aliases |
| --- | --- | --- | --- |
| osm:n3535939784 | عسلة · Qalqilya 201115 | ‘Aslah · 283579 | Aslah, Isla |
| osm:n5616270718 | عناب الكبير · Hebron 503295 | ‘Innāb al Kabīr · 282387 | Innab al Kabir |
| osm:n5832945685 | دير العسل التحتا · Hebron 502925 | Dayr al ‘Asal at Taḩtā · 283119 | Dayr al Asal at Tahta |
| osm:n8356330264 | حتا · Hebron 502550 | Ḩattā · 7890747 | Hatta |
| osm:n8356754411 | الصرة · Hebron 502950 | Aş Şūrrah · 7891144 | As Surrah |
| osm:n8261054235 | ظهر المالح · Jenin 010115 | Z̧ahr al Māliḩ · 7893006 | Zahr al Malih |

Names/governorates: [PCBS Hebron (Arabic)](https://www.pcbs.gov.ps/Portals/_Rainbow/Documents/HebronA.html), [PCBS Qalqilya (Arabic)](https://www.pcbs.gov.ps/Portals/_Rainbow/Documents/QalqiliyaA.html) and [bilingual Qalqilya 2017 classification, p. 47](https://www.pcbs.gov.ps/Portals/_PCBS/Class/English/Geography/localities-2017-class.pdf#page=47), [bilingual Jenin classification, p. 8](https://www.pcbs.gov.ps/Portals/_PCBS/Class/English/Geography/localities-1997-class.pdf#page=8) and [2017 Jenin census map, p. 7](https://www.pcbs.gov.ps/downloads/book2405.pdf#page=7). Use names and governorate, not proximity alone. [PCBS Hebron](https://www.pcbs.gov.ps/Portals/_Rainbow/Documents/LCS%20A%20Hebron%20%202015.htm) distinguishes كُرْزَة 503135 from خُرَسا 502895; the archive has a row labeled كرزة/Khursa, so the contradictory row was excluded. Umm Asla in Bethlehem and upper Dayr al Asal were not used as aliases for the listed localities.

[GeoNames](https://www.geonames.org/export/) spellings (CC BY 4.0) are normalized here for search, with [roster derivation / OCHA boundary and source attribution](west-bank-locality-checklist-source.md). The OSM index retains its [ODbL attribution](https://www.openstreetmap.org/copyright).

## Offline recall and wrong-place check

Measured with the repository's data-only evaluateLocalityCrosswalk() and suggestPlaces(), identical checklist of 467 non-STLMT GeoNames rows in 11 governorates, English output, top five and no proximity bias. The 40 separate STLMT rows were excluded from both sides. Zero malformed rows. Same archive Git blob 5398bfa4cf9a129474fb99c7c42ac53909029307, overlay a74d855b4910b3f4278f8b99e8d65fd0755cd967 and checklist afea1d89149a71a406f78e9ff27dd8a53f1f0e3f.

| Crosswalk classification | Base | Candidate |
| --- | ---: | ---: |
| Locality within top five | 406/467 (86.9%) | 412/467 (88.2%) |
| Exact by folded label | 353 | 354 |
| Other locality candidates | 53 | 58 |
| POI only | 20 | 18 |
| No result | 41 | 37 |

Six gains map to the six listed OSM keys. For every query with a previous locality in the top five the top returned locality key was retained and remained the first locality result; no loss. This measures returned candidates, not comprehensive ground-truth service coverage. Unqualified Aş Şūrrah still displays a Nablus shop first. It now also displays the distinct Hebron town Al-Sura with Hebron/الخليل detail (third in EN, fourth in AR in this snapshot). As Surrah Hebron, As Surrah الخليل and الصرة الخليل lead with the intended Hebron town in both output languages; qualified Sarra Nablus still leads with a different town. Do not promote unqualified first results as verified destinations. Qira/Qirah remain outside this patch.

The data-only evaluator loaded local public data in memory; no network, server, project suites or deployment. To reproduce independently: run the repository's offline data audit from the exact base and from the isolated candidate (Node command: node scripts/places-audit.mjs --recall). The absence of top-five identity regression was compared using suggestPlaces(query, 'en', null, 5), keeping the first town/area key for each non-STLMT checklist row rather than comparing counts alone. New bilingual assertions are in tests/place-index.test.mjs; run them in the approved test environment alongside place-recall, app/server typecheck and other affected gates before integration.
