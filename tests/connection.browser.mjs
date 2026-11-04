import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:5173',context=JSON.parse(readFileSync('outputs/connection-test-context.json','utf8'));
let tabs;for(let n=0;n<30;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}assert.ok(tabs);
const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});let id=0;const tasks=new Map(),errors=[];ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){const task=tasks.get(m.id);tasks.delete(m.id);m.error?task.reject(Error(JSON.stringify(m.error))):task.resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};
const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;tasks.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){const start=Date.now();while(Date.now()-start<20000){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,90));}throw Error('Timeout '+expression);}
const click=text=>evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing '+${JSON.stringify(text)});b.click();})()`);
try{
 await send('Runtime.enable');await send('Page.enable');await send('Page.navigate',{url:base+'/signin-with-chatgpt?return_to='+encodeURIComponent('/?store='+context.a.id)});await until('document.querySelector(".review-table-wrap")?.getAttribute("aria-busy")==="false"');await click('Store connection');await until('document.querySelector("[role=switch]")');
 assert.equal(await evaluate('document.querySelector("[role=switch]").getAttribute("aria-checked")'),'true');
 await click('Pause publishing');await until('document.querySelector("[role=switch]")?.getAttribute("aria-checked")==="false"');
 let feed=await(await fetch(base+'/api/storefront-reviews?shop='+context.a.domain+'&product_id=88776655')).json();assert.equal(feed.total,0);
 await click('Enable publishing');await until('document.querySelector("[role=switch]")?.getAttribute("aria-checked")==="true"');feed=await(await fetch(base+'/api/storefront-reviews?shop='+context.a.domain+'&product_id=88776655')).json();assert.equal(feed.total,1);
 console.log('PASS dashboard publishing toggle controls the public feed without deployment.');
 const name='TEST Browser Saved '+Date.now();await evaluate(`(()=>{const input=document.querySelector('[aria-label="Store display name"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(name)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await click('Save store details');await until('document.querySelector(".publishing-panel .notice")?.textContent.includes("Store details saved")');
 await send('Page.reload');await until('document.querySelector(".review-table-wrap")?.getAttribute("aria-busy")==="false"');await click('Store connection');await until('document.querySelector(".publishing-settings input")?.value==='+JSON.stringify(name));assert.equal(await evaluate('document.querySelector("[role=switch]").getAttribute("aria-checked")'),'true');
 console.log('PASS store settings and publishing preference survive refresh.');
 const link=await evaluate('[...document.querySelectorAll(".publishing-panel a")].find(x=>x.textContent.includes("Check storefront")).href');assert.equal(link,'https://example.ca/products/test-control-product');
 await evaluate('document.querySelector(".publishing-setup").open=true');assert.ok(await evaluate('document.querySelector(".publishing-setup").textContent.includes("One-time theme setup")'));assert.ok(await evaluate('document.querySelector(".publishing-setup a[download]").href.endsWith("/shopify/connected-product-reviews.liquid")'));
 console.log('PASS product check link, installation download and one-time setup instructions are available.');
 for(const width of [1440,768,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width===390});assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));assert.ok(await evaluate('document.querySelector("[role=switch]").getBoundingClientRect().width>100'));}
 assert.deepEqual(errors,[]);console.log('PASS controls are usable on desktop/tablet/mobile with no browser exceptions.');
}finally{await send('Browser.close').catch(()=>{});ws.close();}
