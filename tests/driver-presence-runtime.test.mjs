import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { CLIENT_BUILD, clientUpdateRequired, configureApiModeRevision, subscribeClientUpdate } from '../src/api-client.ts';
import { subscribeModeChanged } from '../src/api-signals.ts';
const state={store:new Map(),calls:[],id:0};globalThis.__presenceRuntimeTest=state;
const originalFetch=globalThis.fetch;
const modules={
  './api':`const n=globalThis.__presenceRuntimeTest;export const API_URL='https://example.test';export class ApiError extends Error{constructor(m,s,f,r){super(m);this.reference=r;}};
    export const storage={get:async(key)=>n.store.get(key)??null,set:async(key,value)=>{if(value===null)n.store.delete(key);else n.store.set(key,value);}};`,
  './phone/client':`import { createHash } from 'node:crypto';const n=globalThis.__presenceRuntimeTest;
    export const keyValue={};export const digest=async(value)=>createHash('sha256').update(value).digest('hex');
    export const newUuid=()=>\`00000000-0000-4000-8000-\${String(++n.id).padStart(12,'0')}\`;`,
  './phone/command':`export const stableDeviceId=async()=> '00000000-0000-4000-8000-000000000099';`,
};
const hooks=registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.endsWith('/src/driver-presence-runtime.ts')) {
    if(specifier in modules)return {url:'presence-runtime:'+specifier,shortCircuit:true};
    if(specifier==='./driver-presence')return {url:new URL('../src/driver-presence.ts',import.meta.url).href,shortCircuit:true};
  }
  return next(specifier,context);
},load(url,context,next){if(url.startsWith('presence-runtime:'))return {format:'module',source:modules[url.slice(17)],shortCircuit:true};return next(url,context);}});
try {
  globalThis.fetch=async(url,options)=>{state.calls.push({url,options});
    const body=url.endsWith('/online')?{sessionId:'00000000-0000-4000-8000-000000000088',leaseUntil:Date.now()+60000}:
      url.endsWith('/location')?{accepted:true}:{state:'offline',ok:true};
    return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});};
  const runtime=await import('../src/driver-presence-runtime.ts');
  const ownScope=createHash('sha256').update('synthetic-account').digest('hex');
  const deviceId='00000000-0000-4000-8000-000000000099';
  state.store.set('token','synthetic-account');
  for(const commandId of [deviceId, [deviceId]]) {
    state.store.set('wind.presence.context',JSON.stringify({version:1,scope:ownScope,deviceId,consentVersion:1,heartbeatSeq:0,locationSeq:0,pending:{kind:'online',commandId}}));
    await runtime.validatePresenceContextOnLaunch();
    assert.equal(state.store.has('wind.presence.context'),typeof commandId==='string','only a string command ID survives launch');
  }
  state.store.set('token','synthetic-account');state.store.set('wind.presence.context','{broken');
  await runtime.validatePresenceContextOnLaunch();assert.equal(state.store.has('wind.presence.context'),false);assert.equal(state.calls.length,0,'launch never resumes or sends a request');
  const scope=createHash('sha256').update('another-account').digest('hex');
  state.store.set('wind.presence.context',JSON.stringify({version:1,scope,deviceId:'00000000-0000-4000-8000-000000000099',consentVersion:1,heartbeatSeq:0,locationSeq:0}));
  await runtime.validatePresenceContextOnLaunch();assert.equal(state.store.has('wind.presence.context'),false,'another account cannot retain the old envelope');
  assert.equal(await runtime.startPresence(true),true);assert.equal(state.calls.filter(x=>x.url.endsWith('/online')).length,1);
  const stored=state.store.get('wind.presence.context');assert.ok(stored&&!stored.includes('synthetic-account'),'stored envelope contains no bearer token');
  assert.equal(await runtime.deliverPresenceFix({timestamp:Date.now(),coords:{latitude:31.9,longitude:35.2,accuracy:10}}),true);
  const seen=[];const unsubscribe=runtime.subscribePresenceError(value=>seen.push(value));
  const fetchOk=globalThis.fetch;const reference='0123abcd-0000-4000-8000-000000000002';
  globalThis.fetch=async()=>new Response(JSON.stringify({error:'server_error',reference}),{status:500,headers:{'Content-Type':'application/json'}});
  assert.equal(await runtime.heartbeatPresence(),false);globalThis.fetch=fetchOk;unsubscribe();
  const failure=seen.findLast(value=>value);assert.equal(failure?.message,'server_error');assert.equal(failure?.reference,reference,'a logged 5xx keeps its reference for the driver card');
  // CL-02: raw presence fetch sends X-Wind-Client on all calls, X-Wind-Mode-Revision on POST only, and surfaces 409/426 signals.
  configureApiModeRevision(4);
  state.calls.length=0;
  state.store.set('token','synthetic-account');
  await runtime.stopPresence();
  assert.equal(await runtime.startPresence(true),true);
  const statusCall=state.calls.find(x=>x.url.endsWith('/driver/presence'));
  const onlineCall=state.calls.find(x=>x.url.endsWith('/online'));
  assert.equal(statusCall.options.headers['X-Wind-Client'],String(CLIENT_BUILD),'GET sends X-Wind-Client');
  assert.equal(statusCall.options.headers['X-Wind-Mode-Revision'],undefined,'GET omits X-Wind-Mode-Revision');
  assert.equal(onlineCall.options.headers['X-Wind-Client'],String(CLIENT_BUILD),'POST sends X-Wind-Client');
  assert.equal(onlineCall.options.headers['X-Wind-Mode-Revision'],'4','POST sends X-Wind-Mode-Revision when configured');
  let modeSignals=0;const unsubMode=subscribeModeChanged(()=>modeSignals++);
  globalThis.fetch=async()=>new Response(JSON.stringify({error:'mode_changed'}),{status:409,headers:{'Content-Type':'application/json'}});
  assert.equal(await runtime.heartbeatPresence(),false);
  assert.equal(modeSignals,1,'409 mode_changed fires noteModeChanged');
  unsubMode();
  configureApiModeRevision(undefined);
  globalThis.fetch=fetchOk;
  state.calls.length=0;
  assert.equal(await runtime.startPresence(true),true);
  assert.equal(state.calls.find(x=>x.url.endsWith('/online')).options.headers['X-Wind-Mode-Revision'],undefined,'POST omits X-Wind-Mode-Revision when undefined');
  let updateSignals=0;const unsubUpdate=subscribeClientUpdate(()=>updateSignals++);
  globalThis.fetch=async()=>new Response(JSON.stringify({error:'client_update_required'}),{status:426,headers:{'Content-Type':'application/json'}});
  assert.equal(await runtime.heartbeatPresence(),false);
  assert.equal(clientUpdateRequired(),true,'426 client_update_required flips client update flag');
  assert.equal(updateSignals,1);
  unsubUpdate();
  globalThis.fetch=fetchOk;
  state.store.delete('token');assert.equal(await runtime.stopPresence(),false);assert.equal(state.store.has('wind.presence.context'),false);
  console.log('WP07 presence runtime: cold-launch cleanup, account binding, secure envelope and logout passed');
} finally {configureApiModeRevision(undefined);globalThis.fetch=originalFetch;hooks.deregister();delete globalThis.__presenceRuntimeTest;}
