import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const context=JSON.parse(readFileSync('outputs/oldpc/test-context.json','utf8'));
let tabs;for(let n=0;n<50;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}
const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});let id=0;const pending=new Map();
const send=(method,params={})=>new Promise((r,j)=>{const key=++id;pending.set(key,{r,j});ws.send(JSON.stringify({id:key,method,params}));});
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p.j(Error(JSON.stringify(m.error))):p.r(m.result);}};
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){const start=Date.now();while(Date.now()-start<25000){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,100));}throw Error('Timeout '+expression);}
try{
 await send('Page.enable');await send('Runtime.enable');await send('Page.navigate',{url:'http://127.0.0.1:5173/signin-with-chatgpt?return_to='+encodeURIComponent('/?store='+context.id)});await until('document.querySelector(".review-table-wrap")?.getAttribute("aria-busy")==="false"');
 assert.equal(await evaluate('document.querySelector(".brand-picker select").value'),'Old PC');assert.ok(await evaluate('[...document.querySelector("#active-store").options].every(o=>o.textContent.includes("Old PC"))'));console.log('PASS top-left brand selector selects Old PC and the active-store menu contains only that brand.');
 await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Store connection").click()');await until('document.querySelector(".publishing-setup a[download]")?.getAttribute("href")==="/shopify/oldpc-review-desk.zip"');
 assert.ok(await evaluate('document.querySelector(".publishing-setup").textContent.includes("hero summary")'));assert.ok(await evaluate('[...document.querySelectorAll(".publishing-setup a")].some(a=>a.getAttribute("href")==="/shopify/oldpc-installation.txt")'));console.log('PASS Old PC has the correct theme connector download and setup guide.');
 assert.ok(!(await evaluate('document.querySelector(".store-controls").textContent')).includes('Connect Old PC Burnaby'));console.log('PASS connected stores do not show a duplicate activation button.');
}finally{await send('Browser.close').catch(()=>{});ws.close();}
