import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assertRemakeFrame,assertRemakeTransition} from '../scripts/lib/remake-geometry.mjs';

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
