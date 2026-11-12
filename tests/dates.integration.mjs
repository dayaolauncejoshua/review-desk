import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const base=process.env.REVIEW_TEST_URL||'http://127.0.0.1:5173';if(!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))throw Error('Local test database only');
let cookie='',checks=0;const run=crypto.randomUUID();
async function call(path,data,anonymous=false,extra={}){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'}),...extra},body:data===undefined?undefined:JSON.stringify(data)});return {status:r.status,data:r.headers.get('content-type')?.includes('application/json')?await r.json():await r.text()};}
function check(name,condition){assert.ok(condition,name);console.log('PASS '+name);checks++;}
let r=await call('reviews/bulk?brand=lexar',{action:'date',reviewedAt:'2026-01-01',items:[]},true);check('date editing requires sign-in',r.status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
async function create(label){const domain=`qa-date-${run}-${label}.myshopify.com`;const r=await call('stores',{name:'TEST Dates '+label,domain});assert.equal(r.status,201,JSON.stringify(r));return{id:r.data.id,domain};}
const a=await create('a'),b=await create('b');
await call('catalog/import?brand='+a.id,{sourceStore:a.domain,catalog:{products:[{id:'11223344',handle:'test-dates',title:'TEST Dates Product'}]}});
const csv='source_review_id,product_id,author,rating,body,reviewed_at\n'+Array.from({length:130},(_,i)=>`TEST-DATE-${run}-${i},11223344,TEST Date Author ${i},5,TEST isolated date fixture ${i},2026-01-02`).join('\n');
assert.equal((await call('imports/apply?brand='+a.id,{csv,filename:'local-fixture.csv',genuine:true})).data.inserted,130);
let before=(await call('reviews?brand='+a.id)).data.reviews[0],item={id:before.id,version:before.version};
const edit=(store,items,date)=>call('reviews/bulk?brand='+store,{action:'date',items,reviewedAt:date});
for(const value of ['2026-02-30','2035-01-01','2026-01-01T00:00:00Z',42,undefined]){r=await edit(a.id,[item],value);check('invalid date rejected: '+value,r.status===400);}
r=await edit(b.id,[item],'2026-02-03');check('date editing cannot modify another store',r.status===200&&r.data.changed===0&&r.data.missing===1);
r=await call('reviews/bulk?brand='+a.id,{action:'date',items:[item],reviewedAt:'2026-02-03'},false,{Origin:'https://untrusted.example'});check('date editing requires CSRF protection',r.status===403);
r=await edit(a.id,[item],'2026-02-03');check('individual date corrected',r.status===200&&r.data.changed===1);
let after=(await call('reviews?brand='+a.id)).data.reviews.find(x=>x.id===item.id);
check('date edit preserves review content, moderation, import identity and received date',after.body===before.body&&after.status===before.status&&after.author===before.author&&after.rating===before.rating&&after.received_at===before.received_at&&after.fingerprint===before.fingerprint&&after.source===before.source&&after.reviewed_at==='2026-02-03'&&after.version===2);
r=await edit(a.id,[item],'2026-03-04');check('stale versions cannot overwrite a newer date',r.data.conflicts===1&&r.data.changed===0);
item={id:after.id,version:after.version};r=await edit(a.id,[item],'2026-02-03');check('unchanged dates do not increment versions',r.data.unchanged===1&&r.data.changed===0);
let plan=(await call('reviews/bulk-preview?brand='+a.id,{mode:'matching'})).data;
let changed=0;for(let start=0;start<plan.items.length;start+=100){r=await edit(a.id,plan.items.slice(start,start+100),'2026-04-05');assert.equal(r.status,200);changed+=r.data.changed;}check('all matching dates update across pages and batches',changed===130);
r=await call('reviews?brand='+a.id+'&from=2026-04-05&to=2026-04-05');check('date filters use corrected dates',r.data.total===130);
const exported=await call('export?brand='+a.id);check('exports include corrected dates',typeof exported.data==='string'&&exported.data.includes('2026-04-05'));
plan=(await call('reviews/bulk-preview?brand='+a.id,{mode:'matching'})).data;
await call('reviews/bulk?brand='+a.id,{action:'approved',items:plan.items.slice(0,1)});
await call('connection/publishing?brand='+a.id,{enabled:true});
// Local public service flags are enabled only in the local test environment.
r=await call('storefront-reviews?shop='+a.domain+'&product_id=11223344',undefined,true);check('approved storefront feed uses corrected date',r.status===200&&r.data.reviews?.[0]?.reviewed_at==='2026-04-05');
plan=(await call('reviews/bulk-preview?brand='+a.id,{mode:'matching'})).data;r=await edit(a.id,plan.items.slice(0,2),null);check('selected review dates can be cleared',r.data.changed===2);
const audit=(await call('audit?brand='+a.id)).data.events;check('audit preserves previous date and records clearing',audit.some(x=>x.action==='review_date_changed'&&x.detail.includes('2026-04-05')&&x.detail.includes('Not supplied')));
r=await call('imports/apply?brand='+a.id,{csv,filename:'local-fixture.csv',genuine:true});check('date corrections do not cause original CSV reimports to duplicate records',r.data.inserted===0&&r.data.duplicates===130);
writeFileSync('outputs/dates-test-context.json',JSON.stringify({a,b}));console.log(checks+' date editing checks passed.');
