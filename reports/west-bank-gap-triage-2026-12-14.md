# West Bank remaining search-gap triage

**Decision:** Four defensible existing-ID alias candidates; hold 31 ambiguous records and put 20 named-locality archive gaps in a separate source-verification queue. Do not import coordinates, publish an entrance, change the index, or change service coverage. The repeatable inventory is all 55 remaining roster queries: 61 base gaps minus the six previously reviewed aliases.

## Pinned inputs and measured baseline

Base `54c061f4f03e151d975e5fe464a638a223ca4c92`. Git blobs: archive `5398bfa4cf9a129474fb99c7c42ac53909029307`; curated overlay `a74d855b4910b3f4278f8b99e8d65fd0755cd967`; roster `afea1d89149a71a406f78e9ff27dd8a53f1f0e3f`. Archive SHA-256 `2501b50a6d19e81a901554b34ced94fac282bbff075805dc2d2ab577c43d8c66`, indexed snapshot built 2026-12-07 with manifest. Exact audit: **31,693 raw place tuples; 6,146 street names; 139 curated rows; 26,165 raw places pass the Wind served-city filter**. The latter is the CLI's served-filtered raw count, not a count of unique post-merge searchable records. The supplemental raw+curated scan checked all 1,467 town/area rows before service filters and before merging, including rows outside Wind's recognised service areas.

| Measure | 54c061f4 baseline | Same roster with prior six-alias patch applied |
| --- | ---: | ---: |
| Top-five locality, exact or candidate | 406/467 (86.9%) | 412/467 (88.2%) |
| Exact by folded label | 353 | 354 |
| Other locality candidates | 53 | 58 |
| Non-locality only (includes streets) | 20 | 18 |
| No hits | 41 | 37 |
| Remaining for triage | 61 | **55** |

Comparison used local exact reviewed alias commit `262beeb42c55384da940c665334a88a8b2fd7473` (not the remotely reported merge object); the only original base difference affecting the comparison's searched dependency paths is a type-only order payment field in `src/model.ts`. Directly replayed both paths: six restored IDs, zero changes to the old first-locality ID, and identical ordered residual ID list to the triage helper. Excluded IDs: 282387 (Innab), 283119 (Lower Dayr al Asal), 283579 (Aslah), 7890747 (Hatta), 7891144 (As Surrah), 7893006 (Zahr al Malih).

The query corpus is 467 non-STLMT GeoNames rows in 11 OCHA governorates, English output, top 5, no proximity bias; the 40 STLMT rows stay separate and none were triaged. The **507-row** existing distance audit is not an identity crosswalk. There are **78/507** rows without a loaded town/area within 1 km (46 non-STLMT, 32 STLMT) and **16/507** without a loaded non-town/area POI within 2 km (12 non-STLMT, 4 STLMT). No malformed roster rows. Exact read-only CLI sample on this machine after index warmup: **0.34 ms p50 / 2.50 ms p95**; a separate paired replay measured baseline **0.33/1.83 ms** and comparison **0.35/1.81 ms** (p50/p95). One local snapshot per run, no performance gate, network or production-latency claim.

| OCHA governorate | Search rows | STLMT (separate) | Baseline top-five locality | After six | Still open (A/B/C) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jenin (PS0101) | 69 | 2 | 66/69 | 67/69 | 2 (0/1/1) |
| Tubas (PS0105) | 14 | 0 | 12/14 | 12/14 | 2 (0/1/1) |
| Tulkarm (PS0110) | 34 | 1 | 34/34 | 34/34 | 0 (0/0/0) |
| Nablus (PS0115) | 61 | 2 | 58/61 | 58/61 | 3 (0/1/2) |
| Qalqilya (PS0120) | 33 | 2 | 30/33 | 31/33 | 2 (0/2/0) |
| Salfit (PS0125) | 19 | 9 | 18/19 | 18/19 | 1 (0/1/0) |
| Ramallah (PS0130) | 72 | 6 | 67/72 | 67/72 | 5 (1/4/0) |
| Jericho (PS0135) | 10 | 1 | 9/10 | 9/10 | 1 (0/0/1) |
| Jerusalem (PS0140) | 36 | 6 | 32/36 | 32/36 | 4 (1/3/0) |
| Bethlehem (PS0145) | 35 | 7 | 31/35 | 31/35 | 4 (0/3/1) |
| Hebron (PS0150) | 84 | 4 | 49/84 | 53/84 | 31 (2/15/14) |

## A. Canonical existing locality (4)

The Arabic record and official source agree, the exact GeoNames ID and governorate agree, and the archived row has a stable OSM ID, reproducible Arabic/English labels and a controlled namesake check. The coordinates below are **the existing public archive's locality records, not recommended curb or pickup pins**. Current canonical Arabic or English label queries recover these IDs in both display languages; these are suggestions for a future alias-only slice, not claims the missed roster strings are now fixed.

| Reference | Official evidence | Stable OSM ID and existing AR / EN labels | Kind and unchanged archive point | Alias and wrong-place controls |
| --- | --- | --- | --- | --- |
| [283131](https://www.geonames.org/283131) Kharā’ib Umm al Laḩm, Jerusalem | [PCBS Jerusalem 401985](https://www.pcbs.gov.ps/Portals/_Rainbow/Documents/jerusa.htm) | `osm:n432262247` خرائب أم اللحم / Kharayib Umm Al Lahim | town, 31.83822, 35.09553 | Search `Kharayib Umm al Lahm`; verify the town, not the similarly named school `osm:n432271221` or mosque `osm:n8239864761`. Wind currently shows *Ramallah* as service detail; official governorate is Jerusalem. Do not treat that detail as governorate. |
| [283184](https://www.geonames.org/283184) Khirbat ad Dayr, Hebron | [PCBS Hebron 502435](https://www.pcbs.gov.ps/Portals/_PCBS/Class/English/Geography/localities-2017-class.pdf#page=76); [separate Bethlehem 452455 PCBS record](https://microdata.pcbs.gov.ps/PCBS-Metadata-ar-v5.2/index.php/catalog/715/variable/V5) | `osm:n4240608097` خربة الدير / Khirbat a-Dar | area, 31.6556, 35.02599 | Search `Khirbat ad Dayr` / `Khirbet ad Deir`; distinguish the same-name Bethlehem locality and the legacy search result `osm:n13006170750` (Khirbat Deir Shabāb el Qibliya, POI). PCBS and the Arabic OSM row agree; the archive's English `Khirbat a-Dar` is its retained display label. |
| [283459](https://www.geonames.org/283459) Jiljīlīyā, Ramallah | [Palestinian Land Authority, Ramallah and Al-Bireh](https://www.pla.pna.ps/ar/Village/157/%D8%AC%D9%84%D8%AC%D9%84%D9%8A%D8%A7); [PCBS 301520](https://microdata.pcbs.gov.ps/PCBS-Metadata-ar-v5.2/index.php/catalog/715/variable/V5) | `osm:n333120212` جلجيليا / Gelgillia | town, 32.02801, 35.2293 | Search `Jiljiliya`; distinguish the extant `Jiljilia` street, the school and the nearby distinct Abwein town. Wind currently shows *Salfit* as service detail; official governorate is Ramallah. Preserve that distinction in fixture assertions. |
| [7891504](https://www.geonames.org/7891504) Khashm ad Daraj, Hebron | [PCBS Hebron 503126 and distinct Umm ad Daraj 503105](https://pcbs.gov.ps/Portals/_PCBS/Class/English/Geography/localities-2017-class.pdf#page=84); [bilingual census p.128](https://www.pcbs.gov.ps/Downloads/book2383.pdf#page=128) | `osm:n5455425186` خشم الدرج / Khashem al Daraj | town, 31.41824, 35.23814 | Search `Khashm ad Daraj`; negative `أم الدرج` is the other locality, not this town. Nearby An Najada is also unrelated. Do not add Arabic tribe-name aliases outside the named PCBS unit. |

## B. Hold: identity, scope, visibility or support not proven (31)

A positive name hit can belong to a namesake, store, road, parent community or unsupported raw row; a close distance alone never authorizes an alias. Keep these out of any batch until the specific blocker is resolved.

| Reference | Governorate | Why held |
| --- | --- | --- |
| [281654](https://www.geonames.org/281654) Khirbat Ţānā | Nablus | Top hit is a POI marked Khirbet Tana el Fauqa, not a proven match to this unqualified community; Upper vs Lower remains unresolved. |
| [282342](https://www.geonames.org/282342) Qīrah | Salfit | Keep Qira separate: Arabic/Latin search returns streets or public POIs; PCBS 251290 confirms identity only. The existing [Qira brief](map-qira-reference-2026-12-14.md) governs any preview and forbids presenting the point as a pickup. |
| [282783](https://www.geonames.org/282783) Banī Zayd ash Shārqīyah | Ramallah | Bani Zayd East is a broader authority name; GeoNames alternate matches Mazari' al-Nubani and the old result is a post office. Do not alias the authority to one constituent town without a documented scope decision. |
| [283071](https://www.geonames.org/283071) Qilā‘ Zaytā | Hebron | Nearby records are Kiryat Arba and Al-Buere, not this name; close geographic hit alone is not proof. |
| [283106](https://www.geonames.org/283106) Kurzah | Hebron | Archive bilingual conflict: `osm:n4231883181` says كرزة / Khursa. PCBS codes 503135 and 502895 refer to different localities. No alias until the source conflict is reconciled; a separate Arabic Khursa row exists. |
| [283124](https://www.geonames.org/283124) Khallat Sakāryā | Bethlehem | Nearby `osm:n4195940118` is Khirbet Beit Zakariyyah, only 22 m away in the snapshot but a differently scoped name. Obtain an explicit community/municipal crosswalk. |
| [283179](https://www.geonames.org/283179) Khirbat al Ashqar | Qalqilya | GeoNames/Wafa use خربة الأشقر; the 24 m archive candidate says عزبة الأشقر (PCBS 201225). Both names occur in official sources but the relationship is not expressly joined in the evidence reviewed. |
| [283180](https://www.geonames.org/283180) Shuyūkh al ‘Arrūb | Hebron | The existing result is a road and the nearest locality is the Al-Arroub refugee camp. Do not conflate the camp with Shuyukh al-Arrub. |
| [283609](https://www.geonames.org/283609) Immātīn | Qalqilya | Closest is Fara'ata (66 m); the Arabic council entry is a POI, not a town. Verify independent Immatin boundary/identity before any crosswalk. |
| [283912](https://www.geonames.org/283912) Khirbat al Fakhīt | Hebron | Nearby `Khirbet al Farkheit` has no Arabic label and is 948 m away. Candidate could be a spelling discrepancy, not a verified alias. |
| [284068](https://www.geonames.org/284068) Khirbat Dayr Mūsá | Hebron | Two Deir Musa records show at 198 m and 449 m; Arabic canonical runtime leads with one, but this GeoNames row has no Arabic alternate and the prefix may describe a smaller feature. Resolve the duplicate first. |
| [284255](https://www.geonames.org/284255) Khirbat Bīr al ‘Idd | Hebron | Bir Al'Idd (`بئر العيد`) is a plausible 151 m match to خربة بير العد; the Arabic form and whether the village/well are the same remain unproved. |
| [284890](https://www.geonames.org/284890) Ar Rām wa Ḑāḩiyat al Barīd | Jerusalem | Ar-Ram and Dahiyat al-Barid is a compound reference. Ar-Ram alone is not the compound; verify both extents and identifiers. |
| [285034](https://www.geonames.org/285034) Az Zaytūnīyah | Ramallah | GeoNames alternates name al-Mazra'a al-Qibliyah; the scan finds both that village (118 m) and a separate Az Zaytuna (949 m). Document the scope and namesake before aliasing. |
| [285049](https://www.geonames.org/285049) Al Lubban al Gharbī | Ramallah | Raw Al-Lubban area is 41 m away but explicitly does not distinguish west vs east. Existing Al-Lubban ash-Sharqiya is a separate town; prove the western qualifier before binding. |
| [7870676](https://www.geonames.org/7870676) Al Rashaydeh | Jerusalem | Only comparable whole-name locality in raw archive is Rashīdah outside service, 95.8 km from the reference; the English transit hit is also not a match. Official Arabic identity/district alias unresolved. |
| [7890005](https://www.geonames.org/7890005) Badiw al Mu‘arrajāt | Ramallah | Bedouin locality/cluster scope unresolved. Nearest distinct town Rammun is 1.9 km away; do not equate a community with the nearest service label. |
| [7890118](https://www.geonames.org/7890118) Al Ka‘ābinah (Tajammu‘ Badawī) | Jerusalem | Nearby results are other communities/areas, and Al Ka’abinah is a broader community name. Require PCBS/site identifier before matching. |
| [7890353](https://www.geonames.org/7890353) Khallat an Nu‘mān | Bethlehem | Al Nu'man and the compound Al Khas & Al Nu'man both exist; clarify whether the reference is the standalone named locality. |
| [7890392](https://www.geonames.org/7890392) Kīsān | Bethlehem | Closest row is a distinct feature (Ibbe HaNahal); geographic proximity or an unnamed row cannot establish identity. |
| [7890843](https://www.geonames.org/7890843) Bayt Maqdum | Hebron | Current hit is a namesake mosque, not the locality; Al-Kum 394 m away is a distinct raw locality. Municipal mapping still needed. |
| [7890844](https://www.geonames.org/7890844) Al Buq‘ah | Hebron | Exact Arabic namesakes are 14.8 and 25.3 km from source reference; nearest candidate Al-Uddeisa is differently named. No safe match. |
| [7890848](https://www.geonames.org/7890848) Khallat al Musāfir | Hebron | Reference includes community/subunit variants and the nearest town is Bani Na'im. Do not alias a sub-locality/compound to the parent town. |
| [7891288](https://www.geonames.org/7891288) Khayr wa Shuyūsh wal Ḩadīdīyah | Hebron | Compound name covers multiple named parts; no evidence they share one canonical record or one pickup entrance. |
| [7891515](https://www.geonames.org/7891515) Ma‘īn | Hebron | Khirbet Ma'in is a plausible 159 m match and Arabic query also finds it after a namesake POI. PCBS recognizes Ma'in 503260 but this report leaves ruin/village identity unproved. |
| [7891623](https://www.geonames.org/7891623) Minţaqat Shi‘ib al Bāţin | Hebron | Statistical area/minţaqat rather than an unambiguous town name. Nearest raw record is differently named; prove scope before aliasing. |
| [7891629](https://www.geonames.org/7891629) Wādī al ‘Amāyir | Hebron | GeoNames carries Wadi al-Ama'ir and Khirbat al-Kharabah alternatives. No nearby name match and the scope relationship is unproved. |
| [7891714](https://www.geonames.org/7891714) Khirbat Ţawīl ash Shīḩ | Hebron | Nearest name Dkaika is 43 m away and duplicated; similarity in position is not identity proof for Khirbat Tawil ash Shih. |
| [7891717](https://www.geonames.org/7891717) ‘Arab al Furayjāt | Hebron | Reference is outside Wind's recognised service-city matcher; even a future name match needs separate coverage scope. No altitude or physical access claim. |
| [7895294](https://www.geonames.org/7895294) Wādī Du‘ūq | Jenin | Strong identity evidence (Jenin PCBS 010400; `osm:n8261457551` 98 m, وادي دعوق / Wadi, area, 32.39324, 35.22191), but English visible label `Wadi` is generic. Hold until a separate label review or clear bilingual disambiguation. **2026-12-15:** label reviewed against PCBS `010400` and CEC 2023 (`Wadi Du'uq` / وادي دعوق) and added to the gated preview overlay only; the archive/default English label `Wadi` is unchanged. |
| [7896871](https://www.geonames.org/7896871) Ath Thaghrah | Tubas | Current hit is a road in the Tubas region. Exact name الثغرة on `osm:n9880923008` is 80.7 km away in Hebron; do not bind it to Tubas PCBS 050575. |

## C. Archive-read locality gap at the reference (20)

No matching folded locality key from the GeoNames source name/ASCII and available non-historic Arabic/English alternate spellings occurred among **all** raw + curated town/area records, and the nearest record of either kind is **over 1 km** away in the pinned archive. All C reference points fall in the app's recognised service-area model, but that does **not** establish actual service, road access, current existence, official boundaries or a right to publish a pin. The term may be represented as a street, school, or other POI; such a match is separately reported, not evidence of a locality record. Unknown alternate Arabic names or mislabeled records outside the tested set remain unknown.

| Reference | Governorate | Known Arabic probe from GeoNames | Baseline top hit | Nearest raw/curated locality (not identity) |
| --- | --- | --- | --- | --- |
| [281535](https://www.geonames.org/281535) Umm al ‘Amd | Hebron | أم العمد / سهل واد الماء | No hit | خلة المية · 2.00 km |
| [283117](https://www.geonames.org/283117) Dayr ar Rāziḩ | Hebron | دير الرازح | No hit | حدب الفوار · 1.52 km |
| [283155](https://www.geonames.org/283155) An Naşşārīyah | Nablus | النصارية | Al-Far'a "Sahil Smit" - An-Nasariyeh (street) | بيت حسن · 1.62 km |
| [283181](https://www.geonames.org/283181) Al ‘Aqrabānīyah | Nablus | العقربانية | Beit Dajan - AI 'Aqrabaniya (street) | بيت حسن · 2.83 km |
| [283652](https://www.geonames.org/283652) Khirbat Ḩumşah | Tubas | خربة حمصة | No hit | الحديدية · 1.26 km |
| [284405](https://www.geonames.org/284405) Barţa‘ah ash Sharqīyah | Jenin | برطعة الشرقية | No hit | خربة عبد الله اليونس · 1.99 km |
| [285149](https://www.geonames.org/285149) ‘Ayn ad Duyūk al Fawqā | Jericho | عين الديوك الفوقا | No hit | بدوين · 1.39 km |
| [7890363](https://www.geonames.org/7890363) Al Ḩaddādīyah | Bethlehem | الحدادية | No hit | العبيدية · 2.44 km |
| [7890813](https://www.geonames.org/7890813) Bayt ‘Īnūn | Hebron | بيت عينون | Beyit Inon Mosque (worship) | Al-Buere · 1.28 km |
| [7890845](https://www.geonames.org/7890845) Al Buwayrah | Hebron | البويرة | No hit | قلقاس · 2.06 km |
| [7890846](https://www.geonames.org/7890846) Khallat ad Dār | Hebron | خلة الدار | No hit | قلقاس · 1.75 km |
| [7891138](https://www.geonames.org/7891138) Khirbat as Salāmah | Hebron | خربة السلامة | No hit | Negohot · 1.63 km |
| [7891139](https://www.geonames.org/7891139) Wādī ‘Ubayd | Hebron | وادي عبيد | Beit 'Awwa - Wadi 'Ubeid (street) | خرسا · 1.30 km |
| [7891141](https://www.geonames.org/7891141) Marāḩ al Baqqār | Hebron | مراح البقار | Marah Al Baqqar - Khrbat Abu Hamead (street) | فكيكس · 1.40 km |
| [7891143](https://www.geonames.org/7891143) Wādī ash Shājinah | Hebron | وادي الشاجنة | Tarrama - wadi Ash Shajina (street) | طرامة · 1.09 km |
| [7891145](https://www.geonames.org/7891145) Zīf | Hebron | Zīf / زيف | Tel Zif (poi) | البويب · 1.92 km |
| [7891146](https://www.geonames.org/7891146) Khallat al ‘Aqd | Hebron | خلة العقد | No hit | الصرة · 1.57 km |
| [7891282](https://www.geonames.org/7891282) Ḩadb al ‘Alqah | Hebron | حدب العلقة | No hit | كرزة · 1.67 km |
| [7891287](https://www.geonames.org/7891287) Umm ash Shaqḩān | Hebron | أم الشقحان | No hit | خلة المية · 1.46 km |
| [7891512](https://www.geonames.org/7891512) Khallat Şāliḩ | Hebron | خلة صالح | No hit | خربة الكرمل · 1.68 km |

## Reproduction and limits

Run from the pinned checkout with the project-compatible Node runtime. The full CLI is data-only; the helper also reads its supplied **local** public source files without networking or writing. Existing test suites, app/server typechecks, deployment and field validation were not run and are not implied by the map-audit result.

```sh
node scripts/places-audit.mjs --recall
node reports/west-bank-gap-probe.mjs /path/to/PS.txt /path/to/alternateNamesV2-PS.txt
```

For the six-alias comparison, run the first command in an isolated checkout at `262beeb4`. Compare stable first locality IDs with `suggestPlaces(name, 'en', null, 5)`, excluding the 40 STLMT rows. The helper at `54c061f4` reads the same full roster, explicitly subtracts the six IDs and records each remaining baseline top hit, full-catalogue normalized-name matches and nearest geography, plus Arabic query probes. It is an audit aid, not an automatic identity classifier. Name scanning covers frozen archive labels/packed aliases for the eligible kinds, not every possible spelling or all OSM history; no absence claim extends beyond these inputs.

[GeoNames PS dump](https://download.geonames.org/export/dump/PS.zip), PS.txt SHA-256 `a0ed653dc26ab1ce3443941d36436da68caf90c7fab0d2c61733d3a713dc4664`; country-scoped [GeoNames alternate-name snapshot](https://www.geonames.org/export/) extracted from alternateNamesV2, SHA-256 `aa0cfe009c1b97054b89fc9505c2fc7b48871d46551016b2b162caf13801aa0b`. GeoNames names normalized for audit, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [checklist provenance](west-bank-locality-checklist-source.md) for source retrieval and [OCHA COD boundaries](https://data.humdata.org/dataset/cod-ab-pse), with no redistribution of source snapshot files. Archive © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. No customer, private place/saved pin, source cache, path, or live service data is published.

**Next gate:** Prepare only the four A alias fixtures against the reviewed canonical IDs and negative namesake cases. Rerun full 467 recall with candidate-vs-base stable identity checks and make sure the intended locality is distinguishable in both languages; keep B and C separate. This audit changes no runtime, source map, tests or release.
