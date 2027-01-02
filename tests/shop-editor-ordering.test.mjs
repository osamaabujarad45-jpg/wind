// Deterministic request completions, actual ShopEditor/useApi/QtyControl bodies, no phone or external network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as edit from '../src/shop-edit.ts';
import { copy } from '../src/copy.ts';

const source = path => readFileSync(new URL('../'+path, import.meta.url), 'utf8');
const witness = new Map();
function compiled(path, name) {
  const key=path+':'+name;
  if (!witness.has(key)) {
    const code=source(path), parsed=ts.createSourceFile(path,code,ts.ScriptTarget.Latest,true,path.endsWith('tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
    const fn=parsed.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);
    assert.ok(fn,'actual function: '+name);
    const text=fn.getText(parsed).replace(/^export\s+/,'');
    witness.set(key,new vm.Script(ts.transpileModule(text+'\nmodule.exports='+name+';',{
      compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
    }).outputText,{filename:path}));
  }
  return ctx=>{const mod={exports:{}};witness.get(key).runInNewContext({module:mod,...ctx});return mod.exports};
}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let ok,fail;const p=new Promise((a,b)=>{ok=a;fail=b});return {p,ok,fail}};
const depsEqual=(a,b)=>a?.length===b.length&&b.every((v,i)=>Object.is(v,a[i]));
function hooks(){
  let slots=[],c=0,effects=[],dirty=false,disposed=false,focused=true;
  const useEffect=(fn,deps)=>{const i=c++;if(!depsEqual(slots[i]?.deps,deps)){const before=slots[i]?.cleanup;slots[i]={deps};effects.push(()=>{before?.();slots[i].cleanup=fn()})}};
  const api={useRef(x){const i=c++;return slots[i]??=( {current:x} )},
    useState(x){const i=c++;if(!(i in slots))slots[i]=typeof x==='function'?x():x;return [slots[i],f=>{if(disposed)return;const n=typeof f==='function'?f(slots[i]):f;if(!Object.is(n,slots[i])){slots[i]=n;dirty=true}}]},
    useEffect,useLayoutEffect:useEffect,useFocusEffect(fn){const i=c++;if(slots[i]?.fn!==fn){const prior=slots[i]?.cleanup;slots[i]={kind:'focus',fn};effects.push(()=>{prior?.();if(focused)slots[i].cleanup=fn()})}},
    useCallback(fn,deps){const i=c++;if(!depsEqual(slots[i]?.deps,deps))slots[i]={deps,fn};return slots[i].fn}};
  return {api,render(fn){for(let i=0;i<7;i++){c=0;dirty=false;const result=fn();effects.splice(0).forEach(f=>f());if(!dirty)return result}throw Error('render loop')},blur(){focused=false;for(const s of slots)if(s?.kind==='focus'){s.cleanup?.();s.cleanup=undefined}},focus(){focused=true;for(const s of slots)if(s?.kind==='focus')s.cleanup=s.fn()},dispose(){disposed=true;for(const s of slots)s?.cleanup?.();effects=[]}};
}
const React={createElement:(type,props,...children)=>({type,props:props??{},children})};
function find(tree,pred){if(tree==null||typeof tree!=='object')return;if(Array.isArray(tree)){for(const i of tree){const n=find(i,pred);if(n)return n}return}if(pred(tree))return tree;for(const child of tree.children??[]){const n=find(child,pred);if(n)return n}}
const button=(t,name)=>find(t,n=>n.type==='Button'&&n.props.title===name);
const field=t=>find(t,n=>n.type==='Field');
const qty=t=>find(t,n=>n.type==='QtyControl');
const txt=t=>t==null?'':Array.isArray(t)?t.map(txt).join(''):typeof t!=='object'?String(t):txt(t.children);
const order=(note,revision=1,q=1000,version=8)=>({id:2,updatedAt:1000,customerId:8,service:'shop',status:'requested',
  ...(version===null?{}:{recovery:{schemaVersion:1,version,assignmentEpoch:null}}),
  measuredScope:{resource:'full detail'},dropoffNote:note,shop:{role:'customer',canEditLines:true,basketRevision:revision,
    lines:[{id:1,itemId:1,qtyMilli:q,policy:'remove',nameEn:'Synthetic tea'}]}});
class ApiError extends Error{}
const routeSource=source('src/order-announcements.ts'),routeParsed=ts.createSourceFile('order-announcements.ts',routeSource,ts.ScriptTarget.Latest,true);
const routeDeclaration=routeParsed.statements.flatMap(s=>ts.isVariableStatement(s)?[...s.declarationList.declarations]:[]).find(d=>d.name.getText(routeParsed)==='orderDetailPath');
assert.ok(routeDeclaration?.initializer);
const routeExpr=ts.transpileModule('module.exports='+routeDeclaration.initializer.getText(routeParsed),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const routeModule={exports:{}};vm.runInNewContext(routeExpr,{module:routeModule});const detail=routeModule.exports(2);
async function fixture({lang='en',version=8}={}){
 const cp=copy[lang],ownerHooks=hooks(),editorHooks=hooks(),requests=[],timers=new Map();let t=0,epoch=1,success=0,path=detail;
 const api=(path,body)=>{const d=deferred();requests.push({path,body,...d});return d.p};
 const apiSessionRevision=()=>epoch;
 const isSessionStale=compiled('src/api.ts','isSessionStale')({apiSessionRevision});
 const shouldKeepApiResult=compiled('src/api.ts','shouldKeepApiResult')({});
 const retainedOrder=compiled('src/api.ts','retainedOrder')({lastKnownOrder(){}});
 const fetcher=compiled('src/api.ts','useApi')({...ownerHooks.api,api,ApiError,apiSessionRevision,bindSessionReset:()=>()=>{},
   isSessionStale,shouldKeepApiResult,retainedOrder,offlineOrder:x=>x,watchOrderWithdrawal:()=>()=>{},
   errorCode:e=>e.message,terminal:()=>false,nextPollDelayMs:x=>x,
   subscribeReached:()=>()=>{},forgetOrder(){},keepOrders(){},orderPath:/^$/,MAX_OFFLINE_BACKOFF_MS:20_000,
   AppState:{addEventListener:()=>({remove(){}})},serializedPayload:JSON.stringify,setTimeout:f=>{timers.set(++t,f);return t},clearTimeout:n=>timers.delete(n)});
 const owner=()=>ownerHooks.render(()=>fetcher(path,4000));
 const draw=compiled('src/shop-ui.tsx','ShopEditor')({...editorHooks.api,React,...edit,api,ApiError,apiSessionRevision,
   View:'View',Field:'Field',QtyControl:'QtyControl',Row:'Row',Button:'Button',Txt:'Txt',ErrorText:'ErrorText',
   useCopy:()=>({c:cp,language:lang,err:e=>e.message}),haptic:{success(){success++}},isolate:s=>s,lineName:l=>l.nameEn});
 const ui=()=>{const current=owner();return editorHooks.render(()=>draw({order:current.data,onReload:current.reload}))};
 const poll=()=>{const [id,run]=[...timers][0]??[];assert.ok(run,'real useApi registered next poll');timers.delete(id);return run()};
 owner();assert.equal(requests[0].path,detail);requests[0].ok(order('Landmark A',1,1000,version));await turn();owner();
 return {ui,owner,requests,cp,poll,open(){button(ui(),cp.shopEditOrder).props.onPress();return ui()},type(s){field(ui()).props.onChangeText(s);return ui()},
  save(){return button(ui(),cp.save).props.onPress()},setSession(n){epoch=n},unmount(){editorHooks.dispose()},blur(){editorHooks.blur()},refocus(){editorHooks.focus()},setPath(s){path=s;return owner()},
  end(){editorHooks.dispose();ownerHooks.dispose()},get success(){return success}};
}
function assertFull(request){assert.equal(request.path,detail);assert.equal(request.body,undefined);assert.match(request.path,/capacityProtocol=1/);assert.match(request.path,/recoveryProtocol=1/);assert.match(request.path,/liveProtocol=1/)}
test('route wires only the focused full-detail reload into the customer editor',()=>{
 const route=source('src/app/order/[id].tsx'),view=source('src/shop-ui.tsx');
 assert.match(route,/<ShopCustomerPanel[^\n]+onReload=\{reload\}/);assert.doesNotMatch(route,/<ShopCustomerPanel[^\n]+onChange=/);assert.match(view,/<ShopEditor[^\n]+onReload=\{onReload\}/);
 assert.match(view,/<ShopEditor[^\n]+apiSessionRevision\(\)/);
});
for(const lang of ['en','ar']){
 test(lang+': a late success never replaces a published newer poll; equal wall times and intact detail metadata',async()=>{
  const f=await fixture({lang});try {
   f.open();f.type('My B');const post=f.save();const poll=f.poll();assertFull(f.requests[2]);const newer=order('Peer C',2,3000,12);f.requests[2].ok(newer);await poll;assert.equal(f.owner().data,newer);
   f.requests[1].ok({...order('My B',1,1000,null),measuredScope:null});await turn();
   assert.equal(f.owner().data,newer);assert.equal(f.success,1);assertFull(f.requests[3]);const newerAgain=order('Peer D',2,3000,13);
   f.owner().setData(newerAgain);f.requests[3].ok(newer);await post;assert.equal(f.owner().data,newerAgain,'older reload lost its generation');
   assert.equal(f.owner().data.recovery.version,13);assert.equal(f.owner().data.measuredScope.resource,'full detail');assert.ok(button(f.ui(),f.cp.shopEditOrder));
  }finally{f.end()}
 });
 test(lang+': delayed conflict reload loses to newer canonical state; retry uses what was explicitly displayed',async()=>{
  const f=await fixture({lang});try {
   f.open();f.type('My C');const pending=f.save();f.requests[1].fail(new ApiError('order_changed'));await turn();assertFull(f.requests[2]);
   const newest=order('Newest D',2,3000,13);f.owner().setData(newest);f.requests[2].ok(order('Older B',1,1000,11));await pending;
   assert.equal(f.owner().data,newest);assert.equal(field(f.ui()).props.value,'My C');assert.match(txt(f.ui()),/Newest D/);
   const retry=f.save();assert.equal(f.requests[3].body.expectedDropoffNote,'Newest D');assert.equal(f.requests[3].body.dropoffNote,'My C');
   f.requests[3].fail(new ApiError('order_changed'));await turn();f.requests[4].ok(order('Peer E',2,3000,14));await retry;
   assert.match(txt(f.ui()),/Peer E/);assert.equal(field(f.ui()).props.value,'My C');
  }finally{f.end()}
 });
}
test('fields and steppers are disabled during save; queued stale input, Cancel and double tap are inert',async()=>{
 const f=await fixture();try{f.open();f.type('Typed B');const start=f.ui(),oldField=field(start),oldQty=qty(start),save=button(start,f.cp.save).props.onPress;
 const pending=save();const live=f.ui();assert.equal(field(live).props.disabled,true);assert.equal(qty(live).props.locked,true);assert.equal(button(live,f.cp.cancel).props.disabled,true);
 oldField.props.onChangeText('Should not enter');oldQty.props.onChange(4000);button(start,f.cp.cancel).props.onPress();await save();
 assert.equal(field(f.ui()).props.value,'Typed B');assert.equal(qty(f.ui()).props.qtyMilli,1000);assert.equal(f.requests.length,2);
 f.requests[1].fail(new ApiError('offline'));await turn();assertFull(f.requests[2]);f.requests[2].ok(order('Landmark A'));await pending;assert.equal(field(f.ui()).props.disabled,false);assert.equal(field(f.ui()).props.value,'Typed B');
 assert.equal(f.requests.length,3);assert.equal(f.success,0);
 }finally{f.end()}
});
test('failed conflict GET requires a read retry before a new write; failed post-ack GET does not resend',async()=>{
 const f=await fixture({version:null});try{f.open();f.type('My C');const p=f.save();f.requests[1].fail(new ApiError('order_changed'));await turn();
 f.requests[2].fail(new ApiError('offline'));await p;assert.equal(f.owner().data.dropoffNote,'Landmark A');assert.match(txt(f.ui()),/Landmark A/);
 assert.equal(button(f.ui(),f.cp.save).props.disabled,true);await f.save();assert.equal(f.requests.length,3);
 button(f.ui(),f.cp.retry).props.onPress();assertFull(f.requests[3]);f.requests[3].ok(order('Peer D',1,1000,null));await turn();
 assert.equal(field(f.ui()).props.value,'My C');assert.match(txt(f.ui()),/Peer D/);
 const again=f.save();assert.equal(f.requests[4].body.expectedDropoffNote,'Peer D');f.requests[4].ok(order('My C',1,1000,null));await turn();f.requests[5].fail(new ApiError('offline'));await again;
 assert.equal(f.success,1);assert.ok(button(f.ui(),f.cp.shopEditOrder));assert.equal(f.requests.filter(r=>r.body).length,2);
 }finally{f.end()}
});
test('retained route keeps single flight through blur/refocus until the old submission and canonical read settle',async()=>{
 const f=await fixture();try{f.open();f.type('Old request');const stale=field(f.ui()).props.onChangeText,old=f.save();f.blur();f.refocus();
 assert.equal(field(f.ui()).props.value,'Old request');assert.equal(field(f.ui()).props.disabled,true);await f.save();stale('Dropped queued event');
 assert.equal(f.requests.length,2);assert.equal(f.success,0);
 f.requests[1].ok(order('Old request'));await turn();assertFull(f.requests[2]);f.requests[2].ok(order('Peer after old',2,3000,13));await old;
 assert.equal(f.success,1);assert.ok(button(f.ui(),f.cp.shopEditOrder));f.open();f.type('New request');const current=f.save();
 assert.equal(f.requests[3].body.expectedDropoffNote,'Peer after old');
 f.requests[3].ok(order('New request'));await turn();assertFull(f.requests[4]);f.requests[4].ok(order('Latest state',2,3000,16));await current;
 assert.equal(f.success,2);assert.equal(f.owner().data.dropoffNote,'Latest state');
 }finally{f.end()}
});
for(const lang of ['en','ar']){
 for(const outcome of ['order_changed','offline'])test(lang+': failed pending edit during blur preserves typed note and same-basket quantities ('+outcome+')',async()=>{
  const f=await fixture({lang});try{
   f.open();f.type('My retained landmark');qty(f.ui()).props.onChange(2000);const old=f.save();f.blur();f.requests[1].fail(new ApiError(outcome));await old;
   assert.equal(f.requests.length,2,'no detached read');f.refocus();await turn();assertFull(f.requests[2]);const peer=outcome==='order_changed'?'Peer B':'Landmark A';
   f.requests[2].ok(order(peer,1,1000,10));await turn();
   assert.equal(field(f.ui()).props.value,'My retained landmark');assert.equal(qty(f.ui()).props.qtyMilli,2000);assert.equal(field(f.ui()).props.disabled,false);
   assert.match(txt(f.ui()),new RegExp(peer));assert.match(txt(f.ui()),new RegExp(outcome));assert.equal(f.requests.filter(r=>r.body).length,1);
   const retry=f.save();assert.equal(f.requests[3].body.expectedDropoffNote,peer);assert.equal(f.requests[3].body.lines[0].qtyMilli,2000);assert.equal(f.requests[3].body.basketRevision,1);
   f.requests[3].ok(order('My retained landmark',2,2000,11));await turn();f.requests[4].ok(order('My retained landmark',2,2000,11));await retry;assert.equal(f.success,1);
  }finally{f.end()}
 });
 test(lang+': failed old edit with changed basket keeps note but never rebases quantities',async()=>{
  const f=await fixture({lang});try{
   f.open();f.type('Separate note');qty(f.ui()).props.onChange(2000);const old=f.save();f.blur();f.requests[1].fail(new ApiError('order_changed'));await old;
   f.refocus();await turn();f.requests[2].ok(order('Peer new',2,3000,12));await turn();assert.equal(field(f.ui()).props.value,'Separate note');assert.equal(qty(f.ui()).props.qtyMilli,3000);
   const retry=f.save();assert.deepEqual(f.requests[3].body,{dropoffNote:'Separate note',expectedDropoffNote:'Peer new'});f.requests[3].ok(order('Separate note',2,3000,13));await turn();f.requests[4].ok(order('Separate note',2,3000,13));await retry;
  }finally{f.end()}
 });
 test(lang+': uncertain receipt actually applied; no repeat write when full detail already contains the intended values',async()=>{
  const f=await fixture({lang});try{
   f.open();f.type('Accepted despite lost reply');qty(f.ui()).props.onChange(2000);const p=f.save();f.blur();f.requests[1].fail(new ApiError('offline'));await p;
   f.refocus();await turn();f.requests[2].ok(order('Accepted despite lost reply',2,2000,10));await turn();
   assert.equal(field(f.ui()).props.value,'Accepted despite lost reply');assert.equal(qty(f.ui()).props.qtyMilli,2000);
   assert.equal(button(f.ui(),f.cp.save).props.disabled,true);await f.save();assert.equal(f.requests.filter(r=>r.body).length,1);
  }finally{f.end()}
 });
 test(lang+': consciously retyping original note after peer update is still authored (note-only and note+quantity)',async()=>{
  for(const withQty of [false,true]){const f=await fixture({lang});try{
   f.open();f.type('Mine B');if(withQty)qty(f.ui()).props.onChange(2000);const p=f.save();f.requests[1].fail(new ApiError('order_changed'));await turn();
   f.requests[2].ok(order('Peer C',1,1000,11));await p;f.type('Landmark A');
   assert.equal(field(f.ui()).props.value,'Landmark A');assert.match(txt(f.ui()),/Peer C/);assert.equal(button(f.ui(),f.cp.save).props.disabled,false);
   const retry=f.save();assert.equal(f.requests[3].body.dropoffNote,'Landmark A');assert.equal(f.requests[3].body.expectedDropoffNote,'Peer C');
   assert.equal(!!f.requests[3].body.lines,withQty);
   f.requests[3].ok(order('Landmark A',withQty?2:1,withQty?2000:1000,12));await turn();f.requests[4].ok(order('Landmark A',withQty?2:1,withQty?2000:1000,12));await retry;
  }finally{f.end()}}
 });
 test(lang+': native change accepted immediately before Save is used without waiting for render; queued old event stays inert',async()=>{
  const f=await fixture({lang});try{
   f.open();f.type('Rendered text');const ui=f.ui(),oldField=field(ui),oldQty=qty(ui);
   oldField.props.onChangeText('Latest accepted text');oldQty.props.onChange(2000);const p=button(ui,f.cp.save).props.onPress();
   assert.equal(f.requests[1].body.dropoffNote,'Latest accepted text');assert.equal(f.requests[1].body.lines[0].qtyMilli,2000);
   oldField.props.onChangeText('After save was locked');f.requests[1].fail(new ApiError('offline'));await turn();f.requests[2].ok(order('Landmark A'));await p;
   oldField.props.onChangeText('After lock released but stale');assert.equal(field(f.ui()).props.value,'Latest accepted text');assert.equal(qty(f.ui()).props.qtyMilli,2000);assert.equal(f.requests.filter(r=>r.body).length,1);
  }finally{f.end()}
 });
}
test('old failed read and acknowledgement after second blur cannot reopen/clear a newer visit',async()=>{
 const f=await fixture();try{
  f.open();f.type('Retained after old read');const p=f.save();f.requests[1].fail(new ApiError('order_changed'));await turn();assertFull(f.requests[2]);f.blur();f.refocus();await turn();assertFull(f.requests[3]);
  f.requests[3].ok(order('New peer',1,1000,15));await turn();assert.equal(field(f.ui()).props.value,'Retained after old read');assert.equal(field(f.ui()).props.disabled,false);
  f.type('Edited again');f.requests[2].ok(order('Stale peer',1,1000,14));await p;assert.equal(f.owner().data.dropoffNote,'New peer');assert.equal(field(f.ui()).props.value,'Edited again');
 }finally{f.end()}
});
for(const mode of ['unmount','session']){
 test(mode+': resolved or rejected POST cannot refresh the replacement account/order',async()=>{
  for(const outcome of ['ok','fail']){const f=await fixture();try{f.open();f.type('My B');const p=f.save();if(mode==='unmount')f.unmount();else f.setSession(2);
  if(outcome==='ok')f.requests[1].ok(order('My B'));else f.requests[1].fail(new ApiError('order_changed'));await p;
  assert.equal(f.requests.length,2);assert.equal(f.success,0);
  }finally{f.end()}}
 });
}
test('both native/accessibility stepper controls lock; unrelated catalogue counters stay active by default',()=>{
 const cp=copy.en;let presses=0;
 const draw=(locked)=>{const h=hooks(),f=compiled('src/shop-ui.tsx','QtyControl')({...h.api,React,useTheme:()=>({palette:{}}),
  useCopy:()=>({c:cp,row:'row'}),qtyLabel:()=> '1',WEIGHT_STEP:50,View:'View',Pressable:'Pressable',Text:'Text',Txt:'Txt',Ionicons:'Ionicons',
  AccessibilityInfo:{announceForAccessibility(){}},Platform:{OS:'web'},aloud:s=>s,haptic:{tap(){}},maxScale:2,face:{medium:'system'}});
  return h.render(()=>f({item:{byWeight:false},qtyMilli:1000,name:'Tea',locked,onChange:()=>presses++}))};
 const locked=draw(true),active=draw(undefined);for(const i of [0,2]){const n=locked.children[i];assert.equal(n.props.disabled,true);assert.equal(n.props.accessibilityState.disabled,true);n.props.onPress();assert.equal(presses,0)}
 active.children[2].props.onPress();assert.equal(presses,1);
});
