import { callReviewedMerchant } from './admin-merchants.mjs';
// Shared Ticket #47 (CON-08, TRK-06, DLV-17) verification across SQLite and PostgreSQL:
// per-service rating isolation (ride/parcel/shop), separate shop + captain rating, cross-target/actor rejection,
// idempotent lost-reply replay, shopper rating privacy, expected counts/denominator, and zero implicit penalties.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const parcelTrip = {
  service: 'parcel',
  pickupCity: 'ramallah',
  dropoffCity: 'nablus',
  option: 'small',
  pickupPoint: { latitude: 31.9022, longitude: 35.2063 },
  dropoffPoint: { latitude: 32.2211, longitude: 35.2544 },
};
const rideTrip = {
  service: 'ride',
  pickupCity: 'ramallah',
  dropoffCity: 'nablus',
  option: '1',
  pickupPoint: { latitude: 31.9022, longitude: 35.2063 },
  dropoffPoint: { latitude: 32.2211, longitude: 35.2544 },
};
const shopPoint = { latitude: 32.3120, longitude: 35.0290 };
const homePoint = { latitude: 32.3150, longitude: 35.0250 };

async function bookSmart(call, customer, trip) {
  const { price } = await call('/price', { token: customer.token, body: trip });
  return call('/orders', {
    token: customer.token,
    body: {
      ...trip,
      shared: false,
      pickupNote: 'Manara',
      dropoffNote: 'Hospital',
      contact: customer.user.phone,
      detail: 'Box',
      pricing: 'smart',
      quotedPrice: price,
      requestId: randomUUID(),
    },
  });
}

async function finishParcel({ call, advance, customer, driver, order }) {
  let current = await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  current = await advance(driver.token, current);
  const senderView = await call(`/orders/${current.id}`, { token: customer.token });
  current = await advance(driver.token, current, senderView.pickupCode ? { code: senderView.pickupCode } : {});
  const code = (await call(`/orders/${current.id}`, { token: customer.token })).handoverCode;
  current = await advance(driver.token, current, { code });
  assert.equal(current.status, 'completed');
  return current;
}

async function setupShop(call, admin, owner) {
  const applied = await call('/merchant/apply', {
    token: owner.token,
    body: {
      name: 'Fresh Bakery',
      category: 'bakery',
      city: 'tulkarm',
      point: shopPoint,
      phone: owner.user.phone,
      licenceNo: 'TL-47',
      payoutChannel: 'office_cash', payoutFrequency: 'weekly', payoutMinAgorot: 100, licenceExpiresAt: Date.now() + 365 * 86_400_000,
    },
  });
  const merchantId = applied.merchant.id;
  await callReviewedMerchant(call, `/admin/merchants/${merchantId}`, {
    token: admin.token,
    body: { status: 'active', minOrderAgorot: 500, deliveryFeeAgorot: 1000, serviceFeeAgorot: 0, commissionBps: 1000 },
  });
  const bread = await call('/merchant/items', {
    token: owner.token,
    body: { section: 'Bread', nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 500 },
  });
  return { merchantId, bread };
}

async function placeReadyShopOrder({ call, customer, owner, merchantId, bread }) {
  const placed = await call('/orders', {
    token: customer.token,
    body: {
      service: 'shop',
      merchantId,
      lines: [{ itemId: bread.id, qtyMilli: 1000, policy: 'remove' }],
      dropoffCity: 'tulkarm',
      dropoffPoint: homePoint,
      dropoffNote: 'Second floor',
      contact: customer.user.phone,
      expectedGoodsAgorot: 500,
      expectedDeliveryFeeAgorot: 1000,
      expectedServiceFeeAgorot: 0,
      requestId: randomUUID(),
      commandExpiresAt: Date.now() + 60_000,
    },
  });
  await call(`/merchant/orders/${placed.id}/accept`, { token: owner.token, body: { prepMinutes: 15 } });
  await call(`/merchant/orders/${placed.id}/preparing`, { token: owner.token, body: {} });
  return call(`/merchant/orders/${placed.id}/ready`, { token: owner.token, body: { packages: [{ sealed: true }] } });
}

async function finishShopOrder({ call, advance, customer, owner, driver, readyOrder }) {
  let current = await call(`/jobs/${readyOrder.id}/accept`, { token: driver.token, body: {} });
  current = await advance(driver.token, current);
  const pickupCode = (await call(`/orders/${current.id}`, { token: owner.token })).shop.pickupCode;
  current = await call(`/orders/${current.id}/shop/handover`, {
    token: driver.token,
    body: { expectedStatus: 'at_pickup', requestId: randomUUID(), code: pickupCode, check: { result: 'ok' } },
  });
  const customerView = await call(`/orders/${current.id}`, { token: customer.token });
  current = await advance(driver.token, current, {
    code: customerView.handoverCode,
    seals: [{ no: 1, intact: true }],
    collectedCents: customerView.shop.cashAgorot,
  });
  assert.equal(current.status, 'completed');
  return current;
}

async function verifyCrossTargetAndPrivacy(call, { admin, customer, owner, sami, rami, rideId, parcelId, shopId }) {
  // An invalid mixed-target request cannot claim the still-unrated destination.
  for (const body of [{ rating: 5, merchantRating: 2 }, { rating: [5] }, { rating: { value: 5 } }]) {
    await call(`/orders/${shopId}/rate`, { token: customer.token, body, expect: 409 });
  }
  for (const body of [{ rating: 3, customerRating: 1 }, { rating: 3, priceRating: 1 }, { rating: [3] }]) {
    await call(`/orders/${shopId}/shop/rate`, { token: customer.token, body, expect: 400 });
  }

  // Separate captain and shop ratings on the same shop order (TRK-06, DLV-17).
  const captainRated = await call(`/orders/${shopId}/rate`, { token: customer.token, body: { rating: 5 } });
  assert.equal(captainRated.rating, 5);
  assert.equal(captainRated.shop.merchantRating, null);
  const shopRated = await call(`/orders/${shopId}/shop/rate`, { token: customer.token, body: { rating: 3 } });
  assert.equal(shopRated.rating, 5);
  assert.equal(shopRated.shop.merchantRating, 3);
  await call(`/orders/${shopId}/rate`, { token: sami.token, body: { customerRating: 5 } });
  await call(`/orders/${shopId}/shop/rate`, { token: owner.token, body: { rating: 4 } });

  // Cross actor and target rejections (CON-08).
  for (const body of [{ rating: 1 }, { priceRating: 2 }, { customerRating: 5, rating: 1 }]) {
    await call(`/orders/${shopId}/rate`, { token: sami.token, body, expect: 409 });
  }
  for (const body of [{ customerRating: 1 }, { rating: 5, customerRating: 1 }]) {
    await call(`/orders/${shopId}/rate`, { token: customer.token, body, expect: 409 });
  }
  for (const body of [{ rating: 5 }, { customerRating: 5 }]) {
    await call(`/orders/${shopId}/rate`, { token: owner.token, body, expect: 409 });
  }
  await call(`/orders/${shopId}/rate`, { token: admin.token, body: { rating: 5 }, expect: 409 });
  await call(`/orders/${shopId}/rate`, { token: rami.token, body: { customerRating: 5 }, expect: 404 });
  await call(`/orders/${shopId}/shop/rate`, { token: sami.token, body: { rating: 5 }, expect: 404 });
  await call(`/orders/${shopId}/shop/rate`, { token: admin.token, body: {}, expect: 404 });
  await call(`/orders/${rideId}/shop/rate`, { token: customer.token, body: { rating: 5 }, expect: 404 });
  await call(`/orders/${parcelId}/shop/rate`, { token: customer.token, body: { rating: 5 }, expect: 404 });

  // Idempotent lost-reply replay cannot change a saved rating or expose private fields.
  assert.equal((await call(`/orders/${shopId}/rate`, { token: customer.token, body: { rating: 5 } })).rating, 5);
  await call(`/orders/${shopId}/rate`, { token: customer.token, body: { rating: 1 }, expect: 409 });
  assert.equal((await call(`/orders/${shopId}/shop/rate`, { token: customer.token, body: { rating: 3 } })).shop.merchantRating, 3);
  await call(`/orders/${shopId}/shop/rate`, { token: customer.token, body: { rating: 1 }, expect: 409 });
  const driverReplay = await call(`/orders/${shopId}/rate`, { token: sami.token, body: { customerRating: 5 } });
  const merchantReplay = await call(`/orders/${shopId}/shop/rate`, { token: owner.token, body: { rating: 4 } });
  await call(`/orders/${shopId}/shop/rate`, { token: owner.token, body: { rating: 1 }, expect: 409 });
  const { orders: merchantOrders } = await call('/merchant/orders', { token: owner.token });

  // Privacy: shopper ratings stay hidden from captain and merchant; counterparty ratings stay hidden from shopper.
  for (const driverView of [driverReplay, await call(`/orders/${shopId}`, { token: sami.token })]) {
    assert.equal(driverView.rating, null, 'captain never sees shopper captain rating');
    assert.equal(driverView.priceRating, null, 'captain never sees shopper price rating');
    assert.equal(driverView.shop.merchantRating, null, 'captain never sees shopper merchant rating');
    assert.equal(driverView.shop.customerRatingByMerchant, null, 'captain never sees merchant customer rating');
    assert.equal(driverView.customerRating, 5);
  }
  for (const merchantView of [merchantReplay, merchantOrders.find(o => o.id === shopId), await call(`/orders/${shopId}`, { token: owner.token })]) {
    assert.equal(merchantView.rating, null, 'merchant never sees shopper captain rating');
    assert.equal(merchantView.priceRating, null, 'merchant never sees shopper price rating');
    assert.equal(merchantView.customerRating, null, 'merchant never sees captain customer rating');
    assert.equal(merchantView.shop.merchantRating, null, 'merchant never sees per-order shopper rating');
    assert.equal(merchantView.shop.customerRatingByMerchant, 4);
    assert.equal(merchantView.driverRating, undefined);
  }
  const shopperView = await call(`/orders/${shopId}`, { token: customer.token });
  assert.equal(shopperView.rating, 5);
  assert.equal(shopperView.shop.merchantRating, 3);
  assert.equal(shopperView.customerRating, null);
  assert.equal(shopperView.customerStats, undefined);
  assert.equal(shopperView.shop.customerRatingByMerchant, null);

  const adminView = await call(`/orders/${shopId}`, { token: admin.token });
  assert.deepEqual(
    [adminView.rating, adminView.customerRating, adminView.shop.merchantRating, adminView.shop.customerRatingByMerchant],
    [5, 5, 3, 4],
  );
  const driverParcelView = await call(`/orders/${parcelId}`, { token: sami.token });
  assert.equal(driverParcelView.rating, null);
  assert.equal(driverParcelView.priceRating, null);
  assert.equal(driverParcelView.driverRating, undefined, 'captain order detail masks per-service driverRating so single shopper ratings cannot be inferred');
  const driverShopView = await call(`/orders/${shopId}`, { token: sami.token });
  assert.equal(driverShopView.rating, null);
  assert.equal(driverShopView.driverRating, undefined, 'captain shop order detail never exposes driverRating');
  const driverJourney = await call('/orders?journeyProtocol=1', { token: sami.token });
  assert.ok(Array.isArray(driverJourney) && driverJourney.length > 0, 'captain journey list is non-empty so driverRating masking is not vacuous');
  assert.ok(driverJourney.every(o => o.driverRating === undefined), 'captain journey list omits driverRating');
}

export async function verifyPerServiceRatings({ call, advance, admin, customer, sami, rami, rideId, expectedRideTrips }) {
  const jobStats = async id => (await call('/jobs', { token: rami.token })).find(j => j.id === id).customerStats;

  // Parcel starts isolated from the customer's and captain's completed ride history.
  const firstParcel = await bookSmart(call, customer, parcelTrip);
  assert.deepEqual(await jobStats(firstParcel.id), { rating: null, trips: 0 }, 'parcel job card does not pool ride customer stats');
  await call(`/jobs/${firstParcel.id}/offer`, { token: sami.token, body: { price: firstParcel.price } });
  const firstParcelOffers = (await call(`/orders/${firstParcel.id}`, { token: customer.token })).offers;
  assert.deepEqual(
    [firstParcelOffers[0].rating, firstParcelOffers[0].priceRating, firstParcelOffers[0].trips],
    [null, null, 0],
    'parcel offer does not pool ride captain ratings',
  );

  // Cancel a second parcel to confirm cancelled orders apply zero implicit penalty or trip count.
  const cancelledParcel = await bookSmart(call, customer, parcelTrip);
  await call(`/orders/${cancelledParcel.id}/cancel`, { token: customer.token, body: {} });

  const completedParcel = await finishParcel({ call, advance, customer, driver: sami, order: firstParcel });
  await call(`/orders/${completedParcel.id}/rate`, { token: customer.token, body: { rating: 2, priceRating: 5 } });
  await call(`/orders/${completedParcel.id}/rate`, { token: sami.token, body: { customerRating: 3 } });

  // Order details, offers, and job cards stay strictly scoped to ride vs parcel.
  assert.equal((await call(`/orders/${completedParcel.id}`, { token: customer.token })).driverRating, 2);
  assert.equal((await call(`/orders/${rideId}`, { token: customer.token })).driverRating, 4, 'parcel rating does not alter ride driverRating');
  const nextParcel = await bookSmart(call, customer, parcelTrip);
  const nextRide = await bookSmart(call, customer, rideTrip);
  await call(`/jobs/${nextParcel.id}/offer`, { token: sami.token, body: { price: nextParcel.price } });
  await call(`/jobs/${nextRide.id}/offer`, { token: sami.token, body: { price: nextRide.price } });
  const parcelOffer = (await call(`/orders/${nextParcel.id}`, { token: customer.token })).offers[0];
  const rideOffer = (await call(`/orders/${nextRide.id}`, { token: customer.token })).offers[0];
  assert.deepEqual([parcelOffer.rating, parcelOffer.priceRating, parcelOffer.trips], [2, 5, 1]);
  assert.deepEqual([rideOffer.rating, rideOffer.priceRating, rideOffer.trips], [4, 3, expectedRideTrips]);
  assert.deepEqual(await jobStats(nextParcel.id), { rating: null, trips: 1 });
  assert.equal((await jobStats(nextRide.id)).trips, expectedRideTrips);
  await call(`/orders/${nextParcel.id}/cancel`, { token: customer.token, body: {} });
  await call(`/orders/${nextRide.id}/cancel`, { token: customer.token, body: {} });

  // Shop orders stay isolated from both ride and parcel, and rate shop vs captain separately.
  const owner = await call('/auth/register', { body: { phone: '0599500009', name: 'Baker', password: 'secret1' } });
  const { merchantId, bread } = await setupShop(call, admin, owner);
  const shopCtx = { call, advance, customer, owner, driver: sami, merchantId, bread };
  const readyOne = await placeReadyShopOrder(shopCtx);
  assert.deepEqual(await jobStats(readyOne.id), { rating: null, trips: 0 }, 'shop job card does not pool ride/parcel stats');
  await call(`/orders/${readyOne.id}/rate`, { token: customer.token, body: { rating: 5 }, expect: 409 });
  await call(`/orders/${readyOne.id}/shop/rate`, { token: customer.token, body: { rating: 3 }, expect: 409 });
  const shopOne = await finishShopOrder({ ...shopCtx, readyOrder: readyOne });
  assert.equal((await call(`/orders/${shopOne.id}`, { token: customer.token })).driverRating, null, 'unrated shop order does not inherit ride/parcel driverRating');

  await verifyCrossTargetAndPrivacy(call, {
    admin, customer, owner, sami, rami, rideId, parcelId: completedParcel.id, shopId: shopOne.id,
  });
  const ownProfile = (await call('/me', { token: sami.token })).user;
  assert.deepEqual([ownProfile.rating, ownProfile.priceRating, ownProfile.trips],
    [null, null, expectedRideTrips + 2], 'the legacy profile has no pooled score and keeps its finished trip count');

  const hiddenShop = (await call(`/shop/merchants/${merchantId}`, { token: customer.token })).merchant;
  assert.deepEqual([hiddenShop.rating, hiddenShop.ratingCount], [null, null], 'one private rating stays below the publication threshold');

  // Two more rated shop orders + one completely unrated completed shop order: check denominator and zero implicit penalty.
  const shopTwo = await finishShopOrder({ ...shopCtx, readyOrder: await placeReadyShopOrder(shopCtx) });
  const race = await Promise.all([4, 5].map(rating => call(`/orders/${shopTwo.id}/shop/rate`, {
    token: customer.token, body: { rating },
  }).then(order => order.shop.merchantRating, error => {
    assert.match(error.message, /cannot_rate/);
    return null;
  })));
  const winners = race.filter(rating => rating !== null);
  assert.equal(winners.length, 1);
  assert.equal((await call(`/orders/${shopTwo.id}/shop/rate`, { token: customer.token, body: { rating: winners[0] } })).shop.merchantRating, winners[0]);

  const shopThree = await finishShopOrder({ ...shopCtx, readyOrder: await placeReadyShopOrder(shopCtx) });
  await call(`/orders/${shopThree.id}/shop/rate`, { token: customer.token, body: { rating: 9 - winners[0] } });
  await finishShopOrder({ ...shopCtx, readyOrder: await placeReadyShopOrder(shopCtx) });
  // Replaying an earlier merchant rating must not inflate ratingCount past 3.
  await call(`/orders/${shopOne.id}/shop/rate`, { token: customer.token, body: { rating: 3 } });

  const store = (await call(`/shop/merchants/${merchantId}`, { token: customer.token })).merchant;
  assert.equal(store.rating, 4, 'merchant average uses only the 3 rated shop orders (3,4,5)');
  assert.equal(store.ratingCount, 3, 'unrated shop order and lost-reply replay do not inflate ratingCount');

  // Captain's shop rating stays 5 (1 rated out of 4 completed shop orders: zero implicit penalty).
  assert.equal((await call(`/orders/${shopOne.id}`, { token: customer.token })).driverRating, 5);
  assert.equal((await call(`/orders/${completedParcel.id}`, { token: customer.token })).driverRating, 2);
  assert.equal((await call(`/orders/${rideId}`, { token: customer.token })).driverRating, 4);

  // Journey list endpoint also resolves per-service driverRating per order.
  const journey = await call('/orders?journeyProtocol=1', { token: customer.token });
  assert.ok(Array.isArray(journey), 'customer journey list returns an order array');
  const byId = new Map(journey.map(order => [order.id, order]));
  assert.equal(byId.get(rideId).driverRating, 4);
  assert.equal(byId.get(completedParcel.id).driverRating, 2);
  assert.equal(byId.get(shopOne.id).driverRating, 5);
}
