import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';

const compiled = buildSync({ entryPoints: ['lib/demo/index.ts'], bundle: true, platform: 'browser', format: 'esm', write: false, target: 'es2022' }).outputFiles[0].text;
const { demoApi, resetDemo, demoExportCsv } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
const memory = new Map(); let requests = 0;
globalThis.window = { localStorage: { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) } };
globalThis.fetch = async () => { requests++; throw Error('Demo must never send a network request.'); };
const csv = readFileSync('public/demo/lexar-demo-reviews.csv', 'utf8');
beforeEach(() => { memory.clear(); requests = 0; });

test('demo catalog upload replaces every product while retaining reviews',async()=>{
 const before=(await demoApi('reviews?brand=lexar')).reviews;
 await demoApi('catalog/import?brand=lexar',{sourceStore:'434ean-aa.myshopify.com',catalog:{products:[{id:'88776655',handle:'test-replacement',title:'TEST Replacement'}]}});
 const products=(await demoApi('products?brand=lexar')).products;assert.equal(products.length,1);assert.equal(products[0].id,'88776655');assert.deepEqual((await demoApi('reviews?brand=lexar')).reviews,before);assert.equal(requests,0);
});

test('demo rating edits validate, preserve records and audit previous rating locally',async()=>{
 const row=(await demoApi('reviews?brand=lexar')).reviews[0],previous={...row},rating=row.rating===1?5:1;
 for(const invalid of [0,6,1.5,'5',null])await assert.rejects(demoApi('reviews/rating?brand=lexar',{id:row.id,version:row.version,rating:invalid}));
 const result=await demoApi('reviews/rating?brand=lexar',{id:row.id,version:row.version,rating});assert.equal(result.review.rating,rating);assert.equal(result.review.version,previous.version+1);
 for(const key of ['body','source','author','reviewed_at','status','id'])assert.equal(result.review[key],previous[key]);
 await assert.rejects(demoApi('reviews/rating?brand=lexar',{id:row.id,version:previous.version,rating:previous.rating}),/another tab/);
 const event=(await demoApi('audit?brand=lexar')).events[0];assert.equal(event.action,'review_rating_changed');assert.deepEqual(JSON.parse(event.detail),{before:previous.rating,after:rating});assert.equal(requests,0);
});

test('demo imported-text editing preserves status and records old text locally',async()=>{
 const row=(await demoApi('reviews?brand=lexar')).reviews[0];const result=await demoApi('reviews/edit?brand=lexar',{id:row.id,version:row.version,text:'TEST corrected local demo text'});assert.equal(result.review.body,'TEST corrected local demo text');assert.equal(result.review.status,row.status);assert.equal(result.review.reviewed_at,row.reviewed_at);assert.equal(result.review.version,row.version+1);
 await assert.rejects(demoApi('reviews/edit?brand=lexar',{id:row.id,version:row.version,text:'TEST stale text'}));const history=(await demoApi('audit?brand=lexar')).events[0];assert.equal(JSON.parse(history.detail).before,row.body);assert.equal(requests,0);
});

test('demo date corrections preserve status and log old values without network requests',async()=>{
 const row=(await demoApi('reviews?brand=lexar')).reviews[0];
 await assert.rejects(demoApi('reviews/bulk?brand=lexar',{action:'date',items:[{id:row.id,version:row.version}],reviewedAt:'2026-02-30'}));
 const result=await demoApi('reviews/bulk?brand=lexar',{action:'date',items:[{id:row.id,version:row.version}],reviewedAt:'2026-01-01'});assert.equal(result.changed,1);
 const edited=(await demoApi('reviews?brand=lexar')).reviews.find(r=>r.id===row.id);assert.equal(edited.reviewed_at,'2026-01-01');assert.equal(edited.status,row.status);assert.equal(edited.body,row.body);
 const stale=await demoApi('reviews/bulk?brand=lexar',{action:'date',items:[{id:row.id,version:row.version}],reviewedAt:null});assert.equal(stale.conflicts,1);
 await demoApi('reviews/bulk?brand=lexar',{action:'date',items:[{id:edited.id,version:edited.version}],reviewedAt:null});const audit=(await demoApi('audit?brand=lexar')).events;assert.equal(audit[0].action,'review_date_changed');assert.match(audit[0].detail,/2026-01-01.*Not supplied/);assert.equal(requests,0);
});

test('demo bulk moderation and confirmed deletion stay browser-local',async()=>{
 const plan=await demoApi('reviews/bulk-preview?brand=lexar',{mode:'matching'});assert.equal(plan.total,30);
 const result=await demoApi('reviews/bulk?brand=lexar',{action:'approved',items:plan.items});assert.equal(result.changed+result.unchanged,30);
 const fresh=await demoApi('reviews/bulk-preview?brand=lexar',{mode:'matching'});await assert.rejects(demoApi('reviews/bulk?brand=lexar',{action:'delete',items:fresh.items.slice(0,2)}));
 const deleted=await demoApi('reviews/bulk?brand=lexar',{action:'delete',items:fresh.items.slice(0,2),confirmDelete:true});assert.equal(deleted.changed,2);
 assert.equal((await demoApi('reviews?brand=lexar')).total,28);assert.equal((await demoApi('audit?brand=lexar')).events.filter(e=>e.action==='review_deleted').length,2);assert.equal(requests,0);
});

test('demo starts with 30 positive sample reviews and ordinary names', async () => {
  const first = await demoApi('reviews?brand=lexar&page=1'), second = await demoApi('reviews?brand=lexar&page=2');
  assert.equal(first.total, 30); assert.equal(first.reviews.length, 25); assert.equal(second.reviews.length, 5);
  assert.ok([...first.reviews, ...second.reviews].every(row => row.rating >= 4 && !/fictional|test|mock/i.test(row.author) && row.source === 'demo'));
  assert.equal(requests, 0);
});
test('demo moderation persists locally, logs changes, and rejects stale versions', async () => {
  const record = (await demoApi('reviews?brand=lexar&status=pending')).reviews[0];
  await demoApi('reviews/moderate?brand=lexar', { id: record.id, version: record.version, status: 'approved' });
  await assert.rejects(demoApi('reviews/moderate?brand=lexar', { id: record.id, version: record.version, status: 'rejected' }), /another tab/);
  assert.equal((await demoApi('reviews?brand=lexar&status=approved')).total, 11);
  assert.equal((await demoApi('audit?brand=lexar')).events.length, 1);
  assert.equal(requests, 0);
});
test('sample CSV imports after Start empty; duplicate imports skip all records', async () => {
  resetDemo(true);
  assert.equal((await demoApi('reviews?brand=lexar')).total, 0);
  const preview = await demoApi('imports/preview?brand=lexar', { csv });
  assert.equal(preview.total, 30); assert.equal(preview.duplicates, 0); assert.equal(preview.issues.length, 0);
  await assert.rejects(demoApi('imports/apply?brand=lexar', { csv, genuine: false }), /Confirm/);
  const imported = await demoApi('imports/apply?brand=lexar', { csv, genuine: true });
  assert.equal(imported.inserted, 30);
  assert.equal((await demoApi('reviews?brand=lexar&status=pending')).total, 30);
  const duplicate = await demoApi('imports/apply?brand=lexar', { csv, genuine: true });
  assert.equal(duplicate.inserted, 0); assert.equal(duplicate.duplicates, 30);
  assert.equal(requests, 0);
});
test('demo filters and complete CSV exports include all pages with demo provenance', async () => {
  const all = demoExportCsv(new URLSearchParams({ brand: 'lexar' }));
  assert.equal((all.match(/"demo"/g) || []).length, 30);
  const approved = demoExportCsv(new URLSearchParams({ brand: 'lexar', status: 'approved' }));
  assert.equal((approved.match(/"demo"/g) || []).length, 10);
  const record = (await demoApi('reviews?brand=lexar')).reviews[0];
  assert.equal((await demoApi('reviews?brand=lexar&q=' + encodeURIComponent(record.author))).total, 1);
  assert.ok((await demoApi('reviews?brand=lexar&product=' + record.product_id)).reviews.every(row => row.product_id === record.product_id));
  assert.equal(requests, 0);
});
test('reset touches only demo storage and catalog operations never contact Shopify', async () => {
  memory.set('unrelated-data', 'preserve'); resetDemo(true); resetDemo();
  assert.equal(memory.get('unrelated-data'), 'preserve');
  assert.equal((await demoApi('reviews?brand=lexar')).total, 30);
  assert.equal((await demoApi('catalog/sync?brand=lexar', {})).count, 46);
  await assert.rejects(demoApi('unknown?brand=lexar'), /No live request/);
  await assert.rejects(demoApi('reviews?brand=oldpc'), /Lexar only/);
  assert.equal(requests, 0);
});
test('invalid import commits no partial sample rows', async () => {
  resetDemo(true);
  const invalid = csv.replace('"lexar","DEMO-001"', '"oldpc","DEMO-001"');
  const preview = await demoApi('imports/preview?brand=lexar', { csv: invalid });
  assert.equal(preview.issues.length, 1);
  await assert.rejects(demoApi('imports/apply?brand=lexar', { csv: invalid, genuine: true }), /Fix every invalid/);
  assert.equal((await demoApi('reviews?brand=lexar')).total, 0);
  assert.equal(requests, 0);
});
