// Wind5 Lane 1. The real shared map and its vendored engine, with a synthetic full-coverage
// vector source. This is NOT a provider/device or release test. Nothing leaves loopback.
// Run from the exact checkout: node scripts/check-current-area-tile-paint.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';
const root = resolve(import.meta.dirname,'..','public');
const Z=8,CX=150,CY=102;
const look={longitude:(CX+.5)/2**Z*360-180,latitude:Math.atan(Math.sinh(Math.PI*(1-2*(CY+.5)/2**Z)))*180/Math.PI};
const colors=(x,y)=>[16+(x%24)*8,30+(y%24)*7,199]; // unique across all tiles in this fixture
const hex=xs=>'#'+xs.map(n=>n.toString(16).padStart(2,'0')).join('');
function variantint(n){const bytes=[]; do {const c=n%128; n=Math.floor(n/128);bytes.push(c|(n?128:0));} while(n);return bytes;}
function field(n,v){return Buffer.concat([Buffer.from(variantint(8*n+(typeof v==='number'?0:2))), ...(typeof v==='number'?[Buffer.from(variantint(v))]:[Buffer.from(variantint(v.length)),Buffer.from(v)])]);}
function tile(x,y,empty){
  const geom=Buffer.from([9,0,0,26,8192,0,0,8192,8191,0,15].flatMap(variantint)); // clockwise 4096-square
  const feat=Buffer.concat([field(2,Buffer.from([0,0])), field(3,3), field(4,geom)]);
  return field(3,Buffer.concat([field(15,2),field(1,Buffer.from('area')),...(empty?[]:[field(2,feat)]),
    field(3,Buffer.from('fixture_rgb')),field(4,field(1,Buffer.from(hex(colors(x,y))))),field(5,4096)]));
}
const style=origin=>({version:8,sources:{openmaptiles:{type:'vector',minzoom:Z,maxzoom:Z,tiles:[origin+'/fixture/'+Z+'/{x}/{y}.pbf']}},layers:[
  {id:'fixture-ground',type:'background',paint:{'background-color':'#e9eaed'}},
  {id:'fixture-polygons',type:'fill',source:'openmaptiles','source-layer':'area',paint:{'fill-color':['get','fixture_rgb'],'fill-antialias':false,'fill-opacity':1}}]});
const tpms=()=>Math.round(performance.timeOrigin+performance.now());
const cases=[['cached',[711,1138],[375,669]],['horizontal',[320,568],[568,320]],['vertical',[568,320],[320,568]]];
const MIME={html:'text/html; charset=utf-8',js:'text/javascript',mjs:'text/javascript',css:'text/css',woff2:'font/woff2',ttf:'font/ttf'};
const fixtureManifest = {
  kind: 'fixture',
  dayStyle: '/tiles/style-day-fixture.json',
  nightStyle: '/tiles/style-night-fixture.json',
  dayStyleEn: '/tiles/style-day-en-fixture.json',
  nightStyleEn: '/tiles/style-night-en-fixture.json',
};
const mapAsset = path => ['/map.html', '/map-style-v1.mjs'].includes(path)
  || path.startsWith('/vendor/') || path.startsWith('/fonts/');
let active=null;
const http=createServer(async(req,res)=>{
  try {
    const path=new URL(req.url,'http://127.0.0.1').pathname, m=/^\/fixture\/8\/([0-9]+)\/([0-9]+)\.pbf$/.exec(path);
    if(m) {
      const a=active; if(!a){res.writeHead(410);res.end();return;}
      const [x,y]=m.slice(1).map(Number), id='8/'+x+'/'+y, unseen=a.gen>0&&!a.before.has(id);
      const row={gen:a.gen,id,requestedAt:tpms(),status:'pending'};
      if(!a.gen)a.before.add(id);
      a.requests.push(row);
      const send=()=>{if(row.status!=='pending')return;const status=unseen&&a.mode==='error'?503:200,empty=unseen&&a.mode==='empty';
        const body=status===200?tile(x,y,empty):Buffer.from('fixture unavailable');
        Object.assign(row,{status,kind:status!==200?'error':empty?'empty':'polygon',completedAt:tpms(),bytes:body.length});
        if(!res.destroyed){res.writeHead(status,{'content-type':'application/vnd.mapbox-vector-tile','cache-control':'no-store'});res.end(body);}
      };
      // Deliberately deliver the west/north tile while its eastern/southern sibling is pending.
      if(unseen&&a.mode==='delayed'&&(x>CX||y>CY)&&!a.released)a.held.push(send);else send();
      return;
    }
    if(path==='/favicon.ico'){res.writeHead(204);res.end();return;}
    if(!mapAsset(path)){res.writeHead(404);res.end();return;}
    const file=resolve(root,'.'+path); if(!file.startsWith(root+sep))throw Error('path escapes public');
    const body=await readFile(file);res.writeHead(200,{'content-type':MIME[path.split('.').pop()]??'application/octet-stream'});res.end(body);
  } catch {if(!res.headersSent)res.writeHead(404);res.end();}
});
await new Promise(ok=>http.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+http.address().port;
function fixtureRequest(route, external) {
  const { origin: host, pathname, protocol } = new URL(route.request().url());
  if (host === origin && pathname === '/tiles/manifest.json') return route.fulfill({ json: fixtureManifest, headers: { 'cache-control': 'no-store' } });
  if (host === origin && pathname.startsWith('/tiles/style-')) return route.fulfill({ json: style(origin) });
  if (host === origin || ['blob:', 'data:'].includes(protocol)) return route.continue();
  external.push(host + pathname);
  return route.abort('blockedbyclient');
}
// The deliberately synthetic style is intercepted before network; all tile URLs are loopback.
// DNS backstop prevents a preconnect, worker, or unexpected provider path reaching the internet.
const browser=await chromium.launch({headless:true,...(process.env.WIND_QA_CHROMIUM?{executablePath:process.env.WIND_QA_CHROMIUM}:{}),
  args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
// Installed only by the test after the actual map has loaded. We do not enable
// preserveDrawingBuffer, change the style after load, or force a repaint during a resize.
function observe({old,goal,kind,z}) {
  const map=window.windMap, cv=map.getCanvas(), gl=cv.getContext('webgl2');
  if(!gl)throw Error('no actual WebGL2 context');
  const state=window.__qa={gen:0,draw:0,renders:[],frames:[],events:[],initial:map.getBounds().toArray(),tracking:false,armed:false};
  const at=()=>Math.round(performance.timeOrigin+performance.now());
  const flag=()=>[window.windBaseTile===true,window.windTileFailed===true];
  const dims=()=>[innerWidth,innerHeight,cv.width,cv.height,gl.drawingBufferWidth,gl.drawingBufferHeight];
  const xy=(u,v)=>{const q=map.unproject([u,v]),r=q.lat*Math.PI/180;return [
    Math.floor((q.lng/360+.5)*2**z),Math.floor((1-Math.asinh(Math.tan(r))/Math.PI)/2*2**z)];};
  const inOld=(u,v)=>{const q=map.unproject([u,v]),[[w,s],[e,n]]=state.initial;return q.lng>=w&&q.lng<=e&&q.lat>=s&&q.lat<=n;};
  const tileRGB=([x,y])=>[16+(x%24)*8,30+(y%24)*7,199];
  const color=(data,off,t)=>[0,1,2].every(k=>Math.abs(data[off+k]-t[k])<=2)&&data[off+3]>=254;
  const ground=[233,234,237];
  // These rectangles lie fully in the newly exposed geographic strips on the clean rotation
  // fixture. Check all four corners, not a stale tile ID or just the canvas background.
  // For the shrinking cached viewport, 'newWorld' must be false and is reported as such.
  const px=(frac,v)=>Math.floor(frac*v);
  const strips=(w,h)=>kind==='vertical'?[[px(.42,w),3,px(.16,w),10],[px(.42,w),h-13,px(.16,w),10]]
    :[[3,px(.42,h),10,px(.16,h)],[w-13,px(.42,h),10,px(.16,h)]];
  const marker=document.createElement('canvas');marker.width=56;marker.height=5;
  marker.style.cssText='position:fixed;top:0;left:0;width:56px;height:5px;image-rendering:pixelated;z-index:2147483647;pointer-events:none';
  document.body.appendChild(marker);const mc=marker.getContext('2d');
  function mark(id){const bits=[1,0,1,0, ...Array.from({length:10},(_,k)=>(id>>k)&1)];
    bits.forEach((b,k)=>{mc.fillStyle=b?'#fff':'#000';mc.fillRect(k*4,0,4,5);});}
  map.on('resize',()=>{state.gen++;state.events.push({type:'resize',gen:state.gen,at:at(),d:dims(),flag:flag()});});
  for(const type of ['movestart','moveend','idle','sourcedataloading','sourcedata','error']){
    map.on(type,e=>{if(state.events.length>=300)return;const n=e.coord?.canonical??e.tile?.tileID?.canonical;
      if(type.startsWith('source')&&e.sourceId!=='openmaptiles')return;
      state.events.push({type,gen:state.gen,at:at(),tile:n?[n.z,n.x,n.y].join('/'):null,status:e.tile?.state??null,flag:flag()});});
  }
  function paint() {
    if(!state.tracking)return;
    const id=++state.draw,d=dims(), gen=state.gen, target=innerWidth===goal[0]&&innerHeight===goal[1];
    const row={id,gen,at:at(),d,flag:flag(),target,areas:[],paint:'unknown'};
    const cb=cv.getBoundingClientRect();
    const supported=cb.left===0&&cb.top===0&&Math.abs(cb.width-innerWidth)<=.5&&Math.abs(cb.height-innerHeight)<=.5&&
      d[2]===d[4]&&d[3]===d[5]&&d[2]===Math.round(cb.width*devicePixelRatio)&&d[3]===Math.round(cb.height*devicePixelRatio)&&
      !gl.isContextLost()&&gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)===null&&gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING)===null&&
      (gl.getParameter(gl.PACK_ROW_LENGTH)||0)===0&&(gl.getParameter(gl.PACK_SKIP_ROWS)||0)===0&&(gl.getParameter(gl.PACK_SKIP_PIXELS)||0)===0;
    if(supported)for(const [x,y,w,h] of strips(innerWidth,innerHeight)){
      const corners=[[x+.5,y+.5],[x+w-.5,y+.5],[x+.5,y+h-.5],[x+w-.5,y+h-.5]], ids=corners.map(p=>xy(...p).join('/')),rgb=tileRGB(xy(x+w/2,y+h/2));
      const valid=ids.every(id=>id===ids[0]);const X=Math.round(x*d[4]/cb.width),Y=Math.round((cb.height-y-h)*d[5]/cb.height);
      const W=Math.round((x+w)*d[4]/cb.width)-X,H=Math.round((cb.height-y)*d[5]/cb.height)-Y;
      const b=new Uint8Array(W*H*4);if(valid)gl.readPixels(X,Y,W,H,gl.RGBA,gl.UNSIGNED_BYTE,b);
      let yes=0,no=0,other=0; if(valid)for(let i=0;i<b.length;i+=4){if(color(b,i,rgb))yes++;else if(color(b,i,ground))no++;else other++;}
      row.areas.push({rect:[x,y,w,h],tile:ids[0],rgb,valid,newWorld:corners.every(p=>!inOld(...p)),total:W*H,yes,no,other});
    }
    if(row.areas.length===2&&row.areas.every(a=>a.valid)){
      if(row.areas.every(a=>a.yes===a.total))row.paint='covered';
      else if(row.areas.some(a=>a.no>0))row.paint='hole';
      // Wrong tile colour, missing framebuffer, backing mismatch and unreadable pixels stay unknown.
    }
    state.renders.push(row);mark(id);
  }
  map.on('render',paint);state.tracking=true; map.triggerRepaint(); // baseline only, before resize is armed
  const frame=()=>{if(!state.tracking)return;
    if(state.armed&&innerWidth===goal[0]&&innerHeight===goal[1]&&state.frames.length<8)
      state.frames.push({i:state.frames.length+1,gen:state.gen,at:at(),d:dims(),draw:state.draw,flag:flag()});
    requestAnimationFrame(frame);};requestAnimationFrame(frame);
}
// PNG decoder for the small in-memory CDP screencast witnesses (no files, deps or exports).
// A screencast can drop frames: a later stamped composited frame can corroborate the renderer,
// but cannot silently stand in for an unobserved first composited frame.
import { inflateSync } from 'node:zlib';
function png(data) {
  const b=Buffer.from(data,'base64');if(b.toString('hex',0,8)!=='89504e470d0a1a0a')return null;
  const w=b.readUInt32BE(16),h=b.readUInt32BE(20),ch=b[25]===2?3:b[25]===6?4:0;
  if(!ch||b[24]!==8||b[28]!==0||w*h>6000000)return null;
  const parts=[];for(let p=8;p+12<=b.length;){const n=b.readUInt32BE(p),tag=b.toString('ascii',p+4,p+8);
    if(p+12+n>b.length)return null;if(tag==='IDAT')parts.push(b.subarray(p+8,p+8+n));p+=n+12;}
  const stride=w*ch,u=inflateSync(Buffer.concat(parts),{maxOutputLength:(stride+1)*h});
  if(u.length!==(stride+1)*h)return null;
  const out=Buffer.allocUnsafe(stride*h);
  for(let y=0;y<h;y++){
    const s=y*(stride+1),t=u[s];if(t>4)return null;
    for(let x=0;x<stride;x++){const j=y*stride+x,l=x>=ch?out[j-ch]:0,a=y?out[j-stride]:0,c=y&&x>=ch?out[j-stride-ch]:0;
      const p=l+a-c,pl=Math.abs(p-l),pa=Math.abs(p-a),pc=Math.abs(p-c);
      out[j]=u[s+1+x]+(t===0?0:t===1?l:t===2?a:t===3?(l+a)>>1:(pl<=pa&&pl<=pc?l:pa<=pc?a:c));}
  }
  return {w,h,pix:(x,y)=>out.subarray((y*w+x)*ch,(y*w+x)*ch+3)};
}
function composite(raw, rows, goal) {
  const frames=[];for(const cap of raw){
    const img=png(cap);if(!img)continue;
    const [W,H]=goal;if(Math.abs(img.w/img.h-W/H)>.015)continue;
    const pix=(x,y)=>img.pix(Math.floor(x*img.w/W),Math.floor(y*img.h/H));
    const bits=Array.from({length:14},(_,i)=>{const c=pix(i*4+2,2);return c.every(k=>k>245)?1:c.every(k=>k<10)?0:-1;});
    if(bits.slice(0,4).join('')!=='1010'||bits.includes(-1))continue;
    const id=bits.slice(4).reduce((s,b,i)=>s+(b<<i),0), r=rows.find(r=>r.id===id&&r.target);if(!r||!r.areas.length)continue;
    const counts=r.areas.map(({rect:[x,y,w,h],rgb})=>{
      let yes=0,no=0,other=0;for(let v=y+1;v<y+h-1;v++)for(let u=x+1;u<x+w-1;u++){
        const p=pix(u+.5,v+.5),match=q=>q.every((n,k)=>Math.abs(p[k]-n)<=3);
        if(match(rgb))yes++;else if(match([233,234,237]))no++;else other++;}
      return {yes,no,other};
    });
    frames.push({id,paint:counts.every(a=>a.yes>0&&!a.no&&!a.other)?'covered':counts.some(a=>a.no)?'hole':'unknown'});
  }
  return frames;
}
import { applyFontScale200 } from './lib/ui-geometry-audit.mjs';
const results=[];
async function run(kind,old,target,lang,scale,mode){
  const a=active={gen:0,mode,before:new Set(),requests:[],held:[],released:false};
  const ctx=await browser.newContext({viewport:{width:old[0],height:old[1]},deviceScaleFactor:2,locale:lang==='ar'?'ar-PS':'en-GB',reducedMotion:'reduce',serviceWorkers:'block'});
  const ext=[],errors=[],caps=[];let cd;
  try{
    await ctx.route('**/*', route => fixtureRequest(route, ext));
    const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(14000);
    const config={mode:'free',center:look,zoom:Z,language:lang,theme:'day',still:true,creditsHidden:true};
    await page.goto(origin+'/map.html#'+encodeURIComponent(JSON.stringify(config)));
    await page.waitForFunction(()=>window.windMap&&window.windBaseTile===true&&!window.windTileFailed&&windMap.loaded());
    if(scale===2)await applyFontScale200(page);
    await page.evaluate(observe,{old,goal:target,kind,z:Z});
    await page.waitForFunction(()=>window.__qa.renders.some(r=>r.paint==='covered'));
    if(a.requests.some(r=>r.status==='pending'))throw Error('initial tile request pending');
    cd=await ctx.newCDPSession(page);
    cd.on('Page.screencastFrame',p=>{void cd.send('Page.screencastFrameAck',{sessionId:p.sessionId}).catch(()=>{});if(caps.length<80)caps.push(p.data);});
    await cd.send('Page.startScreencast',{format:'png',everyNthFrame:1,maxWidth:900,maxHeight:1200});
    await page.evaluate(()=>{window.__qa.armed=true;});
    a.gen=1;const started=tpms();
    await page.setViewportSize({width:target[0],height:target[1]});
    await page.waitForFunction(()=>window.__qa.frames.length===8&&window.__qa.renders.some(r=>r.target&&r.gen>0));
    if(mode==='delayed'){
      await page.waitForFunction(()=>window.__qa.renders.some(r=>r.target&&r.paint==='hole'&&r.areas.some(a=>a.yes===a.total)&&r.areas.some(a=>a.no===a.total)));
      assert.ok(a.held.length,'no deliberately held new tile');
      a.released=true;const now=tpms();for(const deliver of a.held.splice(0))deliver();a.releasedAt=now;
    }
    if(mode==='full'||mode==='delayed')await page.waitForFunction(()=>window.windBaseTile===true&&!window.windTileFailed&&
      windMap.loaded()&&window.__qa.renders.some(r=>r.target&&r.gen>0&&r.paint==='covered'));
    else if(mode==='empty')await page.waitForFunction(()=>window.windBaseTile===true&&!window.windTileFailed&&windMap.loaded()&&
      window.__qa.renders.some(r=>r.target&&r.paint==='hole'));
    else if(mode==='error')await page.waitForFunction(()=>window.__qa.events.some(e=>e.type==='error'&&e.tile)&&
      window.__qa.renders.some(r=>r.target&&r.paint==='hole'));
    // A screenshot here is a LAST settled corroboration, never the missing first frame.
    const settledShot=await cd.send('Page.captureScreenshot',{format:'png',fromSurface:true});
    await cd.send('Page.stopScreencast');caps.push(settledShot.data);
    const ev=await page.evaluate(()=>{window.__qa.tracking=false;return {s:window.__qa,flag:[!!windBaseTile,!!windTileFailed]};});
    const targetRows=ev.s.renders.filter(r=>r.target),current=targetRows.filter(r=>r.gen>0);
    const last=current.at(-1),comp=composite(caps,targetRows,target);
    assert.ok(last,'no current geometry render');
    assert.ok(current.some(r=>r.areas.length===2&&r.areas.every(a=>a.newWorld===(kind!=='cached'))),'strip registration unproved');
    const firstDraw=current.find(r=>r.paint==='covered'),firstComposite=comp.find(f=>f.paint==='covered'),holes=current.filter(r=>r.paint==='hole');
    const strict=ev.s.frames.map(f=>!!f.flag[0]&&!f.flag[1]);
    const newTiles=a.requests.filter(r=>r.gen>0&&!a.before.has(r.id));
    if(kind==='cached')assert.equal(newTiles.length,0,'cached control unexpectedly requested new tiles');
    if(kind!=='cached')assert.ok(newTiles.length,'enlargement did not request any fresh tiles');
    if(mode==='delayed')assert.ok(holes.length&&newTiles.some(r=>r.completedAt>=a.releasedAt));
    if(mode==='empty')assert.ok(newTiles.some(r=>r.status===200&&r.kind==='empty')&&!firstDraw,'empty not rejected by pixels');
    if(mode==='error')assert.ok(newTiles.some(r=>r.status===503)&&!firstDraw,'error not rejected by pixels');
    if(mode==='full'||mode==='delayed')assert.ok(firstDraw&&last.paint==='covered','no settled tile paint');
    // Default mode is a regression gate. Explicit --observe-baseline is only for measuring
    // the old source, never a product pass. Empty 200 is intentionally NOT counted as coverage.
    if(!process.argv.includes('--observe-baseline')){
      assert.ok(ev.s.frames.every(f=>f.d[2]===target[0]*2&&f.d[3]===target[1]*2||!f.flag[0]),
        'old raster was declared ready after layout resized');
      if(kind==='cached')assert.ok(current[0].paint==='covered'&&current[0].flag[0], 'cached first actual draw was not acknowledged');
      if(mode!=='empty')assert.ok(current.every(r=>r.paint!=='hole'||!r.flag[0]||r.flag[1]), 'actual paint hole was declared ready');
      if(mode==='full'||mode==='delayed'){
        assert.ok(comp.some(f=>f.paint==='covered'),'no visually corroborated covered composite');
        assert.ok(firstDraw?.flag[0]&&!firstDraw.flag[1], 'covered draw was not acknowledged');
      }
    }
    assert.deepEqual(ext,[],'unexpected outbound attempt');assert.deepEqual(errors,[],'unexpected page error');
    const R={kind,lang,scale,mode,old,target,baselineTiles:a.before.size,newTiles:newTiles.length,
      strict,firstCoveredRender:firstDraw?.id??null,firstTargetRender:current[0]?.id??null,
      firstObservedCoveredComposite:firstComposite?.id??null,firstPhysicalDisplayFrame:'unknown',
      matchingFirstTargetComposite:comp.find(f=>f.id===current[0]?.id)?.paint??'unknown',
      renders:targetRows.map(r=>[r.id,r.gen,r.at-started,r.paint,r.flag,r.d.slice(2),r.areas.map(a=>[a.tile,a.total,a.yes,a.no,a.other])]),composite:comp,
      frames:ev.s.frames.map(f=>[f.i,f.gen,f.at-started,f.draw,f.flag,f.d.slice(2)]),
      requests:a.requests.map(r=>[r.gen,r.id,r.requestedAt-started,r.status,r.kind,r.completedAt-started]),
      events:ev.s.events.map(e=>[e.gen,e.type,e.tile,e.status,e.at-started,e.flag]),settledFlag:ev.flag,
      note:'Canvas includes every backing pixel in two explicitly bounded exposed rectangles; compositor reads their interior. Unobserved compositor frames, other strips and live-provider coverage are unknown.'};
    console.log(JSON.stringify(R));results.push(R);
  }finally{a.released=true;for(const f of a.held.splice(0))f();await ctx.close();active=null;}
}
try {
  console.error('Current-area fixture: Node '+process.version+', Chromium '+browser.version()+'; local synthetic vectors, no provider/device.');
  const match=process.argv.find(x=>x.startsWith('--only='))?.slice(7);
  for(const [kind,old,target]of cases)for(const lang of ['en','ar'])for(const scale of [1,2])for(const mode of (kind==='cached'?['full']:['full','delayed','empty','error'])){
    if(match&&![kind,lang,String(scale),mode].join(':').match(match))continue;
    await run(kind,old,target,lang,scale,mode);
  }
  assert.ok(results.length,'no matching case');
  console.error('Cases '+results.length+'; read per-generation JSON records. A fixture control pass is not a release pass.');
}finally{await browser.close();http.closeAllConnections();await new Promise(ok=>http.close(ok));}
