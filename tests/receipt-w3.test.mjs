// Phase 10 receipt truth: completedAt stays stable and the receipt prints the declared parcel pieces.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const receiptSrc = readFileSync(new URL('../src/app/receipt/[id].tsx', import.meta.url), 'utf8');
assert.match(receiptSrc, /time\(order\.completedAt \?\? order\.updatedAt\)/, 'receipt prints completedAt when present');
assert.match(receiptSrc, /parcelPieceCountText\(c\.parcelPiecesValue, order\.pieceCount\)/, 'receipt includes declared parcel piece count');
const orderSrc = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
assert.match(orderSrc, /order\.status === 'completed' \? \(order\.completedAt \?\? order\.updatedAt\) : order\.updatedAt/, 'order screen preserves completedAt on completed orders');

console.log('receipt-w3: ok');
