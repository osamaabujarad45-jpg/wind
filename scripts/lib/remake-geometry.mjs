// Runs synchronously inside one browser rendering frame; no scroll, navigation or booking action.
// The footer and animated sheet are siblings. Never use the CTA's bottom as the sheet top.
// Whatever this cannot measure goes into `faults` and stays empty in the sample, so a frame with
// no booking sheet still says whether its tiles were ready and which controls could be reached.
export function measureRemakeFrame(action, { grip, open, routeLabels, transitionTo }) {
  // Route controls may be reparented by the narrow stacked layout. Match their original
  // accessible labels afresh in every sample instead of retaining the old DOM handles.
  const sample = () => {
    const faults=[], fault=(group,message)=>{faults.push({group,message});};
    const rect = el => { const r = el.getBoundingClientRect(); return { left:r.left, right:r.right, top:r.top, bottom:r.bottom }; };
    const v = window.visualViewport;
    const viewport = v ? {left:v.offsetLeft, top:v.offsetTop, width:v.width, height:v.height} : {left:0, top:0, width:innerWidth, height:innerHeight};
    const layout={width:innerWidth,height:innerHeight};
    const right = viewport.left + viewport.width, bottom = viewport.top + viewport.height;
    if (![viewport.left,viewport.top,viewport.width,viewport.height].every(Number.isFinite) || viewport.width < 1 || viewport.height < 1) {
      fault('frame','missing viewport'); // nothing below can be placed without it
      return {faults,viewport,layout,open};
    }
    const gripThere=!!grip?.isConnected, actionThere=!!action?.isConnected;
    if (!actionThere || !gripThere || !action.closest('[data-testid="booking-action"]') || grip.getAttribute('aria-expanded') !== String(open)) fault('frame','missing current booking state');
    // The active MapSheet contains the named grip and booking summary but not the separately anchored footer.
    let sheetNode = gripThere ? grip.parentElement : null;
    while (sheetNode && !(getComputedStyle(sheetNode).position === 'absolute' && !sheetNode.contains(action) && sheetNode.querySelector('[data-testid="booking-summary"]'))) sheetNode=sheetNode.parentElement;
    if (!sheetNode) fault('area','missing booking sheet');
    const frames = [...document.querySelectorAll('iframe[data-wind-map]')].filter(el => {
      const style = getComputedStyle(el), r=rect(el);
      return style.visibility !== 'hidden' && style.display !== 'none' && !el.closest('[aria-hidden="true"],[inert]') && r.left <= viewport.left+4 && r.right >= right-4 && r.top <= viewport.top+80 && r.bottom >= bottom-80;
    });
    const frame = frames.length === 1 ? frames[0] : null;
    if (!frame) fault('tiles','expected one full-screen map, found '+frames.length);
    const map=frame&&rect(frame), sheet=sheetNode&&rect(sheetNode), button=actionThere?rect(action):null, side=viewport.width>viewport.height && viewport.height<520;
    // Portrait: through the middle of the centered sheet, to expose a crushed map. In side-sheet mode,
    // sample the actual free column, not the covered half of the screen. Count visible pixels rather
    // than the span between first/last hits (which would include occlusions in the middle).
    let x=null, visible=null, total=0, strip=0, longestStrip=null;
    if(frame && (sheet || !side)){
      const leftBand=side?Math.max(0,sheet.left-viewport.left):0, rightBand=side?Math.max(0,right-sheet.right):0;
      x = side ? (leftBand >= rightBand ? viewport.left+leftBand/2 : right-rightBand/2) : viewport.left+viewport.width/2;
      visible=longestStrip=0;
      for(let y=viewport.top+0.5;y<bottom;y+=1){
        total++;
        if(document.elementFromPoint(x,y)===frame){ visible++; longestStrip=Math.max(longestStrip,++strip); }
        else strip=0;
      }
    }
    const sheetVisible=sheet&&Math.max(0,Math.min(sheet.bottom,bottom)-Math.max(sheet.top,viewport.top));
    // How much of the map's own box the canvas fills. Reported next to the readiness flag, because a
    // canvas still at its old size and a tile still loading are two different faults.
    let canvasReady=false, baseTileReady=false, tileFailed=null, canvasPct=null;
    if(frame)try{
      const canvas = frame.contentDocument?.querySelector('canvas'), canvasRect=canvas && rect(canvas);
      const w=frame.contentWindow?.innerWidth, h=frame.contentWindow?.innerHeight;
      canvasReady = !!canvasRect && canvasRect.right-canvasRect.left>10 && canvasRect.bottom-canvasRect.top>10;
      if(canvasRect && w>0 && h>0) canvasPct=100*Math.max(0,Math.min(w,canvasRect.right)-Math.max(0,canvasRect.left))*Math.max(0,Math.min(h,canvasRect.bottom)-Math.max(0,canvasRect.top))/(w*h);
      tileFailed = !!frame.contentWindow?.windTileFailed;
      baseTileReady = frame.contentWindow?.windBaseTile === true && !tileFailed;
    }catch(error){fault('tiles','map frame could not be read: '+error.message);}
    const labels = Object.entries(routeLabels);
    if(labels.length!==4) fault('controls','expected four route controls');
    const routeNodes = labels.flatMap(([key,label]) => {
      const matches = [...document.querySelectorAll('button,[role="button"]')].filter(n => n.getAttribute('aria-label')===label && n.getClientRects().length && !n.closest('[aria-hidden="true"],[inert]'));
      if(matches.length!==1){ fault('controls','missing/duplicate route control '+key); return []; }
      return [[key,matches[0]]];
    });
    let plateNode=routeNodes.length===4?routeNodes[0][1].parentElement:null;
    while(plateNode && !routeNodes.every(([,node])=>plateNode.contains(node)))plateNode=plateNode.parentElement;
    if(routeNodes.length===4 && (!plateNode || plateNode.contains(action) || plateNode.contains(grip) || (frame && plateNode.contains(frame)))){ fault('controls','missing distinct route plate'); plateNode=null; }
    const reach = ([key,node]) => {
      const r=rect(node),cx=(r.left+r.right)/2,cy=(r.top+r.bottom)/2;
      const points=[[cx,cy],[r.left+4,cy],[r.right-4,cy],[cx,r.top+4],[cx,r.bottom-4]];
      return {key,rect:r,enabled:!node.disabled && node.getAttribute('aria-disabled')!=='true',
        hits:points.map(([px,py])=>node.contains(document.elementFromPoint(px,py)))};
    };
    return {faults,viewport,canvasReady,baseTileReady,tileFailed,canvasPct,layout,side,open,map,sheet,button,
      routePlate:plateNode&&rect(plateNode),targets:[...routeNodes,...(gripThere?[['grip',grip]]:[]),...(actionThere?[['action',action]]:[])].map(reach),
      sampleX:x,visibleMapPx:visible,visibleMapPct:visible===null?null:100*visible/total,longestMapStripPx:longestStrip,
      sheetVisiblePx:sheetVisible,sheetPct:sheetVisible===null?null:100*sheetVisible/viewport.height};
  };
  if(!transitionTo)return sample();
  // Arm BEFORE asking Playwright to resize. Capture each of the first eight target-size
  // rendering frames, not a later eventually-good state; bound the monitor if no resize arrives.
  const before=sample();
  window.__windQaResizeArmed=true;
  return new Promise((resolve,reject)=>{
    const frames=[];
    let raf,timer;
    const end=(error)=>{
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      delete window.__windQaResizeArmed;
      if(error)reject(error);else resolve({before,frames}); // fewer than eight still fails, with those seen
    };
    timer=setTimeout(()=>end(),3000);
    const next=()=>{
      try{
        if(innerWidth===transitionTo.width && innerHeight===transitionTo.height){
          try{frames.push(sample());}catch(error){frames.push({error:String(error.message)});}
          if(frames.length===8){end();return;}
        }
        raf=requestAnimationFrame(next);
      }catch(error){end(error);}
    };
    raf=requestAnimationFrame(next);
  });
}

const PARTS=['tiles','area','controls'];
const rectOk=r=>!!r && [r.left,r.top,r.right,r.bottom].every(Number.isFinite) && r.right>r.left && r.bottom>r.top;

// Every failure in one sample, never only the first. `frame` means the sample itself is not the
// state that was asked for; the other three groups are the questions each frame has to answer.
// One sample, not independently eventual assertions on different frames. Keep existing QA thresholds.
export function remakeFrameFindings(sample, expected) {
  const {width,height,open} = expected, found=[];
  const fail=(group,message)=>{found.push({group,message});};
  if(!sample || sample.error){
    fail('frame',sample?.error??'no sample');
    for(const part of PARTS)fail(part,part+' not measured');
    return found;
  }
  for(const {group,message} of sample.faults??[])fail(group,message);
  // Missing input is a failure of its own, unless the sample already said why it is missing.
  const unmeasured=(group,what)=>{if(!found.some(f=>f.group===group))fail(group,what+' not measured');};
  const v=sample.viewport, side=width>height && height<520;
  if(sample.layout?.width!==width || sample.layout?.height!==height || sample.open!==open) fail('frame','stale viewport or detent');
  // These controlled web cases have no IME, pinch zoom or safe-area insets. Fail closed on a stale
  // visual viewport; otherwise a small portrait window could masquerade as an exempt side sheet.
  const viewportOk=[v?.width,v?.height,v?.left,v?.top].every(Number.isFinite) && v.width>=1 && v.height>=1;
  if (!viewportOk || Math.abs(v.width-width)>1 || Math.abs(v.height-height)>1 || Math.abs(v.left)>1 || Math.abs(v.top)>1 || sample.side!==side) fail('frame','stale visual viewport or side layout');
  if(!viewportOk){
    for(const part of PARTS)unmeasured(part,part);
    return found;
  }

  if(sample.map===null)unmeasured('tiles','map');
  else{
    if(!rectOk(sample.map))fail('tiles','invalid bounds of map');
    if(!sample.canvasReady)fail('tiles','missing rendered map canvas');
    if(!sample.baseTileReady)fail('tiles','map has not reported a loaded base tile'+(sample.tileFailed?' (a tile failed)':''));
  }

  const counted=Number.isFinite(sample.visibleMapPx) && Number.isFinite(sample.visibleMapPct);
  if(sample.visibleMapPx===null)unmeasured('area','uncovered map');
  else{
    if(!counted || sample.visibleMapPx<0 || sample.visibleMapPx>Math.ceil(v.height) || Math.abs(sample.visibleMapPct-100*sample.visibleMapPx/Math.ceil(v.height-0.5))>0.5)fail('area','invalid map count');
    if(side && sample.visibleMapPx<1)fail('area','no unobstructed side map');
    if(!Number.isInteger(sample.longestMapStripPx) || sample.longestMapStripPx<0 || sample.longestMapStripPx>sample.visibleMapPx)fail('area','invalid uncovered strip');
    // Do not add a gap obscured by a translucent overlay to the unobstructed map count.
    if(!open && counted && sample.visibleMapPct < 34)fail('area',`map ${sample.visibleMapPct.toFixed(2)}% < 34%`);
  }
  if(sample.sheet===null)unmeasured('area','sheet');
  else{
    if(!rectOk(sample.sheet))fail('area','invalid bounds of sheet');
    if(![sample.sheetPct,sample.sheetVisiblePx].every(Number.isFinite) || sample.sheetVisiblePx<=0)fail('area','invalid sheet measurement');
    else if(!open && !sample.side && sample.sheetPct > 45+100/v.height)fail('area',`sheet ${sample.sheetPct.toFixed(2)}% > 45% (+1px rounding)`);
  }

  const plate=sample.routePlate,targets=Array.isArray(sample.targets)?sample.targets:[];
  const overlap=(a,b)=>rectOk(a) && rectOk(b) && Math.min(a.right,b.right)-Math.max(a.left,b.left)>6 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>6;
  if(!rectOk(sample.button))fail('controls','invalid bounds of action');
  if(plate===null)unmeasured('controls','route plate');
  else if(!rectOk(plate) || plate.left<v.left-1 || plate.right>v.left+v.width+1 || plate.top<v.top-1 || plate.bottom>v.top+v.height+1)fail('controls','missing or clipped route plate');
  if(overlap(plate,sample.sheet) || overlap(plate,sample.button))fail('controls','route plate overlaps sheet or action');
  const keys=['back','pickup','dropoff','swap','grip','action'];
  const wrong=keys.filter(key=>targets.filter(t=>t.key===key).length!==1);
  if(wrong.length || targets.length!==keys.length)fail('controls','missing or duplicate hit target'+(wrong.length?' '+wrong.join(', '):''));
  for(const t of targets){
    // A target whose surrounding plate, sheet or button is missing is still checked against the screen.
    const r=t.rect, inside=t.key==='action'?sample.button:t.key==='grip'?sample.sheet:plate;
    // Wind's sheet grip has a 48dp rendered minimum; other interactive hit targets use
    // the real-user QA 44px floor. Half a CSS pixel is allowed solely for subpixel layout.
    const minimum=t.key==='grip'?48:44;
    if(!rectOk(r) || r.right-r.left<minimum-0.5 || r.bottom-r.top<minimum-0.5
       || r.left<v.left-0.5 || r.right>v.left+v.width+0.5 || r.top<v.top-0.5 || r.bottom>v.top+v.height+0.5
       || (inside && (r.left<inside.left-0.5 || r.right>inside.right+0.5 || r.top<inside.top-0.5 || r.bottom>inside.bottom+0.5))
       || !t.enabled || t.hits?.length!==5 || !t.hits.every(hit=>hit===true))fail('controls','clipped or hit-obstructed '+t.key);
  }
  return found;
}

// The three answers for one frame. An answer is yes only when nothing in its own group failed; the
// frame passes only when the sample is also the size and detent that was asked for.
export function remakeFrameReport(sample, expected) {
  const failures=remakeFrameFindings(sample,expected), yes=group=>!failures.some(f=>f.group===group);
  return {pass:failures.length===0,tilesReady:yes('tiles'),areaCovered:yes('area'),controlsReachable:yes('controls'),
    visibleMapPct:sample?.visibleMapPct??null,canvasPct:sample?.canvasPct??null,failures};
}

const said=failures=>failures.map(f=>f.message).join('; ');
export function assertRemakeFrame(sample, expected) {
  const failures=remakeFrameFindings(sample,expected);
  if(failures.length)throw Error(`Remake geometry ${expected.width}x${expected.height} ${expected.open?'expanded':'peek'}: ${said(failures)}`);
}

// Judge every captured target-size paint by itself, not merely the last (possibly recovered) frame.
export const REMAKE_PAINTS=8;
export function remakeTransitionReport(trace,from,to) {
  return {before:remakeFrameReport(trace?.before,from),
    paints:Array.from({length:REMAKE_PAINTS},(_,i)=>({paint:i+1,seen:!!trace?.frames?.[i],...remakeFrameReport(trace?.frames?.[i]??{error:'paint not captured'},to)}))};
}
export function assertRemakeTransition(trace,from,to) {
  if(!trace || trace.frames?.length!==REMAKE_PAINTS)throw Error('Remake resize: missing first eight target-size frames');
  const {before,paints}=remakeTransitionReport(trace,from,to), bad=[];
  if(!before.pass)bad.push('before: '+said(before.failures));
  for(const p of paints)if(!p.pass)bad.push(`paint ${p.paint}: ${said(p.failures)}`);
  if(bad.length)throw Error('Remake resize '+bad.join(' | '));
}

// Totals over every resize. A resize or paint that never arrived counts as not passed, so a run
// that captured less than it should cannot read as a clean one.
export function remakeResizeSummary(transitions, resizes) {
  const paints=transitions.flatMap(t=>t.paints), count=key=>paints.filter(p=>p[key]).length;
  return {expected:resizes*REMAKE_PAINTS,seen:count('seen'),passed:count('pass'),tilesReady:count('tilesReady'),areaCovered:count('areaCovered'),controlsReachable:count('controlsReachable')};
}
