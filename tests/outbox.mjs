import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createECDH,createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { freshPostgres,connect } from './pg-support.mjs';
import { DurableWorker } from '../server/worker.ts';
import { enqueuePush,expoDestination,subscriptionKey } from '../server/domain/events.ts';
import { PUSH_KINDS } from '../server/domain/native-push.ts';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-push-suite@example.invalid'; // T37: the worker refuses an unconfigured VAPID subject

const booking=`INSERT INTO orders(customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,status,created_at,updated_at)
 VALUES(?,'parcel',0,'ramallah','nablus','PRIVATE_ADDRESS','PRIVATE_ADDRESS','0599800001','PRIVATE_DETAIL','small',0,20,'searching',?,?)`;
if (process.argv[2]==='child') {
  const db=connect(process.env.WP04_SCHEMA);
  const mode=process.env.WP04_MODE;
  try {
    if (mode==='writer') {
      const id=await db.atomic({id:Number(process.env.WP04_USER)},async()=>Number((await db.run(booking,Number(process.env.WP04_USER),Date.now(),Date.now())).lastInsertRowid));
      process.send({type:'committed',id});await new Promise(()=>{});
    } else {
      const worker=new DurableWorker(db,{leaseMs:500,baseBackoffMs:1,
        transport:async()=>{process.send({type:'published'});},
        ...(mode==='hold'?{afterPublish:async()=>new Promise(()=>{})}:{}),
      });
      let count=0;while(await worker.runOnce()) {count++;if(count>1000)throw new Error('unbounded backlog');}
      process.send({type:'drained',count});
    }
  }finally{await db.close();}
  if (process.connected)process.disconnect();
} else {
  const {schema,database:db}=await freshPostgres('outbox');
  const children=[];
  const spawn=mode=>{
    const child=fork(fileURLToPath(import.meta.url),['child'],{env:{...process.env,WP04_SCHEMA:schema,WP04_MODE:mode,WP04_USER:String(customer)},
      execArgv:['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON','--disable-warning=ExperimentalWarning'],stdio:['ignore','pipe','pipe','ipc']});
    const messages=[];child.on('message',m=>messages.push(m));let diagnostics='';child.stderr.on('data',b=>diagnostics+=b);
    const exit=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
    const wait=async type=>{const deadline=Date.now()+15000;while(Date.now()<deadline){const m=messages.find(m=>m.type===type);if(m)return m;if(child.exitCode!==null||child.signalCode!==null)throw new Error(`child exited ${diagnostics}`);await delay(10);}throw new Error(`child timeout ${diagnostics}`);};
    const result={child,messages,exit,wait};children.push(result);return result;
  };
  const customer=Number((await db.run("INSERT INTO users(phone,name,password,role,status,created_at) VALUES('0599800001','Synthetic','','customer','active',?)",Date.now())).lastInsertRowid);
  const driver=Number((await db.run("INSERT INTO users(phone,name,password,role,status,vehicle,created_at) VALUES('0599800002','Synthetic','','driver','active','car',?)",Date.now())).lastInsertRowid);
  // A push goes only to someone still signed in.
  await db.run('INSERT INTO sessions(token_hash,user_id,created_at,last_seen_at) VALUES(?,?,?,?)','synthetic-session',customer,Date.now(),Date.now());
  const endpoint='https://fcm.googleapis.com/synthetic-wp04';
  await db.run('INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at) VALUES(?,?,?,?,?)',endpoint,customer,'synthetic-key','synthetic-auth',Date.now());
  const drained=async(worker,maximum=1000)=>{let n=0;while(await worker.runOnce()){assert.ok(++n<maximum,'bounded drain');}return n;};
  let publications=0;
  const worker=new DurableWorker(db,{leaseMs:1000,baseBackoffMs:1,transport:async()=>{publications++;}});
  const notification=async(order,kind='message')=>{
    await db.atomic({id:customer},()=>enqueuePush(db,[customer],kind,order));
    return db.one("SELECT * FROM outbox WHERE destination LIKE 'webpush:%' AND status='pending' ORDER BY event_id DESC LIMIT 1");
  };
  try {
    // Kill the mutator immediately after DB commit, before any worker/publisher can run.
    const writer=spawn('writer');const {id:order}=await writer.wait('committed');writer.child.kill('SIGKILL');await writer.exit;
    assert.equal((await db.one('SELECT status FROM orders WHERE id=?',order)).status,'searching');
    assert.equal((await db.one('SELECT count(*) n FROM domain_events WHERE order_id=?',order)).n,1);
    assert.equal((await db.one("SELECT count(*) n FROM outbox WHERE status='pending'")).n,1);
    await drained(worker);
    assert.equal((await db.one('SELECT sequence FROM event_projection WHERE order_id=?',order)).sequence,1);
    // Kill after provider publication but before acknowledgment. Lease recovers; provider can see a duplicate.
    const row=await notification(order);
    const publisher=spawn('hold');await publisher.wait('published');publisher.child.kill('SIGKILL');await publisher.exit;
    assert.equal((await db.one('SELECT status FROM outbox WHERE event_id=?::uuid AND destination=?',row.event_id,row.destination)).status,'processing');
    await delay(550);await drained(worker);assert.equal(publications,1,'retry published once in parent, plus child publication');
    assert.equal((await db.one('SELECT attempts FROM outbox WHERE event_id=?::uuid AND destination=?',row.event_id,row.destination)).attempts,2);
    assert.equal((await db.one('SELECT count(*) n FROM consumer_inbox WHERE event_id=?::uuid AND destination=?',row.event_id,row.destination)).n,1);
    // A repeated event/destination is inbox-deduplicated before provider send.
    await db.run("UPDATE outbox SET status='pending',next_attempt_at=0 WHERE event_id=?::uuid AND destination=?",row.event_id,row.destination);
    await drained(worker);assert.equal(publications,1);
    // Consumer projection ignores older event sequences, even if a queue redelivers out of order.
    await db.atomic({purpose:'synthetic_reorder'},()=>db.run('UPDATE orders SET updated_at=? WHERE id=?',Date.now(),order));
    await drained(worker);const projected=await db.one('SELECT sequence FROM event_projection WHERE order_id=?',order);
    const oldest=await db.one('SELECT id FROM domain_events WHERE order_id=? ORDER BY sequence LIMIT 1',order);
    await db.run('DELETE FROM consumer_inbox WHERE event_id=?::uuid',oldest.id);
    await db.run("UPDATE outbox SET status='pending',next_attempt_at=0 WHERE event_id=?::uuid",oldest.id);
    await drained(worker);assert.deepEqual(await db.one('SELECT sequence FROM event_projection WHERE order_id=?',order),projected);
    // An expired claimant cannot acknowledge work leased to its replacement.
    await db.atomic({purpose:'synthetic_lease'},()=>db.run('UPDATE orders SET updated_at=? WHERE id=?',Date.now(),order));
    const slow=new DurableWorker(db,{leaseMs:40});const oldClaim=await slow.claim();assert.ok(oldClaim);
    await delay(60);const successor=await worker.claim();assert.equal(successor.event_id,oldClaim.event_id);
    assert.equal(await slow.finish(oldClaim,'delivered'),false,'fenced old lease cannot ack newer owner');
    assert.equal(await worker.finish(successor,'delivered'),true);
    await drained(worker);
    // Poison retries use fixed safe diagnostics and exhaust to an operator review queue.
    const poison=await notification(order);
    const failing=new DurableWorker(db,{maxAttempts:2,baseBackoffMs:1,transport:async()=>{throw new Error('PRIVATE_PROVIDER_TOKEN_AND_PHONE');}});
    await drained(failing);await delay(10);await drained(failing);
    const failed=await db.one('SELECT status,last_error,attempts FROM outbox WHERE event_id=?::uuid AND destination=?',poison.event_id,poison.destination);
    assert.deepEqual(failed,{status:'review',last_error:'delivery_failed',attempts:2});
    // Review is a stable dead letter state; restart doesn't spin or silently mark delivered.
    assert.equal(await worker.runOnce(),false);
    // Two independent worker processes claim a real backlog; each logical destination has one inbox receipt.
    for(let i=0;i<25;i++)await notification(order);
    const left=spawn('normal'),right=spawn('normal');await Promise.all([left.wait('drained'),right.wait('drained')]);await Promise.all([left.exit,right.exit]);
    assert.equal(left.messages.filter(m=>m.type==='published').length+right.messages.filter(m=>m.type==='published').length,25);
    assert.equal((await db.one("SELECT count(*) n FROM outbox WHERE status IN ('pending','processing')")).n,0);
    assert.equal((await db.one('SELECT count(*) n FROM (SELECT event_id,destination,count(*) FROM consumer_inbox GROUP BY event_id,destination HAVING count(*)>1) duplicates')).n,0);
    // Expired job/old assignment hints are obsolete; the worker never undoes a newer assignment.
    const late=await notification(order,'job');
    await db.atomic({id:driver},()=>db.run("UPDATE orders SET driver_id=?,status='assigned' WHERE id=?",driver,order));
    const authority=await db.one('SELECT driver_id,status,version,assignment_epoch FROM orders WHERE id=?',order);
    await drained(worker);assert.equal((await db.one('SELECT status FROM outbox WHERE event_id=?::uuid AND destination=?',late.event_id,late.destination)).status,'obsolete');
    assert.deepEqual(await db.one('SELECT driver_id,status,version,assignment_epoch FROM orders WHERE id=?',order),authority);
    const expired=await notification(order);
    // Alter only disposable fixture event time to simulate a long outage.
    await db.run('UPDATE domain_events SET occurred_at=? WHERE id=?::uuid',Date.now()-4_000_000,expired.event_id);
    await drained(worker);assert.equal((await db.one('SELECT status FROM outbox WHERE event_id=?::uuid AND destination=?',expired.event_id,expired.destination)).status,'obsolete');
    // Every kind the API may enqueue passes the worker's allow-list: an unknown kind would retry eight
    // times and park in review as attempts_exhausted, so delivery is the only acceptable end state here.
    for (const kind of PUSH_KINDS) {
      const row=await notification(0,kind);
      await drained(worker);
      const done=await db.one('SELECT status,last_error FROM outbox WHERE event_id=?::uuid AND destination=?',row.event_id,row.destination);
      assert.equal(done.status,'delivered',`${kind} ended as ${done.status}/${done.last_error}; the worker allow-list must contain every kind the API enqueues`);
    }
    // Two browsers of one person, one sign-in expired: only the live one hears about the order. A browser no sign-in is tied to hears nothing specific.
    {
      const old=Date.now()-400*86_400_000, bound='https://fcm.googleapis.com/synthetic-bound', stale='https://fcm.googleapis.com/synthetic-stale';
      await db.run('INSERT INTO sessions(token_hash,user_id,created_at,last_seen_at) VALUES(?,?,?,?)','expired-session',customer,old,old);
      for (const [url,session] of [[bound,'synthetic-session'],[stale,'expired-session']])
        await db.run('INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at,auth_session_hash) VALUES(?,?,?,?,?,?)',url,customer,'synthetic-key','synthetic-auth',Date.now(),session);
      const got=new Map();
      await notification(order);
      await drained(new DurableWorker(db,{transport:async(subscription,message)=>{got.set(subscription.endpoint,JSON.parse(message));}}));
      assert.deepEqual([...got.keys()].sort(),[endpoint,bound].sort(),'the expired browser is skipped while another device is signed in');
      assert.deepEqual([got.get(bound).kind,got.get(bound).order,got.get(bound).url],['message',order,`/order/${order}`]);
      assert.deepEqual([got.get(endpoint).kind,got.get(endpoint).order,got.get(endpoint).url],['account_update',0,'/']);
      await db.run('DELETE FROM push_subscriptions WHERE endpoint IN (?,?)',bound,stale);
    }
    // The sign-in ends after the browser was chosen and before the send: the real sender looks once more and nothing leaves.
    {
      const browser=createECDH('prime256v1'), url='https://fcm.googleapis.com/synthetic-ended', realFetch=globalThis.fetch;
      const p256dh=browser.generateKeys().toString('base64url'), auth=Buffer.alloc(16,7).toString('base64url');
      await db.run('DELETE FROM push_subscriptions WHERE endpoint=?',endpoint);
      const add=async session=>{
        await db.run('INSERT INTO sessions(token_hash,user_id,created_at,last_seen_at) VALUES(?,?,?,?)',session,customer,Date.now(),Date.now());
        await db.run('INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at,auth_session_hash) VALUES(?,?,?,?,?,?)',url,customer,p256dh,auth,Date.now(),session);
      };
      const sends=[];
      globalThis.fetch=async target=>{sends.push(String(target));return new Response(null,{status:201});};
      try {
        await add('ending-session');
        const live=await notification(order);
        await drained(new DurableWorker(db,{baseBackoffMs:1}));
        assert.deepEqual(sends,[url],'a live sign-in is sent to');
        assert.equal((await db.one('SELECT status FROM outbox WHERE event_id=?::uuid AND destination=?',live.event_id,live.destination)).status,'delivered');
        const late=await notification(order);
        const ending=new DurableWorker(db,{baseBackoffMs:1}), send=ending.webPush.bind(ending);
        ending.webPush=async(...args)=>{await db.run('DELETE FROM sessions WHERE token_hash=?','ending-session');return send(...args);};
        await drained(ending);
        assert.deepEqual(sends,[url],'nothing is sent once the sign-in has ended');
        const closed=await db.one('SELECT status,last_error FROM outbox WHERE event_id=?::uuid AND destination=?',late.event_id,late.destination);
        assert.deepEqual([closed.status,closed.last_error],['obsolete','expired_or_revoked']);
      } finally { globalThis.fetch=realFetch; }
      await db.run('INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at) VALUES(?,?,?,?,?)',endpoint,customer,'synthetic-key','synthetic-auth',Date.now());
    }
    // Graceful drain completes current work, then stops claiming with the persisted backlog intact.
    await notification(order);await notification(order);
    const abort=new AbortController();let sent=0;
    const draining=new DurableWorker(db,{transport:async()=>{sent++;abort.abort();}});await draining.run(abort.signal);assert.equal(sent,1);
    assert.ok((await db.one("SELECT count(*) n FROM outbox WHERE status='pending'")).n>0);await drained(worker);
    // A private-admin cutover also covers notifications already queued for another device.
    const admin = Number((await db.run("INSERT INTO users(phone,name,password,role,status,created_at) VALUES('0599800003','Operator','','admin','active',?)",Date.now())).lastInsertRowid);
    for (const id of [admin,driver]) {
      await db.run('INSERT INTO sessions(token_hash,user_id,created_at,last_seen_at) VALUES(?,?,?,?)','synthetic-session-' + id,id,Date.now(),Date.now());
      await db.run('INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at) VALUES(?,?,?,?,?)',endpoint + id,id,'synthetic-key','synthetic-auth',Date.now());
    }
    await db.atomic({id:customer},()=>enqueuePush(db,[admin,customer,driver],'attention',0));
    const received = [];
    process.env.WIND_CONTROL_OWNER_ID = String(admin);
    try {
      await drained(new DurableWorker(db,{transport:async subscription=>{ received.push(subscription.user_id); }}));
      assert.deepEqual(received.sort(),[customer,driver].sort());
    } finally { delete process.env.WIND_CONTROL_OWNER_ID; }
    // A captain who also owns a shop hears about the shop's orders; a captain who owns nothing here does not.
    {
      const at=Date.now();
      const shopOrder=Number((await db.atomic({id:customer},()=>db.run(booking.replace("'parcel'","'shop'"),customer,at,at))).lastInsertRowid);
      const merchant=Number((await db.run(`INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,status,min_order_agorot,delivery_fee_agorot,service_fee_agorot,
        commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at) VALUES(?,'Synthetic shop','grocery','tulkarm',32.3,35,'active',0,1000,200,1000,20,'QA-1',?,?,?)`,
        driver,at+86_400_000,at,at)).lastInsertRowid);
      await db.run(`INSERT INTO shop_orders(order_id,merchant_id,accept_deadline,goods_estimate_agorot,goods_cap_agorot,delivery_fee_agorot,service_fee_agorot,agree_limit,pickup_code)
        VALUES(?,?,?,1500,1650,1000,200,0.1,'4821')`,shopOrder,merchant,at+600_000);
      const stranger=Number((await db.run("INSERT INTO users(phone,name,password,role,status,vehicle,created_at) VALUES('0599800004','Synthetic','','driver','active','car',?)",at)).lastInsertRowid);
      await db.run('INSERT INTO sessions(token_hash,user_id,created_at,last_seen_at) VALUES(?,?,?,?)','synthetic-session-'+stranger,stranger,at,at);
      await db.run('INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at) VALUES(?,?,?,?,?)',endpoint+stranger,stranger,'synthetic-key','synthetic-auth',at);
      const outcome=async(user,kind,about,path,before=async()=>{})=>{
        await db.atomic({id:customer},()=>enqueuePush(db,[user],kind,about,path));
        const row=await db.one("SELECT event_id,destination FROM outbox WHERE destination LIKE ? AND status='pending'",`webpush:${user}:%`);
        await before();await drained(worker);
        return (await db.one('SELECT status FROM outbox WHERE event_id=?::uuid AND destination=?',row.event_id,row.destination)).status;
      };
      const page=`/merchant/order/${shopOrder}`;
      for(const kind of ['merchant_order','shop_update','shop_consent','message']) assert.equal(await outcome(driver,kind,shopOrder,page),'delivered',`the owner hears ${kind}`);
      assert.equal(await outcome(stranger,'merchant_order',shopOrder,page),'obsolete','a captain who does not own the shop is no party to it');
      const cancel=()=>db.atomic({id:customer},()=>db.run("UPDATE orders SET status='cancelled' WHERE id=?",shopOrder));
      assert.equal(await outcome(driver,'merchant_order',shopOrder,page,cancel),'obsolete','an alert queued before the cancellation is stale after it');
      for(const kind of ['merchant_order','shop_consent','message']) assert.equal(await outcome(driver,kind,shopOrder,page),'obsolete',`${kind} is stale once cancelled`);
      for(const kind of ['cancelled','shop_update']) assert.equal(await outcome(driver,kind,shopOrder,page),'delivered',`${kind} still tells the owner of the cancellation`);
      // The same freshness rule as SQLite: a phone that reported again was not silent.
      assert.equal(await outcome(driver,'location_silent',order),'delivered');
      assert.equal(await outcome(driver,'location_silent',order,undefined,()=>db.run('INSERT INTO driver_locations(driver_id,lat,lng,updated_at) VALUES(?,32.3,35,?)',driver,Date.now()+1000)),'obsolete');
    }
    // A job alert to many captains costs the booking transaction the same few statements as one alert, and queues the same rows.
    {
      const at=Date.now(), captains=[], expected=[], sha=value=>createHash('sha256').update(value).digest('hex');
      for(let i=0;i<60;i++) {
        const id=Number((await db.run("INSERT INTO users(phone,name,password,role,status,vehicle,created_at) VALUES(?,'Synthetic','','driver','active','car',?)",`05998100${String(i).padStart(2,'0')}`,at)).lastInsertRowid);
        captains.push(id);
        await db.run('INSERT INTO sessions(token_hash,user_id,created_at,last_seen_at) VALUES(?,?,?,?)','fan-out-'+id,id,at,at);
        for(let n=0;n<i%3;n++) {
          const url=`https://fcm.googleapis.com/fan-out-${id}-${n}`;
          await db.run('INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,created_at) VALUES(?,?,?,?,?)',url,id,'synthetic-key','synthetic-auth',at);
          expected.push(`webpush:${id}:${subscriptionKey(url)}`);
        }
        if(i%2) {
          const tokenHash=sha('fan-out-token-'+id), disabled=i%5===0;
          await db.run(`INSERT INTO native_push_tokens(token_hash,user_id,auth_session_hash,device_hash,platform,expo_push_token,created_at,updated_at,disabled_at)
            VALUES(?,?,?,?,'android',?,?,?,?)`,tokenHash,id,'fan-out-'+id,sha('fan-out-device-'+id),`ExpoPushToken[fan-out-${id}]`,at,at,disabled?at:null);
          if(!disabled) expected.push(expoDestination(id,tokenHash));
        }
      }
      const fanOrder=Number((await db.atomic({id:customer},()=>db.run(booking,customer,at,at))).lastInsertRowid);
      let queries=0;
      const counted=new Proxy(db,{get(target,key){
        const value=Reflect.get(target,key,target);
        return typeof value!=='function' ? value : (...args)=>{if(['one','all','run'].includes(key))queries++;return value.apply(target,args);};
      }});
      await db.atomic({id:customer},()=>enqueuePush(counted,[...captains,captains[1]],'job',fanOrder)); // one captain named twice
      assert.ok(queries<=6,`60 captains took ${queries} statements`);
      const queued=await db.all(`SELECT o.destination FROM outbox o JOIN domain_events e ON e.id=o.event_id
        WHERE e.order_id=? AND e.type='notification.requested' AND o.destination<>'timeline'`,fanOrder);
      assert.deepEqual(queued.map(row=>row.destination).sort(),expected.sort());
    }
    console.log('WP04 outbox: killed mutator after commit, publish-before-ack kill, two worker processes, expiry, dedupe/reorder, poison/review, backlog/restart, stale authority, graceful drain and private-admin cutover passed');
  }finally{for(const c of children){if(c.child.exitCode===null&&c.child.signalCode===null)c.child.kill('SIGKILL');await c.exit;}await db.close();}
}
