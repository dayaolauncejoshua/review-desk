import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const base='http://127.0.0.1:5173';
let tabs;
for(let n=0;n<30;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(resolve=>setTimeout(resolve,200));}}
assert.ok(tabs,'Isolated browser is ready');
const ws=new WebSocket(tabs.find(tab=>tab.type==='page').webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
let id=0;const pending=new Map(),errors=[],liveRequests=[];
ws.onmessage=event=>{const message=JSON.parse(event.data);if(message.id){const task=pending.get(message.id);if(task){pending.delete(message.id);message.error?task.reject(Error(JSON.stringify(message.error))):task.resolve(message.result);}}else if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);else if(message.method==='Network.requestWillBeSent'&&new URL(message.params.request.url).pathname.startsWith('/api/'))liveRequests.push(message.params.request.url);};
const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
async function evaluate(expression){const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;}
async function until(expression,label){const start=Date.now();while(Date.now()-start<20000){if(await evaluate(`Boolean(${expression})`))return;await new Promise(resolve=>setTimeout(resolve,75));}throw Error('Timed out: '+label);}
const click=async text=>evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(button=>button.textContent.trim().replace(/\\d+$/,'').trim()===${JSON.stringify(text)});if(!button)throw Error('Button missing: '+${JSON.stringify(text)});button.click();})()`);
try{
 await send('Runtime.enable');await send('Page.enable');await send('Network.enable');await send('Browser.setDownloadBehavior',{behavior:'deny'});
 await send('Storage.clearDataForOrigin',{origin:base,storageTypes:'local_storage'});
 await send('Page.addScriptToEvaluateOnNewDocument',{source:`window.confirm=()=>true;const makeURL=URL.createObjectURL;URL.createObjectURL=function(blob){window.__demoExport=blob;return makeURL.call(this,blob);};`});
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1050,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:base+'/signin-with-chatgpt?return_to=%2Fdemo'});
 await until('document.querySelector(".pagination")?.textContent.includes("30 reviews")','initial sample reviews');
 assert.equal(await evaluate('location.pathname'),'/demo');
 assert.equal(await evaluate('document.querySelectorAll(".review-table tbody tr").length'),25);
 assert.ok(await evaluate('document.querySelector(".demo-banner").textContent.includes("sample reviews")'));
 assert.equal(await evaluate('Array.from(document.querySelectorAll(".review-author strong")).some(node=>/fictional|mock|test/i.test(node.textContent))'),false);
 await evaluate(`document.querySelector('button[aria-label="Next page"]').click()`);
 await until('document.querySelectorAll(".review-table tbody tr").length===5','second page');
 console.log('PASS ordinary names and natural sample reviews; pagination works under a clear demo banner.');
 await evaluate('document.querySelector(".heading-actions a").click()');
 await until('window.__demoExport','demo export');
 assert.equal((await evaluate('window.__demoExport.text()')).match(/"demo"/g).length,30);
 await click('Pending');await until('document.querySelector(".review-open")','pending reviews');
 await evaluate('document.querySelector(".review-open").click()');await until('document.querySelector("dialog[open]")','sample detail');
 assert.ok(await evaluate('document.querySelector("dialog").textContent.includes("DEMO REVIEW DETAILS")'));
 await click('Approve');await until('!document.querySelector("dialog[open]") && document.querySelector(".toast")?.textContent.includes("approved")','local approval');
 await click('Activity log');await until('document.querySelector(".timeline")?.textContent.includes("Review approved")','local activity');
 assert.equal(liveRequests.length,0);
 console.log('PASS complete CSV export and moderation/audit walkthrough with no live API requests.');
 await click('Start empty');await until('document.querySelector(".empty-state")','empty demo');
 await click('Import reviews');await until('document.querySelector(".upload-zone")','demo import page');
 const csv=readFileSync('public/demo/lexar-demo-reviews.csv','utf8');
 await evaluate(`(()=>{const input=document.querySelector('.upload-zone input'),files=new DataTransfer();files.items.add(new File([${JSON.stringify(csv)}],'lexar-demo-reviews.csv',{type:'text/csv'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await until('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Validate & preview"))','CSV chosen');
 await click('Validate & preview');await until('document.querySelector(".checkbox-label")','sample import preview');
 assert.ok(await evaluate('document.querySelector(".checkbox-label").textContent.includes("sample reviews")'));
 assert.equal(await evaluate('document.querySelector(".checkbox-label").textContent.includes("genuine customer")'),false);
 await evaluate('document.querySelector(".checkbox-label input").click()');await click('Import 30 reviews for moderation');
 await until('document.querySelector(".pagination")?.textContent.includes("30 reviews")','sample import complete');
 await send('Page.reload');await until('document.querySelector(".pagination")?.textContent.includes("30 reviews")','browser-local persistence');
 assert.equal(await evaluate('document.querySelector(".nav-count").textContent'),'30');
 assert.equal(liveRequests.length,0);
 console.log('PASS Start empty, sample CSV preview/import, and reload persistence without false genuine-review confirmation.');
 await click('Reset demo');await until('document.querySelector(".status-tabs button.selected")?.textContent==="All reviews"','demo reset');
 await click('Store connection');await click('Sync product catalog');await until('document.querySelector(".toast")?.textContent.includes("No Shopify request")','demo catalog refresh');
 assert.equal(liveRequests.length,0);
 await click('Review inbox');await until('document.querySelectorAll(".review-table tbody tr").length===25','reset inbox');
 for(const width of [1440,768,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:width===390});await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth'),false,'No page overflow at '+width);}
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1050,deviceScaleFactor:1,mobile:false});
 const screenshot=await send('Page.captureScreenshot',{format:'png'});writeFileSync(join(tmpdir(),'lexar-demo-walkthrough.png'),Buffer.from(screenshot.data,'base64'));
 assert.deepEqual(errors,[]);assert.equal(liveRequests.length,0);
 console.log('PASS reset, demo catalog, responsive layout, and zero live API calls or browser errors.');
}finally{await send('Browser.close');}
