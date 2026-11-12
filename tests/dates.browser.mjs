import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:5173',context=JSON.parse(readFileSync('outputs/bulk-test-context.json','utf8')),run=crypto.randomUUID();
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'}),cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
async function api(path,data){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{Cookie:cookie,...(data===undefined?{}:{Origin:base,'Content-Type':'application/json','X-Review-Desk':'1'})},body:data===undefined?undefined:JSON.stringify(data)});const value=await r.json();assert.ok(r.ok,value.error||String(r.status));return value;}
const fresh=await api('stores',{name:'TEST Bulk Browser',domain:'qa-bulk-browser-'+run+'.myshopify.com'});context.a={id:fresh.id,domain:'qa-bulk-browser-'+run+'.myshopify.com'};
const header='brand,source_review_id,product_id,author,rating,body,reviewed_at\n';
await api('imports/apply?brand='+context.a.id,{csv:header+Array.from({length:120},(_,i)=>context.a.id+',TEST-BROWSER-'+run+'-'+i+',11223344,TEST Customer '+i+',5,TEST browser bulk fixture '+run+' '+i+',2026-01-02').join('\n'),filename:'local-fixture.csv',genuine:true});await api('imports/apply?brand='+context.a.id,{csv:header+Array.from({length:3},(_,i)=>`${context.a.id},FICTIONAL-PREVIEW-${run}-${i},11223344,TEST Preview ${i},5,TEST fictional browser sample ${run} ${i},2026-01-02`).join('\n'),filename:'fictional-preview.csv',previewAcknowledged:true});
let tabs;for(let n=0;n<30;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}assert.ok(tabs);
const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});let id=0;const tasks=new Map(),errors=[];ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){const p=tasks.get(m.id);tasks.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};
const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;tasks.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){const start=Date.now();while(Date.now()-start<25000){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,90));}throw Error('Timeout '+expression);}
const click=text=>evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing '+${JSON.stringify(text)});b.click();})()`);
const ready=()=>until('document.querySelector(".review-table-wrap")?.getAttribute("aria-busy")==="false"');
async function selectAll(){await evaluate('document.querySelector(".review-table thead input[type=checkbox]").click()');await until('document.querySelector(".bulk-actions strong")?.textContent.includes("selected")');const all=await evaluate('[...document.querySelectorAll(".bulk-actions button")].find(x=>x.textContent.includes("matching reviews"))?.textContent');if(all)await click(all.trim());}
async function deleteSelection(count){await click('Delete');await until('document.querySelector(".bulk-dialog[open]")');assert.equal(await evaluate('[...document.querySelectorAll(".bulk-dialog button")].find(x=>x.textContent.startsWith("Delete ")).disabled'),true);await evaluate('document.querySelector(".bulk-dialog input[type=checkbox]").click()');await click('Delete '+count+' reviews');await until('!document.querySelector(".bulk-dialog[open]")');await ready();}
try{
 await send('Runtime.enable');await send('Page.enable');await send('Page.navigate',{url:base+'/signin-with-chatgpt?return_to='+encodeURIComponent('/?store='+context.a.id)});await ready();
 await evaluate('document.querySelector(".review-open").click()');await until('document.querySelector(".review-dialog[open]")');
 async function fill(selector,value){await evaluate('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));})()');}
 await fill('.review-date-editor input','2026-03-04');await click('Save date');await until('document.querySelector(".toast")?.textContent.includes("Review date saved")');
 assert.ok((await api('reviews?brand='+context.a.id)).reviews.some(x=>x.reviewed_at==='2026-03-04'));console.log('PASS single review date edit saves and persists.');
 await click('Clear date');await click('Save date');await new Promise(r=>setTimeout(r,500));
 // Wait for save completion by observing the activity record through the API.
 for(let n=0;n<50;n++){if((await api('audit?brand='+context.a.id)).events.some(x=>x.action==='review_date_changed'&&x.detail.includes('Not supplied')))break;await new Promise(r=>setTimeout(r,100));}
 await evaluate('document.querySelector(".review-dialog header .icon-button").click()');await ready();
 await selectAll();await click('Edit date');await until('document.querySelector(".bulk-dialog[open]")');
 assert.ok(await evaluate('document.querySelector(".bulk-dialog").textContent.includes("120 reviews")'));
 await fill('.bulk-date-fields input[type=date]','2026-05-06');await click('Save date for 120 reviews');await until('!document.querySelector(".bulk-dialog[open]")');await ready();
 const dates=await api('reviews?brand='+context.a.id+'&from=2026-05-06&to=2026-05-06');assert.equal(dates.total,120);console.log('PASS bulk date confirmation edits all matching reviews across pages and batches.');
 await selectAll();await click('Edit date');await until('document.querySelector(".bulk-dialog[open]")');
 for(const width of [1440,768,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width===390});assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));assert.ok(await evaluate('(()=>{const r=document.querySelector(".bulk-dialog").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;})()'));}
 await evaluate('document.querySelector(".bulk-date-fields input[type=checkbox]").click()');await click('Save date for 120 reviews');await until('!document.querySelector(".bulk-dialog[open]")');await ready();
 assert.equal((await api('reviews?brand='+context.a.id+'&source=customer')).reviews.filter(x=>x.reviewed_at===null).length,25);assert.equal((await api('reviews?brand='+context.a.id+'&from=2026-05-06')).total,0);console.log('PASS bulk clearing dates and desktop/tablet/mobile dialog layout.');
 assert.equal(errors.length,0,errors.join('\n'));console.log('PASS no browser runtime exceptions.');
}finally{await send('Browser.close').catch(()=>{});ws.close();}
