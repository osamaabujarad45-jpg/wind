import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { CLIENT_BUILD, clientUpdateRequired, configureApiModeRevision, subscribeClientUpdate } from '../src/api-client.ts';
import { subscribeModeChanged } from '../src/api-signals.ts';
const native = { store:new Map(), writes:[], deletes:[], registered:true, foreground:false, starts:[], stops:0, fail:false, backgroundEnabled:true, readHook:null, writeHook:null };
const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let now=originalNow();Date.now=()=>now;
const performanceDescriptor=Object.getOwnPropertyDescriptor(globalThis,'performance');
Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>now}});
globalThis.__windNative = native;
const modules = {
  'react-native': `export const Platform={OS:'android'};`,
  'expo-location': `const n=globalThis.__windNative;export const Accuracy={High:6};export const ActivityType={AutomotiveNavigation:2};
    export const hasStartedLocationUpdatesAsync=async()=>{n.statusReads=(n.statusReads??0)+1;if(n.statusFail)throw Error('status read failed');return n.registered;};
    export async function startLocationUpdatesAsync(task,options){n.starts.push({task,options});if(n.blockStart)await n.blockStart;if(n.fail)throw Error('Native start failed');n.registered=true;n.foreground=true;}
    export async function stopLocationUpdatesAsync(){n.stops++;n.registered=false;n.foreground=false;}`,
  'expo-task-manager': `export const isTaskDefined=()=>false;export function defineTask(name,task){globalThis.__windNative.task=task;}`,
  'expo-crypto': `let n=0;export const randomUUID=()=>\`synthetic-\${++n}\`;`,
  'expo-constants': `export default {get expoConfig(){return {extra:{backgroundLocationEnabled:globalThis.__windNative.backgroundEnabled}}}};`,
  'expo-secure-store': `const n=globalThis.__windNative;export const AFTER_FIRST_UNLOCK=8;
    export const getItemAsync=async key=>{const value=n.store.get(key)??null;return n.readHook?await n.readHook(key,value):value;};
    export const setItemAsync=async(key,value,options)=>{n.writes.push({key,options});n.store.set(key,value);if(n.writeHook)await n.writeHook(key,value);};
    export const deleteItemAsync=async key=>{n.deletes.push(key);n.store.delete(key)};`,
  './api': `export const API_URL='https://example.test';`,
};
const hooks=registerHooks({
  resolve(specifier,context,next){
    if(context.parentURL?.endsWith('/src/background-location.ts')) {
      if(specifier in modules)return {url:'wind-test:'+specifier,shortCircuit:true};
      if(specifier==='./location-delivery')return {url:new URL('../src/location-delivery.ts',import.meta.url).href,shortCircuit:true};
      if(specifier==='./active-gps-session')return {url:new URL('../src/active-gps-session.ts',import.meta.url).href,shortCircuit:true};
      if(specifier==='./driver-location-diagnostics')return {url:new URL('../src/driver-location-diagnostics.ts',import.meta.url).href,shortCircuit:true};
    }
    return next(specifier,context);
  },
  load(url,context,next){if(url.startsWith('wind-test:'))return {format:'module',source:modules[url.slice(10)],shortCircuit:true};return next(url,context);},
});
try {
  const location=await import('../src/background-location.ts');
  native.store.set('token','current-driver');
  native.store.set('wind.tracking',JSON.stringify({id:'restored',token:'current-driver',actor:2,orderId:3}));
  assert.equal(await location.backgroundLocationState(),'off','restored task registration is not current-launch authority');
  // UX-05 support diagnostics read only the stored metadata, and only for the same driver, order and token.
  native.store.set('wind.tracking.receipt',JSON.stringify({id:'restored',lastSentAt:now,fixAt:now-1000,acknowledgedAt:now}));
  const own=await location.backgroundLocationDiagnostics(2,3);
  assert.equal(own.registration,'registered');
  assert.equal(own.lastAcceptedFixAt,now-1000);
  assert.equal(own.requested,false,'a restored registration is not a current tracking request');
  for(const [actor,orderId,label] of [[9,3,'another driver'],[2,8,'another order']]){
    const other=await location.backgroundLocationDiagnostics(actor,orderId);
    assert.equal(other.lastAcceptedFixAt,null,label);assert.equal(other.registration,'unknown',label);assert.equal(other.requested,false,label);
  }
  native.store.set('token','someone-else');
  assert.equal((await location.backgroundLocationDiagnostics(2,3)).lastAcceptedFixAt,null,'a changed token sees no receipt');
  native.store.set('token','current-driver');
  native.statusFail=true;now+=3000;
  assert.equal((await location.backgroundLocationDiagnostics(2,3)).registration,'unknown','an unreadable task status reads unknown');
  native.statusFail=false;native.store.delete('wind.tracking.receipt');now+=3000;
  let coldRequests=0;
  globalThis.fetch=async()=>{coldRequests++;return new Response('{}');};
  await native.task({data:{locations:[{timestamp:now,coords:{latitude:32,longitude:35}}]}});
  assert.equal(coldRequests,0,'restored headless context cannot upload before current-launch authority');
  assert.equal(native.store.has('wind.tracking'),false,'restored context is removed');
  native.registered=true;
  // Expo restores task registration before its foreground service can be started after process replacement.
  await location.startBackgroundLocation(2,3);
  assert.ok(!native.writes.some(write=>write.key==='token'),'starting tracking never rewrites the session token');
  assert.equal(native.writes.find(write=>write.key==='wind.tracking').options.keychainAccessible,8);
  assert.equal(native.foreground,true,'A restored task must restart its missing foreground service');
  assert.equal(native.starts.length,1);
  assert.equal(native.starts[0].options.foregroundService.killServiceOnDestroy,false);
  const context=native.store.get('wind.tracking');
  native.foreground=false;
  await location.startBackgroundLocation(2,3);
  assert.equal(native.foreground,true,'Reopening must refresh native registration, even when hasStarted is true');
  assert.equal(native.store.get('wind.tracking'),context,'Reconciliation keeps the same assignment authority');
  await location.stopBackgroundLocation();
  assert.equal(native.foreground,false);assert.equal(native.store.has('wind.tracking'),false);
  native.backgroundEnabled=undefined;native.registered=false;native.foreground=false;
  const startsBeforeMissingFlag=native.starts.length,readsBeforeMissingFlag=native.statusReads??0;
  await location.startBackgroundLocation(2,6);
  assert.equal(native.starts.length,startsBeforeMissingFlag+1,'a missing capability flag keeps background tracking enabled');
  await location.backgroundLocationState();
  assert.ok((native.statusReads??0)>readsBeforeMissingFlag,'enabled builds may inspect task registration');
  await location.stopBackgroundLocation();
  native.backgroundEnabled=false;native.registered=false;native.foreground=false;native.store.set('token','standard-driver');
  const startsBeforeForegroundFallback=native.starts.length;
  await location.startBackgroundLocation(2,7);
  assert.equal(native.starts.length,startsBeforeForegroundFallback,'standard build never registers background updates');
  assert.equal(await location.backgroundLocationState(),'starting','foreground-only authority reports a starting state');
  const readsBeforeForegroundDiagnostics=native.statusReads??0;
  const foregroundDiagnostics=await location.backgroundLocationDiagnostics(2,7);
  assert.equal(foregroundDiagnostics.registration,'not_applicable');
  assert.equal(foregroundDiagnostics.foregroundService,'not_applicable');
  assert.equal(foregroundDiagnostics.nextRetry,'fresh_fix');
  assert.equal(native.statusReads??0,readsBeforeForegroundDiagnostics,'foreground-only diagnostics skip task registration reads');
  let foregroundPosts=0,foregroundBody;
  globalThis.fetch=async (_url,options)=>{foregroundPosts++;foregroundBody=JSON.parse(options.body);return new Response(JSON.stringify({accepted:true}));};
  await location.deliverForegroundDriverFix({timestamp:Date.now(),coords:{latitude:32,longitude:35,accuracy:10}});
  assert.equal(foregroundPosts,1,'foreground fallback reaches the server through the shared delivery path');
  assert.equal(JSON.parse(native.store.get('wind.tracking')).orderId,7);
  assert.equal(foregroundBody.latitude,32);
  const answer=async(status,body='{}')=>{now+=15000;globalThis.fetch=async()=>{if(!status)throw Error('offline');return new Response(body,{status});};
    await location.deliverForegroundDriverFix({timestamp:now,coords:{latitude:32,longitude:35,accuracy:10}});return location.backgroundLocationState();};
  assert.equal(await answer(0),'starting','a send that never left keeps the authority');
  assert.equal(await answer(503),'starting','so does a server fault');
  for(const status of [401,403,409])assert.equal(await answer(status,'<html>Sign in to this network</html>'),'starting','a page from anything in between never ends it');
  assert.equal(await answer(403,'{"error":"forbidden"}'),'off','a refusal by the server ends it');
  // One effect closes and the next opens in the same tick: the old stop must not take the new authority with it.
  await location.startBackgroundLocation(2,7);
  const closing=location.stopBackgroundLocation(),opening=location.startBackgroundLocation(2,8);
  await closing;assert.equal(await opening,true);
  assert.equal(await location.backgroundLocationState(),'starting');
  assert.equal(JSON.parse(native.store.get('wind.tracking')).orderId,8);
  await location.stopBackgroundLocation();
  native.backgroundEnabled=true;
  native.store.delete('token');await location.startBackgroundLocation(2,3);assert.equal(native.starts.length,3,'No session cannot restart location');
  native.store.set('token','next-driver');native.fail=true;
  await assert.rejects(location.startBackgroundLocation(2,3),/Native start failed/);
  assert.equal(native.store.has('wind.tracking'),false,'Failed registration cannot retain upload authority');
  native.fail=false;
  await location.startBackgroundLocation(2,3);
  const fix={timestamp:Date.now(),coords:{latitude:32,longitude:35,accuracy:10}};
  let requests=0;
  globalThis.fetch=async()=>{requests++;return new Response(JSON.stringify({ok:true,accepted:true}));};
  await native.task({data:{locations:[{...fix,mocked:true}]}});
  assert.equal(requests,0,'Android-reported mock fixes never leave the device');
  globalThis.fetch=async()=>new Response(JSON.stringify({ok:true,accepted:false}));
  await native.task({data:{locations:[fix]}});
  assert.equal(await location.backgroundLocationState(),'starting','Ignored upload cannot claim native GPS sharing');
  globalThis.fetch=async()=>new Response(JSON.stringify({ok:true,accepted:true}));
  now+=15000;
  await native.task({data:{locations:[{...fix,timestamp:now}]}});
  assert.equal(await location.backgroundLocationState(),'sharing','Accepted upload confirms native GPS sharing');
  now-=60_000;
  assert.equal(await location.backgroundLocationState(),'starting','A clock rewind cannot make an old receipt look current');
  now+=90_000;
  // The captain leaves the app while a repeated start is under way: the start declines, the live background service stays.
  const shared=await location.backgroundLocationState(),live=native.store.get('wind.tracking');
  assert.equal(await location.startBackgroundLocation(2,3,undefined,()=>false),false);
  let asked=0;assert.equal(await location.startBackgroundLocation(2,3,undefined,()=>++asked<2),false);
  assert.notEqual(shared,'off');assert.equal(await location.backgroundLocationState(),shared,'a declined start does not end live tracking');
  assert.equal(native.store.get('wind.tracking'),live);
  const startsBeforeBlocked=native.starts.length;let release; native.blockStart=new Promise(resolve=>{release=resolve;});
  const starting=location.startBackgroundLocation(2,3);
  while(native.starts.length===startsBeforeBlocked) await new Promise(resolve=>setImmediate(resolve));
  const stopping=location.stopBackgroundLocation();
  requests=0; globalThis.fetch=async()=>{requests++;return new Response(JSON.stringify({accepted:true}));};
  const callback=native.task({data:{locations:[{...fix,timestamp:now}]}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,0,'stop immediately revokes upload authority while native registration is pending');
  release(); await starting; await stopping; await callback; native.blockStart=null;
  assert.equal(native.store.has('wind.tracking'),false);
  // CL-03: stale SecureStore read cannot repopulate readCache after a newer write/invalidate.
  let releaseOldRead, oldReadStarted;
  const oldReadEntered = new Promise(resolve => { oldReadStarted = resolve; });
  let interceptOldContext = true;
  native.store.set('token','current-driver');
  native.store.set('wind.tracking',JSON.stringify({id:'old-id',token:'current-driver',actor:2,orderId:3}));
  now += 3_000;
  native.readHook = async (key, value) => {
    if (key === 'wind.tracking' && interceptOldContext) {
      interceptOldContext = false;
      oldReadStarted();
      await new Promise(resolve => { releaseOldRead = resolve; });
      return value;
    }
    return value;
  };
  const staleDiag = location.backgroundLocationDiagnostics(2, 3);
  await oldReadEntered;
  assert.equal(await location.startBackgroundLocation(2, 9), true);
  releaseOldRead();
  await staleDiag;
  native.readHook = null;
  const freshDiag = await location.backgroundLocationDiagnostics(2, 9);
  assert.equal(freshDiag.registration, 'registered', 'fresh context (order 9) is read instead of stale cached order 3');
  await location.stopBackgroundLocation();
  // CL-03: post-write rollback deletes CONTEXT when generation matches, and never deletes when a newer stop bumped generation.
  let postWriteValid = true;
  native.writeHook = async key => {
    if (key === 'wind.tracking') postWriteValid = false;
  };
  assert.equal(await location.startBackgroundLocation(2, 10, undefined, () => postWriteValid), false);
  native.writeHook = null;
  assert.equal(native.store.has('wind.tracking'), false, 'failed post-write check rolls back orphaned CONTEXT');
  assert.equal(await location.backgroundLocationState(), 'off');
  // B1: leaving the app mid-restart while tracking is ALREADY live must NOT delete CONTEXT or drop fixes.
  assert.equal(await location.startBackgroundLocation(2, 10), true);
  const liveBeforeMidRestart = native.store.get('wind.tracking');
  let liveValid = true;
  native.writeHook = async key => { if (key === 'wind.tracking') liveValid = false; };
  assert.equal(await location.startBackgroundLocation(2, 10, undefined, () => liveValid), false);
  native.writeHook = null;
  assert.equal(native.store.get('wind.tracking'), liveBeforeMidRestart, 'mid-restart backgrounding preserves live CONTEXT');
  let livePostCount = 0;
  globalThis.fetch = async () => { livePostCount++; return new Response(JSON.stringify({ accepted: true })); };
  now += 15_000;
  await native.task({ data: { locations: [{ ...fix, timestamp: now }] } });
  assert.equal(livePostCount, 1, 'live tracking still uploads fixes after a declined mid-restart');
  await location.stopBackgroundLocation();
  let pendingStop = null;
  const deletesBeforeRace = native.deletes.length;
  native.writeHook = async key => {
    if (key === 'wind.tracking') {
      native.writeHook = null;
      pendingStop = location.stopBackgroundLocation();
    }
  };
  assert.equal(await location.startBackgroundLocation(2, 11), false);
  await pendingStop;
  assert.deepEqual(native.deletes.slice(deletesBeforeRace), ['wind.tracking', 'wind.tracking.receipt'], 'stale start with changed generation never deletes CONTEXT itself');
  // CL-02: /api/location sends X-Wind-Client + captured X-Wind-Mode-Revision and triggers 409/426 signals.
  native.backgroundEnabled = false;
  configureApiModeRevision(7);
  await location.startBackgroundLocation(2, 12);
  let sentHeaders;
  globalThis.fetch = async (_url, options) => { sentHeaders = options.headers; return new Response(JSON.stringify({ accepted: true })); };
  now += 15_000;
  await location.deliverForegroundDriverFix({ timestamp: now, coords: { latitude: 32, longitude: 35, accuracy: 10 } });
  assert.equal(sentHeaders['X-Wind-Client'], String(CLIENT_BUILD));
  assert.equal(sentHeaders['X-Wind-Mode-Revision'], '7');
  let modeSignals = 0; const unsubMode = subscribeModeChanged(() => modeSignals++);
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'mode_changed' }), { status: 409 });
  now += 15_000;
  await location.deliverForegroundDriverFix({ timestamp: now, coords: { latitude: 32, longitude: 35, accuracy: 10 } });
  assert.equal(modeSignals, 1, '/api/location 409 mode_changed triggers noteModeChanged');
  unsubMode();
  await location.startBackgroundLocation(2, 12);
  let updateSignals = 0; const unsubUpdate = subscribeClientUpdate(() => updateSignals++);
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'client_update_required' }), { status: 426 });
  now += 15_000;
  await location.deliverForegroundDriverFix({ timestamp: now, coords: { latitude: 32, longitude: 35, accuracy: 10 } });
  assert.equal(clientUpdateRequired(), true, '/api/location 426 client_update_required triggers noteClientUpdateRequired');
  assert.equal(updateSignals, 1);
  unsubUpdate();
  configureApiModeRevision(undefined);
  console.log('PASS restored native task restarts its foreground service; authority, logout and start failure remain safe');
} finally {configureApiModeRevision(undefined);Date.now=originalNow;if(performanceDescriptor)Object.defineProperty(globalThis,'performance',performanceDescriptor);else delete globalThis.performance;globalThis.fetch=originalFetch;hooks.deregister();delete globalThis.__windNative;}
