// Exercise the booking screen's real quote state, footer control and submit callback.
// Only the clock, hooks, storage and transport are supplied by the fixture.
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { deadlineMilliseconds, noteResponseClock } from '../../src/api-clock.ts';
import { orderRequest } from '../../src/booking.ts';
import { copy } from '../../src/copy.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const ID2 = '00000000-0000-4000-8000-000000000002';
const START = Date.UTC(2026, 11, 21, 9);
const held = (expiry = START + 120000, price = 25, quoteId = ID) =>
  ({ quoteId, quoteExpiresAt: expiry, price, standard: true, closed: [], slow: [], minutes: 20 });
const clocks = () => ({ wall: START, mono: 0 });

export async function bookingQuoteHoldCases({ source, harness, check, pendingCommand }) {
  const ast = ts.createSourceFile('book.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let footer;
  function visit(node) {
    if (ts.isJsxAttribute(node) && node.name.getText(ast) === 'footer' && node.initializer?.expression?.getText(ast).includes('testID="booking-action"'))
      footer = node.initializer.expression.getText(ast);
    ts.forEachChild(node, visit);
  }
  visit(ast); assert.ok(footer);
  const slice = (a,b) => { const i=source.indexOf(a),j=source.indexOf(b,i); assert.ok(i>=0&&j>i);return source.slice(i,j); };
  const status = slice('  const quoting =','  // The quote\'s minutes') + slice('  const quoteFailure =','  const requestReason =');
  const guard = source.match(/^  const submitBlocked = [^\n]+;/m)[0];
  const summary = source.match(/^  const hasQuote = [^\n]+;/m)[0];
  const js = ts.transpileModule('globalThis.readScreen = () => {\n' + status + guard + '\n' + summary +
    '\nreturn { quoteFailed, smart, hasQuote, status: quoteFailed ? quoteFailure : null, footer: (' + footer + ').props.children }; };',
    { fileName:'hold.tsx',compilerOptions:{ target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,jsxFactory:'el' } }).outputText;
  const remaining = (clock,deadline,env) => deadlineMilliseconds(deadline,env,clock.wall,clock.mono);
  function display(clock,quote,lang='en',pending=null) {
    const log={refresh:0,submit:0,draws:0}, timers=new Map(), subs=new Set(), effects=[];
    let serial=0,idx=0,dirty=false, state;
    const c=copy[lang],ctx={
      isCustomer:true, pending, routeChosen:true,scopeIncomplete:false,parcelNeedsPin:false,quoted:{key:'current',quote},priceKey:'current',
      ready:true,available:true,locating:false,resolving:false,checking:false,routeClosedNow:false,error:'',busy:false,
      c,quoteRefusal:undefined,err:String,requote:()=>{log.refresh++},submit:()=>{log.submit++},requestTitle:'request',
      routeUnavailableMode:null,missingField:null,missingStop:null,keyboardInset:0,reviewDeferred:false,reviewing:true,
      View:'View',Button:'Button',el:(type,props,...children)=>({type,props:{...props,children:children[0]}}),
      deadlineMilliseconds:(d,e)=>remaining(clock,d,e),
      useState:()=>[0,()=>{dirty=true}], useEffect(fn,deps){const i=idx++;const old=effects[i];if(!old||!deps.every((v,k)=>v===old.deps[k])){old?.off?.();effects[i]={deps,off:fn()};}},
      setTimeout(fn,ms){const n=++serial;timers.set(n,{at:clock.mono+Math.floor(ms),fn});return n},clearTimeout(n){timers.delete(n)},
      AppState:{addEventListener(_,fn){subs.add(fn);return {remove:()=>subs.delete(fn)}}},
    };
    runInNewContext(js,ctx);
    function draw(){idx=0;dirty=false;log.draws++;state=ctx.readScreen();return state;}
    draw();
    return { log, ctx, get state(){return state}, tick(ms,{timersRun=true}={}){clock.wall+=ms;clock.mono+=ms;
      if(timersRun)for(const [id,t] of [...timers])if(t.at<=clock.mono){timers.delete(id);t.fn()}
      if(dirty)draw();}, foreground(){for(const fn of subs)fn('active'); if(dirty)draw();}, update(q){ctx.quoted={key:'current',quote:q};draw();},
      dispose(){for(const f of effects)f.off?.();assert.equal(timers.size,0);assert.equal(subs.size,0);} };
  }
  function callbacks(clock,q,overrides={}) {
    const h=harness({smart:q,price:q?.price??25,...overrides});let clockTicks=0;
    h.context.deadlineMilliseconds=(d,e)=>remaining(clock,d,e);
    h.context.recheckQuoteClock=()=>{clockTicks++};
    return Object.assign(h,{clockTicks:()=>clockTicks});
  }
  for(const lang of ['en','ar']) await check('HOLD-01 '+lang+': timer removes Request; explicit refresh cannot submit; new fare requires a separate press',async()=>{
    const time=clocks(),d=display(time,held(),lang);assert.equal(d.state.hasQuote,true);
    d.tick(119999);assert.equal(d.state.hasQuote,true);d.tick(2);
    assert.equal(d.state.hasQuote,false);assert.equal(d.state.status,copy[lang].destinationExpired);
    assert.equal(d.state.footer.props.title,copy[lang].destinationQuote);
    assert.deepEqual([d.log.refresh,d.log.submit],[0,0]);d.state.footer.props.onPress();
    assert.deepEqual([d.log.refresh,d.log.submit],[1,0]);
    d.update(held(time.wall+120000,32,ID2));assert.equal(d.state.smart.price,32);
    assert.equal(d.state.hasQuote,true);assert.equal(d.log.submit,0);d.state.footer.props.onPress();assert.equal(d.log.submit,1);d.dispose();
  });
  await check('HOLD-02 app resumes past the fare hold while a suspended timer has not fired',async()=>{
    const time=clocks(),d=display(time,held());d.tick(130000,{timersRun:false});d.foreground();
    assert.equal(d.state.hasQuote,false);assert.equal(d.state.footer.props.title,copy.en.destinationQuote);assert.equal(d.log.refresh,0);d.dispose();
  });
  await check('HOLD-03 long-idle frozen Request callback cannot save or POST an expired fresh quote',async()=>{
    const time=clocks(),q=held(),h=callbacks(time,q);time.wall+=120001;time.mono+=120001;
    await h.submit();assert.deepEqual([h.calls.writes.length,h.calls.posts.length,h.calls.navigations.length],[0,0,0]);
    assert.equal(h.clockTicks(),1);
  });
  await check('HOLD-04 price expires during the first secure save: clear the unsent command, no order POST',async()=>{
    const time=clocks(),h=callbacks(time,held());const write=h.context.storage.set;
    h.context.storage.set=async(...a)=>{await write(...a);if(a[1]){time.wall+=120001;time.mono+=120001}};
    await h.submit();assert.equal(h.calls.posts.length,0);assert.equal(h.calls.writes.length,2);
    assert.equal(h.calls.writes[1].value,null);assert.equal(h.state.pending,null);
  });
  await check('HOLD-05 failed cleanup retains the same saved command for reconciliation and never POSTs',async()=>{
    const time=clocks(),h=callbacks(time,held());const write=h.context.storage.set;
    h.context.storage.set=async(...a)=>{if(a[1]===null)throw Error('fixture storage unavailable');await write(...a);time.wall+=120001;time.mono+=120001;};
    await h.submit();assert.equal(h.calls.posts.length,0);assert.equal(h.calls.writes.length,1);
    assert.equal(h.state.pending.requestId,JSON.parse(h.calls.writes[0].value).requestId);assert.equal(h.calls.navigations.length,0);
  });
  await check('HOLD-06 quote deadline uses the server ETA clock anchor, not a fast or slow device clock',async()=>{
    for(const skew of [-3600000,3600000]){const time=clocks();time.wall+=skew;const q=held();
      q.eta={serverTime:START,validity:{expiresAt:START+140000}};noteResponseClock(q.eta,500,time.mono);
      const d=display(time,q);assert.equal(d.state.hasQuote,true);d.tick(119499);assert.equal(d.state.hasQuote,true);
      d.tick(2);assert.equal(d.state.hasQuote,false);assert.equal(d.log.refresh,0);d.dispose();}
  });
  await check('HOLD-10 fractional transit and shorter ETA cannot strand a fare as bookable',async()=>{
    const time=clocks(),q=held();q.eta={serverTime:START,validity:{expiresAt:START+40000}};noteResponseClock(q.eta,0.75,time.mono);
    const d=display(time,q);d.tick(40001);assert.equal(d.state.hasQuote,true);d.tick(79998);assert.equal(d.state.hasQuote,true);
    d.tick(1);assert.equal(d.state.hasQuote,false);assert.equal(d.log.refresh,0);d.dispose();
  });
  await check('HOLD-07 an older ETA alone does not expire a still-held fare or legacy unbound tariff',async()=>{
    const time=clocks(),q=held();q.eta={serverTime:START,validity:{expiresAt:START+30000}};
    const d=display(time,q);d.tick(30001);assert.equal(d.state.hasQuote,true);d.dispose();
    const legacy={...q,quoteId:undefined,quoteExpiresAt:undefined};const u=display(time,legacy);u.tick(400000);
    assert.equal(u.state.hasQuote,true);const h=callbacks(time,legacy);await h.submit();
    assert.equal(h.calls.posts[0].body.quotedPrice,25);assert.equal(h.calls.posts[0].body.quoteId,undefined);u.dispose();
  });
  await check('HOLD-08 pending replay keeps its original command and quote ID after expiry',async()=>{
    const time=clocks(),cmd=pendingCommand();cmd.payload.quoteId=ID;time.wall+=150000;time.mono+=150000;
    const h=callbacks(time,held(),{pending:cmd});await h.submit();
    assert.deepEqual(h.calls.posts.map(p=>p.body),[orderRequest(cmd)]);assert.equal(h.clockTicks(),0);
  });
  await check('HOLD-09 a fresh unexpired binding is stored with the displayed price and sent only by quote ID',async()=>{
    const time=clocks(),h=callbacks(time,held());await h.submit();
    assert.equal(JSON.parse(h.calls.writes[0].value).payload.quotedPrice,25);
    assert.equal(h.calls.posts[0].body.quoteId,ID);assert.equal(h.calls.posts[0].body.quotedPrice,undefined);
  });
  // Use the shipped debounce, request key and response handler: the caller can edit a valid trip
  // while /price is in flight, including while manually refreshing an expired price.
  const requestBody=slice('  const priceKey =','  // The quote\'s minutes');
  const wired=ts.transpileModule('globalThis.renderRequest=()=>{'+requestBody+'; return {quoting,quoteFailed,smart};};',
    {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  for(const [field,edit,verify] of [
    ['size',{option:'large'},p=>p.option==='large'],
    ['route',{dropoffCity:'hebron'},p=>p.dropoffCity==='hebron'],
    ['entrance',{pickupPoint:{latitude:31.9524,longitude:35.231}},p=>p.pickupPoint.latitude===31.9524],
    ['scheduled pickup',{scheduledFor:START+6*3600000},p=>p.scheduledFor===START+6*3600000],
    ['service',{service:'ride',option:'1'},p=>p.service==='ride'&&p.option==='1'],
    ['same day',{quotePriority:'same_day'},p=>p.priority==='same_day'],
  ]) await check('HOLD-11 delayed old response cannot replace current quote after editing '+field,async()=>{
    const cells=[],effects=[],waits=[],timers=new Map();let hook=0,serial=0,draw;
    const clock=clocks(),ctx={isCustomer:true,pending:null,routeChosen:true,scopeIncomplete:false,parcelNeedsPin:false,
      service:'parcel',option:'small',pickupCity:'ramallah',dropoffCity:'nablus',pickupPoint:null,dropoffPoint:null,scheduledFor:null,
      loadingHelp:false,sharedSeats:false,declaredScope:undefined,declaredScopeKey:'',quotePriority:'standard',plus:false,settingsKey:'fixed',priceTick:0,
      pointKey:p=>p?p.latitude+','+p.longitude:'',
      useState(init){const i=hook++;const cell=cells[i]??=( {v:init} );return [cell.v,v=>{cell.v=typeof v==='function'?v(cell.v):v;}];},
      useEffect(fn,deps){const i=hook++,old=effects[i];if(!old||!deps.every((v,k)=>v===old.deps[k])){old?.off?.();effects[i]={deps,off:fn()};}},
      setTimeout(fn,ms){const id=++serial;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id)},
      AppState:{addEventListener(){return {remove(){}}}},deadlineMilliseconds:(d,e)=>remaining(clock,d,e),
      api(path,body){assert.equal(path,'/price');const deferred=Promise.withResolvers();waits.push({...deferred,body});return deferred.promise;},
    };
    runInNewContext(wired,ctx);
    draw=()=>{hook=0;return ctx.renderRequest();};
    function fireDebounce(){const timer=[...timers].find(([,t])=>t.ms===300);assert.ok(timer);timers.delete(timer[0]);timer[1].fn();}
    const flush=()=>new Promise(resolve=>setImmediate(resolve));
    assert.equal(draw().quoting,true);fireDebounce();
    Object.assign(ctx,edit);assert.equal(draw().quoting,true);fireDebounce();assert.equal(waits.length,2);assert.ok(verify(waits[1].body));
    waits[1].resolve(held(START+120000,32,ID2));await flush();assert.equal(draw().smart.quoteId,ID2);
    waits[0].resolve(held(START+120000,25));await flush();const result=draw();
    assert.equal(result.smart.quoteId,ID2);assert.equal(result.smart.price,32);assert.equal(result.quoting,false);
    for(const e of effects)e?.off?.();assert.equal(timers.size,0);
  });
}
