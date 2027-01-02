# Wind basemap inputs

The compiler and tests read these pinned bytes offline. The public notice in
[`public/tiles/NOTICE.txt`](../../public/tiles/NOTICE.txt) carries the upstream
style, map, sprite and font credits and licence texts.

## Renderer

[`pmtiles@4.5.0`](https://registry.npmjs.org/pmtiles/-/pmtiles-4.5.0.tgz)
has npm integrity `sha512-CBeD4SoUluFziGdy/8k7FOjQxQy486n+929W/tWophauvMICpkZ26vGBWhDt/6b1FZQWNaf4jFdT/5+q0Wii5w==`.

| File | SHA-256 |
| --- | --- |
| npm tarball | `23ae7c575578ad24cd579377d69c46550631da219e6f179997ec2cf3b8c937e5` |
| `package/dist/pmtiles.js` | `caf981bc46f6327ee7e65d5dc964d89d38a69f60edca2bd4c5c890c21b554c6c` |
| `public/vendor/pmtiles-4.5.0/pmtiles.mjs` | `df7c92295ed1b746cd775bf21eadda0e860abc86ae4acf96814de04417e256ce` |

Use the published standalone browser distribution, which includes fflate.
Replace its final source map comment with the named export line in the vendored
module. The protocol suite reverses that edit and compares the upstream digest.
[The accompanying licence](../../public/vendor/pmtiles-4.5.0/LICENSE.txt)
covers PMTiles (BSD-3-Clause) and fflate (MIT).

## Cartography

- [OpenFreeMap Liberty](https://tiles.openfreemap.org/styles/liberty) is saved
  verbatim in [liberty.json](liberty.json), SHA-256
  `408245464e76791801a64393c403433d09e8110eb9516040f8dc2b62584eee2a`.
  The parity fixture preserves the palettes and `restyle()` from
  `8e574eb7:public/map.html`. Wind omits the hidden shaded raster and localizes
  name fields at compile time. OpenFreeMap is MIT, Liberty and OpenMapTiles
  code BSD-3-Clause, their design CC BY 4.0 with upstream credits in the notice.
- The [inventory](../../server/map-assets.json) pins SHA-256 for both sprite
  scales, all 42 font ranges and the notice. For each `fonts/` path fetch
  `https://tiles.openfreemap.org/<path>` with spaces encoded as `%20` and
  HTTP compression decoded. The stacks are Noto Sans Regular, Bold and Italic
  with Noto Naskh Arabic fallback (SIL OFL 1.1). They cover Latin, combining
  marks, digits, punctuation, Arabic and Arabic presentation forms A and B.
  MapLibre 6.12 rasterizes failed ranges locally. Preserve HTTP 404 for an
  unavailable range so this fallback runs.
- Sprite source `https://tiles.openfreemap.org/sprites/ofm_f384/ofm` plus
  `.json`, `.png`, `@2x.json` and `@2x.png`. Maki is CC0 and the arrow is
  public domain. Version changed paths before publishing replacements.

## Geography

The [tile builder](../build-wb-tiles.mjs) pins the multi-platform Planetiler
0.12.0 image and the 29 December 2026 Geofabrik Israel and Palestine extract.
The 123,136,487-byte PBF has SHA-256
`fd016959388e047641ca17d6382d6d11a989f7c3747a5fd02a2a512e31295b4b`.
The boundary is the OSRM outer polygon from OSM relation 1803010.
Geofabrik and the polygon use OpenStreetMap data (ODbL 1.0).
Planetiler also downloads the default profile's water polygons, lake
centerlines and public-domain Natural Earth data. Those auxiliary HTTP
objects can change independently. Retain each verified archive with its
manifest for exact restoration. See [deployment](../../docs/operations/deploy.md#west-bank-basemap).
