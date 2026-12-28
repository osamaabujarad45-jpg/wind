import assert from 'node:assert/strict';
import { randomUUID, randomBytes, scryptSync } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { freshPostgres,connectionString } from './pg-support.mjs';
import { startApiProcess } from './support/api-process.mjs';
import { apiCaller } from './support/api.mjs';
import { versionedCommand } from '../server/domain/commands.ts';
const {schema,database:db}=await freshPostgres('commands');
const dir=await mkdtemp(join(tmpdir(),'wind-wp04-command-'));
const storage={DB_PATH:join(dir,'compat.sqlite'),WIND_DATABASE_URL:connectionString,WIND_POSTGRES_TEST_ONLY:'1',WIND_POSTGRES_TEST_SCHEMA:schema,WIND_IDENTITY_MODE:'self-service'};
const a=await startApiProcess(storage),b=await startApiProcess(storage);
const call=apiCaller(()=>a.base),other=apiCaller(()=>b.base);
const input={service:'parcel',pickupCity:'ramallah',dropoffCity:'nablus',option:'small',shared:false,contact:'0599800002',detail:'Synthetic private box',pickupNote:'PRIVATE_ADDRESS_SENTINEL',dropoffNote:'Synthetic destination',quotedPrice:20};
try {
  const register=async(phone,extra={})=>{
    const salt=randomBytes(16).toString('hex');
    const password=`${salt}:${scryptSync('PRIVATE_PASSWORD_SENTINEL',salt,32).toString('hex')}`;
    await db.run('INSERT INTO users(phone,name,password,role,status,vehicle,created_at) VALUES(?,?,?,?,?,?,?)',phone,'Synthetic',password,extra.role??'customer',extra.role==='driver'?'pending':'active',extra.vehicle??null,Date.now());
    return call('/auth/login',{body:{phone,password:'PRIVATE_PASSWORD_SENTINEL'}});
  };
  // Harness intentionally chooses operator-verified mode; provision synthetic accounts through authenticated HTTP.
  const customer=await register('0599800002');
  const driver=await register('0599800003',{role:'driver',vehicle:'car'});
  const admin=await register('0599800001');
  await db.run("UPDATE users SET role='admin' WHERE id=?",admin.user.id);
  await call(`/admin/users/${driver.user.id}/approve`,{token:admin.token,body:{}});
  const capabilities=(await call('/health?protocol=1',{token:customer.token})).protocol;assert.equal(capabilities.durableEvents,true);
  const commandId=randomUUID();
  const booked=await call('/orders',{token:customer.token,body:{commandId,payload:input}});
  assert.equal(booked.status,'searching');
  for(const [path,payload] of [
    ['block-review',{}],['shop/lines/1/remove',{}],['office',{action:'received'}],
    ['resolve',{action:'confirm_office_return'}],['resolve',{action:'confirm_sender_return'}],['resolve',{action:'support_takeover'}],
    ['shop/cancel',{action:'cancel_handover_exception'}],
  ]) {
    const refused=await call(`/admin/orders/${booked.id}/${path}`,{token:admin.token,body:{commandId:randomUUID(),payload},expect:400});
    assert.equal(refused.error,'unsupported_command');
  }
  await db.run("UPDATE settings SET value=90 WHERE key='parcelSmall'");
  assert.deepEqual(await other('/orders',{token:customer.token,body:{commandId,payload:input}}),booked,'replay before current price');
  await call('/orders',{token:customer.token,body:{commandId,payload:{...input,detail:'changed'}},expect:409});
  const version=async id=>(await db.one('SELECT version FROM orders WHERE id=?',id)).version;
  const accept={commandId:randomUUID(),expectedVersion:await version(booked.id)};
  const assigned=await call(`/jobs/${booked.id}/accept`,{token:driver.token,body:accept});
  assert.deepEqual(await other(`/jobs/${booked.id}/accept`,{token:driver.token,body:accept}),assigned,'replay before old version and changed lease');
  // The sender's command receipt: decision only, sender-scoped, unknown when never received or not theirs.
  const commandReceipt=(id,token,expect=200)=>call(`/commands/${id}`,{token,method:'GET',expect});
  assert.deepEqual(await commandReceipt(accept.commandId,driver.token),{schemaVersion:1,commandId:accept.commandId,state:'applied'});
  assert.deepEqual(await other(`/commands/${commandId}`,{token:customer.token}),{schemaVersion:1,commandId,state:'applied'},'any API process reads it');
  assert.equal((await commandReceipt(accept.commandId,customer.token)).state,'unknown','another actor never reads it');
  assert.equal((await commandReceipt(randomUUID(),driver.token)).state,'unknown');
  assert.equal((await commandReceipt(accept.commandId.toUpperCase(),driver.token)).state,'applied','either case');
  await commandReceipt('not-a-command',driver.token,400);
  const stale={commandId:randomUUID(),expectedVersion:1};
  await call(`/orders/${booked.id}/cancel`,{token:customer.token,body:stale,expect:409});
  assert.deepEqual(await commandReceipt(stale.commandId,customer.token),{schemaVersion:1,commandId:stale.commandId,state:'rejected',httpStatus:409,error:'VERSION_CONFLICT'});
  await call(`/orders/${booked.id}/advance`,{token:driver.token,body:{commandId:randomUUID(),expectedVersion:1},expect:409});
  for(let i=0;i<2;i++) await call(`/orders/${booked.id}/advance`,{token:driver.token,body:{commandId:randomUUID(),expectedVersion:await version(booked.id)}});
  const failed={commandId:randomUUID(),expectedVersion:await version(booked.id),payload:{code:'not-the-code'}};
  assert.equal((await call(`/orders/${booked.id}/advance`,{token:driver.token,body:failed,expect:400})).error,'wrong_code');
  await other(`/orders/${booked.id}/advance`,{token:driver.token,body:failed,expect:400});
  assert.equal((await db.one('SELECT failures FROM proof_attempts WHERE order_id=?',booked.id)).failures,1);
  assert.equal((await db.one("SELECT count(*) n FROM domain_events WHERE order_id=? AND type='proof.attempted'",booked.id)).n,1);
  const done=await call(`/orders/${booked.id}/advance`,{token:driver.token,body:{commandId:randomUUID(),expectedVersion:await version(booked.id),payload:{code:booked.handoverCode}}});assert.equal(done.status,'completed');
  const replayUnderApprovalPolicy=()=>db.atomic({id:driver.user.id},()=>versionedCommand(db,{id:driver.user.id},{...accept},`/api/jobs/${booked.id}/accept`,'POST',
    ()=>{throw new Error('a saved command must not execute again');},(status,message)=>{throw Object.assign(new Error(message),{status});},()=>false,
    async()=>{throw new Error('saved participant access uses the current row');},{requirePermanentDriverApproval:true}));
  await db.run('UPDATE users SET approved_at=NULL WHERE id=?',driver.user.id);
  await assert.rejects(replayUnderApprovalPolicy,error=>error.status===403 && error.message==='pending_approval');
  await db.run('UPDATE users SET approved_at=? WHERE id=?',Date.now(),driver.user.id);
  assert.deepEqual(await replayUnderApprovalPolicy(),assigned,'approved driver replays before changed version/status');
  const remittance=await call('/admin/cash/remittance',{token:admin.token,body:{commandId:randomUUID(),payload:{driverId:driver.user.id,amountCents:100,currency:'ILS'}}});
  const cashState=await call('/driver/cash?protocol=1',{token:driver.token});
  const cashVersion=cashState.protocol.entries.find(e=>e.id===remittance.id).version;
  const confirm={commandId:randomUUID(),expectedVersion:cashVersion,payload:{decision:'confirm',amountCents:100,currency:'ILS'}};
  await call(`/driver/cash/${remittance.id}/confirm`,{token:driver.token,body:{...confirm,commandId:randomUUID(),payload:{...confirm.payload,amountCents:101}},expect:409});
  const receipt=await call(`/driver/cash/${remittance.id}/confirm`,{token:driver.token,body:confirm});
  assert.deepEqual(await other(`/driver/cash/${remittance.id}/confirm`,{token:driver.token,body:confirm}),receipt);
  assert.equal((await db.one('SELECT version FROM cash_entries WHERE id=?',remittance.id)).version,cashVersion+1);
  // Saved private results cannot retain a role that the authenticated account has lost.
  const adminCommand={commandId:randomUUID(),payload:{driverId:driver.user.id,amountCents:1,currency:'ILS'}};
  const smallHandover=await call('/admin/cash/remittance',{token:admin.token,body:adminCommand});
  await db.run("UPDATE users SET role='customer' WHERE id=?",admin.user.id);
  await other('/admin/cash/remittance',{token:admin.token,body:adminCommand,expect:403});
  await db.run("UPDATE users SET role='admin' WHERE id=?",admin.user.id);
  // B-1: blocked admin or demoted staff cannot replay saved /api/admin/cash/:id/reverse or /api/admin/* commands.
  const adj=await call('/admin/cash/adjustment',{token:admin.token,body:{commandId:randomUUID(),payload:{driverId:driver.user.id,amountCents:10,intent:'charge',reason:'Reversible charge',currency:'ILS'}}});
  const revCommand={commandId:randomUUID(),payload:{reason:'Reversing test charge',currency:'ILS'}};
  const revResult=await call(`/admin/cash/${adj.id}/reverse`,{token:admin.token,body:revCommand});
  assert.deepEqual(await other(`/admin/cash/${adj.id}/reverse`,{token:admin.token,body:revCommand}),revResult);
  const replayAdmin=(cmd,cmdPath)=>db.atomic({id:admin.user.id},()=>versionedCommand(db,{id:admin.user.id},{...cmd},cmdPath,'POST',
    ()=>{throw new Error('a saved command must not execute again');},(status,message)=>{throw Object.assign(new Error(message),{status});},()=>false,
    async()=>{throw new Error('saved participant access uses the current row');},{}));
  await db.run("UPDATE users SET status='blocked' WHERE id=?",admin.user.id);
  await assert.rejects(()=>replayAdmin(revCommand,`/api/admin/cash/${adj.id}/reverse`),error=>error.status===403 && error.message==='forbidden');
  await assert.rejects(()=>replayAdmin(adminCommand,'/api/admin/cash/remittance'),error=>error.status===403 && error.message==='forbidden');
  await other(`/admin/cash/${adj.id}/reverse`,{token:admin.token,body:revCommand,expect:401});
  await db.run("UPDATE users SET status='active' WHERE id=?",admin.user.id);
  const finance=await register('0599800009');
  await db.run("UPDATE users SET role='admin', staff_role='finance' WHERE id=?",finance.user.id);
  const adj2=await call('/admin/cash/adjustment',{token:finance.token,body:{commandId:randomUUID(),payload:{driverId:driver.user.id,amountCents:10,intent:'charge',reason:'Finance charge',currency:'ILS'}}});
  const rev2={commandId:randomUUID(),payload:{reason:'Finance reversal',currency:'ILS'}};
  await call(`/admin/cash/${adj2.id}/reverse`,{token:finance.token,body:rev2});
  await db.run("UPDATE users SET staff_role='support' WHERE id=?",finance.user.id);
  await other(`/admin/cash/${adj2.id}/reverse`,{token:finance.token,body:rev2,expect:403});
  // A saved reply of any staff duty is read back only under that duty. The stored hash differs, so a holder reaches the conflict.
  for(const [path,duty] of [['shop/refund','finance'],['shop/unsellable','finance'],['shop/cancel','dispatcher'],['shop/cancel','support'],['resolve','dispatcher'],['resolve','support'],
    ['shop/fault','support'],['shop/reset-pickup','support'],['arrival/override','support'],['boarding-reset','support'],['proof-reset','support'],['assign','dispatcher'],
    ['/orders/1/cancel','support'],['/orders/1/cancel','dispatcher'],['/orders/1/scope/resolve','dispatcher'],['/orders/1/cod/remit','finance'],['/orders/1/cod/resolve','finance']]) {
    const commandId=randomUUID();
    await db.run("INSERT INTO command_results(actor_id,command_id,payload_hash,http_status,response,created_at) VALUES(?,?,'synthetic',200,'{}',?)",finance.user.id,commandId,Date.now());
    for(const [held,expect] of [['driver_reviewer',403],[duty,409]]) {
      await db.run('UPDATE users SET staff_role=? WHERE id=?',held,finance.user.id);
      await other(path[0]==='/'?path:`/admin/orders/1/${path}`,{token:finance.token,body:{commandId,expectedVersion:1,payload:{reason:'Synthetic reason'}},expect});
    }
  }
  // Different money commands cannot reserve the same remaining driver cash balance twice.
  const cashRaces=await Promise.all([a,b].map(server=>fetch(server.base+'/admin/cash/remittance',{method:'POST',
    headers:{Authorization:`Bearer ${admin.token}`,'Content-Type':'application/json'},
    body:JSON.stringify({commandId:randomUUID(),payload:{driverId:driver.user.id,amountCents:150,currency:'ILS'}})})));
  assert.deepEqual(cashRaces.map(r=>r.status).sort(),[200,400]);
  // Sol R25-M3: the captain's versioned decision and the office resolution of one handover lock the captain row first on
  // both paths, so a race ends in one decision and a domain refusal, never a deadlock (HTTP 500).
  const bigHandover=await cashRaces.find(r=>r.status===200).json();
  for(const [handover,amountCents] of [[bigHandover,150],[smallHandover,1]]){
    const entries=(await call('/driver/cash?protocol=1',{token:driver.token})).protocol.entries;
    const expectedVersion=entries.find(e=>e.id===handover.id).version;
    const post=(server,path,token,body)=>fetch(server.base+path,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const decided=await Promise.all([
      post(a,`/driver/cash/${handover.id}/confirm`,driver.token,{commandId:randomUUID(),expectedVersion,payload:{decision:'confirm',amountCents,currency:'ILS'}}),
      post(b,`/admin/cash/${handover.id}/resolve`,admin.token,{commandId:randomUUID(),payload:{decision:'dispute',reason:'Office counted a different amount',currency:'ILS'}}),
    ]);
    const statuses=decided.map(r=>r.status);
    assert.ok(statuses.filter(s=>s===200).length===1 && statuses.every(s=>s===200||s===409),`one decision and a refusal, never a deadlock: ${statuses}`);
    const row=await db.one('SELECT status FROM cash_entries WHERE id=?',handover.id);
    const journals=(await db.one('SELECT count(*) n FROM ledger_journals WHERE cash_entry_id=?',handover.id)).n;
    assert.equal(Number(journals),row.status==='confirmed'?1:0,'a confirmed handover posts once, a disputed one never');
  }
  const releasable=await call('/orders',{token:customer.token,body:{commandId:randomUUID(),payload:input}});
  const previousAccept={commandId:randomUUID(),expectedVersion:await version(releasable.id)};
  await call(`/jobs/${releasable.id}/accept`,{token:driver.token,body:previousAccept});
  const previousConflict={commandId:randomUUID(),expectedVersion:1};
  assert.equal((await call(`/orders/${releasable.id}/advance`,{token:driver.token,body:previousConflict,expect:409})).error,'VERSION_CONFLICT');
  const releaseCommand={commandId:randomUUID(),expectedVersion:await version(releasable.id)};
  await call(`/orders/${releasable.id}/release`,{token:driver.token,body:releaseCommand});
  assert.deepEqual(await other(`/orders/${releasable.id}/release`,{token:driver.token,body:releaseCommand}),{ok:true},
    'safe release receipt remains replayable after ownership ends');
  await other(`/jobs/${releasable.id}/accept`,{token:driver.token,body:previousAccept,expect:404});
  await other(`/orders/${releasable.id}/advance`,{token:driver.token,body:previousConflict,expect:404});
  await db.run("UPDATE users SET role='driver' WHERE id=?",customer.user.id);
  await other('/orders',{token:customer.token,body:{commandId,payload:input},expect:403});
  await db.run("UPDATE users SET role='customer' WHERE id=?",customer.user.id);
  const events=(await call(`/orders/${booked.id}?protocol=1`,{token:customer.token})).protocol;
  assert.ok(events.events.length>10);assert.equal(events.version,await version(booked.id));
  assert.deepEqual(events.events.map(e=>e.sequence),events.events.map((_,i)=>i+1));
  assert.equal((await call(`/orders/${booked.id}?protocol=1&after=${events.nextCursor}`,{token:driver.token})).protocol.events.length,0);
  await call(`/orders/${booked.id}?protocol=1`,{token:admin.token});
  const outsider=await register('0599800004');await call(`/orders/${booked.id}?protocol=1`,{token:outsider.token,expect:404});
  const encoded=JSON.stringify(await db.all('SELECT payload FROM domain_events'));
  for(const secret of ['PRIVATE_ADDRESS_SENTINEL','PRIVATE_PASSWORD_SENTINEL',input.contact,customer.token,booked.handoverCode])assert.equal(encoded.includes(secret),false,`no private value in journal`);
  assert.ok((await db.one("SELECT count(*) n FROM domain_events WHERE order_id=? AND actor_id=?",booked.id,driver.user.id)).n>0);
  assert.equal((await db.one('SELECT count(*) n FROM domain_events e LEFT JOIN outbox o ON o.event_id=e.id WHERE o.event_id IS NULL')).n,0,'every event has atomic intent');
  // Two actual API processes serialize same ID before payload comparison.
  const race=randomUUID();
  const replies=await Promise.all([a,b].map((server,i)=>fetch(server.base+'/orders',{method:'POST',headers:{Authorization:`Bearer ${customer.token}`,'Content-Type':'application/json'},body:JSON.stringify({commandId:race,payload:{...input,detail:`race ${i}`}})})));
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
  assert.equal((await db.one('SELECT count(*) n FROM command_results WHERE command_id=?',race)).n,1);
  // Atomic trigger failure rolls back state, events and command result together.
  const before=await db.one('SELECT count(*) n FROM orders');
  await db.run(`CREATE FUNCTION fail_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'PRIVATE_ERROR_SENTINEL'; END $$; CREATE TRIGGER fail_event BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION fail_event()`);
  const rollbackId=randomUUID();await call('/orders',{token:customer.token,body:{commandId:rollbackId,payload:input},expect:500});
  assert.deepEqual(await db.one('SELECT count(*) n FROM orders'),before);
  assert.equal((await db.one('SELECT count(*) n FROM command_results WHERE command_id=?',rollbackId)).n,0);
  await db.run('DROP TRIGGER fail_event ON outbox');
  assert.equal(a.diagnostics().includes('PRIVATE_ERROR_SENTINEL'),false);
  // Discard the real HTTP acknowledgment at response headers, after the server's durable commit.
  const lostAck=randomUUID();
  await new Promise((resolve,reject)=>{
    const req=request(a.base+'/orders',{method:'POST',headers:{Authorization:`Bearer ${customer.token}`,'Content-Type':'application/json'}},response=>{
      assert.equal(response.statusCode,200);response.destroy();req.destroy();resolve();
    });req.on('error',error=>error.code==='ECONNRESET'?resolve():reject(error));
    req.end(JSON.stringify({commandId:lostAck,payload:input}));
  });
  const savedLost=JSON.parse((await db.one('SELECT response FROM command_results WHERE command_id=?',lostAck)).response);
  assert.ok((await db.one('SELECT count(*) n FROM domain_events WHERE order_id=?',savedLost.id)).n>0);
  assert.deepEqual(await other('/orders',{token:customer.token,body:{commandId:lostAck,payload:input}}),savedLost);
  // An aborted upload never creates a command; an abort after DB commit cannot lose its event.
  const aborted=randomUUID();
  const url=new URL(a.base+'/orders');
  await new Promise(resolve=>{const req=request(url,{method:'POST',headers:{Authorization:`Bearer ${customer.token}`,'Content-Type':'application/json','Content-Length':'20000'}});req.on('error',resolve);req.write(JSON.stringify({commandId:aborted}).slice(0,-1));setTimeout(()=>req.destroy(),30);});
  assert.equal((await db.one('SELECT count(*) n FROM command_results WHERE command_id=?',aborted)).n,0);
  // A configured PostgreSQL backend cannot advertise or accept durable writes without migration 4.
  await db.run('UPDATE schema_migrations SET version=400 WHERE version=4');
  assert.equal((await call('/health?protocol=1')).protocol.durableEvents,false);
  await call('/orders',{token:customer.token,body:input,expect:503});
  assert.equal((await call(`/commands/${commandId}`,{token:customer.token,expect:409})).error,'durable_protocol_unavailable');
  await db.run('UPDATE schema_migrations SET version=4 WHERE version=400');
  assert.equal((await call('/health?protocol=1')).protocol.durableEvents,true);
  console.log('WP04 commands: real two-process conflict, replay/version/proof-once, ACL/cursor/privacy, atomic failure, aborted upload passed');
} finally {await a.stop();await b.stop();await db.close();}


