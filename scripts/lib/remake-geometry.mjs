// Runs synchronously inside one browser rendering frame; no scroll, navigation or booking action.
// The footer and animated sheet are siblings. Never use the CTA's bottom as the sheet top.
export function measureRemakeFrame(action, { grip, open, routeLabels, transitionTo }) {
  // Route controls may be reparented by the narrow stacked layout. Match their original
  // accessible labels afresh in every sample instead of retaining the old DOM handles.
  const sample = () => {
    const rect = el => { const r = el.getBoundingClientRect(); return { left:r.left, right:r.right, top:r.top, bottom:r.bottom }; };
    const v = window.visualViewport;
    const viewport = v ? {left:v.offsetLeft, top:v.offsetTop, width:v.width, height:v.height} : {left:0, top:0, width:innerWidth, height:innerHeight};
    const right = viewport.left + viewport.width, bottom = viewport.top + viewport.height;
    const fail = message => { throw Error('Remake geometry: ' + message); };
    if (![viewport.left,viewport.top,viewport.width,viewport.height].every(Number.isFinite) || viewport.width < 1 || viewport.height < 1) fail('missing viewport');
    if (!action?.isConnected || !grip?.isConnected || !action.closest('[data-testid="booking-action"]') || grip.getAttribute('aria-expanded') !== String(open)) fail('missing current booking state');
    // The active MapSheet contains the named grip and booking summary but not the separately anchored footer.
    let sheetNode = grip.parentElement;
    while (sheetNode && !(getComputedStyle(sheetNode).position === 'absolute' && !sheetNode.contains(action) && sheetNode.querySelector('[data-testid="booking-summary"]'))) sheetNode=sheetNode.parentElement;
    if (!sheetNode) fail('missing booking sheet');
    const frames = [...document.querySelectorAll('iframe[data-wind-map]')].filter(el => {
      const style = getComputedStyle(el), r=rect(el);
      return style.visibility !== 'hidden' && style.display !== 'none' && !el.closest('[aria-hidden="true"],[inert]') && r.left <= viewport.left+4 && r.right >= right-4 && r.top <= viewport.top+80 && r.bottom >= bottom-80;
    });
    if (frames.length !== 1) fail('expected one full-screen map, found '+frames.length);
    const frame=frames[0], map=rect(frame), sheet=rect(sheetNode), button=rect(action), side=viewport.width>viewport.height && viewport.height<520;
    // Portrait: through the middle of the centered sheet, to expose a crushed map. In side-sheet mode,
    // sample the actual free column, not the covered half of the screen. Count visible pixels rather
    // than the span between first/last hits (which would include occlusions in the middle).
    const leftBand=Math.max(0,sheet.left-viewport.left), rightBand=Math.max(0,right-sheet.right);
    const x = side ? (leftBand >= rightBand ? viewport.left+leftBand/2 : right-rightBand/2) : viewport.left+viewport.width/2;
    let visible=0, total=0, strip=0, longestStrip=0;
    for(let y=viewport.top+0.5;y<bottom;y+=1){
      total++;
      if(document.elementFromPoint(x,y)===frame){ visible++; longestStrip=Math.max(longestStrip,++strip); }
      else strip=0;
    }
    const sheetVisible=Math.max(0,Math.min(sheet.bottom,bottom)-Math.max(sheet.top,viewport.top));
    const canvas = frame.contentDocument?.querySelector('canvas'), canvasRect=canvas && rect(canvas);
    const canvasReady = !!canvasRect && canvasRect.right-canvasRect.left>10 && canvasRect.bottom-canvasRect.top>10;
    const baseTileReady = frame.contentWindow?.windBaseTile === true && !frame.contentWindow.windTileFailed;
    const labels = Object.entries(routeLabels);
    if(labels.length!==4) fail('expected four route controls');
    const routeNodes = labels.map(([key,label]) => {
      const matches = [...document.querySelectorAll('button,[role="button"]')].filter(n => n.getAttribute('aria-label')===label && n.getClientRects().length && !n.closest('[aria-hidden="true"],[inert]'));
      if(matches.length!==1) fail('missing/duplicate route control '+key);
      return [key,matches[0]];
    });
    let plateNode=routeNodes[0][1].parentElement;
    while(plateNode && !routeNodes.every(([,node])=>plateNode.contains(node)))plateNode=plateNode.parentElement;
    if(!plateNode || plateNode.contains(action) || plateNode.contains(grip) || plateNode.contains(frame))fail('missing distinct route plate');
    const reach = ([key,node]) => {
      const r=rect(node),cx=(r.left+r.right)/2,cy=(r.top+r.bottom)/2;
      const points=[[cx,cy],[r.left+4,cy],[r.right-4,cy],[cx,r.top+4],[cx,r.bottom-4]];
      return {key,rect:r,enabled:!node.disabled && node.getAttribute('aria-disabled')!=='true',
        hits:points.map(([px,py])=>node.contains(document.elementFromPoint(px,py)))};
    };
    return {viewport,canvasReady,baseTileReady,layout:{width:innerWidth,height:innerHeight},side,open,map,sheet,button,
      routePlate:rect(plateNode),targets:[...routeNodes,['grip',grip],['action',action]].map(reach),
      sampleX:x,visibleMapPx:visible,visibleMapPct:100*visible/total,longestMapStripPx:longestStrip,
      sheetVisiblePx:sheetVisible,sheetPct:100*sheetVisible/viewport.height};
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
      if(error)reject(error);else resolve({before,frames});
    };
    timer=setTimeout(()=>end(Error('Remake resize did not deliver eight target-size frames')),3000);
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

// One sample, not independently eventual assertions on different frames. Keep existing QA thresholds.
export function assertRemakeFrame(sample, expected) {
  const {width,height,open} = expected;
  const fail = message => { throw Error(`Remake geometry ${width}x${height} ${open?'expanded':'peek'}: ${message}`); };
  if(sample.layout.width!==width || sample.layout.height!==height || sample.open!==open) fail('stale viewport or detent');
  // These controlled web cases have no IME, pinch zoom or safe-area insets. Fail closed on a stale
  // visual viewport; otherwise a small portrait window could masquerade as an exempt side sheet.
  const v=sample.viewport, side=width>height && height<520;
  if (![v?.width,v?.height,v?.left,v?.top].every(Number.isFinite) || Math.abs(v.width-width)>1 || Math.abs(v.height-height)>1 || Math.abs(v.left)>1 || Math.abs(v.top)>1 || sample.side!==side) fail('stale visual viewport or side layout');
  for(const rect of [sample.map,sample.sheet,sample.button]) if(!rect || ![rect.left,rect.top,rect.right,rect.bottom].every(Number.isFinite) || rect.right<=rect.left || rect.bottom<=rect.top) fail('invalid bounds');
  if(!Number.isFinite(sample.visibleMapPx) || sample.visibleMapPx<0 || sample.visibleMapPx>Math.ceil(v.height) || Math.abs(sample.visibleMapPct-100*sample.visibleMapPx/Math.ceil(v.height-0.5))>0.5) fail('invalid map count');
  if(side && sample.visibleMapPx<1) fail('no unobstructed side map');
  if (!sample.canvasReady) fail('missing rendered map canvas');
  if (!sample.baseTileReady) fail('map has not reported a loaded base tile');
  if (![sample.visibleMapPct,sample.sheetPct,sample.sheetVisiblePx].every(Number.isFinite) || sample.sheetVisiblePx <= 0) fail('invalid sheet/map measurement');
  if(!open && !sample.side){
    if(sample.sheetPct > 45+100/sample.viewport.height) fail(`sheet ${sample.sheetPct.toFixed(2)}% > 45% (+1px rounding)`);
  }
  const plate=sample.routePlate,targets=sample.targets;
  if(!plate || ![plate.left,plate.top,plate.right,plate.bottom].every(Number.isFinite)
    || plate.left<v.left-1 || plate.right>v.left+v.width+1 || plate.top<v.top-1 || plate.bottom>v.top+v.height+1
    || plate.right<=plate.left || plate.bottom<=plate.top) fail('missing or clipped route plate');
  const overlap=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>6 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>6;
  if(overlap(plate,sample.sheet) || overlap(plate,sample.button))fail('route plate overlaps sheet or action');
  const keys=['back','pickup','dropoff','swap','grip','action'];
  if(!Array.isArray(targets) || targets.length!==keys.length || !keys.every(key=>targets.filter(t=>t.key===key).length===1))fail('missing or duplicate hit target');
  for(const t of targets){
    const r=t.rect, inside=t.key==='action'?sample.button:t.key==='grip'?sample.sheet:plate;
    // Wind's sheet grip has a 48dp rendered minimum; other interactive hit targets use
    // the real-user QA 44px floor. Half a CSS pixel is allowed solely for subpixel layout.
    const minimum=t.key==='grip'?48:44;
    if(!r || ![r.left,r.top,r.right,r.bottom].every(Number.isFinite) || r.right-r.left<minimum-0.5 || r.bottom-r.top<minimum-0.5
       || r.left<v.left-0.5 || r.right>v.left+v.width+0.5 || r.top<v.top-0.5 || r.bottom>v.top+v.height+0.5
       || r.left<inside.left-0.5 || r.right>inside.right+0.5 || r.top<inside.top-0.5 || r.bottom>inside.bottom+0.5
       || !t.enabled || t.hits?.length!==5 || !t.hits.every(hit=>hit===true))fail('clipped or hit-obstructed '+t.key);
  }
  if(!Number.isInteger(sample.longestMapStripPx) || sample.longestMapStripPx<0 || sample.longestMapStripPx>sample.visibleMapPx)fail('invalid uncovered strip');
  // Do not add a gap obscured by a translucent overlay to the unobstructed map count.
  if(!open && sample.visibleMapPct < 34) fail(`map ${sample.visibleMapPct.toFixed(2)}% < 34%`);
}

// Require every captured target-size paint, not merely the last (possibly recovered) frame.
export function assertRemakeTransition(trace,from,to) {
  if(!trace || trace.frames?.length!==8)throw Error('Remake resize: missing first eight target-size frames');
  assertRemakeFrame(trace.before,from);
  trace.frames.forEach((frame,i)=>{
    try{
      if(frame.error)throw Error(frame.error);
      assertRemakeFrame(frame,to);
    }catch(error){throw Error('Remake resize paint '+(i+1)+': '+error.message);}
  });
}
