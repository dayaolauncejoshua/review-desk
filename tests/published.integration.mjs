import assert from 'node:assert/strict';
const base=process.env.REVIEW_TEST_URL||'http://127.0.0.1:5173';if(!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))throw Error('Local-only tests.');
let cookie='',checks=0;const run=crypto.randomUUID().replaceAll('-','');
async function call(path,data,anonymous=false){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous&&cookie?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data)});return{response:r,result:r.headers.get('content-type')?.includes('application/json')?await r.json():await r.text()};}
function check(name,value){assert.ok(value,name);checks++;console.log('PASS '+name);}
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
const domain=`qa-published-${run}.myshopify.com`;let r=await call('stores',{name:'TEST Published '+run,domain});const store=r.result.id;assert.ok(store);
await call('connection/publishing?brand='+store,{enabled:true});
await call('catalog/import?brand='+store,{sourceStore:domain,catalog:{products:[{id:'99887766',handle:'test-published',title:'TEST Published Product'},{id:'99887767',handle:'test-other',title:'TEST Other Product'}]}});
const head='brand,source_review_id,product_id,author,rating,body,reviewed_at\n';const rows=Array.from({length:27},(_,i)=>`${store},TEST-${run}-${i},99887766,TEST Author ${i},5,TEST publication fixture ${run} ${i},2026-01-02`);
await call('imports/apply?brand='+store,{csv:head+rows.join('\n'),filename:'local-fixtures.csv',genuine:true});
const feed=(extra='')=>call(`storefront-reviews?shop=${domain}&product_id=99887766${extra}`,undefined,true);
r=await feed();check('pending imports are hidden from the anonymous public feed',r.response.status===200&&r.result.total===0);
r=await call('reviews?brand='+store);const first=r.result.reviews;for(const review of first)await call('reviews/moderate?brand='+store,{id:review.id,version:1,status:'approved'});
r=await call('reviews?brand='+store+'&page=2');for(const review of r.result.reviews)await call('reviews/moderate?brand='+store,{id:review.id,version:1,status:'approved'});
r=await feed();check('all approved imports are counted and the first page contains 25',r.result.total===27&&r.result.reviews.length===25&&r.result.pageSize===25);check('public feed exposes only display fields',r.result.reviews.every(row=>Object.keys(row).sort().join(',')==='author,body,rating,reviewed_at'));
r=await feed('&page=2');check('second page exposes remaining approved reviews',r.result.total===27&&r.result.reviews.length===2);
const csv=head+`${store},DEMO-${run},99887766,TEST Fictional Author,5,TEST invented preview ${run},2026-01-02`;await call('imports/apply?brand='+store,{csv,filename:'fictional-preview.csv',previewAcknowledged:true});r=await call('reviews?brand='+store+'&q=invented');const fiction=r.result.reviews[0];await call('reviews/moderate?brand='+store,{id:fiction.id,version:1,status:'approved'});r=await feed();check('approved fictional previews never enter the customer-review feed',r.result.total===27&&r.result.reviews.every(row=>!row.body.includes('invented')));
r=await call(`storefront-reviews?shop=${domain}&product_id=99887767`,undefined,true);check('reviews do not leak between products',r.result.total===0);
r=await call('storefront-reviews?shop='+domain,undefined,true);check('public publication index includes only products with approved customer reviews',r.result.products.length===1&&r.result.products[0].id==='99887766');
r=await call(`storefront-reviews?shop=${domain}&product_id=99887766`,{},true);check('public endpoint rejects writes',r.response.status===405);
r=await feed('&page=0');check('invalid pagination is rejected',r.response.status===400);
const review=first[0];const rejected=await call('reviews/moderate?brand='+store,{id:review.id,version:2,status:'rejected'});assert.equal(rejected.response.status,200);r=await feed();check('rejection removes a previously approved record',r.result.total===26&&r.result.reviews.every(row=>row.body!==review.body));
console.log(`${checks} published-review checks passed.`);
