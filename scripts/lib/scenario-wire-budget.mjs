import assert from 'node:assert/strict';

export const MAP_WIRE_BUDGET_BYTES = 330_000;
export const ROUTE_BUDGET_ETA_LABEL = '\u0667 \u062f\u0642\u0627\u0626\u0642';

/**
 * Returns true when an Arabic route ETA label contains the expected
 * Arabic-Indic glyph probe digit and no mixed ASCII digits.
 */
export function routeBudgetEtaGlyphMatches(label, expectedDigit = '\u0667') {
  return typeof label === 'string' && label.includes(expectedDigit) && !/[0-9]/.test(label);
}

const IDENTITY_ENCODINGS = new Set(['none', 'identity', '']);
const PRECOMPRESSED_BINARY_RE = /\.(?:png|webp|jpg|jpeg|woff2)$/i;
const NO_STORE_RE = /\bno-store\b/i;

function httpStatus(asset) {
  return asset.wireStatus ?? asset.status;
}

function normalizedEncoding(encoding) {
  return encoding == null ? '' : String(encoding).toLowerCase().trim();
}

export function assetPathname(path) {
  return typeof path === 'string' ? path.split(/[?#]/, 1)[0] : '';
}

function hasNoStore(cacheControl) {
  return typeof cacheControl === 'string' && cacheControl.trim().length > 0 && NO_STORE_RE.test(cacheControl);
}

export function isIdentityEncoding(encoding) {
  return IDENTITY_ENCODINGS.has(normalizedEncoding(encoding));
}

export function isPmtilesByteRange(asset) {
  return assetPathname(asset?.path).endsWith('.pmtiles') && httpStatus(asset) === 206;
}

export function isTileManifest(asset) {
  return assetPathname(asset?.path) === '/tiles/manifest.json' && httpStatus(asset) === 200;
}

export function isPrecompressedBinaryAsset(path) {
  return PRECOMPRESSED_BINARY_RE.test(assetPathname(path));
}

function checkPmtilesEncoding(asset, encoding) {
  if (isIdentityEncoding(encoding)) return null;
  return `PMTiles 206 byte range must use identity encoding: ${asset.path} (${encoding})`;
}

function checkManifestEncoding(asset, encoding) {
  if (encoding === 'br') return null;
  if (!isIdentityEncoding(encoding)) return `Unexpected encoding for /tiles/manifest.json: ${encoding}`;
  if (hasNoStore(asset.cacheControl)) return null;
  return `Uncompressed /tiles/manifest.json must be served with Cache-Control: no-store (got ${JSON.stringify(asset.cacheControl)})`;
}

function checkBinaryEncoding(asset, encoding) {
  if (encoding === 'br' || isIdentityEncoding(encoding)) return null;
  return `Unexpected encoding for binary map asset ${asset.path}: ${encoding}`;
}

function checkCompressibleEncoding(asset, encoding) {
  if (encoding === 'br') return null;
  return `Compressible map asset must be Brotli-encoded: ${asset.path} (status=${httpStatus(asset)}, encoding=${encoding || 'none'})`;
}

/**
 * Validates content-encoding rules for a single first-party map transfer.
 * Returns null when valid, or an actionable error message when invalid.
 */
export function checkAssetEncoding(asset) {
  const encoding = normalizedEncoding(asset.encoding);
  if (isPmtilesByteRange(asset)) return checkPmtilesEncoding(asset, encoding);
  if (isTileManifest(asset)) return checkManifestEncoding(asset, encoding);
  if (isPrecompressedBinaryAsset(asset.path)) return checkBinaryEncoding(asset, encoding);
  return checkCompressibleEncoding(asset, encoding);
}

function assertValidAsset(asset) {
  assert.ok(typeof asset?.path === 'string' && asset.path.length > 0, `invalid asset path: ${JSON.stringify(asset)}`);
  assert.ok(Number.isFinite(asset.bytes) && asset.bytes >= 0, `invalid byte count for ${asset.path}: ${asset.bytes}`);
}

/**
 * Sums all first-party map wire bytes, explicitly tracking manifest and 206
 * PMTiles identity range bytes without excluding them from totalBytes.
 */
export function summarizeMapTransfer(assets) {
  assert.ok(Array.isArray(assets), 'assets must be an array');
  let totalBytes = 0;
  let manifestBytes = 0;
  let pmtilesRangeBytes = 0;
  let brotliBytes = 0;
  let binaryBytes = 0;
  for (const asset of assets) {
    assertValidAsset(asset);
    totalBytes += asset.bytes;
    if (isTileManifest(asset)) manifestBytes += asset.bytes;
    else if (isPmtilesByteRange(asset)) pmtilesRangeBytes += asset.bytes;
    else if (isPrecompressedBinaryAsset(asset.path)) binaryBytes += asset.bytes;
    if (normalizedEncoding(asset.encoding) === 'br') brotliBytes += asset.bytes;
  }
  return { totalBytes, manifestBytes, pmtilesRangeBytes, brotliBytes, binaryBytes, count: assets.length };
}

/**
 * Enforces Brotli compression on compressible assets (allowing identity encoding
 * only for 206 PMTiles byte ranges, no-store /tiles/manifest.json, and already
 * compressed PNG/WebP/JPEG/WOFF2 binaries) and checks the total wire ceiling.
 */
export function assertMapWireBudget(assets, { label = 'First-party cold map', budget = MAP_WIRE_BUDGET_BYTES, minBytes = 1 } = {}) {
  const summary = summarizeMapTransfer(assets);
  const violations = assets.map(checkAssetEncoding).filter(Boolean);
  assert.deepEqual(violations, [], `${label} encoding violations: ${violations.join('; ')}`);
  assert.ok(
    summary.totalBytes >= minBytes && summary.totalBytes <= budget,
    `${label} wire weight ${summary.totalBytes} B outside [${minBytes}, ${budget}] B (manifest=${summary.manifestBytes} B, pmtiles206=${summary.pmtilesRangeBytes} B, br=${summary.brotliBytes} B)`,
  );
  return summary;
}
