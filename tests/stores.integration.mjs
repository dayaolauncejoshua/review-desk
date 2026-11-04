import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const base=process.env.REVIEW_TEST_URL||'http://127.0.0.1:5173';
if(!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))throw Error('Only run against local fixture databases.');
let cookie='',checks=0;const run=crypto.randomUUID().replaceAll('-','');
async function call(path,data,headers={}){const response=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(cookie?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'}),...headers},body:data===undefined?undefined:JSON.stringify(data)});return{response,result:response.headers.get('content-type')?.includes('application/json')?await response.json():await response.text()};}
function check(name,value){assert.ok(value,name);checks++;console.log('PASS '+name);}
let r=await call('stores',{name:'Unauthorized',domain:'unauthorized.myshopify.com'});check('store registration requires identity',r.response.status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
r=await call('stores',{name:'Cross origin',domain:'cross-origin.myshopify.com'},{Origin:'https://untrusted.example'});check('store registration requires CSRF protection',r.response.status===403);
for(const domain of ['https://shopify.com/admin','http://example.myshopify.com','a.myshopify.com.evil.com','https://a.myshopify.com/path','https://user:pass@a.myshopify.com','a.myshopify.com?query=1']){r=await call('stores',{name:'Invalid',domain});assert.equal(r.response.status,400,domain);}
check('invalid and deceptive Shopify domains are rejected',true);
const create=async(label,suffix)=>{const domain=`qa-${run}-${suffix}.myshopify.com`;const r=await call('stores',{name:`TEST ${label} ${run.slice(0,6)}`,domain,website:'https://example.com'});assert.equal(r.response.status,201,JSON.stringify(r.result));return r.result.brands.find(x=>x.id===r.result.id);};
const a=await create('Store A','a'),b=await create('Store B','b');
check('stores receive distinct permanent identifiers',a.id!==b.id&&a.domain!==b.domain);
r=await call('stores',{name:'Duplicate',domain:'https://'+a.domain.toUpperCase()+'/'});check('duplicate domains normalize and are rejected',r.response.status===409);
const concurrentDomain=`qa-${run}-race.myshopify.com`;
const race=await Promise.all([call('stores',{name:'TEST Race A',domain:concurrentDomain}),call('stores',{name:'TEST Race B',domain:concurrentDomain})]);check('concurrent registrations produce one store',race.map(x=>x.response.status).sort().join(',')==='201,409');
const product='7931597357107';
for(const store of [a,b]){r=await call('catalog/import?brand='+store.id,{sourceStore:store.domain,catalog:{products:[{id:product,handle:'shared-product',title:store.name}]}});assert.equal(r.response.status,200,JSON.stringify(r.result));}
r=await call('products?brand='+a.id);check('identical product IDs have store-specific catalogs',r.result.products[0].title===a.name);
r=await call('products?brand='+b.id);assert.equal(r.result.products[0].title,b.name);
r=await call('catalog/import?brand='+b.id,{sourceStore:a.domain,catalog:{products:[{id:product,handle:'wrong-store',title:'Wrong'}]}});check('catalog declared for another Shopify store is rejected',r.response.status===400);
const csv=(store)=>`brand,source_review_id,product_id,product_title,author,rating,body,reviewed_at\n,TEST-${run},${product},Fixture,TEST Customer,5,TEST shared content ${run},2026-01-02`;
for(const store of [a,b]){r=await call('imports/apply?brand='+store.id,{csv:csv(store),filename:'local-test-fixture.csv',genuine:true});assert.equal(r.response.status,200,JSON.stringify(r.result));assert.equal(r.result.inserted,1);}
check('the same source ID and content can exist independently in two stores',true);
r=await call('reviews?brand='+a.id);const reviewA=r.result.reviews[0];assert.equal(reviewA.product_title,a.name);
r=await call('reviews?brand='+b.id);const reviewB=r.result.reviews[0];check('inboxes return only selected-store records',r.result.total===1&&reviewA.id!==reviewB.id&&reviewB.brand_id===b.id&&reviewB.product_title===b.name);
r=await call('reviews/moderate?brand='+b.id,{id:reviewA.id,version:1,status:'approved'});check('one store cannot moderate another store’s review',r.response.status===404);
r=await call('reviews/moderate?brand='+a.id,{id:reviewA.id,version:1,status:'approved'});assert.equal(r.response.status,200);
r=await call('reviews?brand='+b.id);check('approval in A leaves B pending',r.result.reviews[0].status==='pending');
r=await call('audit?brand='+b.id);check('activity never includes another store’s review',r.result.events.every(x=>x.review_id!==reviewA.id));
r=await call('export?brand='+b.id);check('export contains only the selected store’s review and identifier',r.result.includes(reviewB.id)&&r.result.includes(b.id)&&!r.result.includes(reviewA.id)&&!r.result.includes(a.id));
const wrongCsv=csv(a).replace('\n,TEST-',`\n${a.id},TEST-`);
r=await call('imports/preview?brand='+b.id,{csv:wrongCsv});check('explicit cross-store CSV labels are rejected',r.result.issues.length===1);
r=await call('reviews?brand=store-'+'0'.repeat(32));check('valid-looking unregistered store identifiers are denied',r.response.status===404);
r=await call('draft/reviews?brand='+b.id);check('Lexar sample preview cannot be repointed at another store',r.response.status===400);
r=await call('shopify/proxy?shop='+b.domain+'&product_id='+product);check('registering a store does not bypass Shopify signature verification',r.response.status===401);
for(let i=0;i<37;i++)await create('Capacity '+i,'capacity-'+i);
r=await call('me');check('registry supports at least 40 stores without code changes',r.result.brands.filter(x=>x.domain.includes(run)).length===40);check('test workspace is excluded from real store selector',r.result.brands.every(x=>x.id!=='lexar-draft'));
writeFileSync(new URL('../outputs/multi-store-test-context.json',import.meta.url),JSON.stringify({a,b,run,reviewA,reviewB,csv:csv(a)}));
console.log(`${checks} multi-store checks passed. Local-only store fixtures: ${run}`);
