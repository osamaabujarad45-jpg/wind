/** Opt-in presentation contracts. Existing lifecycle, pricing and dispatch authorities remain unchanged. */
export type JourneyEta = { schemaVersion: 1; rawSeconds: number | null; minSeconds: number; maxSeconds: number;
  accuracy: 'unknown' | 'low' | 'medium' | 'high'; basis: 'heuristic' | 'quote_band' | 'straight_line';
  serverTime: number; validity: { issuedAt: number; expiresAt: number; expiresInSeconds: number } };
export type FareAmounts = { grossMinor: number; discountMinor: number; dueMinor: number };
export type FareChange = { schemaVersion: 1; changeId: string; occurredAt: number; currency: 'ILS';
  reason: 'destination_changed'; before: FareAmounts; after: FareAmounts };
export type Journey = { schemaVersion: 1; serverTime: number;
  offer?: { offerId: string; issuedAt: number; expiresAt: number; acceptWindowSeconds: number; eta?: JourneyEta };
  boarding?: { policy: 'all_trips' | 'not_required' | 'unknown'; reason: 'provider_setting'; required: boolean;
    locked: boolean; shouldShow: boolean; isVerified: boolean | null; pinIssuedAt: number | null; pinRevision: number; pin?: string };
  waiting?: { waitingEndsAt: number | null; state: 'not_arrived' | 'waiting' | 'elapsed' | 'ended' };
  lastFareChange?: FareChange };
export type OfferFailure = { schemaVersion: 1; verb: 'accept' | 'decline'; code: string;
  category: 'invalid' | 'authentication' | 'unavailable' | 'conflict' | 'transient';
  recovery: 'review' | 'sign_in' | 'stop' | 'refresh' | 'reconcile' };

/** The parcel states whose transitions are part of the installed protocol. */
export type ParcelJourneyStatus = 'searching' | 'assigned' | 'at_pickup' | 'in_transit' | 'on_hold'
  | 'returning' | 'completed' | 'returned' | 'cancelled';
export type JourneyActorRole = 'customer' | 'driver' | 'admin' | 'system';
export type JourneyRecovery = 'reconcile_authoritative_read' | 'retry_with_key';
export type ParcelJourneyTransition = {
  allowedNextStates: readonly ParcelJourneyStatus[];
  permittedActorRoles: readonly JourneyActorRole[];
  terminal: boolean;
  liveTracking: boolean;
  /** Actor-specific authorization for each edge. The broad role list above is a compact summary. */
  actors: Partial<Record<ParcelJourneyStatus, readonly JourneyActorRole[]>>;
};

const actors = (...roles: JourneyActorRole[]) => roles as readonly JourneyActorRole[];
const transition = (edges: Partial<Record<ParcelJourneyStatus, readonly JourneyActorRole[]>>, liveTracking = true): ParcelJourneyTransition => ({
  allowedNextStates: Object.keys(edges) as ParcelJourneyStatus[],
  permittedActorRoles: [...new Set(Object.values(edges).flatMap(value => value ?? []))],
  terminal: false,
  liveTracking,
  actors: edges,
});

/**
 * Authoritative parcel lifecycle. The edge actor map mirrors the server's customer, captain,
 * support/admin and timer writes (partner API cancellations map to customer/system), while the
 * summary fields make the read/update policy explicit.
 */
export const PARCEL_JOURNEY_TRANSITIONS: Readonly<Record<ParcelJourneyStatus, ParcelJourneyTransition>> = {
  searching: transition({ assigned: actors('driver', 'customer', 'admin'), cancelled: actors('customer', 'admin', 'system') }),
  assigned: transition({ at_pickup: actors('driver'), searching: actors('driver', 'admin'), cancelled: actors('customer', 'admin') }),
  at_pickup: transition({ in_transit: actors('driver'), assigned: actors('admin'), searching: actors('driver', 'admin'), cancelled: actors('customer', 'driver', 'admin') }),
  in_transit: transition({ completed: actors('driver'), on_hold: actors('driver', 'admin'), returning: actors('admin') }),
  on_hold: transition({ in_transit: actors('admin'), returning: actors('admin') }),
  returning: transition({ returned: actors('driver', 'admin') }),
  completed: { allowedNextStates: [], permittedActorRoles: [], terminal: true, liveTracking: false, actors: {} },
  returned: { allowedNextStates: [], permittedActorRoles: [], terminal: true, liveTracking: false, actors: {} },
  cancelled: { allowedNextStates: [], permittedActorRoles: [], terminal: true, liveTracking: false, actors: {} },
};

export type JourneyCommandVerb = 'book' | 'accept' | 'arrive' | 'pickup' | 'deliver' | 'hold'
  | 'return_decide' | 'return_complete' | 'admin_confirm_return' | 'cancel' | 'edit_recipient' | 'request_return' | 'request_resend';
export type JourneyCommandContract = {
  actorRoles: readonly JourneyActorRole[];
  idempotency: 'request_id' | 'command_id' | 'cas';
  conflictHttpCode: 409;
  uncertainResponse: JourneyRecovery;
};

/**
 * Command-level contracts for parcel writes. Every mutation has a replay key or a conditional CAS.
 * Note: `hold` covers driver exception reporting (on_hold in transit, or cancelled at pickup refusal);
 * `admin_confirm_return` models admin resolve confirmation (CAS + optional versionedCommand), separate
 * from driver `return_complete` (`request_id`). Partner cancellations follow `cancel` (`customer`/`system`).
 */
export const JOURNEY_COMMAND_CONTRACTS: Readonly<Record<JourneyCommandVerb, JourneyCommandContract>> = {
  book: { actorRoles: ['customer'], idempotency: 'request_id', conflictHttpCode: 409, uncertainResponse: 'reconcile_authoritative_read' },
  accept: { actorRoles: ['driver', 'customer'], idempotency: 'cas', conflictHttpCode: 409, uncertainResponse: 'reconcile_authoritative_read' },
  arrive: { actorRoles: ['driver'], idempotency: 'request_id', conflictHttpCode: 409, uncertainResponse: 'retry_with_key' },
  pickup: { actorRoles: ['driver'], idempotency: 'request_id', conflictHttpCode: 409, uncertainResponse: 'retry_with_key' },
  deliver: { actorRoles: ['driver'], idempotency: 'request_id', conflictHttpCode: 409, uncertainResponse: 'retry_with_key' },
  hold: { actorRoles: ['driver'], idempotency: 'request_id', conflictHttpCode: 409, uncertainResponse: 'retry_with_key' },
  return_decide: { actorRoles: ['admin'], idempotency: 'command_id', conflictHttpCode: 409, uncertainResponse: 'reconcile_authoritative_read' },
  return_complete: { actorRoles: ['driver'], idempotency: 'request_id', conflictHttpCode: 409, uncertainResponse: 'retry_with_key' },
  admin_confirm_return: { actorRoles: ['admin'], idempotency: 'cas', conflictHttpCode: 409, uncertainResponse: 'reconcile_authoritative_read' },
  cancel: { actorRoles: ['customer', 'admin', 'system'], idempotency: 'cas', conflictHttpCode: 409, uncertainResponse: 'reconcile_authoritative_read' },
  edit_recipient: { actorRoles: ['customer'], idempotency: 'cas', conflictHttpCode: 409, uncertainResponse: 'reconcile_authoritative_read' },
  request_return: { actorRoles: ['customer'], idempotency: 'cas', conflictHttpCode: 409, uncertainResponse: 'reconcile_authoritative_read' },
  request_resend: { actorRoles: ['customer'], idempotency: 'cas', conflictHttpCode: 409, uncertainResponse: 'reconcile_authoritative_read' },
};

export function canTransitionParcel(from: ParcelJourneyStatus, to: ParcelJourneyStatus, actor: JourneyActorRole): boolean {
  return PARCEL_JOURNEY_TRANSITIONS[from]?.actors[to]?.includes(actor) ?? false;
}

export function isTerminalJourneyStatus(status: ParcelJourneyStatus): boolean {
  return PARCEL_JOURNEY_TRANSITIONS[status]?.terminal ?? false;
}
