// DLV-18 ordinary Buy Again: actual registered domain route + native in-memory SQLite + actual client helpers and UI action.
// No HTTP listener, device, real orders, provider or cart storage. Existing TypeScript test dependency only.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { registerShop } from '../server/domain/shop.ts';
import { fetchReorder, reorderChanges } from '../src/shop-reorder.ts';
import { SHOP_BASKET_TERMS_VERSION } from '../src/shop-order-contract.ts';
import { priceItemWithVariants } from '../src/shop-variants.ts';
import * as model from '../src/model.ts';
import { copy } from '../src/copy.ts';

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(`
 CREATE TABLE users(id INTEGER PRIMARY KEY,status TEXT);
 CREATE TABLE orders(id INTEGER PRIMARY KEY,customer_id INTEGER,service TEXT,status TEXT,dropoff_city TEXT,dropoff_lat REAL,dropoff_lng REAL,dropoff_note TEXT);
 CREATE TABLE shop_orders(order_id INTEGER PRIMARY KEY,merchant_id INTEGER);
 CREATE TABLE shop_snapshots(id INTEGER PRIMARY KEY,order_id INTEGER,reason TEXT,body TEXT);
 CREATE TABLE merchants(id INTEGER PRIMARY KEY,owner_user_id INTEGER,name TEXT,category TEXT,city TEXT,lat REAL,lng REAL,status TEXT,paused_new INTEGER,licence_expires_at INTEGER,min_order_agorot INTEGER,delivery_fee_agorot INTEGER,service_fee_agorot INTEGER,prep_minutes INTEGER);
 CREATE TABLE merchant_hours(merchant_id INTEGER,weekday INTEGER,open_min INTEGER,close_min INTEGER);
 CREATE TABLE merchant_items(id INTEGER PRIMARY KEY,merchant_id INTEGER,section TEXT,name_ar TEXT,name_en TEXT,price_agorot INTEGER,by_weight INTEGER,available INTEGER,variant_groups TEXT,deleted_at INTEGER);
 INSERT INTO users VALUES(2,'active');
`);
const point=model.city('tulkarm'), merchantId=90, customer={id:20,role:'customer'};
sqlite.prepare('INSERT INTO merchants VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(merchantId,2,'Synthetic shop','restaurant','tulkarm',point.latitude,point.longitude,'active',0,Date.now()+86_400_000,0,200,0,20);
for(let day=0;day<7;day++)sqlite.prepare('INSERT INTO merchant_hours VALUES(?,?,?,?)').run(merchantId,day,0,1440);
const size={id:'size',nameAr:'الحجم',nameEn:'Size',required:true,minSelect:1,maxSelect:1,options:[
 {id:'small',nameAr:'صغير',nameEn:'Small',deltaAgorot:0,available:true},
 {id:'large',nameAr:'كبير',nameEn:'Large',deltaAgorot:500,available:true},
]};
const optional={id:'addons',nameAr:'إضافات',nameEn:'Add-ons',required:false,minSelect:0,maxSelect:1,options:[{id:'garlic',nameAr:'ثوم',nameEn:'Garlic',deltaAgorot:200,available:true}]};
const catalogue = [
 [1,'فلافل','Falafel',2000,0,1,null],
 [2,'وجبة','Meal',2000,0,1,'[]'],
 [3,'خبز','Bread',300,0,1,null],
 [4,'سلطة','Salad',2000,0,0,null],
 [5,'بيتزا','Pizza',3000,0,1,JSON.stringify([size])],
 [6,'زيت','Oil',1400,1,1,null],
 [7,'طبق','Dish',2000,0,1,'{bad'],
 [9,'عصير','Juice',400,0,1,null],
];
 for(const row of catalogue)sqlite.prepare('INSERT INTO merchant_items VALUES(?,?,?,?,?,?,?,?,?,?)').run(row[0],merchantId,'Food',...row.slice(1),null);
const past=(itemId,nameAr,nameEn,unitAgorot,group=null,optionId=null)=>{
 const priced=group?priceItemWithVariants(unitAgorot,[group],[{groupId:group.id,optionIds:[optionId]}]):null;
 if(priced){assert.equal(priced.ok,true);unitAgorot=priced.unitAgorot;nameAr+=` · ${priced.summaryAr}`;nameEn+=` · ${priced.summaryEn}`;}
 return {id:itemId,itemId,nameAr,nameEn,policy:'remove',byWeight:false,qtyMilli:2000,unitAgorot,estimateAgorot:unitAgorot*2,finalAgorot:null,removed:false,substituteFor:null};
};
const falafel=past(1,'فلافل','Falafel',2000,optional,'garlic'), meal=past(2,'وجبة','Meal',2000,size,'large'),
 bread=past(3,'خبز','Bread',300), unavailable=past(4,'سلطة','Salad',2000,optional,'garlic'),
 pizza=past(5,'بيتزا','Pizza',3000,size,'large'), oil=past(6,'زيت','Oil',1400),
 malformed=past(7,'طبق','Dish',2000,size,'large'), removed=past(8,'مفقود','Removed item',2000),
 juice=past(9,'عصير','Juice',300);
const scenarios=[[101,[falafel]],[102,[meal]],[103,[falafel,bread]],[104,[unavailable]],[105,[removed]],
 [106,[pizza,bread]],[107,[oil]],[108,[malformed]],[109,[juice]],[110,[unavailable,falafel,bread]]];
for(const [id,lines] of scenarios){
 sqlite.prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?)').run(id,customer.id,'shop','completed','tulkarm',point.latitude,point.longitude,'Synthetic receipt');
 sqlite.prepare('INSERT INTO shop_orders VALUES(?,?)').run(id,merchantId);
 sqlite.prepare('INSERT INTO shop_snapshots VALUES(?,?,?,?)').run(id,id,'placement',JSON.stringify({lines}));
}
// A normal merchant label may contain the same separator used by historical option summaries.
const renamedItems=[
 [30,'وجبة · عشاء خاص','Supper · Special',2000,0,1,'[]'],
 [31,'خبز · طازج','Bread · Fresh',350,0,1,null],
 [32,'حلوى · اليوم','Sweets · Today',500,0,1,null],
 [33,'شراب · بارد','Drink · Cold',500,0,1,null],
 [34,'صحن · حجم كبير','Plate · New',2000,0,1,null],
];
 for(const row of renamedItems)sqlite.prepare('INSERT INTO merchant_items VALUES(?,?,?,?,?,?,?,?,?,?)').run(row[0],merchantId,'Food',...row.slice(1),null);
const renamedOrders=[
 [301,[past(30,'وجبة · غداء','Lunch · Menu',2000,optional,'garlic'),bread]],
 [302,[past(31,'خبز · طازج','Bread · Fresh',300)]],
 [303,[past(32,'حلوى · أمس','Sweets · Yesterday',500),bread]],
 [304,[past(33,'شراب','Drink',400)]],
 [305,[past(34,'صحن','Plate · Old',2000,size,'large'),bread]],
];
for(const [id,lines] of renamedOrders){
 sqlite.prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?)').run(id,customer.id,'shop','completed','tulkarm',point.latitude,point.longitude,'Synthetic rename receipt');
 sqlite.prepare('INSERT INTO shop_orders VALUES(?,?)').run(id,merchantId);
 sqlite.prepare('INSERT INTO shop_snapshots VALUES(?,?,?,?)').run(id,id,'placement',JSON.stringify({lines}));
}

const initialChanges=sqlite.prepare('SELECT total_changes() AS n').get().n, routes=new Map();
const never=()=>{throw new Error('Unexpected write, push or order command during read-only reorder')};
const db={backend:'sqlite',inTransaction:false,memo:async(_key,read)=>read(),
 one:async(sql,...p)=>sqlite.prepare(sql).get(...p),all:async(sql,...p)=>sqlite.prepare(sql).all(...p),run:never,exec:never};
registerShop((method,path,handler)=>routes.set(`${method} ${path}`,handler),{
 db,profileModes:false,enabled:()=>true,need:(user,role)=>assert.equal(user.role,role),needActive:()=>{},
 fail:(status,message)=>{throw Object.assign(new Error(message),{status})},queuePush:never,wakeOrderLive:never,getOrder:never,
 settings:never,dispatch:never,flushPush:never,journal:never,driverCommand:never,
});
const againRoute=routes.get('POST /api/orders/:id/shop/again');assert.equal(typeof againRoute,'function');
const wire=async(id)=>againRoute({user:customer,params:[String(id)],body:{},query:new URLSearchParams()});
const readFresh=(id)=>fetchReorder(id,async(path,body)=>{
 assert.equal(path,`/orders/${id}/shop/again`);assert.deepEqual(body,{});return wire(id);
});
after(()=>{assert.equal(sqlite.prepare('SELECT total_changes() AS n').get().n,initialChanges,'reorder never writes orders or catalogue');sqlite.close();});
const source=readFileSync(new URL('../src/shop-ui.tsx',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function ui(id,language,existing=null){
 const confirms=[],paths=[],errors=[],calls=[],written=[];
 let reads=0;
 const c=copy[language],exports={};
 const stubs={
  'react':{},'react/jsx-runtime':{jsx(){},jsxs(){},Fragment:'Fragment'},'react-native':{},
  'expo-router':{router:{push:target=>paths.push(JSON.parse(JSON.stringify(target)))}},
  api:{api:async(path,body)=>{calls.push(path);assert.equal(path,`/orders/${id}/shop/again`);assert.deepEqual(JSON.parse(JSON.stringify(body)),{});return wire(id)},ApiError:Error},
  model, 'shop-cart':{currentCart:async()=>{reads++;return existing},replaceCart:cart=>{written.push(cart);return true}},
  'shop-reorder':{fetchReorder,reorderChanges},
  ui:{fill:(msg,data)=>msg.replace(/\{(\w+)\}/g,(_,key)=>data[key]),confirm:(text,accept,yes,cancel)=>confirms.push({text,accept,yes,cancel})},
 };
 runInNewContext(compiled,{exports,require:name=>stubs[name]??stubs[name.split('/').at(-1).replace(/\.ts$/,'')]??{}},{filename:'src/shop-ui.tsx'});
 return {confirms,paths,errors,calls,written,reads:()=>reads,run:()=>exports.reorderShop({id,customerId:customer.id},{c,language,money:String,err:e=>e.message},msg=>errors.push(msg))};
}

test('AGAIN-01 cleared null groups preserve sold-item choice rather than false unavailable',async()=>{
 const result=await wire(101);assert.equal(result.basketTermsVersion,SHOP_BASKET_TERMS_VERSION);assert.deepEqual(result.lines,[]);
 assert.equal(result.changes[0].chooseFresh,true);assert.equal(result.changes[0].chooseAr,'فلافل');assert.equal(result.changes[0].chooseEn,'Falafel');
 assert.deepEqual(await readFresh(101),{kind:'choose_fresh',merchantId});
});
test('AGAIN-02 explicit empty group vector preserves chosen item for fresh shop choice',async()=>{
 const result=await wire(102);assert.deepEqual(result.lines,[]);assert.equal(result.changes[0].chooseFresh,true);
 assert.deepEqual(await readFresh(102),{kind:'choose_fresh',merchantId});
});
test('AGAIN-03 mixed cleared groups and stable line do not auto-fill a partial cart',async()=>{
 const result=await wire(103);assert.deepEqual(result.lines.map(l=>l.itemId),[3]);
 assert.equal(result.changes[0].chooseFresh,true);
 assert.deepEqual(await readFresh(103),{kind:'choose_fresh',merchantId});
});
for(const language of ['en','ar']){
 test(`AGAIN-04 ${language} single cleared option opens shop only after deliberate confirmation, no cart mutation`,async()=>{
  const h=ui(101,language,{merchantName:'Existing cart'});await h.run();
  assert.deepEqual(h.errors,[]);assert.equal(h.confirms.length,1);assert.equal(h.confirms[0].text,copy[language].shopReorderChooseFresh);
  assert.equal(h.reads(),0);assert.deepEqual(h.written,[]);assert.deepEqual(h.paths,[]);assert.equal(h.calls.length,1);
  // The non-confirmed path is also the cancelled-dialog path; letting the callback run models explicit Browse.
  h.confirms[0].accept();
  assert.deepEqual(h.paths,[{pathname:'/shop/[id]',params:{id:String(merchantId)}}]);assert.equal(h.reads(),0);assert.deepEqual(h.written,[]);
 });
 test(`AGAIN-05 ${language} mixed-cleared choice keeps existing cart untouched (no read or write)`,async()=>{
  const h=ui(103,language);await h.run();
  assert.equal(h.confirms.length,1);assert.equal(h.confirms[0].text,copy[language].shopReorderChooseFresh);
  assert.deepEqual(h.paths,[]);assert.deepEqual(h.written,[]);assert.equal(h.reads(),0);assert.deepEqual(h.errors,[]);
 });
 test(`AGAIN-06 ${language} truly disabled and removed items alone retain unavailable wording only`,async()=>{
  for(const id of [104,105,108]){
   const response=await wire(id),f=await readFresh(id),h=ui(id,language);assert.deepEqual(response.lines,[]);
   assert.equal(response.changes[0].chooseFresh,undefined);assert.equal(response.changes[0].chooseAr,undefined);assert.equal(f.kind,'cart');
   await h.run();assert.equal(h.errors.length,1);assert.ok(h.errors[0].includes(copy[language].shopNowUnavailable));
   assert.equal(h.confirms.length,0);assert.deepEqual(h.paths,[]);assert.deepEqual(h.written,[]);assert.equal(h.reads(),0);
  }
 });
}
test('AGAIN-07 current named group + stable line preserves existing deliberate group note',async()=>{
 const result=await readFresh(106);assert.equal(result.kind,'cart');assert.deepEqual(result.cart.lines.map(l=>l.itemId),[3]);
 assert.equal(reorderChanges(result.again,'en',copy.en.shopNowUnavailable,String,group=>`Choose ${group}`),'Pizza · Large: Choose Size');
 assert.equal(result.again.changes[0].chooseFresh,undefined);
});
test('AGAIN-08 still sold under changed selling unit must choose fresh, never reuse counted quantity as weight',async()=>{
 const response=await wire(107);assert.deepEqual(response.lines,[]);assert.equal(response.changes[0].chooseFresh,true);
 assert.deepEqual(await readFresh(107),{kind:'choose_fresh',merchantId});
});
test('AGAIN-09 plain changed price remains ordinary rebuild, not an automatic order',async()=>{
 const result=await readFresh(109);assert.equal(result.kind,'cart');assert.equal(result.cart.lines[0].unitAgorot,400);assert.equal(result.cart.lines[0].qtyMilli,2000);
 const h=ui(109,'en');await h.run();assert.equal(h.calls.length,1);assert.equal(h.written.length,1);assert.equal(h.paths[0].pathname,'/shop/cart');
});
test('AGAIN-10 combination of genuine unavailable, cleared and plain items still requires fresh shop choice',async()=>{
 const result=await wire(110);assert.equal(result.changes[0].chooseFresh,undefined);assert.equal(result.changes[1].chooseFresh,true);
 assert.deepEqual(await readFresh(110),{kind:'choose_fresh',merchantId});
});
test('AGAIN-11 prior response without basket attestation remains a deliberate fresh shop choice',async()=>{
 const old=await wire(109);delete old.basketTermsVersion;
 assert.deepEqual(await fetchReorder(109,async()=>old),{kind:'choose_fresh',merchantId});
});

test('AGAIN-12 historical actual option plus literal separator and normal catalogue rename must choose fresh',async()=>{
 const result=await wire(301);assert.deepEqual(result.lines.map(l=>l.itemId),[3]);assert.equal(result.changes[0].chooseFresh,true);
 assert.deepEqual(await readFresh(301),{kind:'choose_fresh',merchantId});
 for(const language of ['en','ar']){const h=ui(301,language);await h.run();assert.equal(h.confirms[0].text,copy[language].shopReorderChooseFresh);assert.equal(h.reads(),0);assert.deepEqual(h.written,[]);assert.deepEqual(h.paths,[]);}
});
test('AGAIN-13 exact unchanged plain literal-separator label preserves quantity and current price',async()=>{
 const result=await readFresh(302);assert.equal(result.kind,'cart');assert.deepEqual(result.cart.lines.map(l=>[l.itemId,l.qtyMilli,l.unitAgorot]),[[31,2000,350]]);
 assert.equal(result.again.changes[0].kind,'price');assert.equal(result.again.changes[0].chooseFresh,undefined);
});
test('AGAIN-14 ambiguous changed literal-separator plain label is conservatively reselected, no guessed historical options',async()=>{
 const result=await wire(303);assert.deepEqual(result.lines.map(l=>l.itemId),[3]);assert.equal(result.changes[0].chooseFresh,true);
 assert.deepEqual(await readFresh(303),{kind:'choose_fresh',merchantId});
});
test('AGAIN-15 ordinary plain rename without historical separator preserves compatible quantity',async()=>{
 const result=await readFresh(304);assert.equal(result.kind,'cart');assert.deepEqual(result.cart.lines.map(l=>[l.itemId,l.qtyMilli,l.unitAgorot,l.nameEn]),[[33,2000,500,'Drink · Cold']]);
 assert.equal(result.again.changes[0].kind,'price');
});
test('AGAIN-16 changed historical separator label in one language is enough to require current choice',async()=>{
 const result=await wire(305);assert.deepEqual(result.lines.map(l=>l.itemId),[3]);assert.equal(result.changes[0].chooseFresh,true);
 assert.deepEqual(await readFresh(305),{kind:'choose_fresh',merchantId});
});
