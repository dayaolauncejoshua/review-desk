import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const base='http://127.0.0.1:5173';
let tabs;
for(let attempt=0;attempt<30;attempt++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}
if(!tabs)throw Error('Isolated browser did not start.');
const tab=tabs.find(t=>t.type==='page');assert.ok(tab);
const ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
let id=0;const pending=new Map(),errors=[];
ws.onmessage=event=>{const message=JSON.parse(event.data);if(message.id){const task=pending.get(message.id);if(task){pending.delete(message.id);message.error?task.reject(Error(JSON.stringify(message.error))):task.resolve(message.result);}}else if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);};
const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(expression,label){const start=Date.now();while(Date.now()-start<30000){if(await evaluate(`Boolean(${expression})`))return;await pause(75);}throw Error('Timed out: '+label);}
const click=async text=>evaluate(`(()=>{const button=Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim().replace(/\\d+$/,'').trim()===${JSON.stringify(text)});if(!button)throw Error('Button not found: '+${JSON.stringify(text)});button.click();})()`);
try{
 await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:base+'/signin-with-chatgpt?return_to=/'});
 await until('document.querySelector(".review-table tbody tr") && !document.querySelector(".skeleton")','review inbox');
 assert.equal(await evaluate('document.querySelectorAll(".review-table tbody tr").length'),25);
 await evaluate(`document.querySelector('button[aria-label="Next page"]').click()`);
 await until('document.querySelector(".pagination").textContent.includes("Page 2") && !document.querySelector("[aria-busy=true]")','page 2');
 console.log('PASS browser inbox and pagination.');
 await click('Import reviews');await until('document.querySelector(".upload-zone")','import screen');
 const fixture='brand,source_review_id,product_id,product_title,author,rating,body,reviewed_at\nlexar,UI-'+crypto.randomUUID()+',7931590737971,BPC-157,Local UI Test,4,LOCAL TEST FIXTURE ONLY - browser workflow validation '+crypto.randomUUID()+',2026-01-02';
 await evaluate(`(()=>{const input=document.querySelector('input[type=file]'),transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(fixture)}],'local-browser-test.csv',{type:'text/csv'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await until('Array.from(document.querySelectorAll("button")).some(b=>b.textContent.includes("Validate & preview"))','file read');
 await click('Validate & preview');await until('document.querySelector(".checkbox-label")','import preview');
 assert.equal(await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.includes("reviews for moderation")).disabled'),true);
 await evaluate('document.querySelector(".checkbox-label input").click()');await click('Import 1 reviews for moderation');
 await until('document.querySelector("h1")?.textContent === "Review inbox" && document.querySelector(".review-table tbody tr")?.textContent.includes("Local UI Test")','import completed');
 await evaluate('document.querySelector(".review-table tbody tr .review-open").click()');await until('document.querySelector("dialog[open]")','review detail');
 assert.ok(await evaluate('document.querySelector("dialog").textContent.includes("Not verified")'));
 await click('Approve');await until('!document.querySelector("dialog[open]") && document.querySelector(".toast")?.textContent.includes("approved")','moderation');
 console.log('PASS browser CSV preview, genuine-source confirmation, import and moderation.');
 await click('Activity log');await until('document.querySelector(".timeline")?.textContent.includes("Review approved")','audit log');
 console.log('PASS moderation appears in activity.');
 await click('Store connection');await click('Sync product catalog');
 await until('document.querySelector(".toast")?.textContent.includes("products synced") || document.querySelector(".toast")?.textContent.includes("catalog returned")','public catalog sync result');
 const catalog=readFileSync(join(tmpdir(),'lexar-real-product-catalog.json'),'utf8');
 await evaluate(`(()=>{const input=document.querySelector('.catalog-upload input[type=file]'),transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(catalog)}],'lexar-catalog.json',{type:'application/json'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await until('document.querySelector(".toast")?.textContent.includes("product records imported")','real catalog upload');
 assert.ok(await evaluate('!document.querySelector(".connection-details").textContent.includes("0 synced products")'));
 assert.ok(await evaluate('document.querySelector(".connection-details").textContent.includes("Not connected")'));
 console.log('PASS public-sync failure is reported, real Lexar catalog upload works, and customer collection remains explicitly disconnected.');
 await click('Review inbox');await until('document.querySelector(".inbox-panel") && !document.querySelector(".skeleton")','return to reviews');
 const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});writeFileSync(join(tmpdir(),'lexar-review-desk-desktop.png'),Buffer.from(shot.data,'base64'));
 for(const width of [390,768]){await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width===390});await pause(200);assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'),false,'No page overflow at '+width);}
 console.log('PASS mobile and tablet layout without page-level horizontal overflow.');
 assert.deepEqual(errors,[],'No browser exceptions');console.log('PASS no browser exceptions. Screenshot: '+join(tmpdir(),'lexar-review-desk-desktop.png'));
}finally{await send('Browser.close');}
