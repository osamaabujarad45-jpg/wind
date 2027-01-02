import { createPrivateKey, generateKeyPairSync, randomInt, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Persistence, type Row } from './db/persistence.ts';
import { runtimePersistence } from './db/runtime.ts';
import { postgresSchemaVersion } from './db/postgres-schema.ts';
import { encrypt, isDeviceNotRegistered, pushEndpoint, pushSubject, sendExpoPush, vapid, webPushKind } from './push.ts';
import { durableProtocolAvailable, subscriptionKey } from './domain/events.ts';
import { nativeSuppression, PUSH_KINDS, URGENT_KINDS } from './domain/native-push.ts';
import { SESSION_DAY_MS, SESSION_DAYS, SESSION_IDLE_DAYS } from './domain/session-policy.ts';
import { suppressAdminPush } from './domain/owner-control.ts';
import { Dispatch } from './domain/dispatch.ts';
import { driverDocumentRefusal, Eligibility } from './domain/eligibility.ts';
import { logServerError } from './domain/diagnostics.ts';
import { createPayments, type Payments } from './domain/payments.ts';

type Work = Row & { event_id: string; destination: string; lease_owner: string; payload: Row };
type WorkerOptions = { leaseMs?: number; maxAttempts?: number; baseBackoffMs?: number;
  payments?: Payments; refundSweepLimit?: number; refundStaleMs?: number;
  transport?: (subscription: Row, message: string, ttl: number) => Promise<void>;
  expoTransport?: (token: Row, message: string, ttl: number) => Promise<void>;
  afterPublish?: (work: Work) => Promise<void> };
// Same limits as sign-in (server/main.ts authenticate): an expired sign-in receives nothing, even before the hourly clean-up removes it.
const liveSession = 's.created_at>? AND COALESCE(s.last_seen_at,s.created_at)>?';
const sessionFloor = (now = Date.now()) => [now - SESSION_DAYS * SESSION_DAY_MS, now - SESSION_IDLE_DAYS * SESSION_DAY_MS];
const liveSubscriptions = `SELECT p.* FROM push_subscriptions p WHERE p.user_id=? AND EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=p.user_id
  AND (p.auth_session_hash IS NULL OR s.token_hash=p.auth_session_hash) AND ${liveSession})`;
/** Separate process; PostgreSQL leases, not API timers, own durable delivery. */
const payloadUrl = (p: OutboxWork['payload']) => p.path ?? (p.kind === 'job' ? '/driver' : `/order/${p.order}`);
export class DurableWorker {
  private readonly leaseMs: number;
  private readonly maxAttempts: number;
  private readonly baseBackoff: number;
  private readonly refundSweepLimit: number;
  private readonly refundStaleMs: number;
  private readonly payments: Payments;
  readonly db: Persistence;
  private readonly options: WorkerOptions;
  constructor(db: Persistence, options: WorkerOptions = {}) {
    this.db=db; this.options=options;
    if (db.backend !== 'postgres') throw new Error('Durable worker requires PostgreSQL; SQLite outbox is unavailable');
    this.leaseMs = options.leaseMs ?? 30_000;
    this.maxAttempts = options.maxAttempts ?? 8;
    this.baseBackoff = options.baseBackoffMs ?? 1_000;
    this.refundSweepLimit = options.refundSweepLimit ?? 20;
    this.refundStaleMs = options.refundStaleMs ?? 60_000;
    this.payments = options.payments ?? createPayments(db, (status, message) => { throw Object.assign(new Error(message), { status }); });
    for (const bound of [this.leaseMs,this.maxAttempts,this.baseBackoff])
      if (!Number.isSafeInteger(bound) || bound < 1) throw new Error('Invalid worker bounds');
    for (const bound of [this.refundSweepLimit,this.refundStaleMs])
      if (!Number.isSafeInteger(bound) || bound < 0) throw new Error('Invalid worker bounds');
    if (this.maxAttempts > 20 || this.leaseMs > 300_000 || this.baseBackoff > 60_000) throw new Error('Worker bounds exceeded');
    if (this.refundSweepLimit < 1 || this.refundSweepLimit > 100 || this.refundStaleMs > 3_600_000) throw new Error('Worker bounds exceeded');
  }
  async claim(): Promise<Work | undefined> {
    return this.db.transaction(async () => {
      const now = Date.now();
      await this.db.run(`UPDATE outbox SET status='review',lease_owner=NULL,lease_until=NULL,last_error='attempts_exhausted'
        WHERE status IN ('pending','processing') AND attempts>=? AND (lease_until IS NULL OR lease_until<=?)`, this.maxAttempts, now);
      const row = await this.db.one(`SELECT o.* FROM outbox o JOIN domain_events e ON e.id=o.event_id WHERE o.status IN ('pending','processing') AND o.next_attempt_at<=?
        AND (o.lease_until IS NULL OR o.lease_until<=?) AND o.attempts<? ORDER BY o.next_attempt_at,e.occurred_at,e.sequence,o.event_id,o.destination
        LIMIT 1 FOR UPDATE OF o SKIP LOCKED`, now, now, this.maxAttempts);
      if (!row) return;
      const owner = randomUUID();
      await this.db.run(`UPDATE outbox SET status='processing',attempts=attempts+1,lease_owner=?::uuid,lease_until=?
        WHERE event_id=?::uuid AND destination=?`, owner, now+this.leaseMs, row.event_id, row.destination);
      const event = await this.db.one('SELECT * FROM domain_events WHERE id=?::uuid', row.event_id);
      return { ...event, ...row, event_id: row.event_id, destination: row.destination, payload: event!.payload, attempts: row.attempts+1, lease_owner: owner } as Work;
    }, { commandId: randomUUID() });
  }
  private async finish(work: Work, status: 'delivered' | 'obsolete', reason: string | null = null) {
    return this.db.transaction(async () => {
      const owned = await this.db.one(`SELECT * FROM outbox WHERE event_id=?::uuid AND destination=? AND lease_owner=?::uuid
        AND status='processing' AND lease_until>? FOR UPDATE`, work.event_id,work.destination,work.lease_owner,Date.now());
      if (!owned) return false;
      if (status === 'delivered') {
        const inserted = await this.db.run('INSERT INTO consumer_inbox(event_id,destination,received_at) VALUES(?::uuid,?,?) ON CONFLICT DO NOTHING', work.event_id,work.destination,Date.now());
        if (inserted.changes && work.destination === 'timeline' && work.order_id) {
          await this.db.run(`INSERT INTO event_projection(order_id,sequence,event_id) VALUES(?,?,?::uuid)
            ON CONFLICT(order_id) DO UPDATE SET sequence=excluded.sequence,event_id=excluded.event_id
            WHERE event_projection.sequence<excluded.sequence`,work.order_id,work.sequence,work.event_id);
        }
      }
      await this.db.run('UPDATE outbox SET status=?,lease_owner=NULL,lease_until=NULL,last_error=? WHERE event_id=?::uuid AND destination=?',status,reason,work.event_id,work.destination);
      return true;
    }, { commandId: work.event_id });
  }
  private async validate(work: Work, userId: number) {
    const event=work.payload, kind=event.kind;
    if (!PUSH_KINDS.includes(kind)) throw new Error('invalid_notification');
    const user=await this.db.one(`SELECT * FROM users WHERE id=? AND (status='active'
      OR (status='pending' AND role='driver' AND ?='support_reply' AND ?='/support'))`,userId,kind,event.path ?? null);
    if (!user || suppressAdminPush(user.role)) return;
    if (event.path?.startsWith('/admin') && user.role!=='admin') return;
    if (event.path?.startsWith('/driver') && user.role!=='driver') return;
    const ttl=(kind==='job' || kind==='location_silent') ? 300 : kind==='offer' ? 600 : 3600;
    const remaining=Math.floor((work.occurred_at+ttl*1000-Date.now())/1000);
    if (remaining<=0) return;
    if (work.order_id) {
      const order=await this.db.one('SELECT * FROM orders WHERE id=?',work.order_id);
      if (!order || event.assignmentEpoch!==order.assignment_epoch) return;
      if (kind==='job' || kind==='offer') {
        if (order.status!=='searching' || (order.scheduled_for && (order.scheduled_for<=Date.now() || order.scheduled_for>Date.now()+30*60_000))) return;
        if (kind==='job' && (user.role!=='driver' || await driverDocumentRefusal(this.db,userId))) return;
      } else if (user.role!=='admin' && userId!==order.customer_id && userId!==order.driver_id
        // a shop order's merchant owner is a party to it (DLV-13 removal, MER-03 updates); shop orders imply the shop tables
        && !(order.service==='shop' // by ownership: a captain can own a shop too, and then users.role is 'driver' (as sqlite-outbox.ts)
          && await this.db.one('SELECT 1 FROM shop_orders s JOIN merchants m ON m.id=s.merchant_id WHERE s.order_id=? AND m.owner_user_id=?',order.id,userId))) return;
      // Once an order is cancelled only the cancellation, and a shop's own update about it, is still true.
      if (order.status==='cancelled' && kind!=='cancelled' && !(order.service==='shop' && kind==='shop_update')) return;
      // "We cannot see you" is stale once the trip ends, changes captain or the phone reports again.
      if (kind==='location_silent' && (!['assigned','at_pickup','in_transit'].includes(order.status) || userId!==order.driver_id
        || await this.db.one('SELECT 1 FROM driver_locations WHERE driver_id=? AND updated_at>?',userId,work.occurred_at))) return;
      if (kind==='offer_accepted' && (order.status!=='assigned' || userId!==order.driver_id)) return;
      // "No captain yet" and "your captain dropped out" are true only while the order still waits on the board:
      // an accept or cancel inside the hour-long TTL makes them stale.
      if ((kind==='unaccepted' || kind==='released') && order.status!=='searching') return;
      if (['assigned','at_pickup','in_transit','completed','returned','on_hold','returning','cancelled'].includes(kind) && order.status!==kind) return;
    }
    return { user, remaining };
  }
  private async expoTarget(work: Work) {
    const match = /^expon:(\d+):([a-f0-9]{16,64})$/.exec(work.destination);
    if (!match) throw new Error('invalid_destination');
    const userId=Number(match[1]);
    const valid=await this.validate(work,userId);
    if (!valid) return;
    const token=await this.db.one(`SELECT n.* FROM native_push_tokens n JOIN sessions s ON s.token_hash=n.auth_session_hash AND s.user_id=n.user_id
      WHERE n.user_id=? AND n.token_hash LIKE ? AND ${liveSession} ORDER BY n.created_at LIMIT 1`,userId,`${match[2]}%`,...sessionFloor());
    if (!token) return;
    if (!/^(?:ExponentPushToken|ExpoPushToken)\[/.test(String(token.expo_push_token))) return { token, remaining: valid.remaining, invalidToken: true };
    const suppressed=nativeSuppression(token.prefs_json,String(work.payload.kind),token.disabled_at);
    if (suppressed) return { token, remaining: valid.remaining, suppressed };
    return { token, remaining: valid.remaining };
  }
  private async subscription(work: Work) {
    const match = /^webpush:(\d+):([a-f0-9]{64})$/.exec(work.destination);
    if (!match) throw new Error('invalid_destination');
    const userId=Number(match[1]);
    // One authority check for both transports: validate() owns the kind and order guards.
    const valid=await this.validate(work,userId);
    if (!valid) return;
    const subscription=(await this.db.all(liveSubscriptions,userId,...sessionFloor()))
      .find(s=>subscriptionKey(s.endpoint)===match[2]);
    return subscription ? { subscription, remaining: valid.remaining } : undefined;
  }
  /** WP10 offer expiry shares the acceptance version boundary; restart-safe and idempotent. */
  async processDispatchExpiries(): Promise<number> {
    const fail = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };
    return new Dispatch(this.db, new Eligibility(this.db, fail), fail).processExpiries();
  }
  /** Bounded refund recovery: only stale reservations, one CAS-claimed provider retry per row. */
  async processRefundReconciliation(): Promise<number> {
    return this.payments.reconcileRefunds(this.refundSweepLimit, this.refundStaleMs);
  }
  private deliveryMessage(work: OutboxWork, target: { token?: Row; subscription?: Row }, isExpo: boolean) {
    const p = work.payload;
    const owner = target.token ?? target.subscription;
    const lang = owner?.lang as string;
    if (!isExpo && !target.subscription?.auth_session_hash) {
      return JSON.stringify({ kind: 'account_update', order: 0, url: '/', lang, eventId: work.event_id });
    }
    const recipient = Number(owner?.user_id ?? 0);
    const body: Record<string, unknown> = {
      kind: isExpo ? p.kind : webPushKind(p.kind),
      order: p.order,
      url: payloadUrl(p),
      lang,
      eventId: work.event_id,
    };
    if (recipient > 0) body.recipient = recipient;
    return JSON.stringify(body);
  }
  async runOnce() {
    try { await this.processDispatchExpiries(); } catch (error) { logServerError('outbox_worker_failed', error); }
    try { await this.processRefundReconciliation(); } catch (error) { logServerError('outbox_worker_failed', error); }
    const work=await this.claim(); if (!work) return false;
    try {
      if (await this.db.one('SELECT event_id FROM consumer_inbox WHERE event_id=?::uuid AND destination=?',work.event_id,work.destination)) {
        await this.finish(work,'delivered'); return true;
      }
      if (work.destination==='timeline') { await this.finish(work,'delivered'); return true; }
      const isExpo=work.destination.startsWith('expon:');
      const target=isExpo?await this.expoTarget(work):await this.subscription(work);
      if (isExpo && target && (target as { suppressed?: string }).suppressed) { await this.finish(work,'obsolete',`suppressed_${(target as { suppressed?: string }).suppressed}`); return true; }
      if (isExpo && target && (target as { invalidToken?: boolean }).invalidToken) { await this.db.run('DELETE FROM native_push_tokens WHERE token_hash=?',(target as { token: Row }).token.token_hash); await this.finish(work,'obsolete','invalid_token'); return true; }
      if (!target) { await this.finish(work,'obsolete','expired_or_revoked'); return true; }
      const p=work.payload;
      // A browser not tied to one sign-in may belong to an ended one: it hears that something changed, never what (as deliverOutboxWeb).
      const message = this.deliveryMessage(work, target as { token?: Row; subscription?: Row }, isExpo);
      if (isExpo) {
        if (this.options.expoTransport) await this.options.expoTransport((target as { token: Row }).token,message,target.remaining);
        // Without the owner's credentials this throws, so the attempt retries with backoff and lands in the operator review queue, never delivered.
        else await sendExpoPush((target as { token: Row }).token,message,target.remaining,URGENT_KINDS.includes(String(p.kind)));
      } else if (this.options.transport) await this.options.transport((target as unknown as { subscription: Row }).subscription,message,target.remaining);
      else {
        const invalid = await this.webPush((target as unknown as { subscription: Row }).subscription,message,target.remaining,String(work.payload.kind));
        if (invalid) { await this.finish(work,'obsolete',invalid==='signed_out'?'expired_or_revoked':`provider_http_${invalid}`); return true; }
      }
      await this.options.afterPublish?.(work);
      await this.finish(work,'delivered');
    } catch (error) {
      if (work.destination.startsWith('expon:') && isDeviceNotRegistered(error)) {
        const gone=/^expon:(\d+):([a-f0-9]{16,64})$/.exec(work.destination);
        if (gone) await this.db.run('DELETE FROM native_push_tokens WHERE user_id=? AND token_hash LIKE ?',Number(gone[1]),`${gone[2]}%`);
        await this.finish(work,'obsolete','device_not_registered'); return true;
      }
      const status=(error as { providerStatus?: number }).providerStatus;
      const safe=Number.isInteger(status) && status! >= 100 && status! <= 599 ? `provider_http_${status}` : 'delivery_failed';
      const exhausted=work.attempts>=this.maxAttempts;
      const backoff=Math.min(3_600_000,this.baseBackoff*2**Math.min(work.attempts-1,16));
      await this.db.run(`UPDATE outbox SET status=?,next_attempt_at=?,lease_owner=NULL,lease_until=NULL,last_error=?
        WHERE event_id=?::uuid AND destination=? AND lease_owner=?::uuid AND status='processing'`,
        exhausted?'review':'pending',Date.now()+backoff+randomInt(Math.max(1,Math.floor(backoff/4))),safe,work.event_id,work.destination,work.lease_owner);
    }
    return true;
  }
  private async webPush(subscription: Row,message: string,ttl: number,kind: string) {
    const endpoint=pushEndpoint(subscription.endpoint);
    if (!endpoint) throw new Error('invalid_endpoint');
    let keys=await this.db.one('SELECT private_jwk FROM push_keys WHERE id=1');
    if (!keys) {
      // Installed subscriptions need not have called /push/key on this database. Competing
      // workers must use the one persisted key, including the winner of an initialization race.
      const candidate=generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({format:'jwk'});
      await this.db.run('INSERT INTO push_keys(id,private_jwk) VALUES(1,?) ON CONFLICT DO NOTHING',JSON.stringify(candidate));
      keys=await this.db.one('SELECT private_jwk FROM push_keys WHERE id=1');
    }
    if (!keys) throw new Error('missing_push_keys');
    const jwk=JSON.parse(keys.private_jwk);
    const privateKey=createPrivateKey({key:jwk,format:'jwk'});
    const publicRaw=Buffer.concat([Buffer.from([4]),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]);
    const encrypted=encrypt(Buffer.from(message),Buffer.from(subscription.p256dh,'base64url'),Buffer.from(subscription.auth,'base64url'));
    // The last look at the sign-in and the send are one step: ending it deletes this row, so it waits, or is seen here. The reply is awaited outside.
    const launched=await this.db.transaction(async()=>{
      const live=await this.db.one(`${liveSubscriptions} AND p.endpoint=? AND p.created_at=? AND p.auth_session_hash IS NOT DISTINCT FROM ? FOR SHARE OF p`,
        subscription.user_id,...sessionFloor(),endpoint,subscription.created_at,subscription.auth_session_hash ?? null);
      return live && { response:fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),
      body:encrypted,
      headers:{TTL:String(ttl),Urgency:URGENT_KINDS.includes(kind)?'high':'normal','Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',
        Authorization:vapid(endpoint,publicRaw,privateKey,pushSubject())}}).catch((error: unknown)=>({ error })) };
    },{commandId:randomUUID()});
    if (!launched) return 'signed_out';
    const response=await launched.response;
    if ('error' in response) throw response.error;
    await response.body?.cancel();
    if (response.status===404 || response.status===410) {
      await this.db.run('DELETE FROM push_subscriptions WHERE endpoint=? AND user_id=? AND created_at=?',endpoint,subscription.user_id,subscription.created_at);
      return response.status; // Never record an invalid subscription as delivered.
    }
    if (!response.ok) throw Object.assign(new Error('provider_failed'),{providerStatus:response.status});
  }
  async run(signal: AbortSignal) {
    while (!signal.aborted) {
      try { if (await this.runOnce()) continue; }
      catch (error) { logServerError('outbox_worker_failed',error); }
      try { await delay(250,undefined,{signal}); } catch { break; }
    }
  }
}
if (import.meta.main) {
  // The same loopback/test cutover gate as the API; never silently start a production PG writer.
  if (!process.env.WIND_DATABASE_URL) throw new Error('Durable worker requires explicitly gated PostgreSQL');
  const db=runtimePersistence();
  const abort=new AbortController();
  process.once('SIGTERM',()=>abort.abort()); process.once('SIGINT',()=>abort.abort());
  try {
    if (await postgresSchemaVersion(db) === null) throw new Error('Durable worker requires the complete PostgreSQL migration ledger');
    if (!(await durableProtocolAvailable(db))) throw new Error('Durable worker requires migration 4');
    await new DurableWorker(db).run(abort.signal);
  } finally { await db.close(); }
}
