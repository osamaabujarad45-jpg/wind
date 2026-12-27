import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {assertRemakeFrame,assertRemakeTransition,measureRemakeFrame,remakeFrameReport,remakeResizeSummary,remakeTransitionReport} from '../scripts/lib/remake-geometry.mjs';
import {measureReading,readingFindings} from '../scripts/lib/ui-geometry-audit.mjs';

const narrow = {width:375,height:669,open:false};
const sample = (width=375,height=669,changes={}) => {
  const visibleMapPx=Math.floor(height*.48),rect=(left,top,right,bottom)=>({left,top,right,bottom}),side=width>height&&height<520;
  const plate=rect(8,8,side?218:width-8,108),sheet=rect(side?width-290:0,side?0:height-220,width,height),button=rect(side?width-282:8,height-56,width-8,height-8);
  const target=(key,r)=>({key,rect:r,enabled:true,hits:[true,true,true,true,true]});
  return {layout:{width,height},viewport:{width,height,top:0,left:0},open:false,side,canvasReady:true,baseTileReady:true,
    visibleMapPx,visibleMapPct:100*visibleMapPx/height,longestMapStripPx:visibleMapPx,sheetVisiblePx:220,sheetPct:220/height*100,map:rect(0,0,width,height),
    sheet,button,routePlate:plate,targets:[
      target('back',rect(8,8,52,52)),target('swap',rect(8,56,52,100)),target('pickup',rect(56,8,218,52)),target('dropoff',rect(56,56,218,100)),
      target('grip',rect(sheet.left,sheet.top,sheet.right,sheet.top+48)),target('action',button),
    ],...changes};
};
test('the 711px and 375px remakes each meet both map and visible-sheet thresholds',()=>{
  for(const [width,height] of [[711,1138],[375,669]]) assert.doesNotThrow(()=>assertRemakeFrame(sample(width,height),{width,height,open:false}));
});
test('a reachable footer alone cannot pass a crushed map or overlarge sheet after 711 → 375',()=>{
  for(const [changes,why] of [[{visibleMapPx:227,visibleMapPct:100*227/669,longestMapStripPx:227},/map .*< 34%/],[{sheetPct:45+1.01/669*100},/sheet/],[{sheetVisiblePx:0},/measurement/],[{canvasReady:false},/canvas/],[{baseTileReady:false},/base tile/]]) assert.throws(()=>assertRemakeFrame(sample(375,669,changes),narrow),why);
});
test('wrong viewport or stale detent cannot count as a sample for the new size',()=>{
  assert.throws(()=>assertRemakeFrame(sample(711,1138),narrow),/stale/);
  assert.throws(()=>assertRemakeFrame(sample(375,669,{open:true}),narrow),/stale/);
});
test('expanded and side sheets need a measured sheet and canvas, but not a portrait peek ratio',()=>{
  for(const [width,height,open] of [[375,669,true],[568,320,false],[568,320,true]]) assert.doesNotThrow(()=>assertRemakeFrame(sample(width,height,{open,sheetPct:80}),{width,height,open}));
  assert.throws(()=>assertRemakeFrame(sample(375,669,{side:true}),narrow),/side/);
  assert.throws(()=>assertRemakeFrame(sample(375,669,{viewport:{left:0,top:0,width:711,height:1138}}),narrow),/visual viewport/);
  assert.throws(()=>assertRemakeFrame(sample(568,320,{visibleMapPx:1,visibleMapPct:100/320,longestMapStripPx:1}),{width:568,height:320,open:false}),/map .*< 34%/);
  assert.throws(()=>assertRemakeFrame(sample(568,320,{visibleMapPx:0,visibleMapPct:0}),{width:568,height:320,open:false}),/side map/);
  assert.throws(()=>assertRemakeFrame(sample(375,669,{open:true,sheetVisiblePx:NaN}),{...narrow,open:true}),/measurement/);
});

test('same-frame route plate must not overlap the sheet, even if the footer remains reachable',()=>{
  const good=sample();
  assert.throws(()=>assertRemakeFrame({...good,routePlate:{...good.routePlate,bottom:good.sheet.top+10}},narrow),/route plate overlaps/);
  assert.throws(()=>assertRemakeFrame({...good,routePlate:{...good.routePlate,right:400}},narrow),/clipped route plate/);
  for(const key of ['back','pickup','dropoff','swap','grip','action']){
    const altered=good.targets.map(t=>t.key===key?{...t,hits:[true,true,false,true,true]}:t);
    assert.throws(()=>assertRemakeFrame({...good,targets:altered},narrow),new RegExp('hit-obstructed '+key));
  }
  assert.throws(()=>assertRemakeFrame({...good,targets:good.targets.slice(1)},narrow),/missing or duplicate hit target/);
});
test('resize must preserve every one of the first eight target-size frames, not recover by the last one',()=>{
  const before=sample(711,1138),good=sample(),from={width:711,height:1138,open:false},frames=Array.from({length:8},()=>good);
  assert.doesNotThrow(()=>assertRemakeTransition({before,frames},from,narrow));
  assert.throws(()=>assertRemakeTransition({before,frames:frames.slice(1)},from,narrow),/missing first eight/);
  const obstructed={...good,targets:good.targets.map(t=>t.key==='swap'?{...t,hits:[false,true,true,true,true]}:t)};
  assert.throws(()=>assertRemakeTransition({before,frames:[obstructed,...frames.slice(1)]},from,narrow),/paint 1.*swap/);
  assert.throws(()=>assertRemakeTransition({before,frames:[good,before,...frames.slice(2)]},from,narrow),/paint 2.*stale/);
});

test('sheet grip keeps its distinct 48px rendered minimum without changing the 44px generic floor',()=>{
  const good=sample();
  const gripHeight=height=>({...good,targets:good.targets.map(t=>t.key==='grip'?{...t,rect:{...t.rect,bottom:t.rect.top+height}}:t)});
  assert.doesNotThrow(()=>assertRemakeFrame(gripHeight(48),narrow));
  assert.throws(()=>assertRemakeFrame(gripHeight(47.49),narrow),/hit-obstructed grip/);
  assert.throws(()=>assertRemakeFrame(gripHeight(44),narrow),/hit-obstructed grip/);
});

const three=good=>({...good,baseTileReady:false,visibleMapPx:200,visibleMapPct:100*200/669,longestMapStripPx:200,
  targets:good.targets.map(t=>['swap','grip'].includes(t.key)?{...t,hits:[false,true,true,true,true]}:t)});
test('one failure never hides another in the same frame',()=>{
  assert.throws(()=>assertRemakeFrame(three(sample()),narrow),error=>/base tile/.test(error.message)
    && /map 29\.90% < 34%/.test(error.message) && /hit-obstructed swap/.test(error.message) && /hit-obstructed grip/.test(error.message));
  const report=remakeFrameReport(three(sample()),narrow);
  assert.deepEqual([report.pass,report.tilesReady,report.areaCovered,report.controlsReachable],[false,false,false,false]);
  assert.deepEqual(report.failures.map(f=>f.group),['tiles','area','controls','controls']);
});
test('each answer is its own: a missing tile leaves the area and the controls answered',()=>{
  const good=sample();
  for(const [changes,answers] of [
    [{baseTileReady:false},[false,true,true]],
    [{visibleMapPx:200,visibleMapPct:100*200/669,longestMapStripPx:200},[true,false,true]],
    [{targets:good.targets.map(t=>t.key==='action'?{...t,enabled:false}:t)},[true,true,false]],
  ]){
    const r=remakeFrameReport({...good,...changes},narrow);
    assert.deepEqual([r.tilesReady,r.areaCovered,r.controlsReachable],answers);
    assert.equal(r.pass,false);
  }
  const fine=remakeFrameReport(good,narrow);
  assert.deepEqual([fine.pass,fine.failures],[true,[]]);
  const stale=remakeFrameReport(sample(711,1138),narrow); // answers of another size cannot pass
  assert.equal(stale.pass,false);
});
test('a resize names every bad paint, and a paint that never came is not a pass',()=>{
  const before=sample(711,1138),good=sample(),from={width:711,height:1138,open:false};
  const frames=[three(good),good,{...good,baseTileReady:false},good,good,{error:'lost'},good,good];
  assert.throws(()=>assertRemakeTransition({before,frames},from,narrow),error=>['paint 1: ','base tile','swap','paint 3: ','paint 6: lost'].every(x=>error.message.includes(x)));
  const {paints}=remakeTransitionReport({before,frames},from,narrow);
  assert.deepEqual(paints.filter(p=>!p.pass).map(p=>p.paint),[1,3,6]);
  assert.deepEqual([paints[2].tilesReady,paints[2].areaCovered,paints[2].controlsReachable],[false,true,true]);
  assert.deepEqual([paints[5].tilesReady,paints[5].areaCovered,paints[5].controlsReachable],[false,false,false]);
  const short=remakeTransitionReport({before,frames:frames.slice(0,3)},from,narrow), none=remakeTransitionReport(undefined,from,narrow);
  assert.equal(short.paints.length,8);
  assert.equal(none.before.pass,false);
  assert.deepEqual(remakeResizeSummary([{paints},short,none],4),
    {expected:32,seen:11,passed:6,tilesReady:6,areaCovered:8,controlsReachable:8});
});

// The browser half, on a stand-in page: boxes and hit tests are given, nothing is laid out.
function fakePage({canvas=true,tile=true,failed=false,sheet=true,maps=1,twice=[],cover=()=>null}={}){
  const all=[],node=(name,left,top,right,bottom,parent,attrs={})=>{
    const el={name,parentElement:parent??null,isConnected:true,disabled:false,style:attrs.style??{},
      getBoundingClientRect:()=>({left,top,right,bottom,width:right-left,height:bottom-top}),getClientRects:()=>[1],
      getAttribute:key=>attrs[key]??null,contains:other=>{for(let n=other;n;n=n.parentElement)if(n===el)return true;return false;},
      closest:q=>{for(let n=el;n;n=n.parentElement)if(q==='[data-testid="booking-action"]'&&n.name==='footer')return n;return null;},
      querySelector:()=>all.find(n=>n.name==='summary'&&el.contains(n))??null,
      hit:(x,y)=>x>=left&&x<right&&y>=top&&y<bottom};
    all.push(el);return el;
  };
  const body=node('body',0,0,375,669), frames=Array.from({length:maps},()=>Object.assign(node('map',0,0,375,669,body),{
    contentWindow:{innerWidth:375,innerHeight:669,windBaseTile:tile,windTileFailed:failed},
    contentDocument:{querySelector:()=>canvas?{getBoundingClientRect:()=>({left:0,top:0,right:375,bottom:669})}:null}}));
  const plate=node('plate',8,8,367,108,body), buttons=[];
  for(const [key,...at] of [['back',8,8,52,52],['swap',8,56,52,100],['pickup',56,8,218,52],['dropoff',56,56,218,100]])
    for(let i=0;i<(twice.includes(key)?2:1);i++)buttons.push(node(key,...at,plate,{'aria-label':key}));
  const panel=node('sheet',0,449,375,669,body,{style:{position:sheet?'absolute':'static'}}), grip=node('grip',0,449,375,497,panel,{'aria-expanded':'false'});
  node('summary',0,497,375,600,panel);
  const footer=node('footer',8,613,367,661,body), action=node('action',8,613,367,661,footer);
  globalThis.window={visualViewport:{offsetLeft:0,offsetTop:0,width:375,height:669}};
  Object.assign(globalThis,{innerWidth:375,innerHeight:669,getComputedStyle:el=>({position:'static',visibility:'visible',display:'block',...el.style}),
    document:{querySelectorAll:q=>q.startsWith('iframe')?frames:buttons,elementFromPoint:(x,y)=>cover(x,y,node)??all.findLast(n=>n.hit(x,y))}});
  return measureRemakeFrame(action,{grip,open:false,routeLabels:{back:'back',pickup:'pickup',dropoff:'dropoff',swap:'swap'}});
}
test('the page sampler keeps measuring after the first thing it cannot find',()=>{
  const saved=['window','innerWidth','innerHeight','getComputedStyle','document'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]);
  try{
    const good=fakePage();
    assert.doesNotThrow(()=>assertRemakeFrame(good,narrow));
    assert.equal(good.canvasPct,100);
    const messages=changes=>remakeFrameReport(fakePage(changes),narrow);
    // No sheet, a failed tile and a doubled button: three different faults, all of them named.
    const worst=messages({sheet:false,tile:false,failed:true,twice:['pickup']});
    assert.deepEqual(worst.failures.map(f=>f.message),['missing booking sheet','missing/duplicate route control pickup',
      'map has not reported a loaded base tile (a tile failed)','missing or duplicate hit target pickup']);
    assert.deepEqual([worst.tilesReady,worst.areaCovered,worst.controlsReachable],[false,false,false]);
    const noMap=messages({maps:0});
    assert.deepEqual([noMap.tilesReady,noMap.areaCovered,noMap.controlsReachable],[false,false,true]);
    assert.deepEqual(noMap.failures.map(f=>f.message),['expected one full-screen map, found 0','uncovered map not measured']);
    assert.equal(messages({canvas:false}).failures.some(f=>f.message==='missing rendered map canvas'),true);
    const cover={name:'cover',parentElement:null};
    const hidden=messages({tile:false,cover:(x,y)=>y>=150&&y<400?cover:x<56&&y<56?cover:null});
    assert.deepEqual(hidden.failures.map(f=>f.message),['map has not reported a loaded base tile','map 14.80% < 34%','clipped or hit-obstructed back']);
  }finally{for(const [k,d] of saved)if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}
});

test('a cut caption and a covered stop label are found; whole, scrolled-away and off-screen ones are not',()=>{
  const line={left:20,top:600,right:300,bottom:620}, whole={text:'whole',line,seen:line,covered:[]};
  assert.deepEqual(readingFindings({lines:[whole,{...whole,seen:{...line,bottom:617}},{...whole,seen:{...line,bottom:600}}],
    labels:[{text:'stop',rect:line,points:6,covered:[]},{text:'off screen',rect:line,points:0,covered:[]}]}),[]);
  const found=readingFindings({lines:[{...whole,text:'cut',seen:{...line,bottom:610}},{...whole,text:'under',covered:['Turn on location']}],
    labels:[{text:'stop',rect:line,points:6,covered:['Show details','Show details']}]});
  assert.deepEqual(found.map(f=>[f.kind,f.text,f.cutPx??f.coveredPoints,f.coveredBy]),[['CUT_TEXT','cut',10,[]],['CUT_TEXT','under',0,['Turn on location']],['MAP_LABEL_COVERED','stop','2/6',['Show details']]]);
});

const caption = {left:20,top:40,right:120,bottom:60};
const whole = {text:'Pickup',line:caption,seen:caption,covered:[]};
const stop = {text:'Market',rect:caption,points:6,covered:[]};
test('reading requires visible text and a sampled stop on order maps, only text on the Jobs browse map',()=>{
  const kinds=(lines,labels,options)=>readingFindings({lines,labels},options).map(f=>f.kind);
  assert.deepEqual(kinds([],[]),['MISSING_TEXT','MISSING_STOP_LABEL']);
  assert.deepEqual(kinds([{...whole,text:'\uf101'}],[stop]),['MISSING_TEXT']);
  assert.deepEqual(kinds([whole],[stop],{expectedText:'Offline'}),['MISSING_TEXT','MISSING_STOP_LABEL']);
  assert.deepEqual(kinds([whole],[{...stop,text:'Pickup\nMarket'}],{expectedText:'Pickup'}),[]);
  assert.deepEqual(kinds([{...whole,text:'Pickup street'}],[{...stop,text:'PICKUP  street'}],{expectedText:'Pickup street'}),[]);
  // Another stop in view cannot stand in for the expected one, which is off screen or was never measured.
  assert.deepEqual(kinds([whole],[stop],{expectedText:'Pickup'}),['MISSING_STOP_LABEL']);
  assert.deepEqual(kinds([whole],[stop,{...stop,text:'Pickup',points:0}],{expectedText:'Pickup'}),['MISSING_STOP_LABEL']);
  assert.deepEqual(kinds([{...whole,seen:{...caption,bottom:40}}],[stop]),['MISSING_TEXT']);
  assert.deepEqual(kinds([whole],[{...stop,points:0},{...stop,text:' '}]),['MISSING_STOP_LABEL']);
  assert.deepEqual(kinds([whole],[],{expectStopLabel:false}),[]);
  assert.deepEqual(kinds([],[],{expectStopLabel:false}),['MISSING_TEXT']);
  assert.deepEqual(kinds([whole],[stop]),[]);
});

test('horizontal losses count from either edge including RTL, with the same four-pixel tolerance',()=>{
  const check=(text,seen)=>readingFindings({lines:[{...whole,text,seen:{...caption,...seen}}],labels:[stop]});
  assert.equal(check('Pickup',{right:108})[0].cutXPx,12);
  assert.equal(check('الاستلام',{left:31})[0].cutXPx,11);
  assert.deepEqual(check('Pickup',{right:116}),[]);
  assert.deepEqual(check('الاستلام',{left:24}),[]);
});

// Run the actual page callback against one line. Chromium exercises the CSS layout in check-remake-hit-fixture.
async function readCaption({height=20,scrollHeight=height,clamp='none',pointerEvents='auto'}={}) {
  const style={display:'block',visibility:'visible',pointerEvents,opacity:'1',overflowY:'hidden',overflowX:'hidden',webkitLineClamp:clamp};
  const el={style:{setProperty(){},removeProperty(){}},getAttribute:()=>null,removeAttribute(){},closest:()=>null,
    clientLeft:0,clientTop:0,clientWidth:100,clientHeight:height,scrollHeight,scrollWidth:100,
    getBoundingClientRect:()=>({...caption,bottom:40+height}),contains:other=>other===el};
  const nodes=[{parentElement:el,textContent:'Pickup'}];
  const document={createTreeWalker:()=>({nextNode:()=>nodes.shift()}),querySelectorAll:()=>[],
    createRange:()=>({selectNodeContents(){},getClientRects:()=>Array.from({length:Math.max(1,scrollHeight/20)},(_,i)=>({...caption,top:40+20*i,bottom:60+20*i,width:100,height:20}))}),elementFromPoint:()=>el};
  const page={evaluate:(fn,arg)=>runInNewContext('('+fn+')(arg)',{
    arg,document,NodeFilter:{SHOW_TEXT:4},innerWidth:375,innerHeight:669,getComputedStyle:()=>style,
  })};
  return readingFindings(await measureReading(page),{expectStopLabel:false});
}
test('a short text box and a clamp hiding an entire line fail, a fitting box and clamp pass',async()=>{
  assert.equal((await readCaption({height:12}))[0].cutYPx,8);
  assert.equal((await readCaption({clamp:'1',scrollHeight:40}))[0].cutYPx,20);
  assert.equal((await readCaption({scrollHeight:40}))[0].cutYPx,20);
  assert.equal((await readCaption({height:22,scrollHeight:40}))[0].cutYPx,20);
  assert.equal((await readCaption()).length,0);
  assert.equal((await readCaption({clamp:'1'})).length,0);
});
test('pointer-events none text is measured both cut and whole',async()=>{
  const [cut]=await readCaption({height:10,pointerEvents:'none'});
  assert.equal(cut.kind,'CUT_TEXT');
  assert.equal(cut.cutYPx,10);
  assert.equal((await readCaption({pointerEvents:'none'})).length,0);
});
