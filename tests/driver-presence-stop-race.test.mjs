import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPresenceController } from '../src/driver-presence.ts';

// Ordinary foreground lifecycle: a secure storage read can be delayed while an
// app leaves the foreground. No native modules, network or real location involved.
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function fixture() {
  const calls=[],states=[],timers=[];
  let record=null,seq=0,hold=null,armed=false;
  const uuid=()=>`00000000-0000-4000-8000-${String(++seq).padStart(12,'0')}`;
  const deviceId=uuid(),now=1_000_000;
  const io={
    read:async()=>record&&structuredClone(record),
    write:async value=>{
      record=value&&structuredClone(value);
      if(hold&&!hold.used&&hold.match(value))armed=true;
    },
    token:async()=>{
      if(armed&&hold&&!hold.used){
        armed=false;hold.used=true;hold.entered.resolve();await hold.release.promise;
      }
      return 'fixture-token';
    },
    scope:async()=> 'fixture-scope',deviceId:async()=>deviceId,uuid,now:()=>now,monotonic:()=>now,
    every:(fn,ms)=>{const timer={fn,ms,active:true};timers.push(timer);return timer;},
    cancel:timer=>{timer.active=false;},state:value=>states.push(value),
    request:async(path,_auth,body)=>{
      calls.push({path,body});
      if(path==='/driver/presence')return {status:200,body:{state:'offline'}};
      if(path.endsWith('/online'))return {status:200,body:{sessionId:uuid(),leaseUntil:now+60000}};
      if(path.endsWith('/heartbeat'))return {status:200,body:{leaseUntil:now+60000}};
      return {status:200,body:{ok:true,accepted:true}};
    },
  };
  return {p:createPresenceController(io),calls,states,timers,record:()=>record,
    delayNextReadAfterWrite:match=>hold={match,used:false,entered:deferred(),release:deferred()},
    fix:{timestamp:now,coords:{latitude:12.34,longitude:56.78,accuracy:10,speed:0}}};
}
const cases=[
  ['online',false,record=>record?.pending?.kind==='online',h=>h.p.startPresence(true)],
  ['heartbeat',true,record=>record?.heartbeatSeq===1,h=>h.p.heartbeatPresence()],
  ['location',true,record=>record?.locationSeq===1,h=>h.p.deliverPresenceFix(h.fix)],
];

for(const [name,hadSession,reserved,action] of cases) test(`foreground stop waits while ${name} is still in the local pre-send read`,{timeout:2000},async()=>{
  const h=fixture();
  if(hadSession)assert.equal(await h.p.startPresence(true),true);
  const delayed=h.delayNextReadAfterWrite(reserved);
  const running=action(h);
  await delayed.entered.promise;
  const before=h.calls.length;
  const stopping=h.p.stopPresence();
  delayed.release.resolve();
  assert.equal(await running,false);
  const stopped=await stopping;
  assert.deepEqual(h.calls.slice(before).map(c=>c.path),hadSession?['/driver/presence/offline']:[],
    'leaving the foreground must not send the reserved command; only an established session is taken offline');
  assert.equal(stopped,hadSession);
  assert.equal(h.states.at(-1),'offline');
  assert.equal(h.timers.some(t=>t.active),false);
  assert.equal(await h.p.deliverPresenceFix(h.fix),false);
  assert.equal(await h.p.heartbeatPresence(),false);
  const previous=h.calls.length;
  // A new, deliberate start remains possible; it must not auto-resume when
  // backgrounding, but a subsequent explicit consent can recover a pending ID.
  assert.equal(await h.p.startPresence(true),true);
  assert.equal(h.calls.slice(previous).filter(c=>c.path.endsWith('/online')).length,1);
  assert.equal(await h.p.stopPresence(),true);
  assert.equal(h.record(),null);
});

for(const [name,hadSession,reserved,action] of cases) test(`uninterrupted ${name} after the same delayed local read succeeds once`,{timeout:2000},async()=>{
  const h=fixture();
  if(hadSession)assert.equal(await h.p.startPresence(true),true);
  const delayed=h.delayNextReadAfterWrite(reserved);
  const running=action(h);
  await delayed.entered.promise;
  const before=h.calls.length;
  delayed.release.resolve();
  assert.equal(await running,true);
  assert.deepEqual(h.calls.slice(before).map(c=>c.path),[`/driver/presence/${name}`]);
  assert.equal(await h.p.stopPresence(),true);
  assert.equal(h.record(),null);
});
