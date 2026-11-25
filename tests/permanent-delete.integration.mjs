import assert from 'node:assert/strict';
import {writeFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const base='http://127.0.0.1:5173',run=crypto.randomUUID();let cookie='',checks=0;
async function call(path,data,anonymous=false,extra={}){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'}),...extra},body:data===undefined?undefined:JSON.stringify(data)});return{status:r.status,data:r.headers.get('content-type')?.includes('application/json')?await r.json():await r.text()};}
function check(label,value){assert.ok(value,label);console.log('PASS '+label);checks++;}
for(const [path,data] of [['stores/delete',{}],['stores/delete-preview?id=lexar',undefined],['stores/inactive',undefined]])check('identity required for '+path,(await call(path,data,true)).status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
const initialStores=(await call('me')).data.brands;
const sqlRoot='.wrangler/state/v3/d1/miniflare-D1DatabaseObject',file=readdirSync(sqlRoot).find(p=>p.endsWith('.sqlite')&&p!=='metadata.sqlite');assert.ok(file,'local fixture DB');
const db=new DatabaseSync(sqlRoot+'/'+file);db.exec('PRAGMA busy_timeout=5000');
const csv='source_review_id,product_id,author,rating,body,reviewed_at\n'+Array.from({length:3},(_,i)=>`TEST-DELETE-${run}-${i},88776655,TEST Author ${i},5,TEST local deletion fixture ${i},2026-01-02`).join('\n');
async function create(label,existingDomain){const domain=existingDomain||'qa-delete-'+label+'-'+run+'.myshopify.com';const response=await call('stores',{name:'TEST Delete '+label,domain,brandFamily:'TEST Permanent Delete'});assert.equal(response.status,201,JSON.stringify(response.data));return{id:response.data.id,domain};}
async function seed(store){assert.equal((await call('catalog/import?brand='+store.id,{sourceStore:store.domain,catalog:{products:[{id:'88776655',handle:'test-delete-product',title:'TEST Product'}]}})).status,200);assert.equal((await call('imports/apply?brand='+store.id,{csv,filename:'local-fixture.csv',genuine:true})).status,200);const rows=(await call('reviews?brand='+store.id)).data.reviews;assert.equal(rows.length,3);assert.equal((await call('reviews/moderate?brand='+store.id,{id:rows[0].id,version:1,status:'approved'})).status,200);db.prepare('INSERT INTO rate_limits(key,count,expires_at) VALUES (?,1,?)').run(store.id+':fixture',Date.now()+600000);}
const a=await create('a'),b=await create('b'),legacy=await create('legacy');await seed(a);await seed(b);await seed(legacy);
const tables=['reviews','products','audit_events','import_batches','registered_stores','brands'];
function snapshot(id){return Object.fromEntries([...tables.map(table=>[table,db.prepare('SELECT * FROM '+table+' WHERE '+(table==='brands'?'id':'brand_id')+'=? ORDER BY rowid').all(id)]),['rate_limits',db.prepare('SELECT * FROM rate_limits WHERE key LIKE ?').all(id+':%')]]);}
const other=snapshot(b.id),before=snapshot(a.id);const deletion=store=>call('stores/delete',{id:store.id,confirmDomain:store.domain,confirmDelete:true,confirmDataLoss:true});
let r=await call('connection/settings?brand='+a.id,{name:'TEST Saved Name',website:'https://first.example.com',brandFamily:'TEST Permanent Delete'});check('profile saves persist',r.status===200&&r.data.store.website==='https://first.example.com');
r=await call('connection/reconnect?brand='+a.id,{domain:a.domain,expectedDomain:a.domain,website:'https://second.example.com',confirmReconnect:false});check('website-only reconnection persists',r.status===200&&r.data.store.website==='https://second.example.com');
r=await call('stores/delete-preview?id='+a.id);check('preview includes all reviews, catalog rows and import batches',r.status===200&&r.data.store.review_count===3&&r.data.store.product_count===1&&r.data.store.import_count===1);
check('data-loss acknowledgment is mandatory',(await call('stores/delete',{id:a.id,confirmDomain:a.domain,confirmDelete:true})).status===400);
check('explicit permanent-delete flag is mandatory',(await call('stores/delete',{id:a.id,confirmDomain:a.domain,confirmDataLoss:true})).status===400);
check('wrong or stale Shopify domain is rejected',(await call('stores/delete',{id:a.id,confirmDomain:b.domain,confirmDelete:true,confirmDataLoss:true})).status===409);
check('deletion requires same-origin CSRF',(await call('stores/delete',{id:a.id,confirmDomain:a.domain,confirmDelete:true,confirmDataLoss:true},false,{Origin:'https://untrusted.example'})).status===403);
check('cached reversible-removal endpoint cannot delete',(await call('connection/remove?brand='+a.id,{confirmDomain:a.domain,confirmRemove:true})).status===410);
check('restore endpoint is disabled',(await call('stores/restore',{id:a.id})).status===410);
check('failed requests leave all reviews intact',JSON.stringify(snapshot(a.id).reviews)===JSON.stringify(before.reviews));
const rollbackSnapshot=snapshot(a.id),trigger='qa_delete_rollback_'+run.replaceAll('-','');assert.match(a.id,/^store-[a-f0-9]{32}$/);db.exec("CREATE TRIGGER "+trigger+" BEFORE DELETE ON products WHEN OLD.brand_id='"+a.id+"' BEGIN SELECT RAISE(ABORT,'Local deletion rollback fixture'); END");
try{check('late transaction failure is reported',(await deletion(a)).status===500);check('failed batch rolls back every earlier deletion',JSON.stringify(snapshot(a.id))===JSON.stringify(rollbackSnapshot));}finally{db.exec('DROP TRIGGER '+trigger);}
r=await deletion(a);check('confirmed deletion removes store from active list',r.status===200&&r.data.deleted&&!r.data.brands.some(s=>s.id===a.id));
for(const [table,rows] of Object.entries(snapshot(a.id)))check('physically deleted '+table,rows.length===0);
check('other store with identical product and source IDs is unchanged',JSON.stringify(snapshot(b.id))===JSON.stringify(other));
check('deleted store cannot be previewed or restored',(await call('stores/delete-preview?id='+a.id)).status===404&&(await call('stores/restore',{id:a.id})).status===410);
check('duplicate deletion cannot report success',(await deletion(a)).status===404);
check('deleted stores are absent from inactive list',!(await call('stores/inactive')).data.stores.some(s=>s.id===a.id));
const fresh=await create('fresh',a.domain);check('same Shopify address registers as a new identity',fresh.id!==a.id);
const config=(await call('connection?brand='+fresh.id)).data;check('fresh store is empty with publishing paused',config.products.length===0&&Number(config.counts.approved)===0&&Number(config.counts.pending)===0&&config.store.publishing_enabled===0);
check('fresh store has no old import history',snapshot(fresh.id).import_batches.length===0);await seed(fresh);check('original CSV source IDs can be imported again',(await call('reviews?brand='+fresh.id)).data.total===3);
db.prepare('UPDATE registered_stores SET removed_at=?,publishing_enabled=0 WHERE brand_id=?').run(new Date().toISOString(),legacy.id);
check('legacy inactive stores support explicit cleanup',(await call('stores/inactive')).data.stores.some(s=>s.id===legacy.id));
r=await deletion(legacy);check('legacy removed store is permanently deleted',r.status===200&&Object.values(snapshot(legacy.id)).every(rows=>rows.length===0));
const finalStores=(await call('me')).data.brands;check('pre-existing stores are still present',initialStores.every(s=>finalStores.some(t=>s.id===t.id)));check('workspace ownership stays intact',db.prepare("SELECT owner_id FROM workspaces WHERE id='primary'").get()?.owner_id);
writeFileSync('outputs/save-remove-context.json',JSON.stringify({...fresh,run,other:b}));db.close();console.log(checks+' permanent deletion and save checks passed.');
