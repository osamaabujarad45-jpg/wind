// What the public /track page may say about a shop order: where the shop is in preparing it, nothing else (no shop phone, items,
// handover code or customer details). The server sends one word from this list; the page names it in the reader's language.
export const trackShopStates = ['pending', 'accepted', 'preparing', 'awaiting_approval', 'ready', 'handed_over'] as const;
export type TrackShopState = (typeof trackShopStates)[number];

/** The shop's step as the public page shows it. A missing step means the shop has not answered yet. Anything unknown is never echoed. */
export function publicShopState(merchantState: unknown): TrackShopState {
  return typeof merchantState === 'string' && (trackShopStates as readonly string[]).includes(merchantState) && merchantState !== 'pending'
    ? merchantState as TrackShopState : 'pending';
}

/** The order is still on the shop's side of the handover: only then does the page talk about preparing. */
export const shopStepOpen = (status: string) => ['requested', 'searching', 'assigned', 'at_pickup'].includes(status);

/** The copy key naming the step. A change waiting on the customer reads as preparing: the recipient has nothing to answer. */
export const trackShopKey = (state: TrackShopState) => (
  { pending: 'shop_requested', accepted: 'shop_accepted', preparing: 'shop_preparing', awaiting_approval: 'shop_preparing', ready: 'shop_ready', handed_over: 'shop_handed_over' } as const
)[state];
