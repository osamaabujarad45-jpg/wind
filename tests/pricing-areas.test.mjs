// Ticket 09: the pricing-area classifier is a pure refactor of isLocalParcel; v1 must equal the old rule.
import assert from 'node:assert/strict';
import { cities, crowKm, defaultSettings, IN_CITY_DELIVERY_FARE, isLocalParcel, parcelFare, roundHalfUp, servedCity, serviceCities, SERVICE_KM } from '../src/model.ts';
import { classifyParcel, PRICING_AREAS_V1 } from '../src/pricing-areas.ts';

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

// 3. parcelFare keeps its old values on both tiers and every size.
const referenceFare = o => {
  const base = referenceIsLocalParcel(o) ? IN_CITY_DELIVERY_FARE : defaultSettings.parcelPrice;
  const fare = base + (o.option === 'large' ? defaultSettings.parcelLarge : 0);
  return Math.max(1, roundHalfUp(fare * (o.plus ? 1 - defaultSettings.plusDiscount : 1)));
};
for (const [label, stops] of [['same town', { pickupCity: a.id, dropoffCity: a.id, pickupPoint: a, dropoffPoint: a }], ['inter town', cross]]) {
  for (const option of ['small', 'medium', 'large']) {
    for (const plus of [false, true]) {
      const o = { ...stops, option, plus };
      assert.equal(parcelFare(defaultSettings, o), referenceFare(o), `parcelFare ${label} ${option}${plus ? ' plus' : ''}`);
    }
  }
}
assert.equal(parcelFare(defaultSettings, { pickupCity: a.id, dropoffCity: a.id, pickupPoint: a, dropoffPoint: a, option: 'small' }), 10);
assert.equal(parcelFare(defaultSettings, { pickupCity: a.id, dropoffCity: a.id, pickupPoint: a, dropoffPoint: a, option: 'large' }), 20);
assert.equal(parcelFare(defaultSettings, { ...cross, option: 'small' }), 20);
assert.equal(parcelFare(defaultSettings, { ...cross, option: 'large' }), 30);

console.log('pricing areas: ok');
