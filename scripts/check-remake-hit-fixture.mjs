// Focused browser control for the same QA measure used by the real-user gate. No app or backend,
// no remote requests; the frame is a synthetic canvas and deliberately injected overlays.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {measureRemakeFrame,assertRemakeFrame,assertRemakeTransition} from './lib/remake-geometry.mjs';
const browser=await chromium.launch({headless:true,...(process.env.QA_CHROME?{executablePath:process.env.QA_CHROME}:{}),args:['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']});
try {
  const page=await browser.newPage({viewport:{width:711,height:1138}});
  let outside=0;
  await page.route('**/*',r=>{outside++;return r.abort();});
  const routeLabels={back:'Back',pickup:'Pickup',dropoff:'Destination',swap:'Swap'};
  await page.setContent(`<style>
    body{margin:0}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
    #route{position:absolute;top:8px;left:8px;right:8px;height:100px;display:grid;grid-template-columns:48px 1fr;grid-template-rows:48px 48px;background:white}
    button{box-sizing:border-box}#sheet{position:absolute;left:0;right:0;bottom:-300px;height:calc(40vh + 300px);background:white}
    #grip{width:100%;height:48px}#footer{position:absolute;bottom:8px;left:8px;right:8px}#action{height:48px;width:100%}
    #block{position:absolute;z-index:100;pointer-events:auto;background:#fc08;display:none}
  </style><iframe data-wind-map srcdoc="<canvas width='711' height='1138'></canvas>"></iframe>
  <div id="route"><button aria-label="Back">Back</button><button aria-label="Pickup">Pickup</button>
  <button aria-label="Swap">Swap</button><button aria-label="Destination">Destination</button></div>
  <div id="sheet"><button id="grip" aria-expanded="false">Grip</button><div data-testid="booking-summary">Summary</div></div>
  <div id="footer" data-testid="booking-action"><button id="action">Action</button></div><div id="block"></div>`);
  const frame=page.locator('iframe');
  await frame.contentFrame().locator('canvas').waitFor();
  await frame.evaluate(el=>{el.contentWindow.windBaseTile=true;});
  const action=page.locator('#action'),grip=await page.locator('#grip').elementHandle();
  const measure=()=>action.evaluate(measureRemakeFrame,{grip,open:false,routeLabels});
  const old={width:711,height:1138,open:false},narrow={width:375,height:669,open:false};
  assertRemakeFrame(await measure(),old);
  const transition=action.evaluate(measureRemakeFrame,{grip,open:false,routeLabels,transitionTo:{width:375,height:669}});
  await page.waitForFunction(()=>window.__windQaResizeArmed===true);
  await page.setViewportSize({width:375,height:669});
  assertRemakeTransition(await transition,old,narrow);
  assertRemakeFrame(await measure(),narrow);
  // Real non-interactive div overlays the pickup hit box without changing any button attributes.
  await page.evaluate(()=>{
    const b=document.querySelector('#block'),r=document.querySelector('[aria-label=Pickup]').getBoundingClientRect();
    Object.assign(b.style,{display:'block',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});
  });
  const blocked=await measure();
  assert.equal(blocked.targets.find(t=>t.key==='pickup').hits[0],false);
  assert.throws(()=>assertRemakeFrame(blocked,narrow),/hit-obstructed pickup/);
  await page.evaluate(()=>{
    document.querySelector('#block').style.display='none';
    document.querySelector('#route').style.height='500px';
  });
  const overlapping=await measure();
  assert.throws(()=>assertRemakeFrame(overlapping,narrow),/route plate overlaps sheet/);
  await page.evaluate(()=>{document.querySelector('#route').style.removeProperty('height');document.querySelector('#block').removeAttribute('style');});
  await page.setViewportSize({width:711,height:1138});
  const resizeCover=await page.addStyleTag({content:'@media(max-width:400px){#block{display:block;left:56px;top:8px;width:311px;height:48px}}'});
  const coveredTransition=action.evaluate(measureRemakeFrame,{grip,open:false,routeLabels,transitionTo:{width:375,height:669}});
  await page.waitForFunction(()=>window.__windQaResizeArmed===true);
  await page.setViewportSize({width:375,height:669});
  const during=await coveredTransition;
  assert.equal(during.frames.length,8);
  assert.ok(during.frames.every(f=>f.targets.find(t=>t.key==='pickup').hits[0]===false));
  assert.throws(()=>assertRemakeTransition(during,old,narrow),/resize paint 1.*hit-obstructed pickup/);
  await resizeCover.evaluate(node=>node.remove());
  assertRemakeFrame(await measure(),narrow); // recovery must not erase the eight red transition frames
  await grip.dispose();
  assert.equal(outside,0);
  console.log('PASS: healthy resize/settled controls, real pickup obstruction, real plate/sheet overlap, blocked transition then recovery; zero network requests');
} finally {await browser.close();}
