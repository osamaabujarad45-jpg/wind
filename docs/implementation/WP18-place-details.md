# WP18 — Full OSM place details (phone, website, hours, category) in the app's own map/search

Strict implementation brief. Every fact below was read or measured from this repo / live OSM on **2026-11-29**; line numbers refer to the current working tree.

---

## 1. Goal (what "all locations and names and phone … etc" lawfully means)

The app must show, for places it already indexes, the details OSM volunteers mapped: **phone, website, opening hours, and a finer category** — in the app's own search (`/api/places/suggest`), the wider search (`/api/places/search`), and the pin label (`/api/places/reverse`).

### Hard licensing limits (verified)

- **No bulk copying of Google or Apple place data.** Google Maps Platform ToS §3.2.3(a)/(c)/(d)(iii) forbid creating a dataset of place content, and §15.2 requires Google Places content to be displayed on a Google renderer. Our map renderer is MapLibre (`src/map-provider.ts` provenance rule) and Apple Maps on iOS — neither is a Google renderer. So a Google/Apple place list can never seed this index.
- Google Places API data may only be **cached 30 days** and only as lat/lng (no name/phone/address).
- **The only lawful source for bulk place data here is OpenStreetMap.** The index is already OSM-derived, so this whole task is an extension of the existing builder, not a new integration.
- OSM data is **ODbL** → the attribution already shipped must stay: `mapCredit` = "Place data © OpenStreetMap contributors" (`src/copy.ts` ar 1103, en 3041). It renders in `src/trip-search.tsx:159` whenever suggest hits exist. Do not remove it.
- Apple's exact clause text could not be fetched (their agreement PDF 404'd). We do not need it: nothing here touches Apple/MapKit JS place data.

### Scope (exactly what to build)

1. Extend the OSM extract → index pipeline to carry the five detail tags.
2. Extend the server row type and the two/three endpoints that expose place data.
3. Surface them in the search rows (and pin label, if the row is touched anyway).
4. Keep every existing test green (list in §6). No new provider, no new endpoint.

Out of scope (do not build): Google/Apple import, reviews/photos, geocoding of new countries, a second index, per-keystroke network calls.

---

## 2. Measured data availability (OSM snapshot `2026-11-29T18:15:13Z`, inside the builder's own outlines)

Queries were run against `overpass-api.de` with the two polygons from `scripts/build-places-index.mjs:29-30` (West Bank incl. East Jerusalem + Gaza). "named" = has `name`/`name:ar`/`name:en`; "poi" = has `amenity`/`shop`/`tourism`.

| tag | total | named | poi |
|---|---|---|---|
| `phone` | 2178 + 1431 | 2137 + 1417 | 1832 + 1175 |
| `contact:phone` | 74 + 43 | 67 + 40 | 68 + 40 |
| `website` | 698 + 1838 | 694 + 1812 | 540 + 961 |
| `contact:website` | 11 + 23 | 10 + 22 | 9 + 20 |
| `opening_hours` | 1232 + 2033 | 1217 + 1946 | 1036 + 1693 |

Totals: **4101 distinct elements** carry any of the five tags; **3962 of them are named**; **2812** of those are amenity/shop/tourism (i.e. would pass `classify()` as-is). The rest are `building`/`office`/`leisure`/`craft`/`historic`/unnamed-kind (577 "unclassified") — extra POI supply if the implementer wants it, see §5.5.

Value shapes (implement the normalizer exactly to these):

- **phone**: `9999999999` (693), `999999999` (546), `+999999999999` (135), `+99999999999` (107), `99-9999999` (71), `+999 9 9999999` (59). 18 values hold **two numbers separated by `;`** (e.g. `02 2742569; 092571112`). 0 values start with `tel:` or `http`. Samples: `02 2742569`, `092577111`, `+9720599869972`. Palestinian numbers are 09x (mobile) / 0x (landline) or `+972`; note `+9720599869972` is a mis-tagged local number with `+972` glued on — do not attempt to canonicalise, only strip decoration.
- **website**: 1834 values, **43 without a scheme** (`www.sahabacomplex.com`, `www.palmap.org`, …). Samples: `http://futuregroub.ps`, `https://www.laki.ps/`. Scheme must be added before `Linking.openURL`, or the open fails on both platforms.
- **opening_hours**: 1946 values. `24/7` = 399; 1720 have a single rule (no `;`); the rest are multi-rule like `Mo 10:00-22:00; Tu-Su 10:00-22:00`, `Su-Th 10:00-23:00; Fr off`, `Mo-Su 09:00-14:00, 15:00-20:00`. Rules use `Sa-Th`/`Mo-Su` day ranges with `HH:MM-HH:MM` spans. Render as text, do not parse into a schedule object.
- **categories**: the detail values that will fill a category label, top 14 by count: supermarket 217, pharmacy 204, restaurant 199, cafe 93, clothes 93, clinic 81, school 77, furniture 65, convenience 61, hotel 61, car_repair 60 (plus `other-poi` 485 and `unclassified` 577 which have no specific tag value).

Current payload size for reference: **780,956 bytes gz**, 24,090 place rows, all tuples length 6, built 2026-11-03.

---

## 3. Exact file edits

### 3.1 `scripts/build-places-index.mjs` (the extract → index builder)

Current state: `add()` at **63-66** pushes `[n.ar, n.en, +lat.toFixed(5), +lng.toFixed(5), c.kind, c.rank]`. `clean()` at **18** (strips direction marks/vowel signs, collapses spaces, **caps at 90 chars**) is the existing sanitizer — reuse it, do not add a second one. `tags` is already in scope in `add()`, so all five values are available with no parser change. Note `classify()` at 43-59 already reads `tags.amenity/shop/tourism`; a new `detail`/category string belongs there or beside it.

Required change:

- Add a normalizer (one small function, reused for all five values) that:
  - phone: take `tags.phone ?? tags['contact:phone']`; if it contains `;`, keep **both** numbers joined by `' · '` (the row already has 90 chars of room via `clean()`); drop any `tel:`/`http` prefix; keep only `[+0-9()\s./-]` after that; empty string when absent.
  - website: `tags.website ?? tags['contact:website']`; if it does not match `/^https?:\/\//i`, prefix `https://`; store through `clean()`; empty string when absent.
  - opening_hours: `tags.opening_hours`; store the raw string through `clean()`; empty string when absent.
  - category: a human label per app language is **not** the builder's job (the builder has no copy layer). Store the raw OSM tag value that drives the kind — e.g. `tags.amenity || tags.shop || tags.tourism || tags.office || tags.leisure || tags.craft || tags.historic || tags.healthcare || tags.building` — as one lowercase string, empty when none. The app maps it to copy (see 3.5).
- Append the values to the tuple pushed at line 65. Because the payload is positional, **append, never insert**: new order is
  `[ar, en, lat, lng, kind, rank, phone, website, hours, category]` → tuple length **10**.
- The dedup key at **95-100** and the sort at **95** stay as they are (they use indices 0-5 only).
- The output line at **108** is unchanged (it just serialises `places`).
- Rebuild with the documented recipe at lines 1-4. The PBF is **not** in the repo — download it (see §5). The gz output overwrites `server/data/places-ps.json.gz`, which is committed, so the rebuilt file must be committed with the code change.

### 3.2 `server/domain/place-index.ts` (index consumer)

- Line **47-48**: the payload cast `places: [string, string, number, number, PlaceKind, number][]` must become `[string, string, number, number, PlaceKind, number, string, string, string, string][]`.
- Line **20** `Row` type: add `phone: string; website: string; hours: string; category: string` (streets have none — they are built at line **62**; give them `''`).
- Line **57-61**: the `raw.places.map(([ar, en, latitude, longitude, kind, rank]) => …)` destructure must add the four new values and put them on the `Row` object; line **62** must add `phone: '', website: '', hours: '', category: ''`.
- Line **16** `SuggestHit`: add `phone?: string; website?: string; hours?: string; category?: string`.
- Line **17** `PinLabel`: add the same four optional fields.
- `suggestPlaces` (**101-138**): copy the four fields from `row` into the hit at line **134**. Nothing else in the scorer changes — the new fields must not affect matching or ranking.
- `pinLabel` (**141-153**): the winning `poi`/`street`/`area` row is known at lines **148-151**; add the four fields to the returned object so the pin shows them when the nearest row has them. `label()` at **81** is unchanged.
- Export a tiny helper if the app needs the category label — but do **not** put copy in the server; see 3.5.

### 3.3 `src/place-search.ts` (client-side shared hit type)

- Line **13** `MapHit` is the type shared by the suggest response, the Nominatim `/api/places/search` response and the UI (`src/trip-search.tsx:18` `Hit = MapHit & { kind?: string }`). Add the four as **optional**: `phone?: string; website?: string; hours?: string; category?: string`. Optional keeps `tests/place-search.test.mjs:68` (fixtures without the fields) and `mapChoices` at **16-19** compiling unchanged.

### 3.4 `server/domain/place-search.ts` (Nominatim fallback)

- Line **16** `PlaceHit` must stay structurally compatible with `MapHit`. Nominatim jsonv2 **does not return phone/website/opening_hours** in `extratags` unless `extratags=1` is requested. Decide one:
  - **(a) minimum**: add `phone?/website?/hours?/category?` as never-set optional fields so the two endpoints type-match, and leave this endpoint alone. Cheapest, no upstream change, no new rate-limit risk.
  - **(b) complete**: add `extratags: '1'` to the URLSearchParams at line **53** and map `r.extratags` in `Row` (line 17) + `toHits` (26-38) through the same normalizer rules as §3.1.
  Choose **(a) unless the user asks for the Nominatim path too**; the brief's measured numbers prove the index is where the data is.

### 3.5 UI consumption — `src/trip-search.tsx`

- The suggest row is rendered at line **149** via the shared `Row` component (defined **27-41**), whose props are `{ icon, title, detail, onPress, onForget }` — it has **no** third line. Two options, both must keep the row ≤ 2 lines of body text to preserve `minHeight: 60` / list density:
  - **(a) append to the detail string**: `detail={[hit.detail, hit.phone].filter(Boolean).join(' · ')}` and similarly hours. One-line change, no new component, no new test surface. Number-of-lines stays 1, long details truncate — acceptable.
  - **(b) add a third line** to `Row` with `numberOfLines={1}` and a new copy key. Only if (a) reads badly on device.
  Do (a) unless design says otherwise; the wider-search row at line **154** and the shared-location rows must not change.
- Tap targets: a phone number that looks tappable should open the dialer, a website the browser. The app's existing URL/external-link convention must be reused — grep for the existing `Linking.openURL` usage and follow it; do not add a new dependency.
- New UI strings (labels for hours/phone/category) go in **both** language blocks of `src/copy.ts`: `ar` around **1096-1103**, `en` around **3034-3041**. `CopyKey` is `keyof typeof ar` (line **1941**) — a key added only to `en` fails typecheck. The ODbL credit `mapCredit` already exists and must remain.

### 3.6 `src/app/book.tsx` (pin label consumer)

`/api/places/reverse` is consumed at line **215** (`describe`) and the label is rendered at **78, 320, 699-700**. Extending `PinLabel` does not break these (extra optional fields are ignored), so **only touch this file if §3.2's pinLabel detail is actually shown** — otherwise leave it alone.

---

## 4. What NOT to do (lists that look adjacent but are wrong)

- Do not fetch Google/Apple places to "enrich" the index (§1).
- Do not add a new package. Phone/URL opening is `Linking` from react-native, already used in the app.
- Do not change the ranking, the `seen` dedup key, the bucket logic (`BUCKET`, `bucketKey`, `nearby`) or `suggestPlaces`'s loop — the 60 ms/keystroke invariant at `tests/place-index.test.mjs:59-61` is measured with `now` unset cold; ten-field rows are still a linear scan, but do not add per-keystroke parsing of `hours`.
- Do not insert fields in the middle of the tuple (every index rebuild + every consumer shifts).
- Do not delete `mapCredit`.
- Do not run the rebuild on Overpass output — the builder consumes the Geofabrik **PBF**.

---

## 5. Rebuild recipe and its gaps

`scripts/build-places-index.mjs:1-4` documents it:

```
curl -L -o ip.pbf https://download.geofabrik.de/asia/israel-and-palestine-latest.osm.pbf
npm i --no-save osm-pbf-parser && node scripts/build-places-index.mjs ip.pbf
```

- `osm-pbf-parser` is installed `--no-save` (only two references in the repo: the comment at line 4 and `require` at line 12). It is **not** in `package.json` — install it in the sandbox, never commit it.
- No `.pbf` exists anywhere in the working tree (checked 2026-11-29) — the download step is mandatory and takes a few minutes.
- Run the download + build in the Docker cloud sandbox (owner rule), one job at a time, not on Windows.
- Expected result: ~24,090 places still, tuples of length 10, and roughly ~1,000-2,800 rows gaining at least one detail (measured 2,812 POI rows carry a value). Payload grows (gzipped estimate: +0.2-0.5 MB); if it exceeds ~1.5 MB, say so before committing.

---

## 6. Verification (must all pass, in this order)

1. `npm run typecheck` — `tsc --noEmit && tsc --noEmit -p tsconfig.server.json` (client + server; note `tsconfig.json` excludes `server/`, `tsconfig.server.json` includes only `server/**`, `src/model.ts`, `src/map-math.ts`).
2. `npm run lint` — `expo lint`.
3. `npm run test:contracts` — `scripts/check-contracts.mjs` → `scripts/run-tests.mjs --filter=contracts`; includes `tests/place-index.test.mjs` (registered at `scripts/run-tests.mjs:140`) and `tests/place-search.test.mjs`.
4. Full `npm test` integration gate in the Docker cloud sandbox.

Invariants that must survive (`tests/place-index.test.mjs`, all run against the **real** rebuilt file):

- Bireh spellings first: lines **22-28, 31-32** (`bireh`, `al bireh`, `albireh`, `Al-Bireh`, `el bireh` → the town, `kind === 'town'`, |lat−31.90|<0.05).
- `suggestPlaces('ram','en',ramallah)[0]?.name === 'Ramallah'` (line **33**).
- Typing prefixes keep the city first (`alb`, `albi`, `البي`, `البيرة`).
- detail ≠ name (line **43**), no Hebrew in output (line **45**), empty query → `[]` (line **46**), `qqqqzzzz` → `[]` (line **47**).
- **Perf: 20 × `suggestPlaces('مستشفى الزكاة','ar',tulkarm)` averaged under 60 ms** (lines **59-61**).
- `pinLabel(tulkarm,'ar')` still names something and ends in طولكرم (49-54).

New assertions to add (one per rule, small, no fixtures):

- A place with a known phone: `suggestPlaces(<that name>)` returns a hit whose `phone` is non-empty and contains only `[+0-9()\s./-]` after normalisation (pick the place from the rebuilt file at implementation time — do not hardcode an OSM id).
- A place with `opening_hours`: hit `hours` is the raw string, unchanged.
- A place with a scheme-less website in OSM: hit `website` starts with `https://`.
- A place with two numbers: hit `phone` contains ` · `.
- No row's `website`/`phone`/`hours`/`category` contains a `<`, `>` or `"` (injection guard through the JSON payload).

---

## 7. Known gaps / things this brief could not verify

- **Google's exact per-request price** for Places details was not fetched (g.co/maps/pricelist) — do not quote a figure in any PR text.
- **Apple's license clause text** unverified (PDF 404'd). Immaterial to this design, but do not assert Apple terms from memory.
- Only `overpass-api.de` answered; `overpass.kumi.systems` timed out (150 s) and `overpass.private.coffee` returned Dispatcher_Client timeouts, so the §2 numbers come from one mirror on one snapshot. Treat them as availability, not guarantees.
- §2 counted *elements*, not index rows: one place can be a node + a way, and `classify()` drops checkpoints/unnamed/generic names, so the final count of detail-carrying **rows** will be lower than 2,812. Verify against the rebuild output, not against this table.
- The 577 `unclassified` and 485 `other-poi` elements carrying details are **not** currently indexed (they fail `classify()`). Including them is a separate, larger decision (new POIs in search results, new attribution surface). Not part of this task unless the user asks.