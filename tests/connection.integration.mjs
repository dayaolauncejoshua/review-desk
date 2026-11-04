import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const base=process.env.REVIEW_TEST_URL||'http://127.0.0.1:5173';if(!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))throw Error('Loopback fixture database only.');let cookie='',checks=0;const run=crypto.randomUUID().replaceAll('-','');
async function api(path,data,anonymous=false,headers={}){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous&&cookie?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'}),...headers},body:data===undefined?undefined:JSON.stringify(data)});return{response:r,result:r.headers.get('content-type')?.includes('application/json')?await r.json():await r.text()};}
function check(name,value){assert.ok(value,name);checks++;console.log('PASS '+name);}
let r=await api('connection?brand=lexar');check('connection settings require identity',r.response.status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await api('bootstrap',{});
async function create(label){const domain=`qa-control-${run}-${label}.myshopify.com`;const r=await api('stores',{name:'TEST Connection '+label,domain});assert.equal(r.response.status,201);return{id:r.result.id,domain};}
const a=await create('a'),b=await create('b');
r=await api('connection?brand='+a.id);check('new stores start paused with no observed storefront request',r.result.store.publishing_enabled===0&&r.result.store.last_storefront_seen_at===null);
for(const store of [a,b]){await api('catalog/import?brand='+store.id,{sourceStore:store.domain,catalog:{products:[{id:'88776655',title:'TEST Connection Product',handle:'test-control-product'}]}});const csv=`brand,product_id,source_review_id,author,rating,body,reviewed_at\n${store.id},88776655,TEST-${run},TEST Author,5,TEST connection fixture ${run},2026-01-02`;await api('imports/apply?brand='+store.id,{csv,filename:'local-test-fixture.csv',genuine:true});const inbox=await api('reviews?brand='+store.id);const review=inbox.result.reviews[0];await api('reviews/moderate?brand='+store.id,{id:review.id,version:1,status:'approved'});}
const feed=store=>api('storefront-reviews?shop='+store.domain+'&product_id=88776655',undefined,true);
r=await feed(a);check('approved records remain hidden while publishing is paused',r.result.enabled===false&&r.result.total===0);
r=await api('connection/publishing?brand='+a.id,{enabled:true});check('dashboard can enable publishing without deployment',r.response.status===200&&r.result.store.publishing_enabled===1);
r=await feed(a);check('enabled store immediately publishes its approved review',r.result.total===1);r=await feed(b);check('enabling one store leaves another store paused',r.result.enabled===false&&r.result.total===0);
r=await api('connection?brand='+a.id);check('connection status includes approved counts and product links',r.result.counts.approved===1&&r.result.products[0].approved===1&&r.result.products[0].handle==='test-control-product');
r=await api('connection/publishing?brand='+a.id,{enabled:false});assert.equal(r.response.status,200);r=await feed(a);check('dashboard pause removes public records',r.result.enabled===false&&r.result.total===0);r=await api('reviews?brand='+a.id);check('pausing preserves the review and approval decision',r.result.total===1&&r.result.reviews[0].status==='approved');
r=await api('connection/settings?brand='+a.id,{name:'TEST Renamed Store',website:'https://example.ca'});check('store website and display name can be changed in dashboard',r.response.status===200&&r.result.store.name==='TEST Renamed Store'&&r.result.store.website==='https://example.ca'&&r.result.store.domain===a.domain);
r=await api('connection/settings?brand='+a.id,{name:'Wrong',website:'https://example.ca',domain:b.domain});check('Shopify identity cannot be reassigned',r.response.status===400);
r=await api('connection/settings?brand='+a.id,{name:'Wrong',website:'http://127.0.0.1'});check('invalid website settings are rejected',r.response.status===400);
r=await api('connection/publishing?brand='+a.id,{enabled:'true'});check('publishing flag requires a boolean',r.response.status===400);
r=await api('connection/publishing?brand='+a.id,{enabled:true},false,{Origin:'https://untrusted.example'});check('publishing controls require CSRF protection',r.response.status===403);
r=await api('draft/connection?brand=lexar');check('draft workspace cannot change real-store publishing',r.response.status===400);
r=await api('audit?brand='+a.id);check('connection actions are audited in the correct store',r.result.events.some(x=>x.action==='publishing_enabled')&&r.result.events.some(x=>x.action==='publishing_paused')&&r.result.events.some(x=>x.action==='store_settings_updated'));
await api('connection/publishing?brand='+a.id,{enabled:true});writeFileSync('outputs/connection-test-context.json',JSON.stringify({a,b,run}));
console.log(`${checks} dashboard connection checks passed.`);
