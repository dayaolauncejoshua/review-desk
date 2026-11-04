import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:5173';
let tabs;for(let n=0;n<30;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}assert.ok(tabs,'Browser ready');
const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
let id=0;const pending=new Map(),errors=[];
ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);};
const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){const start=Date.now();while(Date.now()-start<20000){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,100));}throw Error('Timeout '+expression);}
const click=text=>evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing '+${JSON.stringify(text)});b.click();})()`);
try{
 await send('Runtime.enable');await send('Page.enable');await send('Page.navigate',{url:base+'/signin-with-chatgpt?return_to=%2F%3Fstore%3Dlexar'});
 await until('document.querySelector(".review-table-wrap")?.getAttribute("aria-busy")==="false"');assert.equal(await evaluate('location.pathname'),'/');
 assert.equal(await evaluate('document.querySelector("#active-store").value'),'lexar');
 await click('Import reviews');await until('document.querySelector(".upload-zone input")');
 const run='BROWSER-'+crypto.randomUUID();let csv=readFileSync('public/demo/lexar-main-fictional-preview-reviews.csv','utf8').replaceAll('FICTIONAL-PREVIEW-','FICTIONAL-PREVIEW-'+run+'-').replace(/(\"\d\",\")/g,'$1'+run+' ');
 await evaluate(`(()=>{const input=document.querySelector('.upload-zone input'),files=new DataTransfer();files.items.add(new File([${JSON.stringify(csv)}],'lexar-main-fictional-preview-reviews.csv',{type:'text/csv'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await until('[...document.querySelectorAll("button")].some(x=>x.textContent.includes("Validate & preview"))');await click('Validate & preview');await until('document.querySelector(".checkbox-label input")');
 assert.equal(await evaluate('document.querySelector(".checkbox-label input").disabled'),false);
 assert.ok(await evaluate('document.querySelector(".checkbox-label").textContent.includes("fictional previews")'));
 await evaluate('document.querySelector(".checkbox-label input").click()');
 await evaluate('[...document.querySelectorAll("button")].find(x=>x.textContent.includes("reviews for moderation")).click()');
 await until('document.querySelector(".review-table tbody")?.textContent.includes('+JSON.stringify(run)+')');
 await evaluate('[...document.querySelectorAll(".review-table tr")].find(x=>x.textContent.includes('+JSON.stringify(run)+')).querySelector(".review-open").click()');await until('document.querySelector("dialog[open]")');
 const body=await evaluate('document.querySelector("dialog blockquote").textContent');await click('Approve');await until('!document.querySelector("dialog[open]")');
 console.log('PASS main Review Desk confirms fictional imports and saves moderation.');
 const template=readFileSync('public/shopify/fictional-preview-reviews.liquid','utf8');
 const html=template.slice(template.indexOf('<section'),template.indexOf('<script>')).replace('{{ product.id }}','7931597357107').replace('{{ shop.permanent_domain | escape }}','434ean-aa.myshopify.com').replace(/{{[^}]+}}/g,'Customer reviews');
 const script=template.match(/<script>([\s\S]*?)<\/script>/)[1];
 // Keep real local API responses; map only the deployed feed URL to loopback for QA.
 await evaluate(`(()=>{const original=window.fetch;window.fetch=(url,...args)=>original(String(url).replace('https://brand-review-desk.broadsunbird.chatgpt.site',location.origin),...args);document.body.insertAdjacentHTML('beforeend',${JSON.stringify(html)});})()`);
 await evaluate(script);await until('[...document.querySelectorAll(".lexar-preview-reviews__card p")].some(x=>x.textContent==='+JSON.stringify(body)+')');
 console.log('PASS actual storefront widget renders the approved review from the server feed.');
 await click('Approved');await until('[...document.querySelectorAll(".review-table tr")].some(x=>x.textContent.includes('+JSON.stringify(body)+')&&x.querySelector(".status")?.textContent.includes("Approved"))');
 await evaluate('[...document.querySelectorAll(".review-table tr")].find(x=>x.textContent.includes('+JSON.stringify(body)+')).querySelector(".review-open").click()');await until('document.querySelector("dialog[open]")');await click('Reject');await until('!document.querySelector("dialog[open]")');
 await until('![...document.querySelectorAll(".lexar-preview-reviews__card p")].some(x=>x.textContent==='+JSON.stringify(body)+')');
 console.log('PASS rejecting the review removes it from the open storefront widget automatically.');
 for(const width of [1440,768,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width===390});assert.ok(await evaluate('document.querySelector(".lexar-preview-reviews").getBoundingClientRect().width<=innerWidth'));}
 assert.deepEqual(errors,[]);console.log('PASS desktop/tablet/mobile review section and no browser exceptions.');
}finally{await send('Browser.close').catch(()=>{});ws.close();}
