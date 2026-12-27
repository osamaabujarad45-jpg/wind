// Writes the requests a published app sends, by running that release's own request builders, and its reply reader.
//   git worktree add --detach /tmp/app fc82b183      (1.1.19; a1391f40 is 1.1.20)
//   node tests/fixtures/installed-clients/record.mjs /tmp/app fc82b183
// Every value the server or a person decides at run time is written as "$name"; the test fills it in. Nothing here is real.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [app, commit] = process.argv.slice(2);
if (!app || !/^[0-9a-f]{8}$/.test(commit ?? '')) throw new Error('Usage: node record.mjs <checkout of the release> <its commit, 8 digits>');
const source = name => readFileSync(join(app, 'src', name), 'utf8');
const load = name => import(pathToFileURL(join(app, 'src', name)).href);
const booking = await load('booking.ts'), command = await load('driver-command.ts'), flow = await load('ride-flow.ts');
const checkout = await load('shop-checkout.ts'), terms = await load('shop-order-contract.ts'), cash = await load('admin-cash-command.ts');
const { CLIENT_BUILD } = await load('api-client.ts'), model = await load('model.ts'), rails = await load('payment-rails.ts');

// Numbers and texts that stand for run-time values while the old code runs. Each is unique, so it can be found again.
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stand = { orderId: 910001, captainId: 910002, assignedAt: 910003, version: 910004, epoch: 910005, proofVersion: 910007,
  now: 910008, deadline: 910009, attemptExpiresAt: 910010, price: 910011, cents: 910012, merchantId: 910013, itemId: 910014, unit: 910015, goods: 910016,
  snapshotId: 910017, entryId: 910018, deliveryFee: 910019, serviceFee: 910020,
  requestId: uuid(1), quoteId: uuid(2), offerId: uuid(3), phone: '0599690009', code: '4321' };
const tokens = new Map(Object.entries(stand).map(([name, value]) => [value, `$${name}`]));
const tokenised = value => Array.isArray(value) ? value.map(tokenised) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, tokenised(v)])) : tokens.get(value) ?? value;
// src/api.ts `api`: these paths announce the journey protocol.
const recorded = (method, path, body) => ({ method, path: /^\/(?:orders|jobs|offers|route|price|admin\/orders)(?:[/?]|$)/.test(path) && !/[?&]journeyProtocol=/.test(path)
  ? `${path}${path.includes('?') ? '&' : '?'}journeyProtocol=1` : path, ...(body !== undefined && { body: tokenised(body) }) });
assert.match(source('api.ts'), /\^\\\/\(\?:orders\|jobs\|offers\|route\|price\|admin\\\/orders\)/);

const point = { latitude: 32.31, longitude: 35.03 }, there = { latitude: 32.2211, longitude: 35.2544 };
const pending = payload => ({ requestId: stand.requestId, payload, sentAt: stand.now, attemptedAt: stand.now, commandExpiresAt: stand.deadline });
// src/app/book.tsx `submit`: the payload the booking screen freezes, in its own order.
const form = (service, extra) => ({ service, pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: point, dropoffPoint: there, pickupNote: 'West door', dropoffNote: 'East door',
  contact: stand.phone, detail: service === 'ride' ? '' : 'Small box', option: service === 'ride' ? '1' : 'small', loadingHelp: false, shared: false, quotedPrice: stand.price, ...extra });
const book = (service, extra) => recorded('POST', '/orders', booking.orderRequest(pending(form(service, extra))));
// src/driver-recovery.ts: every captain step is a saved command, and its body comes from driverCommandBody.
const step = (service, status, action, payload) => {
  const order = { id: stand.orderId, service, status, driverId: stand.captainId, assignedAt: stand.assignedAt, proofVersion: stand.proofVersion,
    recovery: { schemaVersion: 1, version: stand.version, assignmentEpoch: stand.epoch } };
  const made = command.newDriverCommand(stand.captainId, order, action, payload, stand.now, stand.attemptExpiresAt - stand.now);
  return recorded('POST', `/orders/$orderId/${action}`, command.driverCommandBody({ ...made, requestId: stand.requestId }));
};
const accept = { position: { latitude: point.latitude, longitude: point.longitude, accuracy: 8, at: stand.now } };
const acceptBody = (service, extra = {}) => recorded('POST', '/jobs/$orderId/accept', { // src/app/driver/index.tsx `accept`
  ...flow.dispatchAcceptance({ dispatch: null }, stand.now), ...flow.capacityCommand({}), position: service === 'parcel' ? accept.position : undefined, ...extra });
const basket = { merchantId: stand.merchantId, lines: [{ itemId: stand.itemId, qtyMilli: 2000, policy: 'remove', unitAgorot: stand.unit, byWeight: false }] };
const shopCommand = { ...checkout.newShopCheckout(basket, 0), requestId: stand.requestId, commandExpiresAt: stand.deadline };

const requests = {
  ride: {
    price: recorded('POST', '/price', { service: 'ride', option: '1', loadingHelp: false, pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: point, dropoffPoint: there }),
    book: book('ride', { pricing: 'smart', quoteId: stand.quoteId }), // a held quote travels by its id alone
    bookSmart: book('ride', { pricing: 'smart' }), // the recommended fare from a server that holds none
    accept: acceptBody('ride'),
    location: recorded('POST', '/location', { ...point, age: 0, accuracy: 8 }), // src/driver-work.tsx
    // src/app/order/[id].tsx `act('arrive')`: 1.1.19 sends an empty body, 1.1.20 names the assignment it saw.
    arrive: recorded('POST', '/orders/$orderId/arrive', /\/arrive`, \{ expectedAssignmentEpoch/.test(source('app/order/[id].tsx')) ? { expectedAssignmentEpoch: stand.epoch } : {}),
    atPickup: step('ride', 'assigned', 'advance', {}),
    pickup: step('ride', 'at_pickup', 'advance', {}), // the boarding PIN exists only on PostgreSQL, which no published app has met
    finish: step('ride', 'in_transit', 'advance', { code: stand.code }),
  },
  parcel: {
    book: book('parcel', { cashPayer: 'recipient', pieceCount: 1, recipientName: 'Synthetic Recipient', recipientPhone: stand.phone }),
    accept: acceptBody('parcel'),
    arrive: step('parcel', 'assigned', 'advance', {}),
    pickup: step('parcel', 'at_pickup', 'advance', { code: stand.code }),
    finish: step('parcel', 'in_transit', 'advance', { code: stand.code, collectedCents: stand.cents }),
  },
  shop: {
    book: recorded('POST', '/orders', checkout.shopCheckoutBody(shopCommand, { requestId: stand.requestId, expectedGoodsAgorot: terms.shopGoodsTerms(stand.goods),
      expectedDeliveryFeeAgorot: stand.deliveryFee, expectedServiceFeeAgorot: stand.serviceFee, agreeLimit: 0.1,
      dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.315, longitude: 35.025 }, dropoffNote: 'East door', contact: stand.phone })),
    accept: acceptBody('shop'),
    arrive: step('shop', 'assigned', 'advance', {}),
    pickup: step('shop', 'at_pickup', 'shop/handover', { code: stand.code, check: { result: 'ok' }, expectedReadySnapshotId: stand.snapshotId }),
    finish: step('shop', 'in_transit', 'advance', { code: stand.code, collectedCents: stand.cents, seals: [{ no: 1, intact: true }] }),
  },
  cancel: recorded('POST', '/orders/$orderId/cancel', { reason: 'plans' }), // CancelOrderCard; a ride, a parcel or a shop basket
  cancelPlain: recorded('POST', '/orders/$orderId/cancel', {}),
  handover: recorded('POST', '/admin/cash/remittance', cash.cashCommandBody(cash.newCashCommand(1, stand.captainId, 'remittance', stand.cents, 'Synthetic handover', stand.requestId))),
  confirm: recorded('POST', '/driver/cash/$entryId/confirm', { decision: 'confirm' }), // src/app/driver/earnings.tsx `decide`
  order: recorded('GET', '/orders/$orderId?recoveryProtocol=1&capacityProtocol=1&journeyProtocol=1'),
  bookingReceipt: recorded('GET', '/orders/commands/$requestId'),
  stepReceipt: recorded('GET', '/orders/$orderId/actions/$requestId'),
  cashReceipt: recorded('GET', '/admin/cash/commands/$requestId'),
  runtime: recorded('GET', '/runtime/configuration'),
  me: recorded('GET', '/me'),
};
const version = JSON.parse(readFileSync(join(app, 'app.json'), 'utf8')).expo.version;
const folder = import.meta.dirname, out = join(folder, `${version}.json`);
writeFileSync(out, JSON.stringify({ version, commit, client: String(CLIENT_BUILD), requests }, null, 1) + '\n');

// The reply reader: src/wire-contracts.ts and src/runtime-config.ts as published, with the few lists they take from other files.
const plain = name => stripTypeScriptTypes(source(name)).replace(/^import .*$/gm, '').split('\n').map(line => line.trimEnd()).filter(Boolean).join('\n');
const lists = { cities: model.cities.map(city => city.id), services: model.services, parcelPriorities: model.parcelPriorities, varianceReasons: model.varianceReasons,
  paymentSettlementStates: model.paymentSettlementStates, pricePartKeys: model.pricePartKeys, paymentRails: rails.paymentRails.map(rail => rail.id) };
const reader = `// Written by record.mjs from the published 1.1.19 and 1.1.20, whose readers are the same. Do not edit.
const { cities, services, parcelPriorities, varianceReasons, paymentSettlementStates, pricePartKeys, paymentRails } = ${JSON.stringify(lists)};
const isCity = id => cities.includes(id), isPaymentRailId = id => paymentRails.includes(id);
const validParcelPriority = ${model.validParcelPriority.toString().replace(/ {2,}/g, ' ')};
${plain('runtime-config.ts').replace(/^export /gm, '').split('\nlet current')[0]}
${plain('wire-contracts.ts')}
`;
const readerPath = join(folder, 'reply-reader.mjs');
if (existsSync(readerPath)) assert.equal(reader, readFileSync(readerPath, 'utf8'), 'This release reads replies differently: give it a reader of its own');
else writeFileSync(readerPath, reader);
console.log(`${version} (${commit}, client ${CLIENT_BUILD}) written`);
