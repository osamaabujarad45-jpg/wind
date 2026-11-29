import assert from 'node:assert/strict';
import { requestBackgroundTracking } from '../src/background-permission.ts';
let calls=[];
const io={foreground:async()=>{calls.push('foreground');return true;},current:async()=>{calls.push('current');return {granted:false};},
  request:async()=>{calls.push('request');return {granted:true};},provider:async()=>{calls.push('provider');return {locationServicesEnabled:true,backgroundModeEnabled:true};},
  services:async()=>{calls.push('services');return true;}};
assert.equal(await requestBackgroundTracking(io),'granted');assert.deepEqual(calls,['foreground','current','request','provider']);
calls=[];assert.equal(await requestBackgroundTracking({...io,foreground:async()=>false}),'refused');assert.deepEqual(calls,['services'],'background permission is never requested without foreground authority');
calls=[];assert.equal(await requestBackgroundTracking({...io,foreground:async()=>false,services:async()=>false}),'device_off','location switched off on the phone has its own cause');
calls=[];assert.equal(await requestBackgroundTracking({...io,foreground:async()=>false,services:async()=>{throw new Error('no provider');}}),'refused','an unreadable services state never claims the phone is off');
calls=[];assert.equal(await requestBackgroundTracking({...io,request:async()=>{calls.push('request');return {granted:false};}}),'refused');assert.deepEqual(calls,['foreground','current','request']);
calls=[];assert.equal(await requestBackgroundTracking({...io,current:async()=>({granted:true}),provider:async()=>({locationServicesEnabled:true,backgroundModeEnabled:false})}),'unavailable','permission alone never claims background availability');
calls=[];assert.equal(await requestBackgroundTracking({...io,current:async()=>({granted:true}),provider:async()=>({locationServicesEnabled:false,backgroundModeEnabled:true})}),'device_off','provider off after the grant reads as device location off');
console.log('Background permission: explicit foreground prerequisite, refusal, device location off and provider status passed');
