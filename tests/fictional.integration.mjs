import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base=process.env.REVIEW_TEST_URL||'http://127.0.0.1:5173';if(!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))throw Error('Only run against a loopback fixture database.');
let cookie='',checks=0;const run=crypto.randomUUID();
async function call(path,data,anonymous=false){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous&&cookie?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data)});return{response:r,result:r.headers.get('content-type')?.includes('application/json')?await r.json():await r.text()};}
function check(name,value){assert.ok(value,name);checks++;console.log('PASS '+name);}
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
const catalog=JSON.parse(readFileSync('outputs/lexar-product-catalog.json','utf8'));await call('catalog/import?brand=lexar',{sourceStore:'434ean-aa.myshopify.com',catalog});
const raw='brand,source_review_id,product_id,product_handle,author,rating,body,reviewed_at\nlexar,DEMO-'+run+',7931597357107,tb-500-10mg,Preview Author,5,TEST invented preview '+run+',2026-01-02';
let r=await call('imports/preview?brand=lexar',{csv:raw,filename:'preview.csv'});check('main workspace identifies fictional imports',r.result.sampleData===true&&r.result.issues.length===0);
r=await call('imports/apply?brand=lexar',{csv:raw,filename:'preview.csv',genuine:true});check('fictional records require a fiction acknowledgment instead of genuine confirmation',r.response.status===400);
r=await call('imports/apply?brand=lexar',{csv:raw,filename:'preview.csv',previewAcknowledged:true});check('fictional import can be confirmed in the main workspace',r.response.status===200&&r.result.inserted===1);
r=await call('reviews?brand=lexar&q='+run);const record=r.result.reviews[0];check('record is pending with a permanent source and visible body label',record.source==='fictional_preview'&&record.status==='pending'&&record.body.startsWith('[Fictional preview'));
const feed=()=>call('fictional-preview?shop=434ean-aa.myshopify.com&product_id=7931597357107',undefined,true);
r=await feed();check('pending fictional record is hidden from storefront',!r.result.reviews.some(x=>x.body.includes(run)));
await call('reviews/moderate?brand=lexar',{id:record.id,version:1,status:'approved'});r=await feed();check('main workspace approval appears in the labelled public fictional feed',r.response.status===200&&r.result.fictionalPreview===true&&r.result.reviews.some(x=>x.body.includes(run)&&x.body.startsWith('[Fictional preview')));
r=await call('export?brand=lexar&q='+run);check('genuine-review export excludes fiction',!r.result.includes(record.id));r=await call('export?brand=lexar&q='+run+'&preview_only=1');check('explicit fictional export preserves the fiction label and source',r.result.includes(record.id)&&r.result.includes('fictional_preview')&&r.result.includes('[Fictional preview'));
r=await call('imports/apply?brand=lexar',{csv:raw,filename:'preview.csv',previewAcknowledged:true});check('reimport does not duplicate previews',r.result.inserted===0);
await call('reviews/moderate?brand=lexar',{id:record.id,version:2,status:'rejected'});r=await feed();check('rejection removes it from the public fictional feed',!r.result.reviews.some(x=>x.body.includes(run)));
r=await call('fictional-preview?shop=434ean-aa.myshopify.com&product_id=7931597357107',{},true);check('fictional feed is read-only',r.response.status===405);
r=await call('fictional-preview?shop=unregistered.myshopify.com&product_id=7931597357107',undefined,true);check('unregistered stores cannot read another store’s previews',r.response.status===404);
const sampleCsv=readFileSync('public/demo/lexar-main-fictional-preview-reviews.csv','utf8');r=await call('imports/preview?brand=lexar',{csv:sampleCsv,filename:'lexar-main-fictional-preview-reviews.csv'});check('downloadable one-product CSV validates for main import',r.result.sampleData===true&&r.result.total===10&&r.result.issues.length===0);
console.log(`${checks} fictional preview checks passed.`);
