// Ticket 09: the pricing-area classifier is a pure refactor of isLocalParcel; v1 must equal the old rule.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// pricing-areas.ts is imported first so it can be an entry point on its own; it depends only on service-area.ts.
import { classifyParcel, datasetServedCity, PRICING_AREAS_V1 } from '../src/pricing-areas.ts';
import { cities, crowKm, defaultSettings, IN_CITY_DELIVERY_FARE, isLocalParcel, parcelFare, parcelTierFare, roundHalfUp, servedCity, serviceCities, SERVICE_KM } from '../src/model.ts';

// The pre-classifier isLocalParcel, copied verbatim as the reference.
const referenceIsLocalParcel = ({ pickupCity, dropoffCity, pickupPoint, dropoffPoint }) =>
  pickupPoint != null && dropoffPoint != null && pickupCity !== undefined && pickupCity === dropoffCity
  && servedCity(pickupPoint) === pickupCity && servedCity(dropoffPoint) === dropoffCity;

// A point roughly `km` away along `bearing` (0 = north, PI/2 = east).
const offset = (point, km, bearing) => ({
  latitude: point.latitude + (km * Math.cos(bearing)) / 111.32,
  longitude: point.longitude + (km * Math.sin(bearing)) / (111.32 * Math.cos(point.latitude * Math.PI / 180)),
});

const classify = stops => classifyParcel(PRICING_AREAS_V1, stops);

// 1. Parity over a grid around every served city, including both sides of the SERVICE_KM edge.
const bearings = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
const distances = [0, SERVICE_KM * 0.9, SERVICE_KM - 0.05, SERVICE_KM + 0.05, SERVICE_KM * 1.1];
let sawInside = false;
let sawOutside = false;
for (const town of serviceCities) {
  for (const km of distances) {
    for (const bearing of bearings) {
      const pin = offset(town, km, bearing);
      for (const stops of [
        { pickupCity: town.id, dropoffCity: town.id, pickupPoint: town, dropoffPoint: pin },
        { pickupCity: town.id, dropoffCity: town.id, pickupPoint: pin, dropoffPoint: town },
      ]) {
        const want = referenceIsLocalParcel(stops);
        const got = classify(stops);
        assert.equal(got.category === 'same_town', want, `same_town parity for ${town.id} at ${crowKm(town, pin).toFixed(2)} km`);
        assert.equal(got.datasetVersion, PRICING_AREAS_V1.version);
        assert.equal(isLocalParcel(stops), want, `isLocalParcel parity for ${town.id}`);
        if (want) sawInside = true;
        if (!want && km > SERVICE_KM) sawOutside = true;
      }
    }
  }
}
assert.ok(sawInside && sawOutside, 'grid covers points just inside and just outside SERVICE_KM');

// 2. Missing pins, different cities, unserved city, pin in the wrong town.
const [a, b] = serviceCities;
for (const stops of [
  { pickupCity: a.id, dropoffCity: a.id, pickupPoint: null, dropoffPoint: a },
  { pickupCity: a.id, dropoffCity: a.id, pickupPoint: a, dropoffPoint: null },
  { pickupCity: a.id, dropoffCity: a.id },
]) {
  assert.equal(referenceIsLocalParcel(stops), false);
  assert.equal(classify(stops).category, 'needs_pin', 'a missing pin is needs_pin');
}
const cross = { pickupCity: a.id, dropoffCity: b.id, pickupPoint: a, dropoffPoint: b };
assert.equal(referenceIsLocalParcel(cross), false);
assert.equal(classify(cross).category, 'inter_town', 'two served cities are inter_town');
const wrongTown = { pickupCity: a.id, dropoffCity: a.id, pickupPoint: a, dropoffPoint: b };
assert.equal(referenceIsLocalParcel(wrongTown), false);
assert.equal(classify(wrongTown).category, 'inter_town', 'a pin in another town is inter_town');
const unserved = cities.find(item => !serviceCities.some(served => served.id === item.id));
assert.ok(unserved, 'the catalog has an unserved city');
assert.equal(referenceIsLocalParcel({ pickupCity: unserved.id, dropoffCity: unserved.id, pickupPoint: unserved, dropoffPoint: unserved }), false);
assert.equal(classify({ pickupCity: unserved.id, dropoffCity: unserved.id, pickupPoint: unserved, dropoffPoint: unserved }).category, 'unavailable');

// Declared city ids that are invalid or missing, with real pins.
for (const stops of [
  { pickupCity: 'atlantis', dropoffCity: 'atlantis', pickupPoint: a, dropoffPoint: a },
  { pickupCity: undefined, dropoffCity: undefined, pickupPoint: a, dropoffPoint: a },
  { pickupCity: a.id, dropoffCity: undefined, pickupPoint: a, dropoffPoint: a },
]) {
  assert.equal(referenceIsLocalParcel(stops), false);
  assert.equal(isLocalParcel(stops), false);
  assert.equal(classify(stops).category, 'unavailable', `declared ${String(stops.pickupCity)}/${String(stops.dropoffCity)} is unavailable`);
}

// Evaluation order: like the old rule, a served city is never computed once the pins or declared cities already
// decide the answer, so a malformed pin there cannot throw.
const badPin = { latitude: Symbol('bad'), longitude: 0 };
assert.throws(() => servedCity(badPin), TypeError, 'a Symbol latitude throws inside servedCity');
for (const stops of [
  { pickupCity: undefined, dropoffCity: undefined, pickupPoint: badPin, dropoffPoint: badPin },
  { pickupCity: a.id, dropoffCity: b.id, pickupPoint: badPin, dropoffPoint: badPin },
]) {
  assert.equal(referenceIsLocalParcel(stops), false);
  assert.equal(isLocalParcel(stops), false, 'isLocalParcel short-circuits before servedCity');
}
// classifyParcel never throws: a pin whose served city cannot be computed is unavailable, whatever the declared cities.
for (const stops of [
  { pickupCity: undefined, dropoffCity: undefined, pickupPoint: badPin, dropoffPoint: badPin },
  { pickupCity: a.id, dropoffCity: b.id, pickupPoint: badPin, dropoffPoint: b },
  { pickupCity: a.id, dropoffCity: b.id, pickupPoint: a, dropoffPoint: badPin },
  { pickupCity: a.id, dropoffCity: a.id, pickupPoint: badPin, dropoffPoint: a },
]) assert.equal(classify(stops).category, 'unavailable', 'a malformed pin is unavailable, not a throw');
// Where the old rule threw (same declared city, malformed pin), isLocalParcel still throws exactly like it.
const sameCityBad = { pickupCity: a.id, dropoffCity: a.id, pickupPoint: badPin, dropoffPoint: a };
assert.throws(() => referenceIsLocalParcel(sameCityBad), TypeError);
assert.throws(() => isLocalParcel(sameCityBad), TypeError);

// 3. The dataset's servedCity equals model.ts's servedCity over the whole service region, border pockets included.
let pocketPin = null;
for (let lat = 31.2; lat <= 32.65; lat += 0.01) {
  for (let lng = 34.85; lng <= 35.6; lng += 0.01) {
    const pin = { latitude: lat, longitude: lng };
    const want = servedCity(pin);
    assert.equal(datasetServedCity(PRICING_AREAS_V1, pin), want, `servedCity parity at ${lat.toFixed(2)},${lng.toFixed(2)}`);
    if (want && !pocketPin && crowKm(cities.find(item => item.id === want), pin) > SERVICE_KM + 1) pocketPin = { city: want, pin };
  }
}
assert.ok(pocketPin, 'the region grid reaches a border-pocket pin beyond SERVICE_KM');
const town = cities.find(item => item.id === pocketPin.city);
const pocketParcel = { pickupCity: town.id, dropoffCity: town.id, pickupPoint: town, dropoffPoint: pocketPin.pin };
assert.equal(referenceIsLocalParcel(pocketParcel), true, 'a border-pocket pin is in its town today');
assert.equal(classify(pocketParcel).category, 'same_town', 'and stays same_town in v1');

// 4. The classifier reads its dataset, not model.ts's constants.
const nearA = offset(a, 1, 0);
const local = { pickupCity: a.id, dropoffCity: a.id, pickupPoint: a, dropoffPoint: nearA };
assert.equal(classify(local).category, 'same_town');
const tight = { ...PRICING_AREAS_V1, version: 'test-tight', cities: PRICING_AREAS_V1.cities, servedCityIds: PRICING_AREAS_V1.servedCityIds, serviceKm: 0.5, borderPockets: [], pocketMaxKm: 0 };
assert.deepEqual(classifyParcel(tight, local), { category: 'unavailable', datasetVersion: 'test-tight' }, 'serviceKm comes from the dataset');
const withoutA = { ...tight, version: 'test-without-a', serviceKm: SERVICE_KM, servedCityIds: PRICING_AREAS_V1.servedCityIds.filter(id => id !== a.id) };
assert.equal(classifyParcel(withoutA, local).category, 'unavailable', 'served cities come from the dataset');
const pocketless = { ...PRICING_AREAS_V1, version: 'test-pocketless', cities: PRICING_AREAS_V1.cities, servedCityIds: PRICING_AREAS_V1.servedCityIds, serviceKm: SERVICE_KM, borderPockets: [], pocketMaxKm: 0 };
assert.equal(classifyParcel(pocketless, pocketParcel).category, 'unavailable', 'border pockets come from the dataset');

// 5. parcelFare keeps its old values on both tiers and every size.
for (const [local, small, large] of [[true, 9, 17], [false, 17, 26]]) {
  assert.equal(parcelTierFare(defaultSettings, local, 'small', true), small);
  assert.equal(parcelTierFare(defaultSettings, local, 'large', true), large);
}
const referenceFare = o => {
  const base = referenceIsLocalParcel(o) ? IN_CITY_DELIVERY_FARE : defaultSettings.parcelPrice;
  const fare = base + (o.option === 'large' ? defaultSettings.parcelLarge : 0);
  return Math.max(1, roundHalfUp(fare * (o.plus ? 1 - defaultSettings.plusDiscount : 1)));
};
for (const [label, stops] of [['same town', { pickupCity: a.id, dropoffCity: a.id, pickupPoint: a, dropoffPoint: a }], ['inter town', cross]]) {
  for (const option of ['small', 'medium', 'large']) {
    for (const plus of [false, true]) {
      const o = { ...stops, option, plus };
      assert.equal(parcelTierFare(defaultSettings, label === 'same town', option, plus), referenceFare(o),
        'the area comparison must use the quoted size and plan');
      assert.equal(parcelFare(defaultSettings, o), referenceFare(o), `parcelFare ${label} ${option}${plus ? ' plus' : ''}`);
    }
  }
}
assert.equal(parcelFare(defaultSettings, { pickupCity: a.id, dropoffCity: a.id, pickupPoint: a, dropoffPoint: a, option: 'small' }), 10);
assert.equal(parcelFare(defaultSettings, { pickupCity: a.id, dropoffCity: a.id, pickupPoint: a, dropoffPoint: a, option: 'large' }), 20);
assert.equal(parcelFare(defaultSettings, { ...cross, option: 'small' }), 20);
assert.equal(parcelFare(defaultSettings, { ...cross, option: 'large' }), 30);

// 6. Ticket 10 corpus: every case in tasks/parcel-pricing-corpus.json against today's v1 rule.
const corpusKinds = ['same_town_two_pins', 'nearby_villages', 'inter_town', 'west_side_route', 'boundary_edge', 'uncertain_membership', 'unsupported_endpoint', 'closed_checkpoint', 'exits_and_reenters'];
const corpus = JSON.parse(readFileSync(new URL('../tasks/parcel-pricing-corpus.json', import.meta.url), 'utf8'));
const v2Lanes = new Set(JSON.parse(readFileSync(new URL('../tasks/pricing-areas-v2/tulkarm-v2-input.json', import.meta.url), 'utf8')).lanes.map(lane => lane.laneId));
const catalogueCities = new Set(cities.map(city => city.id));
const coveredLanes = new Set();
assert.ok(Array.isArray(corpus.cases), 'corpus has a cases array');
assert.ok(corpus.cases.length >= 20, 'corpus lists at least 20 cases');
const seenIds = new Set();
const kindCounts = new Map();
for (const c of corpus.cases) {
  assert.ok(c.id && !seenIds.has(c.id), `unique case id (${c.id})`);
  seenIds.add(c.id);
  kindCounts.set(c.kind, (kindCounts.get(c.kind) ?? 0) + 1);
  assert.ok(corpusKinds.includes(c.kind), `${c.id}: known kind ${c.kind}`);
  for (const end of [c.pickup, c.dropoff]) {
    assert.ok(typeof end.nameAr === 'string' && end.nameAr.length > 0, `${c.id}: Arabic name present`);
    assert.ok(typeof end.nameEn === 'string' && end.nameEn.length > 0, `${c.id}: English name present`);
    assert.ok(end.city === null || catalogueCities.has(end.city), `${c.id}: catalogue city id or null (${end.city})`);
    // Palestine, Israel and Gaza only: a typo in a coordinate cannot slip in.
    assert.ok(end.point === null || (Number.isFinite(end.point.latitude) && Number.isFinite(end.point.longitude) &&
      end.point.latitude >= 29.4 && end.point.latitude <= 33.4 && end.point.longitude >= 34.2 && end.point.longitude <= 35.9), `${c.id}: point coordinates in the region`);
  }
  assert.ok(typeof c.source === 'string' && c.source.length > 0, `${c.id}: a source`);
  assert.ok(c.option === 'standard' || c.option === 'large', `${c.id}: standard or large`);
  assert.ok(c.expected && typeof c.expected.category === 'string', `${c.id}: expected category`);
  const stops = {
    pickupCity: c.pickup.city ?? undefined,
    dropoffCity: c.dropoff.city ?? undefined,
    pickupPoint: c.pickup.point,
    dropoffPoint: c.dropoff.point,
  };
  const got = classify(stops);
  assert.equal(got.category, c.expected.category, `${c.id}: v1 category`);
  assert.equal(c.expected.datasetVersion, PRICING_AREAS_V1.version, `${c.id}: expected value recorded for the v1 dataset`);
  assert.equal(got.datasetVersion, c.expected.datasetVersion, `${c.id}: dataset version`);
  // parcelFare prices through isLocalParcel; it must agree with the classifier's category.
  assert.equal(isLocalParcel(stops), got.category === 'same_town', `${c.id}: isLocalParcel agrees with the classifier`);
  assert.ok(c.pendingLane === undefined || c.pendingLane === true, `${c.id}: pendingLane is true or absent`);
  assert.equal(c.pendingLane === true, typeof c.pendingLaneId === 'string', `${c.id}: pendingLane and pendingLaneId go together`);
  if (c.pendingLaneId !== undefined) {
    assert.ok(v2Lanes.has(c.pendingLaneId), `${c.id}: ${c.pendingLaneId} is a lane in the v2 input`);
    coveredLanes.add(c.pendingLaneId);
  }
  if (c.expected.category === 'same_town' || c.expected.category === 'inter_town') {
    assert.equal(typeof c.expected.fareIls, 'number', `${c.id}: a fare for a priced category`);
    assert.equal(parcelFare(defaultSettings, { ...stops, option: c.option }), c.expected.fareIls, `${c.id}: v1 fare`);
  } else {
    assert.equal(c.expected.fareIls, null, `${c.id}: no fare when ${c.expected.category}`);
  }
}
for (const kind of corpusKinds) assert.ok((kindCounts.get(kind) ?? 0) >= 1, `corpus covers kind ${kind}`);
for (const lane of v2Lanes) assert.ok(coveredLanes.has(lane), `corpus covers proposed lane ${lane}`);

console.log('pricing areas: ok');
