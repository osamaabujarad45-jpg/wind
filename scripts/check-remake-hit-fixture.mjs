// Focused browser control for the same QA measure used by the real-user gate. No app or backend,
// no remote requests; the frame is a synthetic canvas and deliberately injected overlays.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {measureRemakeFrame,assertRemakeFrame,assertRemakeTransition} from './lib/remake-geometry.mjs';
import {measureReading,readingFindings} from './lib/ui-geometry-audit.mjs';

async function checkReading(page) {
  await page.setViewportSize({width:711,height:1800}); // every example on screen at once
  await page.setContent(`<style>
    body{margin:0;font:20px/32px sans-serif}
    iframe{display:block;width:100%;height:64px;border:0}
    .short{width:85px;white-space:nowrap;overflow:hidden}
    .dots{text-overflow:ellipsis}
    .between{width:130px;overflow:hidden;margin-bottom:80px}
    .low{height:14px;overflow:hidden;margin-bottom:20px}
    .clamp{width:130px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;margin-bottom:80px}
    #base{position:relative;height:75px}
    #base>div{position:absolute;inset:0}
    #passive{pointer-events:none}
  </style>
  <iframe data-wind-map srcdoc="<div class='stop-label' hidden>Pickup</div>"></iframe>`);
  const empty = readingFindings(await measureReading(page));
  await page.evaluate(() => {
    document.querySelector('iframe').contentDocument.querySelector('.stop-label').hidden = false;
    document.body.insertAdjacentHTML('beforeend', `
      <div class="short">Customer pays cash</div>
      <div class="short" dir="rtl">يدفع الزبون نقداً عند الاستلام</div>
      <div class="short dots">Turn on location</div>
      <div class="low">Short box</div>
      <div class="clamp">First line and another line</div>
      <div class="between" style="height:32px">Even edge drops the second line</div>
      <div class="between" style="height:34px">Sliver edge drops the second line</div>
      <div class="between" style="height:32px"><div>Inner box drops the second line</div></div>
      <div class="clamp">Nested start <span>nested tail on a later line</span></div>
      <div style="height:40px;overflow:hidden"><div style="height:60px"></div><div>Below a closed panel</div></div>
      <div style="width:130px;height:32px;overflow-y:auto"><div>Scrolled list keeps its next line</div></div>
      <div id="base"><div style="background:white"></div><div id="passive">
        <div>Whole passive text</div><div class="low">Cut passive text</div>
      </div></div>
      <div id="pickup" role="button" aria-label="Pickup: Long market street"><div class="short dots">Long market street</div></div>
      <div role="button" aria-label="الوجهة: دوار الشهداء وسط المدينة"><div class="short dots" dir="rtl">دوار الشهداء وسط المدينة</div></div>`);
  });
  const read = () => measureReading(page,{routeLabels:{pickup:'Pickup: Long market street',dropoff:'الوجهة: دوار الشهداء وسط المدينة'}});
  const sample = await read();
  const issues = readingFindings(sample);
  console.log('Reading fixture:',JSON.stringify({
    empty:empty.map(f=>f.kind), labels:sample.labels.length,
    passive:sample.lines.filter(l=>l.text.includes('passive')).map(l=>l.text),
    cuts:issues.map(f=>[f.text,f.cutXPx,f.cutYPx]),
  }));
  assert.deepEqual(empty.map(f=>f.kind),['MISSING_TEXT','MISSING_STOP_LABEL']);
  assert.equal(sample.labels.length,1);
  assert.ok(sample.lines.some(l=>l.text==='Whole passive text'));
  assert.deepEqual(issues.map(f=>f.text),['Customer pays cash','يدفع الزبون نقداً عند الاستلام','Turn on location',
    'Short box','First line and another line','Even edge drops the second line','Sliver edge drops the second line',
    'Inner box drops the second line','nested tail on a later line','Cut passive text']);
  assert.ok(issues.slice(0,3).every(f=>f.cutXPx>4));
  assert.ok(issues[0].seen.right<issues[0].line.right && issues[1].seen.left>issues[1].line.left);
  assert.ok(issues.slice(3).every(f=>f.cutYPx>4));
  assert.equal(await page.locator('#passive div').first().evaluate(el=>getComputedStyle(el).pointerEvents),'none');

  // A real foreground cover still obscures passive text. The white layer behind it did not.
  await page.locator('#base').evaluate(el=>el.insertAdjacentHTML('beforeend','<div id="cover" data-testid="cover" style="background:black"></div>'));
  assert.deepEqual(readingFindings(await read()).find(f=>f.text==='Whole passive text').coveredBy,['cover']);
  await page.locator('#cover').evaluate(el=>el.remove());
  // A footer over the lower part of a line hides it too, though the middle of the line is clear.
  await page.locator('#base').evaluate(el=>el.insertAdjacentHTML('beforeend','<div id="cover" data-testid="half" style="top:19px;background:black"></div>'));
  assert.deepEqual(readingFindings(await read()).find(f=>f.text==='Whole passive text').coveredBy,['half']);
  await page.locator('#cover').evaluate(el=>el.remove());
  // Ellipsis styling alone never grants a stop exception on a captain screen.
  assert.ok(readingFindings(await measureReading(page)).some(f=>f.text==='Long market street' && f.cutXPx>4));
  // An ancestor slicing the route plate is still a failure, even with a valid single-line stop.
  await page.locator('#pickup').evaluate(el=>Object.assign(el.style,{width:'56px',overflow:'hidden'}));
  assert.ok(readingFindings(await read()).some(f=>f.text==='Long market street' && f.cutXPx===29));
  await page.addStyleTag({content:'.short,.low,.clamp,.between,[role=button]{width:auto!important;height:auto!important;overflow:visible!important;-webkit-line-clamp:unset}'});
  assert.deepEqual(readingFindings(await read()),[]);
}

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
  await checkReading(page);
  assert.equal(outside,0);
  console.log('PASS: healthy resize/settled controls, real pickup obstruction, real plate/sheet overlap, blocked transition then recovery; zero network requests');
} finally {await browser.close();}
