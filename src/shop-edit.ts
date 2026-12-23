// Editing a placed shop order (DLV-11, §4.3a): the drop-off note until the captain collects, the basket until the shop accepts.
// The server decides; these helpers build the body and keep the form from asking for what it will refuse.
import type { Order, ShopPolicy } from './model.ts';

export type ShopEditDraft = { note: string; qty: Record<number, number> };
export type ShopEditBody = { dropoffNote?: string; lines?: { lineId: number; nameAr: string; expectedUnitAgorot: number; expectedByWeight: boolean; itemId: number; qtyMilli: number; policy: ShopPolicy }[] };

const noteOpen = ['requested', 'searching', 'assigned', 'at_pickup'];
/** The customer may still change the note: before the shop hands the goods over. */
export const canEditShopNote = (order: Pick<Order, 'service' | 'status' | 'shop'>) =>
  order.service === 'shop' && order.shop?.role === 'customer' && noteOpen.includes(order.status) && order.shop.state !== 'handed_over';
/** The customer may still change the basket: the server says so until the shop accepts. */
export const canEditShopLines = (order: Pick<Order, 'service' | 'status' | 'shop'>) =>
  order.service === 'shop' && order.shop?.role === 'customer' && order.shop.canEditLines === true && order.status === 'requested';

/** The quantity now in the form for a line (the saved one until it is changed). */
export const draftQty = (order: Pick<Order, 'shop'>, draft: ShopEditDraft, lineId: number) =>
  draft.qty[lineId] ?? order.shop?.lines.find(line => line.id === lineId)?.qtyMilli ?? 0;

/** A quantity of 0 takes the line off, but a basket keeps at least one line. */
export function setDraftQty(order: Pick<Order, 'shop'>, draft: ShopEditDraft, lineId: number, qtyMilli: number): ShopEditDraft {
  if (qtyMilli > 0) return { ...draft, qty: { ...draft.qty, [lineId]: qtyMilli } };
  const others = (order.shop?.lines ?? []).filter(line => !line.removed && line.id !== lineId && draftQty(order, draft, line.id) > 0);
  return others.length ? { ...draft, qty: { ...draft.qty, [lineId]: 0 } } : draft;
}

/** What to send, or null when nothing changed or the form would be refused (a short note, an empty basket). */
export function shopEditBody(order: Pick<Order, 'dropoffNote' | 'shop'>, draft: ShopEditDraft): ShopEditBody | null {
  const body: ShopEditBody = {};
  const note = draft.note.trim();
  if (note !== (order.dropoffNote ?? '').trim()) {
    if (note.length < 3) return null; // the same landmark rule as checkout
    body.dropoffNote = note.slice(0, 200);
  }
  const lines = order.shop?.lines.filter(line => !line.removed) ?? [];
  const kept = lines.filter(line => draftQty(order, draft, line.id) > 0);
  if (kept.some(line => draftQty(order, draft, line.id) !== line.qtyMilli) || kept.length !== lines.length) {
    if (!kept.length || kept.some(line => line.itemId == null)) return null;
    body.lines = kept.map(line => ({ lineId: line.id, nameAr: line.nameAr, expectedUnitAgorot: line.unitAgorot, expectedByWeight: line.byWeight, itemId: line.itemId!, qtyMilli: draftQty(order, draft, line.id), policy: line.policy }));
  }
  return body.dropoffNote === undefined && body.lines === undefined ? null : body;
}
