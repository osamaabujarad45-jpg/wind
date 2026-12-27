// Written by record.mjs from the published 1.1.19 and 1.1.20, whose readers are the same. Do not edit.
const { cities, services, parcelPriorities, varianceReasons, paymentSettlementStates, pricePartKeys, paymentRails } = {"cities":["ramallah","bireh","nablus","hebron","bethlehem","jenin","tulkarm","qalqilya","jericho","salfit","tubas","jerusalem","gaza","deir_albalah","khan_younis","rafah"],"services":["parcel","ride","freight","shop"],"parcelPriorities":["standard","same_day"],"varianceReasons":["PARTIAL_PAYMENT","CUSTOMER_DID_NOT_PAY","APPROVED_DISCOUNT","RETURNED_ITEMS","INCORRECT_CASH","OTHER_ADMIN_REVIEW"],"paymentSettlementStates":["pending","captured","partially_refunded","refunded","failed","voided"],"pricePartKeys":["base","distance","large","loading","time","shared","night","plus"],"paymentRails":["cash","card","apple_pay","google_pay","mada"]};
const isCity = id => cities.includes(id), isPaymentRailId = id => paymentRails.includes(id);
const validParcelPriority = (service , priority ) =>
 priority === undefined || service === 'parcel' && parcelPriorities.includes(priority );
const runtimeRegistry = {
  orderRefreshMs: { default: 4_000, min: 1_000, max: 30_000, owner: 'orders' },
  mapReadyTimeoutMs: { default: 20_000, min: 5_000, max: 30_000, owner: 'maps' },
  offlineMaxAgeMs: { default: 6 * 60 * 60_000, min: 60_000, max: 24 * 60 * 60_000, owner: 'recovery' },
  commandMaxAgeMs: { default: 15 * 60_000, min: 60_000, max: 60 * 60_000, owner: 'recovery' },
}         ;
const record = (value         )                                   => !!value && typeof value === 'object' && !Array.isArray(value);
const provider = (value         ) => value === 'baseline' || value === 'google';
const defaultRuntimeValues = ()                => Object.fromEntries(Object.entries(runtimeRegistry).map(([key, rule]) => [key, rule.default]))                 ;
/** Only these display/recovery settings are remotely variable. Authority and native capabilities are separate. */
function runtimeValues(input         )                {
  if (!record(input) || Object.keys(input).some(key => !Object.hasOwn(runtimeRegistry, key))) throw new Error('invalid_runtime_configuration');
  const values = defaultRuntimeValues();
  for (const key of Object.keys(runtimeRegistry)                           ) {
    const rule = runtimeRegistry[key], value = Object.hasOwn(input, key) ? input[key] : rule.default;
    if (!Number.isSafeInteger(value) || (value          ) < rule.min || (value          ) > rule.max) throw new Error('invalid_runtime_configuration');
    values[key] = value          ;
  }
  return values;
}
function readRuntimeConfiguration(input         , now = Date.now())                       {
  if (!record(input) || input.schemaVersion !== 1 || typeof input.revision !== 'string' || !/^[a-f0-9]{16,64}$/.test(input.revision)
    || !Number.isSafeInteger(input.issuedAt) || !Number.isSafeInteger(input.expiresAt)
    || (input.issuedAt          ) > now + 5_000 || (input.expiresAt          ) <= now
    || (input.expiresAt          ) - (input.issuedAt          ) > 60 * 60_000) throw new Error('invalid_runtime_configuration');
  const maps = input.mapProviders;
  if (!record(maps) || !provider(maps.initialMapProvider) || maps.missingProviderDefault !== 'baseline'
    || !Array.isArray(maps.fallbackMapProviders) || maps.fallbackMapProviders.length > 2 || !maps.fallbackMapProviders.every(provider)) throw new Error('invalid_runtime_configuration');
  return { schemaVersion: 1, revision: input.revision, issuedAt: input.issuedAt          , expiresAt: input.expiresAt          ,
    values: runtimeValues(input.values), mapProviders: { initialMapProvider: maps.initialMapProvider                         ,
      fallbackMapProviders: [...new Set(maps.fallbackMapProviders)]                             , missingProviderDefault: 'baseline' } };
}
const object = (value         )                       => !!value && typeof value === 'object' && !Array.isArray(value);
const integer = (n         , min = 0)              => Number.isSafeInteger(n) && (n          ) >= min;
const finite = (n         )              => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const nullableTime = (n         ) => n === null || integer(n);
const uuid = (value         ) => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const statuses = ['requested','searching','assigned','at_pickup','in_transit','completed','cancelled','on_hold','returning','returned'];
const requireContract = (condition         ) => { if (!condition) throw new Error('invalid_response'); };
const hasCity = (value         ) => object(value) && isCity(value.city);
const cityList = (value         ) => Array.isArray(value) && value.every(hasCity);
export function readEta(value         )             {
  requireContract(object(value)); const e = value               ;
  requireContract(e.schemaVersion === 1 && integer(e.minSeconds) && integer(e.maxSeconds) && e.maxSeconds >= e.minSeconds
    && (e.rawSeconds === null || integer(e.rawSeconds) && e.rawSeconds >= e.minSeconds && e.rawSeconds <= e.maxSeconds)
    && ['unknown','low','medium','high'].includes(e.accuracy) && ['heuristic','quote_band','straight_line'].includes(e.basis)
    && integer(e.serverTime) && object(e.validity) && integer(e.validity.issuedAt) && integer(e.validity.expiresAt)
    && e.validity.expiresAt > e.validity.issuedAt && integer(e.validity.expiresInSeconds));
  return e              ;
}
export function readJourney(value         )          {
  requireContract(object(value)); const j = value               ;
  requireContract(j.schemaVersion === 1 && integer(j.serverTime));
  if (j.offer !== undefined) { const o = j.offer; requireContract(object(o) && uuid(o.offerId) && integer(o.issuedAt)
    && integer(o.expiresAt) && o.expiresAt > o.issuedAt && finite(o.acceptWindowSeconds) && o.acceptWindowSeconds === (o.expiresAt - o.issuedAt) / 1000);
    if (o.eta !== undefined) readEta(o.eta); }
  if (j.boarding !== undefined) { const b = j.boarding; requireContract(object(b) && ['all_trips','not_required','unknown'].includes(b.policy)
    && b.reason === 'provider_setting' && ['required','locked','shouldShow'].every(k => typeof b[k] === 'boolean')
    && (b.isVerified === null || typeof b.isVerified === 'boolean') && nullableTime(b.pinIssuedAt) && integer(b.pinRevision)
    && (b.shouldShow ? b.required && !b.locked && b.isVerified !== true && typeof b.pin === 'string' && /^\d{4}$/.test(b.pin) : b.pin === undefined)); }
  if (j.waiting !== undefined) requireContract(object(j.waiting) && nullableTime(j.waiting.waitingEndsAt)
    && ['not_arrived','waiting','elapsed','ended'].includes(j.waiting.state));
  if (j.lastFareChange !== undefined) { const f = j.lastFareChange;
    requireContract(object(f) && f.schemaVersion === 1 && uuid(f.changeId) && integer(f.occurredAt) && f.currency === 'ILS' && f.reason === 'destination_changed'
      && [f.before,f.after].every(a => object(a) && integer(a.grossMinor) && integer(a.discountMinor) && integer(a.dueMinor)
        && a.discountMinor <= a.grossMinor && a.dueMinor === a.grossMinor - a.discountMinor)); }
  return j           ;
}
export function readDriverReceipt(value         )                {
  requireContract(object(value)); const r = value               ;
  requireContract(r.schemaVersion === 1 && integer(r.orderId, 1) && uuid(r.requestId) && ['unknown','applied','rejected'].includes(r.state));
  if (r.state === 'rejected') requireContract(typeof r.error === 'string' && /^[A-Za-z0-9_:.-]{1,100}$/.test(r.error) && integer(r.httpStatus,400) && r.httpStatus < 600);
  return r                 ;
}
export function readOrder(value         )        {
  requireContract(object(value)); const o = value               ;
  requireContract(validParcelPriority(o.service, o.priority));
  requireContract(o.paymentMethod === undefined || isPaymentRailId(o.paymentMethod)); // absent (older server) reads as cash
  requireContract(integer(o.id,1) && services.includes(o.service) && statuses.includes(o.status) && isCity(o.pickupCity) && isCity(o.dropoffCity)
    && finite(o.price) && integer(o.createdAt) && integer(o.updatedAt) && typeof o.pickupNote === 'string' && typeof o.dropoffNote === 'string');
  for (const id of [o.customerId,o.driverId]) requireContract(id === null || integer(id,1));
  if (o.shop != null) {
    requireContract(object(o.shop));
    for (const code of [o.shop.pickupCode, o.shop.returnCode]) {
      requireContract(code == null || (typeof code === 'string' && /^\d{4}$/.test(code)));
    }
  }
  for (const point of [o.pickupPoint,o.bookedPickupPoint,o.pendingPickup?.point,o.dropoffPoint,o.driverLocation]) if (point != null) requireContract(object(point)
    && typeof point.latitude === 'number' && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
    && typeof point.longitude === 'number' && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180);
  if (o.recovery !== undefined) requireContract(object(o.recovery) && o.recovery.schemaVersion === 1
    && (o.recovery.version === null || integer(o.recovery.version,1)) && (o.recovery.assignmentEpoch === null || integer(o.recovery.assignmentEpoch)));
  if (o.dispatch != null) {
    const d = o.dispatch;
    requireContract(object(d) && uuid(d.roundId) && ['open','matched','exhausted','cancelled'].includes(d.state) && integer(d.deadlineAt));
    if (d.myOffer != null) requireContract(object(d.myOffer) && uuid(d.myOffer.offerId) && integer(d.myOffer.expiresAt) && integer(d.myOffer.issuedAt)
      && (d.myOffer.leaseNonce === null || typeof d.myOffer.leaseNonce === 'string' && d.myOffer.leaseNonce.length > 0 && d.myOffer.leaseNonce.length <= 256));
  }
  if (o.ride != null) requireContract(object(o.ride) && nullableTime(o.ride.arrivedAt) && nullableTime(o.ride.graceUntil)
    && typeof o.ride.boardingRequired === 'boolean' && typeof o.ride.boardingLocked === 'boolean'
    && (o.ride.boardingCode === undefined || typeof o.ride.boardingCode === 'string' && /^\d{4}$/.test(o.ride.boardingCode)));
  if (o.pendingPickup != null) {
    const p = o.pendingPickup;
    requireContract(object(p) && uuid(p.id) && object(p.point) && typeof p.note === 'string' && integer(p.expiresAt, 1));
  }
  if (o.destinationChange != null) requireContract(hasCity(o.destinationChange));
  if (o.journey !== undefined) readJourney(o.journey);
  if (o.paymentSettlement != null) requireContract(object(o.paymentSettlement) && (paymentSettlementStates                      ).includes(o.paymentSettlement.state)
    && integer(o.paymentSettlement.amountMinor) && typeof o.paymentSettlement.currency === 'string' && integer(o.paymentSettlement.updatedAt));
  if (o.collected !== undefined) requireContract(object(o.collected) && integer(o.collected.cents) && (o.collected.reason === null || varianceReasons.includes(o.collected.reason)));
  if (o.protocol !== undefined) {
    const p = o.protocol;
    requireContract(object(p) && integer(p.version,1) && integer(p.assignmentEpoch) && integer(p.nextCursor) && integer(p.serverTime)
      && p.snapshotRequired === true && Array.isArray(p.events) && p.events.length <= 100);
    let sequence = -1;
    for (const event of p.events) {
      requireContract(object(event) && uuid(event.eventId) && event.schemaVersion === 1 && integer(event.sequence) && event.sequence > sequence
        && integer(event.aggregateVersion,1) && integer(event.assignmentEpoch) && integer(event.occurredAt) && typeof event.type === 'string' && object(event.payload));
      sequence = event.sequence;
    }
  }
  return o         ;
}
export function readPriceQuote(value         )             {
  requireContract(object(value)); const q = value               ;
  requireContract(finite(q.price) && finite(q.km) && finite(q.minutes) && finite(q.delayMinutes) && typeof q.estimated === 'boolean');
  requireContract(q.priority === undefined || parcelPriorities.includes(q.priority));
  if (q.quoteId !== undefined) requireContract(uuid(q.quoteId) && integer(q.quoteExpiresAt) && q.currency === 'ILS' && integer(q.priceMinor) && (q.commissionMinor === null || integer(q.commissionMinor)));
  for (const key of ['slow','closed','avoids']) requireContract(Array.isArray(q[key]) && q[key].every((item         ) => typeof item === 'string'));
  if (q.parts !== undefined) {
    requireContract(Array.isArray(q.parts) && q.parts.length > 0 && q.parts.every((part         ) =>
      object(part) && pricePartKeys.includes(part.key                                ) && Number.isSafeInteger(part.amount)
      && (part.km === undefined || finite(part.km))
      && (part.minutes === undefined || integer(part.minutes))
      && (part.seats === undefined || integer(part.seats, 1))
    ));
    requireContract((q.parts                        ).reduce((sum, part) => sum + part.amount, 0) === q.price);
  }
  if (q.eta !== undefined) readEta(q.eta);
  return q              ;
}
/** Validate the high-value interfaces we use; unknown additive fields remain compatible. */
export function validateApiResponse(url        , value         , method        , now        ) {
  const path = new URL(url).pathname;
  if (/\/api\/(?:route(?:\/google)?|track\/[^/]+\/eta)$/.test(path) && object(value) && value.eta !== undefined) readEta(value.eta);
  if (/\/api\/orders\/\d+\/actions\//.test(path)) { readDriverReceipt(value); return; }
  if (/\/api\/orders\/commands\//.test(path)) { requireContract(object(value) && (value.orderId === null || integer(value.orderId,1))); return; }
  if (path.endsWith('/api/runtime/configuration')) { readRuntimeConfiguration(value, now); return; }
  if (path.endsWith('/api/runtime/capabilities')) {
    requireContract(object(value) && value.schemaVersion === 1 && object(value.capabilities));
    for (const capability of Object.values((value               ).capabilities)) requireContract(object(capability)
      && ['unavailable','disabled','configured'].includes(capability.state) && capability.operationalEvidence === 'not_checked');
    return;
  }
  if (path.endsWith('/api/price')) { readPriceQuote(value); return; }
  if (/\/api\/me\/places(?:\/\d+)?$/.test(path)) { // saving and forgetting answer with the same lists as reading
    requireContract(object(value) && cityList(value.saved) && cityList(value.recent) && (value.shopDelivery == null || hasCity(value.shopDelivery)));
    return;
  }
  if (path.endsWith('/api/me/recipients')) { // SHIP-02: at most five of the sender's own recent recipients
    requireContract(object(value) && Array.isArray(value.recipients) && value.recipients.length <= 5 && value.recipients.every((item         ) =>
      object(item) && typeof item.name === 'string' && typeof item.phone === 'string' && item.phone.length > 0 && integer(item.lastUsedAt)));
    return;
  }
  if (path.endsWith('/api/me/recipients/remove')) { requireContract(object(value) && value.ok === true); return; }
  if (path.endsWith('/api/me/wallet')) {
    requireContract(object(value) && typeof value.marketId === 'string' && value.marketId.length > 0 && object(value.currency));
    const w = value               ;
    const cur = w.currency               ;
    const exp = cur.exponent;
    requireContract(typeof cur.code === 'string' && /^[A-Z]{3}$/.test(cur.code)
      && (exp === 0 || exp === 2 || exp === 3) && cur.minorUnit === 10 ** exp
      && object(cur.symbol) && typeof cur.symbol.ar === 'string' && cur.symbol.ar.length > 0
      && typeof cur.symbol.en === 'string' && cur.symbol.en.length > 0);
    const minorUnit = cur.minorUnit          ;
    requireContract(integer(w.availableMinor, 0)
      && typeof w.availableMajor === 'number' && Number.isFinite(w.availableMajor) && w.availableMajor >= 0
      && Math.abs(w.availableMajor - (w.availableMinor          ) / minorUnit) < 1e-6
      && integer(w.creditCount, 0) && Array.isArray(w.credits) && w.creditCount === w.credits.length);
    let sumMinor = 0;
    let minExpiry                = null;
    for (const item of w.credits             ) {
      requireContract(object(item) && typeof item.code === 'string' && item.code.length > 0
        && typeof item.kind === 'string' && ['referral_reward', 'goodwill_credit', 'promo_credit'].includes(item.kind)
        && integer(item.amountMinor, 1)
        && typeof item.amountMajor === 'number' && Number.isFinite(item.amountMajor) && item.amountMajor > 0
        && Math.abs(item.amountMajor - (item.amountMinor          ) / minorUnit) < 1e-6
        && integer(item.expiresAt, 1));
      const entry = item               ;
      sumMinor += entry.amountMinor          ;
      const expAt = entry.expiresAt          ;
      if (minExpiry === null || expAt < minExpiry) minExpiry = expAt;
    }
    requireContract(sumMinor === w.availableMinor && w.nextExpiryAt === minExpiry);
    return;
  }
  if (method === 'GET' && /\/api\/track\/[^/]+$/.test(path)) {
    requireContract(object(value) && isCity(value.pickupCity) && isCity(value.dropoffCity));
    return;
  }
  if (path.endsWith('/api/roads')) {
    requireContract(Array.isArray(value) && value.every(road => object(road) && Array.isArray(road.cities) && road.cities.length > 0 && road.cities.every(isCity)));
    return;
  }
  if (/\/api\/orders\/\d+\/destination\/quote$/.test(path)) { requireContract(hasCity(value)); return; }
  if (/\/api\/(?:shop|admin)\/merchants$/.test(path)) {
    requireContract(object(value) && cityList(value.merchants) && (value.town == null || isCity(value.town)));
    return;
  }
  if (/\/api\/(?:shop\/merchants\/\d+|orders\/\d+\/shop\/again)$/.test(path)) {
    requireContract(object(value) && hasCity(value.merchant));
    return;
  }
  if (method === 'POST' && /\/api\/merchant\/orders\/\d+\/(?:accept|extend|reject|preparing|ready|lines\/\d+)$/.test(path)) {
    readOrder(value);
    return;
  }
  if (path.endsWith('/api/admin/shop/attention') || path.endsWith('/api/merchant/orders')) {
    requireContract(object(value) && Array.isArray(value.orders));
    (value               ).orders.forEach(readOrder);
    return;
  }
  if (path.endsWith('/api/me')) {
    requireContract(object(value) && object(value.user) && integer(value.user.id,1) && ['customer','driver','admin'].includes(value.user.role)
      && ['active','pending','blocked'].includes(value.user.status) && object(value.settings));
    if ((value               ).capabilities !== undefined) requireContract(object((value               ).capabilities)
      && Array.isArray((value               ).capabilities.enabledServices) && (value               ).capabilities.enabledServices.every((s         ) => services.includes(s            )));
    return;
  }
  if (method === 'GET' && path.endsWith('/api/jobs')) {
    if (Array.isArray(value)) value.forEach(readOrder);
    else { requireContract(object(value) && value.version === 1 && Array.isArray(value.jobs)); (value               ).jobs.forEach(readOrder); }
  } else if (method === 'GET' && /\/api\/orders(?:\/\d+)?$/.test(path)) {
    if (Array.isArray(value)) value.forEach(readOrder); else readOrder(value);
  } else if (/\/api\/(?:orders|jobs)(?:\/|$)/.test(path) && object(value) && value.id !== undefined && value.service !== undefined) readOrder(value);
}
