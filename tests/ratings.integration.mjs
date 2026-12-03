import assert from 'node:assert/strict';
const base='http://127.0.0.1:5173',run=crypto.randomUUID();let cookie='',checks=0;
async function call(path,data,anonymous=false,origin=base){const response=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:origin,'X-Review-Desk':'1','Content-Type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data)});return {status:response.status,data:response.headers.get('content-type')?.includes('json')?await response.json():await response.text()};}
function check(label,value){assert.ok(value,label);console.log('PASS '+label);checks++;}
check('rating edit requires owner identity',(await call('reviews/rating?brand=lexar',{},true)).status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
async function create(label){const domain='qa-rating-'+label+'-'+run+'.myshopify.com',r=await call('stores',{name:'TEST Rating '+label,domain,brandFamily:'TEST Ratings'});assert.equal(r.status,201);return {id:r.data.id,domain};}
const a=await create('a'),b=await create('b');
await call('catalog/import?brand='+a.id,{sourceStore:a.domain,catalog:{products:[{id:'88776655',handle:'test-rating',title:'TEST Rating Product'}]}});
const csv=`source_review_id,product_id,author,rating,body,reviewed_at\nTEST-RATING-${run},88776655,TEST Rating Author,4,TEST original rating feedback,2026-01-02`;
await call('imports/apply?brand='+a.id,{csv,filename:'local-fixture.csv',genuine:true});let row=(await call('reviews?brand='+a.id)).data.reviews[0];
await call('reviews/moderate?brand='+a.id,{id:row.id,version:row.version,status:'approved'});await call('connection/publishing?brand='+a.id,{enabled:true});row=(await call('reviews?brand='+a.id)).data.reviews[0];
const update=rating=>({id:row.id,version:row.version,rating});
for(const rating of [0,6,2.5,'5',null,true])check('invalid rating rejected '+JSON.stringify(rating),(await call('reviews/rating?brand='+a.id,update(rating))).status===400);
check('store isolation enforced',(await call('reviews/rating?brand='+b.id,update(5))).status===404);
check('CSRF enforced',(await call('reviews/rating?brand='+a.id,update(5),false,'https://untrusted.example')).status===403);
let result=await call('reviews/rating?brand='+a.id,{...update(2),status:'rejected',body:'overwrite',author:'overwrite'});check('rating can be lowered and saved',result.status===200&&result.data.review.rating===2);
const edited=result.data.review;check('identity content source dates status and fingerprint preserved',['id','body','source','source_id','author','reviewed_at','received_at','status','fingerprint','batch_id','product_id'].every(key=>edited[key]===row[key])&&edited.version===row.version+1);
check('stale edit rejected',(await call('reviews/rating?brand='+a.id,update(5))).status===409);
check('same rating is a no-op',(await call('reviews/rating?brand='+a.id,{id:edited.id,version:edited.version,rating:2})).data.unchanged===true);
let audit=(await call('audit?brand='+a.id)).data.events.filter(x=>x.action==='review_rating_changed');check('audit contains old and new rating exactly once',audit.length===1&&JSON.parse(audit[0].detail).before===4&&JSON.parse(audit[0].detail).after===2);
let feed=(await call('storefront-reviews?shop='+a.domain+'&product_id=88776655',undefined,true)).data;check('public review and product average use saved rating',feed.reviews[0].rating===2&&feed.average===2);
feed=(await call('storefront-reviews?shop='+a.domain,undefined,true)).data;check('store average updates',feed.average===2);
feed=(await call('storefront-reviews?shop='+a.domain+'&featured=1',undefined,true)).data;check('homepage featured feed uses saved rating',feed.reviews[0].rating===2);
const inbox=(await call('reviews?brand='+a.id)).data;check('dashboard average updates',inbox.summary.average===2);
const exported=(await call('export?brand='+a.id)).data;check('CSV export uses saved rating',exported.includes('"2","TEST original rating feedback"'));
result=await call('imports/apply?brand='+a.id,{csv,filename:'local-fixture.csv',genuine:true});check('original CSV remains deduplicated',result.data.inserted===0&&result.data.duplicates===1);
result=await call('reviews/rating?brand='+a.id,{id:edited.id,version:edited.version,rating:5});check('rating can be increased',result.status===200&&result.data.review.rating===5);
console.log(checks+' rating checks passed.');
