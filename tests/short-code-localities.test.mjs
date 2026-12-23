import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { shortCodeLocalityReferences } from '../server/domain/place-index.ts';
import { crowKm, cities } from '../src/model.ts';
import { decodePlusCode, encodePlusCode, recoverPlusCode, resolveIncomingShareText, incomingShareBookPathResolved, resolveLocalitySearch, sharedSearchInput } from '../src/shared-location.ts';
import generated from '../src/short-code-localities.generated.ts';
const fixtures = [
 ['Beita','بيتا','Nablus','نابلس','osm:n332792443'],
 ['Beit Furik','بيت فوريك','Nablus','نابلس','osm:n332778921'],
 ['Yatta','يطا','Hebron','الخليل','osm:n332791981'],
 ['Dura','دورا','Hebron','الخليل','osm:n332791972'],
 ['Anabta','عنبتا','Tulkarm','طولكرم','osm:n332961581'],
 ['Beit Fajjar','بيت فجار','Bethlehem','بيت لحم','osm:n332956176'],
 ['Beit Ummar','بيت أمر','Hebron','الخليل','osm:n332956193'],
 ["Ya'bad",'يعبد','Jenin','جنين','osm:n332785035'],
];
const error={error:'short_plus_code'};
const expectPoint=async (input,target)=>{
 const result=await resolveLocalitySearch(input);assert.ok(result&&'point'in result,input);
 assert.ok(crowKm(result.point,target)<.025,input+' wrong cell');
 const share=await resolveIncomingShareText(input);assert.deepEqual(share,result);
 const url=new URL('https://example.invalid'+await incomingShareBookPathResolved(input,1));
 assert.deepEqual({latitude:Number(url.searchParams.get('sharedLat')),longitude:Number(url.searchParams.get('sharedLng'))},result.point);
 return result;
};
test('generated reference data matches the existing public-only map index and remains small',()=> {
 assert.deepEqual(generated, shortCodeLocalityReferences());assert.ok(generated.length>1000);
 assert.ok(readFileSync(new URL('../src/short-code-localities.generated.ts',import.meta.url)).length<250000);
 for(const row of generated){assert.match(row.id,/^osm:[nwr]\d+$/);assert.ok(row.labels.length);assert.deepEqual(Object.keys(row).sort(),['city','governorate','id','labels','latitude','longitude'])}
});
for(const [en,ar,gov,govAr,id] of fixtures)test(en+': named and qualified compact/full codes recover same cell in both input languages and routes',async()=>{
 const row=generated.find(r=>r.id===id);assert.ok(row);
 const full=encodePlusCode(row),target=decodePlusCode(full);
 for(const prefix of [full.slice(4),full.slice(6)]) for(const label of [en,ar,en+', '+gov,ar+'، '+govAr,en+' '+gov,ar+' '+govAr])
   await expectPoint(prefix+' '+label,target);
 await expectPoint(full,target);
});
test('canonical seat and reviewed whole aliases; unknown/conflicting labels cannot choose a region',async()=>{
 const city=cities.find(c=>c.id==='hebron'),target=decodePlusCode(encodePlusCode(city)),short=encodePlusCode(city).slice(6);
 for(const label of ['Hebron','Khalil','Al-Khalil','الخَلِيل','الخليل']) await expectPoint(short+' '+label,target);
 const village=generated.find(r=>r.id==='osm:n332792443'),q=encodePlusCode(village).slice(6);
 for(const label of ['Beita, Hebron','Unknown Village, Nablus','NotNablus','Nablus, Tulkarm','طولكرم، نابلس','Beita, Nablus, Hebron','Jaba','جبع','Jaba, Nablus','جبع، نابلس','الزاوية','Al Zawiya']){
   const input=q+' '+label;assert.deepEqual(await resolveLocalitySearch(input),error,label);
   assert.deepEqual(await resolveIncomingShareText(input),error,label);
   assert.ok((await incomingShareBookPathResolved(input,1)).includes('sharedError=short_plus_code'));
 }
});
test('reviewed existing village alias succeeds without promoting a fuzzy POI or unrecognized qualifier',async()=>{
 const row=generated.find(r=>r.id==='osm:n3535939784'),cell=decodePlusCode(encodePlusCode(row)),code=encodePlusCode(row).slice(6);
 for(const label of ['Aslah','Isla','عسلة','Aslah, Qalqilya'])await expectPoint(code+' '+label,cell);
 assert.deepEqual(await resolveLocalitySearch(code+' Aslah, Nablus'),error);
});
test('uncertain cell-edge reference is refused rather than shifting to another repeated cell',async()=>{
 const ref=generated.find(r=>r.id==='osm:n332792443'),nearEdge={latitude:ref.latitude+.0248,longitude:ref.longitude};
 const full=encodePlusCode(nearEdge),short=full.slice(6);
 assert.ok(crowKm(recoverPlusCode(short,ref),decodePlusCode(full))<.025);
 assert.deepEqual(await resolveLocalitySearch(short+' Beita, Nablus'),error);
 assert.deepEqual(await resolveIncomingShareText(short+' بيتا، نابلس'),error);
 await expectPoint(full,decodePlusCode(full));
});
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
function moduleFrom(file,mocks){
 const src=ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const mod={exports:{}};runInNewContext(src,{module:mod,exports:mod.exports,require:key=>{assert.ok(key in mocks,key);return mocks[key]},URL});
 return mod.exports;
}
test('native Android share waits for actual local data and returns only the intended preview coordinates',async()=>{
 let payload='RP+W7 Beita, Nablus',cleared=0;
 const native=moduleFrom('src/app/+native-intent.ts',{'react-native':{Platform:{OS:'android'}},'expo-sharing':{
  getSharedPayloads:()=>[{shareType:'text',value:payload}],clearSharedPayloads(){cleared++}},'../owner-device':{OWNER_PROVISION_PREFIX:'synthetic://owner'},
  '../shared-location':{incomingShareBookPathResolved}});
 for(const text of ['RP+W7 Beita, Nablus','RP+W7 بيتا، نابلس']){
  payload=text;const answer=await native.redirectSystemPath({path:'/expo-sharing',initial:true});
  assert.match(answer,/^\/book\?sharedLat=/);assert.ok(!answer.includes('RP%2B'));assert.ok(!answer.includes('Beita'));
  const p=new URL('https://example.invalid'+answer);const row=generated.find(r=>r.id==='osm:n332792443');
  assert.ok(crowKm({latitude:Number(p.searchParams.get('sharedLat')),longitude:Number(p.searchParams.get('sharedLng'))},row)<.025);
 }
 payload='RP+W7 Unknown, Nablus';assert.match(await native.redirectSystemPath({path:'/expo-sharing',initial:true}),/sharedError=short_plus_code/);assert.equal(cleared,3);
});
// Actual book.tsx share effect is extracted intact. UI/state are controlled; no booking/network request.
function bookingEffect(){
 const file=read('src/app/book.tsx'),node=ts.createSourceFile('book.tsx',file,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let captured;
 function visit(n){if(ts.isCallExpression(n)&&n.expression.getText(node)==='useEffect'&&n.arguments[1]?.getText(node).includes('params.sharedSeq'))captured=n.arguments[0].getText(node);ts.forEachChild(n,visit)}visit(node);assert.ok(captured);
 return ts.transpileModule('module.exports='+captured,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('same local code in booking share entry agrees with search/native and never invokes link resolver',async()=>{
 const src=bookingEffect(),ref={current:null},handled={current:null},pins=[],errors=[],net=[];const raw='RP+W7 Beita, Nablus';
 const mod={exports:{}};
 runInNewContext(src,{module:mod,params:{sharedLink:raw,sharedSeq:'1'},ready:true,pending:false,shareRequest:ref,handledShare:handled,AbortController,resolveIncomingShareText,
  openSharedPin:p=>pins.push(p),showSharedError:e=>errors.push(e),api:path=>{net.push(path);throw Error('no network')}});
 const cleanup=mod.exports();await turn();await turn();
 assert.deepEqual(pins,[(await resolveLocalitySearch(raw)).point]);assert.equal(net.length,0);assert.equal(errors.length,0);cleanup();
});
test('booking share drops stale delayed resolver results, and new failure never guesses a pin',async()=>{
 const src=bookingEffect(),ref={current:null},handled={current:null},pins=[],errors=[],requests=[];
 const held=raw=>new Promise(resolve=>requests.push({raw,resolve}));
 const begin=(raw,seq)=>{const mod={exports:{}};runInNewContext(src,{module:mod,params:{sharedLink:raw,sharedSeq:seq},ready:true,pending:false,shareRequest:ref,handledShare:handled,AbortController,
  resolveIncomingShareText:held,openSharedPin:p=>pins.push(p),showSharedError:e=>errors.push(e),api:()=>{throw Error('unexpected network')}});return mod.exports()};
 const one=begin('RP+W7 Beita, Nablus','1');await turn();one();const two=begin('WR+42 Yatta, Hebron','2');await turn();
 requests[1].resolve(await resolveIncomingShareText(requests[1].raw));await turn();requests[0].resolve(await resolveIncomingShareText(requests[0].raw));await turn();
 assert.deepEqual(pins,[(await resolveLocalitySearch(requests[1].raw)).point]);two();const three=begin('RP+W7 Unknown, Nablus','3');await turn();requests[2].resolve(error);await turn();
 assert.equal(pins.length,1);assert.deepEqual(errors,['short_plus_code']);three();
});

test('unsupported and partial compact-code shapes remain private, ordinary plus names stay searchable',async()=>{
 for(const text of ['+W7 Beita','RP+W Beita','CWC8+ Beita','RP++W7 Beita','CWC8+R9Ramallah','8G3QCWC8+R9Ramallah','CWC8 + R9 Ramallah','RP + W7 Beita','RP+W7Ramallah','24+W7Beita','24 + W7 Beita','24  +  W7 Beita','2345+67Beita','RP++W7 بيتا','CWC8++R9','CWC8+WA Beita','RP+WC7Beita','+R9 Nablus','بيتا +W7','RP+W بيتا','＋W7 Beita','ＲＰ＋Ｗ Beita']){
  const first=sharedSearchInput(text);assert.ok(first&&typeof first==='object'&&'error'in first,text);
  const result=await resolveLocalitySearch(text);assert.ok(result&&typeof result==='object'&&'error'in result,text);
  assert.ok('error'in await resolveIncomingShareText(text));
 }
 for(const text of ['A+ School','C++ Academy','Shop+ Cafe','24+7 pharmacy','24+7','HP+ store','HP+Printer','HP+Ink','HP + Printer','HP+ خدمات','HP+','WC+ cafe','365+ store','Dr.Ahmed/clinic'])assert.equal(sharedSearchInput(text),null,text);
 await expectPoint('ＲＰ＋Ｗ７ Beita, Nablus',decodePlusCode(encodePlusCode(generated.find(r=>r.id==='osm:n332792443'))));
});

test('single full-code captions work; a second independently location-shaped value refuses instead of guessing',async()=>{
 const beita=encodePlusCode(generated.find(r=>r.id==='osm:n332792443')),yatta=encodePlusCode(generated.find(r=>r.id==='osm:n332791981'));
 await expectPoint(beita+' Beita, Nablus',decodePlusCode(beita));
 for(const rest of [yatta,'https://maps.google.com/maps?q=31.9038,35.2034','geo:31.9038,35.2034','31.9038,35.2034']){
  const input=beita+' '+rest;
  assert.deepEqual(await resolveLocalitySearch(input),{error:'bad_link'});assert.deepEqual(await resolveIncomingShareText(input),{error:'bad_link'});
 }
});

test('canonical Al-Bireh and distant exact-name locality cannot bypass namesake protection',async()=>{
 const far=generated.find(r=>r.id==='osm:n4229690979');assert.ok(far);const full=encodePlusCode(far),short=full.slice(6),seat=cities.find(c=>c.id==='bireh');
 for(const input of [short+' al Bireh',short+' البيرة',encodePlusCode(seat).slice(6)+' Al-Bireh']){
  assert.deepEqual(await resolveLocalitySearch(input),error,input);assert.deepEqual(await resolveIncomingShareText(input),error,input);
 }
 await expectPoint(full,decodePlusCode(full));await expectPoint(encodePlusCode(seat),decodePlusCode(encodePlusCode(seat)));
 const alternateNablus=generated.find(r=>r.id==='osm:w1590511019');assert.ok(alternateNablus);
 const otherFull=encodePlusCode(alternateNablus);
 assert.deepEqual(await resolveLocalitySearch(otherFull.slice(6)+' Nablus'),error);
 await expectPoint(otherFull,decodePlusCode(otherFull));
});

test('a shared village name is accepted only when every place of that name gives the same cell',async()=>{
 const named=label=>generated.filter(r=>r.labels.includes(label));
 const jaba=named('جبع');assert.ok(jaba.length>1);
 for(const row of jaba){
  const full=encodePlusCode(row),label=row.labels[0];
  await expectPoint(full.slice(4)+' '+label,decodePlusCode(full)); // four digits before "+": one cell per degree
  assert.deepEqual(await resolveLocalitySearch(full.slice(6)+' '+label),error);
 }
});

test('a city with its own governorate is that city; with another it is refused',async()=>{
 const seat=cities.find(c=>c.id==='bireh'),full=encodePlusCode(seat);
 const nablus=cities.find(c=>c.id==='nablus'),code=encodePlusCode(nablus).slice(4);
 await expectPoint(code+' Nablus, Nablus Governorate',decodePlusCode(encodePlusCode(nablus)));
 assert.deepEqual(await resolveLocalitySearch(code+' Nablus, Hebron'),error);
 for(const label of ['Al Bireh, Ramallah','Al Bireh, Ramallah and Al Bireh Governorate']){
  const got=await resolveLocalitySearch(full.slice(4)+' '+label);
  if('point' in got)assert.ok(crowKm(got.point,seat)<.025);else assert.deepEqual(got,error);
 }
});

test('a region far from every place of a shared name is refused, a near one is accepted',async()=>{
 const rows=generated.filter(r=>r.labels.includes('Rawabi'));assert.ok(rows.length);
 for(const row of rows){
  const full=encodePlusCode(row),code=full.slice(4);
  for(const label of ['Rawabi','روابي','Rawabi, Ramallah','روابي، رام الله، فلسطين'])await expectPoint(code+' '+label,decodePlusCode(full));
  for(const label of ['Rawabi, Hebron','روابي، الخليل','Rawabi, Hebron, Palestine'])assert.deepEqual(await resolveLocalitySearch(code+' '+label),error,label);
 }
});

test('no shared name anywhere in the catalogue yields a wrong cell',async()=>{
 for(const row of generated){
  const full=encodePlusCode(row),target=decodePlusCode(full);
  for(const prefix of [full.slice(4),full.slice(6)]) for(const label of row.labels){
   const got=await resolveLocalitySearch(prefix+' '+label);
   assert.ok(got&&typeof got==='object');
   if('point' in got) assert.ok(crowKm(got.point,target)<.025,prefix+' '+label);
  }
 }
});

test('the country a map app adds after the town changes nothing; a country alone names no town',async()=>{
 const row=generated.find(r=>r.id==='osm:n332792443'),full=encodePlusCode(row),target=decodePlusCode(full);
 for(const label of ['Beita, Palestine','Beita, Nablus, West Bank','بيتا، فلسطين','بيتا، نابلس، الضفة الغربية','Beita, West Bank, Palestine'])await expectPoint(full.slice(4)+' '+label,target);
 const seat=cities.find(c=>c.id==='tulkarm'),code=encodePlusCode(seat);
 for(const label of ['Tulkarm, Palestine','طولكرم، فلسطين','Tulkarm, Tulkarm Governorate','طولكرم، محافظة طولكرم','Tulkarm, Israel'])await expectPoint(code.slice(4)+', '+label,decodePlusCode(code));
 for(const label of ['Palestine','West Bank','فلسطين'])assert.deepEqual(await resolveLocalitySearch(code.slice(4)+' '+label),error,label);
});

test('a code shared together with the map app\'s own short link opens that link',async()=>{
 const link='https://maps.app.goo.gl/AbC1234';
 for(const code of ['CWC8+R9','CWC8+R9 Ramallah','8G3QCWC8+R9','CWC8+R9 Unknown'])assert.deepEqual(await resolveIncomingShareText(code+'\n'+link),{shortLink:link},code);
});

test('a Plus Code still being typed shows no error and is never searched as a name',()=>{
 for(const text of ['CWC8+','CWC8+R','849VCWC8+R','RP+W'])assert.equal(sharedSearchInput(text),'pending',text);
});
