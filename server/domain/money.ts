/** Exact BigInt addition of integer minor-unit (agorot) terms with safe-integer overflow protection. */
export function sumMinor(...parts: number[]): number {
  if (!parts.every(Number.isSafeInteger)) throw new RangeError('Cash aggregate exceeds the API safe-integer range');
  let total = 0n;
  for (const part of parts) total += BigInt(part);
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER))
    throw new RangeError('Cash balance exceeds the API safe-integer range');
  return Number(total);
}

/** Legacy API cash values are integer minor units; never serialize a rounded/overflowed balance. */
export function cashOwed(commission: number, discounts: number, adjustments: number, remitted: number) {
  return sumMinor(commission, -discounts, adjustments, -remitted);
}

/** Door cash covers delivery first, then goods, then the service fee. Any excess belongs to the customer. */
export function shopCollection(collected: number, delivery: number, goodsDue: number, serviceDue: number) {
  const atDoor = Math.max(0, collected - delivery);
  const goods = Math.min(goodsDue, atDoor);
  const service = Math.min(serviceDue, atDoor - goods);
  return { goods, service, over: atDoor - goods - service };
}
