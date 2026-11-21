import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const base='http://127.0.0.1:5173',run=crypto.randomUUID();let cookie='',count=0;
async function call(path,data,anonymous=false,extra={}){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'}),...extra},body:data===undefined?undefined:JSON.stringify(data)});return{status:r.status,data:r.headers.get('content-type')?.includes('application/json')?await r.json():await r.text()};}
function check(label,value){assert.ok(value,label);console.log('PASS '+label);count++;}
let r=await call('stores/connect-bionova',{},true);check('Bionova setup requires identity',r.status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
const create=async(label,family)=>{const r=await call('stores',{name:'TEST '+label,domain:'qa-family-'+label+'-'+run+'.myshopify.com',brandFamily:family});assert.equal(r.status,201,JSON.stringify(r));return r.data.brands.find(b=>b.id===r.data.id);};
const a=await create('a','TEST Brand A '+run),b=await create('b','TEST Brand B '+run);
check('new stores retain separate brand families',a.brand_family!==b.brand_family&&a.brand_family.includes('Brand A'));
r=await call('connection/settings?brand='+b.id,{name:b.name,website:b.website,brandFamily:'TEST Brand B Updated '+run});check('brand details can be edited from the dashboard',r.status===200&&r.data.store.brand_family.includes('Updated'));
r=await call('connection?brand='+a.id);check('editing one brand leaves another unchanged',r.data.store.brand_family===a.brand_family);
r=await call('connection/settings?brand='+b.id,{name:b.name,website:b.website,brandFamily:' '});check('blank brand names are rejected',r.status===400);
r=await call('stores/connect-bionova',{},false,{Origin:'https://untrusted.example'});check('setup requires CSRF protection',r.status===403);
r=await call('stores/connect-bionova',{});check('one-click setup creates or reconnects Bionova',r.status===200||r.status===201);const bio=r.data.brands.find(b=>b.id===r.data.id);
check('Bionova has its own correct brand, Shopify identifier and public website',bio.brand_family==='Bionova'&&bio.domain==='mbsebz-nt.myshopify.com'&&bio.website==='https://bionovaflorida.com');
check('Bionova catalog loads without adding reviews',bio.product_count===22&&bio.review_count===0);
r=await call('stores/connect-bionova',{});check('repeated setup reuses the store without duplicates',r.status===200&&r.data.id===bio.id&&r.data.brands.filter(b=>b.domain===bio.domain).length===1);
r=await call('connection?brand='+bio.id);check('read-only review publishing is enabled for Bionova',r.data.store.publishing_enabled===1);
const csv='source_review_id,product_id,author,rating,body,reviewed_at\nTEST-'+run+',11223344,TEST Author,5,TEST isolated brand fixture,2026-01-02';
await call('imports/apply?brand='+a.id,{csv,filename:'local-fixture.csv',genuine:true});
r=await call('reviews?brand='+bio.id);check('another brand import is absent from Bionova',r.data.total===0);
r=await call('me');check('legacy stores retain the Lexar family after schema migration',r.data.brands.find(b=>b.id==='lexar').brand_family==='Lexar');
writeFileSync('outputs/brand-families-context.json',JSON.stringify({a,b,bio}));console.log(count+' brand-family integration checks passed.');
