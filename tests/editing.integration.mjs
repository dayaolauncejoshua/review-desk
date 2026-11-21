import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const base='http://127.0.0.1:5173',run=crypto.randomUUID();let cookie='',checks=0;
async function call(path,data,anonymous=false,extra={}){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(!anonymous?{Cookie:cookie}:{}),...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'}),...extra},body:data===undefined?undefined:JSON.stringify(data)});return{status:r.status,data:r.headers.get('content-type')?.includes('application/json')?await r.json():await r.text()};}
function check(label,value){assert.ok(value,label);console.log('PASS '+label);checks++;}
for(const path of ['reviews/edit?brand=lexar','connection/reconnect?brand=lexar'])check('identity required: '+path,(await call(path,{},true)).status===401);
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'});cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');await call('bootstrap',{});
async function create(label){const domain='qa-edit-'+label+'-'+run+'.myshopify.com';const r=await call('stores',{name:'TEST Edit '+label,domain,brandFamily:'TEST Edits'});assert.equal(r.status,201);return{id:r.data.id,domain};}
const a=await create('a'),b=await create('b');
await call('catalog/import?brand='+a.id,{sourceStore:a.domain,catalog:{products:[{id:'88776655',handle:'test-edit',title:'TEST Edit Product'}]}});
const csv='source_review_id,product_id,author,rating,body,reviewed_at\n'+Array.from({length:3},(_,i)=>`TEST-EDIT-${run}-${i},88776655,TEST Author ${i},4,TEST original source text ${i},2026-01-02`).join('\n');
await call('imports/apply?brand='+a.id,{csv,filename:'local-fixture.csv',genuine:true});let before=(await call('reviews?brand='+a.id)).data.reviews;
await call('reviews/moderate?brand='+a.id,{id:before[0].id,version:1,status:'approved'});await call('connection/publishing?brand='+a.id,{enabled:true});before=(await call('reviews?brand='+a.id)).data.reviews;let row=before[0];
for(const text of ['', 'x', 'a'.repeat(10001),'TEST\u0000invalid'])check('invalid review text rejected', (await call('reviews/edit?brand='+a.id,{id:row.id,version:row.version,text})).status===400);
check('edits cannot reach another store',(await call('reviews/edit?brand='+b.id,{id:row.id,version:row.version,text:'TEST new text'})).status===404);
check('text edits require CSRF',(await call('reviews/edit?brand='+a.id,{id:row.id,version:row.version,text:'TEST new text'},false,{Origin:'https://untrusted.example'})).status===403);
const editedText='TEST corrected text — original formatting\nA second line <script>test only</script>';
let r=await call('reviews/edit?brand='+a.id,{id:row.id,version:row.version,text:editedText,status:'rejected',source:'storefront',author:'Not allowed'});check('imported review text is editable',r.status===200&&r.data.review.body===editedText);
const after=r.data.review;check('text edits preserve identity, status, rating, dates, and source',after.id===row.id&&after.status===row.status&&after.rating===row.rating&&after.reviewed_at===row.reviewed_at&&after.received_at===row.received_at&&after.author===row.author&&after.source===row.source&&after.source_id===row.source_id&&after.fingerprint===row.fingerprint);
check('stale text edits are rejected',(await call('reviews/edit?brand='+a.id,{id:row.id,version:row.version,text:'TEST stale edit'})).status===409);
check('unchanged review text is a no-op',(await call('reviews/edit?brand='+a.id,{id:after.id,version:after.version,text:editedText})).data.unchanged===true);
const audit=(await call('audit?brand='+a.id)).data.events;check('activity retains the original and edited text',audit.some(e=>e.action==='review_content_edited'&&JSON.parse(e.detail).before===row.body&&JSON.parse(e.detail).after===editedText));
r=await call('export?brand='+a.id);check('exports show edited content',r.data.includes('TEST corrected text'));
r=await call('storefront-reviews?shop='+a.domain+'&product_id=88776655',undefined,true);check('approved public feed shows edited content',r.data.reviews[0].body===editedText);
r=await call('imports/apply?brand='+a.id,{csv,filename:'local-fixture.csv',genuine:true});check('original CSV reimport does not duplicate edited reviews',r.data.inserted===0&&r.data.duplicates===3);
const reconnect=(domain,expected=a.domain,confirmed=true)=>call('connection/reconnect?brand='+a.id,{domain,expectedDomain:expected,confirmReconnect:confirmed,website:'https://example.ca'});
check('reconnection requires confirmation',(await reconnect('qa-new-'+run+'.myshopify.com',a.domain,false)).status===400);
check('another workspace address is rejected',(await reconnect(b.domain)).status===409);
check('invalid Shopify address is rejected',(await reconnect('https://example.com')).status===400);
check('stale reconnection is rejected',(await reconnect('qa-new-'+run+'.myshopify.com','qa-stale.myshopify.com')).status===409);
const candidates=['qa-new-a-'+run+'.myshopify.com','qa-new-b-'+run+'.myshopify.com'];const race=await Promise.all(candidates.map(domain=>reconnect(domain)));
check('concurrent reconnects allow exactly one versioned change',race.filter(r=>r.status===200).length===1&&race.filter(r=>r.status===409).length===1);
const connection=(await call('connection?brand='+a.id)).data.store,newDomain=connection.domain;check('new Shopify domain is saved with publishing paused',candidates.includes(newDomain)&&connection.publishing_enabled===0&&connection.website==='https://example.ca'&&connection.last_storefront_seen_at===null);
const kept=(await call('reviews?brand='+a.id)).data.reviews;check('every imported record and approval survives reconnection',kept.length===3&&kept.every(r=>before.some(p=>p.id===r.id&&p.status===r.status&&p.reviewed_at===r.reviewed_at))&&kept.find(r=>r.id===after.id).body===editedText);
check('catalog records survive reconnection',(await call('products?brand='+a.id)).data.products.length===1);
check('old address no longer serves the workspace',(await call('storefront-reviews?shop='+a.domain+'&product_id=88776655',undefined,true)).status===404);
r=await call('storefront-reviews?shop='+newDomain+'&product_id=88776655',undefined,true);check('new address feed stays paused pending verification',r.status===200&&r.data.enabled===false&&r.data.total===0);
await call('connection/publishing?brand='+a.id,{enabled:true});r=await call('storefront-reviews?shop='+newDomain+'&product_id=88776655',undefined,true);check('publishing can be enabled at the new address',r.status===200&&r.data.reviews[0].body===editedText);
check('other workspace stays unchanged',(await call('connection?brand='+b.id)).data.store.domain===b.domain);
await call('imports/apply?brand='+b.id,{csv:'source_review_id,product_id,author,rating,body\nFICTIONAL-PREVIEW-'+run+',88776655,TEST Preview,5,TEST fictional preview body',filename:'fictional-preview.csv',previewAcknowledged:true});const fiction=(await call('reviews?brand='+b.id+'&source=fictional')).data.reviews[0];r=await call('reviews/edit?brand='+b.id,{id:fiction.id,version:fiction.version,text:'TEST revised preview body'});check('fictional text edits retain labels and fictional source',r.data.review.source==='fictional_preview'&&r.data.review.body.startsWith('[Fictional preview'));
r=await call('audit?brand='+a.id);check('address history records previous and new connection',r.data.events.some(e=>e.action==='store_reconnected'&&JSON.parse(e.detail).from===a.domain&&JSON.parse(e.detail).to===newDomain));
// Protect the one-click Bionova preset from undoing a later manual reconnection.
let bio=await call('stores/connect-bionova',{});const bioId=bio.data.id;assert.ok(bioId);const movedBio='qa-bio-moved-'+run+'.myshopify.com';
await call('connection/reconnect?brand='+bioId,{domain:movedBio,expectedDomain:'mbsebz-nt.myshopify.com',confirmReconnect:true});check('Bionova preset cannot recreate the original workspace after reconnection',(await call('stores/connect-bionova',{})).status===409);
await call('connection/reconnect?brand='+bioId,{domain:'mbsebz-nt.myshopify.com',expectedDomain:movedBio,confirmReconnect:true});
writeFileSync('outputs/editing-test-context.json',JSON.stringify({a:{...a,newDomain},b,reviewId:row.id}));console.log(checks+' editing and reconnection checks passed.');
