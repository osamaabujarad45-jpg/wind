// Editing a placed shop order (DLV-11, §4.3a): the drop-off note until the captain collects, the basket until the shop accepts.
// The server decides; these helpers build the body and keep the form from asking for what it will refuse.
import type { Order, ShopPolicy } from './model.ts';

/** Quantities belong to the basket they were read from; a refreshed order with another revision starts them again.
 *  `noteFrom` is the saved note the form started from; an explicit input event authors a note even when it equals that old baseline. */
export type ShopEditDraft = { note: string; noteFrom: string; noteTouched?: boolean; qty: Record<number, number>; basketRevision?: number };
export const newShopEditDraft = (order: Pick<Order, 'dropoffNote' | 'shop'>): ShopEditDraft => ({ note: order.dropoffNote ?? '', noteFrom: order.dropoffNote ?? '', qty: {}, basketRevision: order.shop?.basketRevision });
// A user may deliberately type the original A after a peer saved C. Equality to the original
// baseline is not proof that the field was untouched. The server comparison remains separate.
export const setDraftNote = (draft: ShopEditDraft, note: string): ShopEditDraft => ({ ...draft, note, noteTouched: true });
const noteWritten = (draft: ShopEditDraft) => draft.noteTouched === true || draft.note.trim() !== draft.noteFrom.trim();
/** The open form after the order was refreshed: an untouched note follows the saved one, a written one stays, and quantities restart
 *  with a changed basket. The same draft comes back when nothing moved. */
export function refreshShopEditDraft(order: Pick<Order, 'dropoffNote' | 'shop'>, draft: ShopEditDraft): ShopEditDraft {
  const fresh = newShopEditDraft(order), kept = noteWritten(draft) ? { note: draft.note, noteFrom: draft.noteFrom, ...(draft.noteTouched && { noteTouched: true }) } : {};
  if (draft.basketRevision !== fresh.basketRevision) return { ...fresh, ...kept };
  return noteWritten(draft) || draft.noteFrom === fresh.noteFrom ? draft : { ...draft, note: fresh.note, noteFrom: fresh.noteFrom };
}
/** After a save was refused because the order changed: a written note now answers the saved note on screen, so saving again is a choice. */
export const answerShopNote = (order: Pick<Order, 'dropoffNote'>, draft: ShopEditDraft): ShopEditDraft =>
  noteWritten(draft) ? { ...draft, noteFrom: order.dropoffNote ?? '' } : draft;
export type ShopEditBody = { dropoffNote?: string; expectedDropoffNote?: string; lines?: { lineId: number; itemId: number; qtyMilli: number; policy: ShopPolicy }[]; basketRevision?: number };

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
  if (noteWritten(draft) && note !== (order.dropoffNote ?? '').trim()) {
    if (note.length < 3) return null; // the same landmark rule as checkout
    body.dropoffNote = note.slice(0, 200);
    body.expectedDropoffNote = draft.noteFrom.trim();
  }
  const lines = order.shop?.lines.filter(line => !line.removed) ?? [];
  const kept = lines.filter(line => draftQty(order, draft, line.id) > 0);
  if (kept.some(line => draftQty(order, draft, line.id) !== line.qtyMilli) || kept.length !== lines.length) {
    if (!kept.length || draft.basketRevision === undefined || draft.basketRevision !== order.shop?.basketRevision || kept.some(line => line.itemId == null)) return null;
    body.lines = kept.map(line => ({ lineId: line.id, itemId: line.itemId!, qtyMilli: draftQty(order, draft, line.id), policy: line.policy }));
    body.basketRevision = draft.basketRevision;
  }
  return body.dropoffNote === undefined && body.lines === undefined ? null : body;
}
