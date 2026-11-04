import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base=process.env.REVIEW_TEST_URL||'http://127.0.0.1:5173';
if(!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))throw Error('Only run against a local test database.');
let cookie='',checks=0;
async function call(path,data,anonymous=false,headers={}){
  const response=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous&&cookie?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'}),...headers},body:data===undefined?undefined:JSON.stringify(data)});
  const text=await response.text();let result;try{result=JSON.parse(text);}catch{result={error:text};}return{response,result};
}
function check(name,value){assert.ok(value,name);checks++;console.log('PASS '+name);}
let r=await call('draft/me');check('anonymous draft admin is denied',r.response.status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/draft',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
r=await call('bootstrap',{});assert.equal(r.response.status,200);
r=await call('draft/bootstrap',{});assert.equal(r.response.status,200,JSON.stringify(r.result));check('isolated draft workspace initializes',r.result.brands.length===1&&r.result.brands[0].id==='lexar');
const catalog=JSON.parse(readFileSync(new URL('../outputs/lexar-product-catalog.json',import.meta.url),'utf8'));
r=await call('draft/catalog/import?brand=lexar',{sourceStore:'434ean-aa.myshopify.com',catalog});assert.equal(r.response.status,200,JSON.stringify(r.result));
let csv=readFileSync(new URL('../public/demo/lexar-demo-one-product-reviews.csv',import.meta.url),'utf8');
const run=crypto.randomUUID();csv=csv.replaceAll('DEMO-','DEMO-'+run+'-').replaceAll('"2026-11-03"','"2026-11-02"');
// Make bodies unique too: duplicate detection also uses the preserved content.
csv=csv.replace(/(\"\d\",\")/g,'$1TEST '+run+' ');
r=await call('draft/imports/preview?brand=lexar',{csv});check('sample import validates in draft workspace',r.response.status===200&&r.result.total===10&&r.result.issues.length===0&&r.result.sampleData);
r=await call('draft/imports/apply?brand=lexar',{csv,filename:'samples.csv',genuine:true});check('genuine checkbox cannot replace draft sample acknowledgment',r.response.status===400);
r=await call('draft/imports/apply?brand=lexar',{csv,filename:'samples.csv',sampleAcknowledged:true});check('ten samples import as pending',r.response.status===200&&r.result.inserted===10);
r=await call('draft/reviews?brand=lexar&q='+run);check('draft samples are searchable in their separate scope',r.result.total===10);
r=await call('draft/reviews?brand=lexar&status=pending');assert.equal(r.response.status,200);const review=r.result.reviews.find(x=>x.source_id.includes(run));assert.ok(review);check('draft row uses sample source',review.source==='draft_sample'&&review.brand_id==='lexar-draft');
// Vite's development origin gate rejects external Origin headers before the Worker.
// Requests without Origin exercise the same read path locally; browser-origin checks
// are also exercised against the built Worker.
const feed=()=>call('storefront-preview?product_id=7931597357107',undefined,true);
const before=await feed();assert.equal(before.response.status,200,JSON.stringify(before.result));const prior=before.result.total;
r=await call('draft/reviews/moderate?brand=lexar',{id:review.id,version:review.version,status:'approved'});assert.equal(r.response.status,200);
r=await feed();check('approval reaches anonymous storefront feed',r.result.total===prior+1&&r.result.reviews.some(x=>x.body===review.body));check('feed has sample label and correct CORS',r.result.sampleData===true&&r.response.headers.get('access-control-allow-origin')==='https://lexarcanada.ca');check('feed omits private moderation and source fields',r.result.reviews.every(x=>!('source_id'in x)&&!('fingerprint'in x)&&!('brand_id'in x)&&!('received_at'in x)));
r=await call('reviews/moderate?brand=lexar',{id:review.id,version:review.version+1,status:'approved'});check('real workspace cannot moderate draft records',r.response.status===404);
r=await call('draft/reviews/moderate?brand=lexar',{id:review.id,version:review.version+1,status:'rejected'});assert.equal(r.response.status,200);
r=await feed();check('rejection removes review from storefront feed',r.result.total===prior);
r=await call('storefront-preview?product_id=7931597357107',undefined,true,{Origin:'https://untrusted.example'});check('unapproved browser origins are denied',r.response.status===403);
r=await call('storefront-preview?product_id=7931597357107',{body:'attempted write'},true);check('public feed cannot create or moderate reviews',r.response.status===405);
r=await call('storefront-preview?product_id=not-a-product',undefined,true);check('invalid product IDs are denied',r.response.status===400);
r=await call('imports/apply?brand=lexar',{csv,filename:'samples.csv',genuine:true});check('real workspace still rejects synthetic samples',r.response.status===400);
r=await call('me');check('main workspace exposes registered stores without the sample workspace',r.result.brands.some(x=>x.id==='lexar')&&r.result.brands.every(x=>x.id!=='lexar-draft'));
const template=readFileSync(new URL('../public/shopify/lexar-draft-reviews.liquid',import.meta.url),'utf8');check('theme guard requires exact unpublished draft',template.includes("theme.id == 146981748787 and theme.role == 'unpublished'"));check('theme renders review text as textContent',template.includes('node.textContent=text'));
console.log(`${checks} draft integration checks passed.`);
