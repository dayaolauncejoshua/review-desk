import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:5173',context=JSON.parse(readFileSync('outputs/multi-store-test-context.json','utf8'));
let tabs;for(let n=0;n<30;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}assert.ok(tabs);
const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
let id=0;const pending=new Map(),errors=[];ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};
const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){const start=Date.now();while(Date.now()-start<20000){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,80));}throw Error('Timeout '+expression);}
const click=text=>evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing '+${JSON.stringify(text)});b.click();})()`);
const switchTo=async(store)=>{await evaluate(`(()=>{const select=document.querySelector('#active-store');select.value=${JSON.stringify(store.id)};select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await until('(!document.querySelector(".review-table-wrap") || document.querySelector(".review-table-wrap").getAttribute("aria-busy")==="false") && document.querySelector(".breadcrumb")?.textContent.includes('+JSON.stringify(store.name)+')');};
try{
 await send('Runtime.enable');await send('Page.enable');await send('Page.addScriptToEvaluateOnNewDocument',{source:'window.confirm=()=>true;'});
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:base+'/signin-with-chatgpt?return_to='+encodeURIComponent('/?store='+context.a.id)});
 await until('document.querySelector("#active-store") && document.querySelector(".review-table-wrap")?.getAttribute("aria-busy")==="false"');
 assert.equal(await evaluate('document.querySelector("#active-store").value'),context.a.id);
 assert.ok(await evaluate('document.querySelectorAll("#active-store option").length>=40'));
 await switchTo(context.b);assert.ok(await evaluate('document.querySelector(".review-table").textContent.includes('+JSON.stringify(context.b.name)+')'));assert.ok(!await evaluate('document.querySelector(".review-table").textContent.includes('+JSON.stringify(context.a.name)+')'));
 assert.ok((await evaluate('document.querySelector(".heading-actions a").href')).includes('brand='+context.b.id));
 await send('Page.reload');await until('document.querySelector("#active-store")?.value==='+JSON.stringify(context.b.id)+' && document.querySelector(".review-table-wrap")?.getAttribute("aria-busy")==="false"');
 console.log('PASS selector isolates the inbox/export and restores the active store after refresh.');
 await click('Import reviews');await until('document.querySelector(".upload-zone input")');
 await evaluate(`(()=>{const input=document.querySelector('.upload-zone input'),files=new DataTransfer();files.items.add(new File([${JSON.stringify(context.csv)}],'store-b.csv',{type:'text/csv'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await until('document.querySelector(".upload-zone h3")?.textContent==="store-b.csv"');await switchTo(context.a);
 await until('document.querySelector(".upload-zone h3")?.textContent==="Choose your review CSV"');assert.ok(await evaluate('document.querySelector(".import-card").textContent.includes('+JSON.stringify(context.a.domain)+')'));
 console.log('PASS switching clears the previous store’s unsubmitted CSV and displays the new destination.');
 await click('Add store');await until('document.querySelector(".add-store-form")');
 const run=crypto.randomUUID().replaceAll('-',''),name='TEST Browser '+run.slice(0,6),domain='qa-browser-'+run+'.myshopify.com';
 const set=(field,value)=>evaluate(`(()=>{const input=document.querySelector('.add-store-form [name="${field}"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await set('name',name);await set('domain',domain);await click('Register store');await until('document.querySelector(".breadcrumb")?.textContent.includes('+JSON.stringify(name)+')');
 await until('document.querySelector(".connection-details")?.textContent.includes('+JSON.stringify(domain)+')');
 assert.ok(await evaluate('document.querySelector(".connection-details").textContent.includes("Not connected")'));assert.ok(await evaluate('document.querySelector(".connection-heading").textContent.includes("Registered store")'));
 console.log('PASS new store is registered, selected, and accurately labelled as awaiting Shopify connection.');
 await click('Add store');await set('name','Duplicate');await set('domain',domain);await click('Register store');await until('document.querySelector(".add-store-form .form-error")?.textContent.includes("already registered")');await click('Close form');
 console.log('PASS duplicate registration displays an actionable error.');
 for(const width of [1440,768,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width===390});assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));assert.ok(await evaluate('document.querySelector("#active-store").getBoundingClientRect().width>100'));}
 assert.deepEqual(errors,[]);console.log('PASS accessible store controls on desktop/tablet/mobile, with no browser exceptions.');
}finally{await send('Browser.close').catch(()=>{});ws.close();}
