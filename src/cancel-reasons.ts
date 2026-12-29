// The reasons a customer can give for cancelling (src/flow-views.tsx shows them).
import type { Order } from './model.ts';

export const CANCEL_REASONS = ['plans', 'far', 'other', 'mistake'] as const;
export type CancelReasonKey = (typeof CANCEL_REASONS)[number];

/** "Captain is too far" is an answer only once a captain has the order; before that nobody is far. */
export const cancelReasonsFor = (order: Pick<Order, 'driverId'>): readonly CancelReasonKey[] =>
  order.driverId ? CANCEL_REASONS : CANCEL_REASONS.filter(key => key !== 'far');
