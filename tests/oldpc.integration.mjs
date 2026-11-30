import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const base='http://127.0.0.1:5173',run=crypto.randomUUID();let cookie='',checks=0;
async function call(path,data,anonymous=false,extra={}){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'}),...extra},body:data===undefined?undefined:JSON.stringify(data)});return{status:r.status,data:r.headers.get('content-type')?.includes('application/json')?await r.json():await r.text()};}
function check(label,value){assert.ok(value,label);console.log('PASS '+label);checks++;}
check('Old PC activation requires sign-in',(await call('stores/connect-oldpc',{},true)).status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
check('Old PC activation requires CSRF',(await call('stores/connect-oldpc',{},false,{Origin:'https://untrusted.example'})).status===403);
let r=await call('stores/connect-oldpc',{});assert.ok(r.status===201||r.status===200,JSON.stringify(r.data));const id=r.data.id,domain='dtcnc7-vc.myshopify.com';
const store=r.data.brands.find(s=>s.id===id);check('Old PC has its own brand and correct storefront',store.brand_family==='Old PC'&&store.domain===domain&&(store.website==='https://burnabypeptides.com'||(r.status===200&&store.website==='https://burnabypeptides.store')));
const catalog=(await call('products?brand='+id)).data.products;check('Old PC catalog contains 55 real Shopify products',catalog.length===55);const product=catalog[0],second=catalog[1];
const csv='source_review_id,product_id,author,rating,body,reviewed_at\n'+[[product.id,5],[product.id,3],[second.id,1],['999999999999',5],[product.id,5]].map(([pid,rating],i)=>`${run}-${i},${pid},TEST local author ${i},${rating},TEST Old PC local fixture ${i},2026-11-01`).join('\n');
r=await call('imports/apply?brand='+id,{csv,filename:'TEST-oldpc-local.csv',genuine:true});assert.equal(r.status,200,JSON.stringify(r));
let rows=(await call('reviews?brand='+id+'&q='+run)).data.reviews;
// Source IDs are intentionally not included in free-text search; select by this fixture's bodies.
rows=(await call('reviews?brand='+id+'&q=TEST%20Old%20PC%20local%20fixture')).data.reviews;
for(const row of rows.filter(row=>row.source_id?.startsWith(run)&&!row.source_id.endsWith('-4')))assert.equal((await call('reviews/moderate?brand='+id,{id:row.id,version:row.version,status:'approved'})).status,200);
const before=(await call('reviews?brand='+id)).data.total;
r=await call('stores/connect-oldpc',{});check('reconnecting keeps the same store and all reviews',r.data.id===id&&(await call('reviews?brand='+id)).data.total===before);
const summary=(await call('storefront-reviews?shop='+domain,undefined,true)).data;
const expected=(await call('reviews?brand='+id+'&status=approved')).data.reviews.filter(r=>catalog.some(p=>p.id===r.product_id));
check('hero total excludes pending and unlinked reviews',summary.total===expected.length);
check('hero rating is weighted across actual approved reviews',Math.abs(summary.average-expected.reduce((n,row)=>n+row.rating,0)/expected.length)<1e-10);
const item=summary.products.find(p=>p.id===product.id);check('product summary includes only that product rating',item.average===4&&item.total>=2);
const detail=(await call('storefront-reviews?shop='+domain+'&product_id='+product.id,undefined,true)).data;check('product cards and detail agree',detail.total===item.total&&detail.average===item.average);
check('publishing is restricted to registered website origins',(await call('storefront-reviews?shop='+domain,undefined,true,{Origin:'https://untrusted.example'})).status===403);
await call('connection/publishing?brand='+id,{enabled:false});r=await call('storefront-reviews?shop='+domain,undefined,true);check('pausing publishing hides all connected summaries',r.data.enabled===false&&r.data.products.length===0);await call('connection/publishing?brand='+id,{enabled:true});
writeFileSync('outputs/oldpc/test-context.json',JSON.stringify({id,domain,product,second,run}));console.log(checks+' Old PC integration checks passed.');
