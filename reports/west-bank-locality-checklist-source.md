# West Bank locality checklist source and method

Generated 7 December 2026 from the GeoNames `PS.txt` extract and OCHA COD-AB v01 `PS01` governorate geometry.

## Selection

- Include GeoNames rows with feature class `P`, positive population, and a point in exactly one of the 11 OCHA `adm1_pcode=PS01` governorates.
- The result is 507 rows. It is a locality-level reference sample and makes no claim of complete enumeration.
- `locality_distance_band` is the minimum Haversine distance to a loaded `town` or `area` row. `poi_distance_band` is the minimum distance to a loaded non-`town`/`area`/`street` row. The thresholds are 1 km and 2 km, respectively.
- These are distance-only diagnostics. The CSV does not publish coordinates or loaded-row IDs and does not claim that a nearby row is the same locality or place.
- `arabic_label` is blank because `PS.txt` has no language-coded primary or alternate-name field. GeoNames documents that language-specific alternates require the separate `alternateNamesV2` table, which was not used here.

## Reproduction inputs

| Input | Retrieval/version | SHA-256 | Terms |
| --- | --- | --- | --- |
| GeoNames `PS.txt` from [PS.zip](https://download.geonames.org/export/dump/PS.zip) | Retrieved 2026-12-07; source rows carry 2023-12-05 modification dates | `a0ed653dc26ab1ce3443941d36436da68caf90c7fab0d2c61733d3a713dc4664` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) with GeoNames attribution and change identification |
| OCHA `pse_admin_boundaries.geojson` from the [COD-AB resource](https://data.humdata.org/dataset/2caf8373-816f-458c-9913-71bddb9cab7c/resource/ca372385-4c79-4378-abf1-cb506fb98023) | COD-AB v01, `valid_on=2023-10-19`, downloaded 2026-12-07 | `b2fb9ea8d2919aa645fae115519e3ec732f8e17a6fdb0b6e3e34a59fdc3b6b1d` | Dataset metadata lists CC BY-IGO. Preserve the source notice and changes when redistributing. |
| Wind release archive `server/data/places-ps.json.gz` | release `5b81664c` | `47032276b8094a6c967e1a6d1401af776b586d3473959c3377918a9b5bbe0c31` | OSM-derived release data retains its [OpenStreetMap ODbL attribution and notice obligations](https://www.openstreetmap.org/copyright). |

The release distance corpus was reconstructed from the archive and release curated overlay using the release service-city rule, checkpoint exclusion, valid-name filter, and curated additions. The reproduced diagnostic totals are 78 of 507 without a loaded town/area within 1 km and 16 of 507 without a loaded non-town/area POI within 2 km. These totals match the 7 December coverage baseline. No geographic input change was detected against the recorded GeoNames, OCHA, or release-archive digests.

## Checks

- 507 data rows, 507 unique GeoNames IDs, and 11 governorate subtotals summing to 507.
- UTF-8 CSV with quoted fields and no coordinates, contacts, individual addresses, or sensitive-site fields.
- No cell begins with `=`, `+`, `-`, or `@`, so the emitted values do not contain Excel formula prefixes.
- The CSV is names-only at locality level. It does not publish population, coordinates, or distance measurements.
