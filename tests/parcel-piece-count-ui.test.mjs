import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { orderRequest } from '../src/booking.ts';
import { copy } from '../src/copy.ts';
import { clampParcelPieceCount, parcelPieceCountText } from '../src/model.ts';

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const command = (service, pieceCount) => ({
  requestId: '00000000-0000-4000-8000-000000000001',
  payload: {
    service, pieceCount, pickupCity: 'ramallah', dropoffCity: 'nablus', pickupPoint: null,
    pickupNote: 'door', dropoffNote: 'door', contact: '', detail: 'box', option: service === 'ride' ? '1' : 'small',
    loadingHelp: false, shared: false, quotedPrice: 20,
  },
});

assert.equal(clampParcelPieceCount(0), 1, 'piece count clamps at one');
assert.equal(clampParcelPieceCount(4.9), 4, 'piece count uses whole steps');
assert.equal(clampParcelPieceCount(12), 9, 'piece count clamps at nine');
assert.equal(parcelPieceCountText(copy.en.parcelPiecesValue, undefined), null, 'missing piece count stays hidden');
assert.equal(parcelPieceCountText(copy.en.parcelPiecesValue, 1), null, 'one piece stays hidden');
assert.equal(parcelPieceCountText(copy.en.parcelPiecesValue, 3), '⁦3⁩ pieces', 'multiple pieces use the compact value');
assert.equal(parcelPieceCountText(copy.ar.parcelPiecesValue, 3), 'قطع: ⁦3⁩', 'Arabic uses the matching compact value');

const parcelBody = orderRequest(command('parcel', 4));
assert.equal(parcelBody.pieceCount, 4, 'parcel bookings carry the selected piece count');
assert.equal(parcelBody.quotedPrice, 20, 'piece count does not alter the booking fare');
const rideBody = orderRequest(command('ride', 4));
assert.equal('pieceCount' in rideBody, false, 'rides never carry parcel piece count');

const book = source('../src/app/book.tsx');
assert.doesNotMatch(book.slice(book.indexOf('const priceKey'), book.indexOf('const priceKey') + 500), /pieceCount/, 'piece count is outside quote inputs');
// tests/booking-submit.test.mjs checks that only a parcel command carries the count.
assert.match(book, /buildBookingCommand\(\{[^}]*\bpieceCount\b[^}]*\}\)/, 'the booking command is built from the selected piece count');
const driver = source('../src/app/driver/index.tsx');
assert.match(driver, /parcelPieceCountText\(c\.parcelPiecesValue, selected\.pieceCount\)/, 'captain card uses the visibility helper');
const order = source('../src/app/order/[id].tsx');
assert.match(order, /parcelPieceCountText\(c\.parcelPiecesValue, order\.pieceCount\)/, 'order details use the visibility helper');

assert.ok(copy.ar.parcelPieces && copy.en.parcelPieces, 'Arabic and English stepper labels exist');
assert.ok(copy.ar.parcelPiecesValue.includes('{n}') && copy.en.parcelPiecesValue.includes('{n}'), 'Arabic and English count formats are symmetrical');
console.log('Parcel piece-count UI contract passed');
