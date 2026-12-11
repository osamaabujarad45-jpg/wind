import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const datasetPath = fileURLToPath(new URL('../tasks/pricing-areas-v2/tulkarm-v2-input.json', import.meta.url));
const dataset = JSON.parse(readFileSync(datasetPath, 'utf8'));

assert.equal(dataset.version, 'v2-tulkarm-proposed');
assert.equal(dataset.status, 'proposed');
assert.match(dataset.generated, /^2026-12-\d{2}$/);
assert.ok(Array.isArray(dataset.sources) && dataset.sources.length >= 3);
for (const source of dataset.sources) {
  assert.ok(source.name && source.url && source.retrievalDate && source.licence);
  assert.match(source.sha256, /^[0-9a-f]{64}$/i, `${source.name} has an invalid SHA-256`);
}

const areaIds = new Set();
const areaById = new Map();
for (const area of dataset.areas) {
  assert.match(area.areaId, /^ps-[a-z0-9]+(?:-[a-z0-9]+)+$/);
  assert.equal(areaIds.has(area.areaId), false, `duplicate areaId ${area.areaId}`);
  areaIds.add(area.areaId);
  areaById.set(area.areaId, area);
  assert.ok(area.nameEn && area.nameAr && ['city', 'camp', 'village', 'municipal_quarter'].includes(area.kind));
  assert.equal(area.governoratePcode, 'PS0110');
  assert.ok(area.pcbsLocalityCode || area.geoNamesId || area.osmId, `${area.areaId} has no authoritative id`);
  assert.equal(typeof area.representativePoint.latitude, 'number');
  assert.equal(typeof area.representativePoint.longitude, 'number');
  assert.equal(area.membership.method, 'locality');
}

const zoneById = new Map();
for (const zone of dataset.zones) {
  assert.equal(zoneById.has(zone.zoneId), false, `duplicate zone ${zone.zoneId}`);
  zoneById.set(zone.zoneId, zone);
  assert.ok(zone.memberAreaIds.length > 0);
  for (const areaId of zone.memberAreaIds) {
    assert.ok(areaById.has(areaId), `unknown zone member ${areaId}`);
    assert.equal(areaById.get(areaId).zoneId, zone.zoneId);
  }
  const expected = zone.zoneId === 'tulkarm' ? [1000, 2000] : [2000, 3000];
  assert.deepEqual([zone.faresMinorUnits.smallMedium, zone.faresMinorUnits.large], expected);
}

const roughBounds = { minLat: 32.20, maxLat: 32.50, minLon: 34.90, maxLon: 35.25 };
for (const area of dataset.areas) {
  const { latitude, longitude } = area.representativePoint;
  assert.ok(latitude >= roughBounds.minLat && latitude <= roughBounds.maxLat, `${area.areaId} latitude outside northern West Bank bounds`);
  assert.ok(longitude >= roughBounds.minLon && longitude <= roughBounds.maxLon, `${area.areaId} longitude outside northern West Bank bounds`);
}

for (const lane of dataset.lanes) {
  assert.ok(zoneById.has(lane.from), `unknown lane endpoint ${lane.from}`);
  assert.ok(zoneById.has(lane.to), `unknown lane endpoint ${lane.to}`);
  assert.equal(lane.directions, 'both');
  assert.equal(lane.status, 'proposed');
  const expected = lane.from === lane.to ? [1000, 2000] : [2000, 3000];
  assert.deepEqual([lane.faresMinorUnits.smallMedium, lane.faresMinorUnits.large], expected);
}

assert.equal(dataset.pinAccuracy.edgeConfirmationDistanceMetres, 100);
assert.equal(dataset.pinAccuracy.maximumAcceptedGpsRadiusMetres, 150);
assert.ok(dataset.openQuestions.some((q) => q.id === 'annexed-localities-membership' && q.required));
assert.ok(dataset.openQuestions.some((q) => q.id === 'first-neighbouring-localities' && q.required));
assert.ok(dataset.openQuestions.some((q) => q.id === 'checkpoint-and-barrier-lanes' && q.required));
console.log(`pricing-areas-v2 input checks passed (${dataset.areas.length} areas, ${dataset.zones.length} zones, ${dataset.lanes.length} lanes)`);
