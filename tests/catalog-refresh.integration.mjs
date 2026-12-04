import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const base='http://127.0.0.1:5173',run=crypto.randomUUID();let cookie='',checks=0;
async function call(path,data,anonymous=false,origin=base){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:origin,'X-Review-Desk':'1','Content-Type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data)});return{status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.text()};}
function check(label,value){assert.ok(value,label);console.log('PASS '+label);checks++;}
check('catalog refresh requires sign-in',(await call('catalog/import?brand=lexar',{},true)).status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
async function create(label){const domain='qa-catalog-'+label+'-'+run+'.myshopify.com',r=await call('stores',{name:'TEST Catalog '+label,domain,brandFamily:'TEST Catalog'});assert.equal(r.status,201);return{id:r.data.id,domain};}
const a=await create('a'),b=await create('b');
const original=Array.from({length:120},(_,i)=>({id:String(88000000+i),handle:'test-catalog-'+i,title:'TEST Catalog '+i,images:[{src:'https://example.com/old.png'}]}));
const upload=(store,products,sourceStore=store.domain)=>call('catalog/import?brand='+store.id,{sourceStore,catalog:{products}});
check('initial catalog import succeeds',(await upload(a,original)).status===200);await upload(b,original);
const csv=`source_review_id,product_id,author,rating,body,reviewed_at\nTEST-CATALOG-${run},88000000,TEST Catalog Author,4,TEST retained review content,2026-01-02\nTEST-CATALOG-REPLACED-${run},88000002,TEST Original Author,3,TEST review for original product,2026-01-03`;
await call('imports/apply?brand='+a.id,{csv,filename:'local-fixture.csv',genuine:true});for(const row of (await call('reviews?brand='+a.id)).data.reviews)await call('reviews/moderate?brand='+a.id,{id:row.id,version:row.version,status:'approved'});
await call('connection/publishing?brand='+a.id,{enabled:true});
const root='.wrangler/state/v3/d1/miniflare-D1DatabaseObject',file=readdirSync(root).find(p=>p.endsWith('.sqlite')&&p!=='metadata.sqlite');assert.ok(file);const db=new DatabaseSync(root+'/'+file);db.exec('PRAGMA busy_timeout=5000');
const rows=(table,store)=>db.prepare('SELECT * FROM '+table+' WHERE '+(table==='brands'?'id':'brand_id')+'=? ORDER BY rowid').all(store.id);
const reviews=rows('reviews',a),imports=rows('import_batches',a),other=rows('products',b),connection=rows('registered_stores',a);
// This is the old write statement: a recreated product ID cannot reuse a saved handle.
assert.throws(()=>db.prepare('INSERT INTO products(brand_id,id,handle,title,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(brand_id,id) DO UPDATE SET handle=excluded.handle').run(a.id,'99999999','test-catalog-2','TEST replacement','2026-01-01'),/UNIQUE constraint failed/);check('old failure reproduced for a new ID with an existing handle',true);
const updated=original.map(p=>({...p,title:p.title+' Updated',images:[{src:'https://example.com/new.png'}]}));
[updated[0].handle,updated[70].handle]=[updated[70].handle,updated[0].handle];updated[1].handle='test-catalog-renamed';updated[2].id='99999999';updated.push({id:'99999998',handle:'test-catalog-added',title:'TEST Added Product'});
let r=await upload(a,updated);check('renames cross-batch handle swaps new and recreated IDs refresh together',r.status===200&&r.data.count===121&&r.data.removedProducts===1);
let products=(await call('products?brand='+a.id)).data.products;check('current catalog metadata saved',products.length===121&&products.find(p=>p.id===updated[0].id).handle===updated[0].handle&&products.find(p=>p.id===updated[1].id).handle==='test-catalog-renamed'&&products.every(p=>!p.handle.startsWith('__review_desk_')));
check('reused handle resolves to current Shopify ID',products.find(p=>p.handle==='test-catalog-2').id==='99999999'&&!products.some(p=>p.id==='88000002'));
check('all review fields approvals versions and fingerprints unchanged',JSON.stringify(rows('reviews',a))===JSON.stringify(reviews));check('import history preserved',JSON.stringify(rows('import_batches',a))===JSON.stringify(imports));check('publishing and connection preserved',JSON.stringify(rows('registered_stores',a))===JSON.stringify(connection));check('other store catalog untouched',JSON.stringify(rows('products',b))===JSON.stringify(other));
r=await call('storefront-reviews?shop='+a.domain+'&product_id=99999999',undefined,true);check('old reviews are never automatically assigned to a recreated product',r.status===200&&r.data.total===0);
r=await call('storefront-reviews?shop='+a.domain+'&product_id=88000000',undefined,true);check('existing product reviews remain published',r.status===200&&r.data.reviews[0].body==='TEST retained review content');
r=await call('connection?brand='+a.id);check('recreated-product reviews reported as unlinked',r.data.counts.unlinked_approved===1);
r=await upload(a,updated);check('repeated catalog refresh is supported without duplicating products',r.status===200&&r.data.removedProducts===0&&(await call('products?brand='+a.id)).data.products.length===121);
r=await upload(a,[updated[0]]);check('smaller snapshot replaces catalog and removes every absent product',r.status===200&&r.data.removedProducts===120&&(await call('products?brand='+a.id)).data.products.length===1);
check('catalog replacement still preserves all review records',JSON.stringify(rows('reviews',a))===JSON.stringify(reviews));
check('replacing one catalog never changes another store',JSON.stringify(rows('products',b))===JSON.stringify(other));
r=await upload(a,updated);check('uploading the full snapshot restores matching product links',r.status===200&&(await call('products?brand='+a.id)).data.products.length===121&&JSON.stringify(rows('reviews',a))===JSON.stringify(reviews));
const snapshot=()=>JSON.stringify(['products','reviews','audit_events','import_batches','brands'].map(table=>rows(table,a))),before=snapshot();
for(const products of [[updated[0],{...updated[1],id:updated[0].id}],[updated[0],{...updated[1],handle:updated[0].handle}],[],[null],[{...updated[0],images:[{src:'http://example.com/a'}]}]])check('invalid catalog rejected without partial writes',(await upload(a,products)).status===400&&snapshot()===before);
check('wrong source store rejected',(await upload(a,updated,b.domain)).status===400&&snapshot()===before);
check('same-origin protection enforced',(await call('catalog/import?brand='+a.id,{sourceStore:a.domain,catalog:{products:updated}},false,'https://untrusted.example')).status===403);
const trigger='qa_catalog_rollback_'+run.replaceAll('-','');assert.match(a.id,/^store-[a-f0-9]{32}$/);db.exec("CREATE TRIGGER "+trigger+" BEFORE INSERT ON products WHEN NEW.brand_id='"+a.id+"' AND NEW.id='99999997' BEGIN SELECT RAISE(ABORT,'TEST late catalog write failure'); END");
try{r=await upload(a,[...updated,{id:'99999997',handle:'test-catalog-failure',title:'TEST Failure'}]);check('late database failure is reported',r.status===500);check('entire refresh rolls back including earlier groups handles timestamp and audit',snapshot()===before);}finally{db.exec('DROP TRIGGER '+trigger);db.close();}
console.log(checks+' catalog refresh checks passed.');
