import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:5173';
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'}),cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
async function api(path,data){const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{Cookie:cookie,...(data===undefined?{}:{Origin:base,'X-Review-Desk':'1','Content-Type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data)});const result=await r.json();assert.equal(r.status,200,JSON.stringify(result));return result;}
const me=await api('me'),store=[...me.brands].reverse().find(s=>s.domain.startsWith('qa-published-')&&s.name.startsWith('TEST Published '));assert.ok(store,'Local publishing fixture is present');
let tabs;for(let n=0;n<30;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}assert.ok(tabs,'Isolated browser is ready');
const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
let id=0;const pending=new Map(),errors=[];ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};
const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){const start=Date.now();while(Date.now()-start<22000){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,100));}throw Error('Timeout '+expression);}
try{
 await send('Runtime.enable');await send('Page.enable');await send('Page.navigate',{url:base+'/signin-with-chatgpt?return_to='+encodeURIComponent('/?store='+store.id)});await until('document.querySelector(".review-table-wrap")?.getAttribute("aria-busy")==="false"');
 const template=readFileSync('public/shopify/review-desk-published.liquid','utf8').replaceAll('{{ section.id }}','qa-published-test').replace('{{ product.id }}','99887766').replace('{{ shop.permanent_domain | escape }}',store.domain).replace(/{{[^}]+}}/g,'Customer reviews');
 const html=template.slice(template.indexOf('<section'),template.indexOf('<script>')),script=template.match(/<script>([\s\S]*?)<\/script>/)[1];
 await evaluate(`(()=>{const original=window.fetch;window.fetch=(url,...args)=>{if(window.__breakPublished&&String(url).includes('/api/storefront-reviews'))return Promise.reject(Error('TEST offline'));return original(String(url).replace('https://brand-review-desk.broadsunbird.chatgpt.site',location.origin),...args);};document.body.insertAdjacentHTML('beforeend','<div data-review-desk-legacy="qa-published-test">Original review section</div>'+${JSON.stringify(html)});})()`);
 await evaluate(script);await until('document.querySelector("[data-review-desk-published]")?.hidden===false');
 assert.equal(await evaluate('document.querySelector("[data-review-desk-legacy]").hidden'),true);assert.equal(await evaluate('document.querySelectorAll(".review-desk-published article").length'),25);
 await evaluate('document.querySelector(".review-desk-published [data-next]").click()');await until('document.querySelector(".review-desk-published [data-page]")?.textContent==="Page 2 of 2"');assert.equal(await evaluate('document.querySelectorAll(".review-desk-published article").length'),1);
 console.log('PASS published reviews replace the fallback visually and paginate all records.');
 await evaluate('window.__breakPublished=true;document.querySelector(".review-desk-published [data-refresh]").click()');await until('document.querySelector(".review-desk-published [data-message]")?.textContent.includes("last available")');assert.equal(await evaluate('document.querySelector("[data-review-desk-published]").hidden'),false);assert.equal(await evaluate('document.querySelector("[data-review-desk-legacy]").hidden'),true);await evaluate('window.__breakPublished=false');
 console.log('PASS a transient feed failure keeps the loaded customer reviews visible.');
 const all=[];for(let page=1;page<=3;page++){const data=await api('reviews?brand='+store.id+'&status=approved&page='+page);all.push(...data.reviews);if(all.length>=data.total)break;}
 const customer=all.filter(r=>['import','storefront'].includes(r.source));assert.equal(customer.length,26);
 for(const review of customer)await api('reviews/moderate?brand='+store.id,{id:review.id,version:review.version,status:'pending'});
 await until('document.querySelector("[data-review-desk-published]").hidden===true&&document.querySelector("[data-review-desk-legacy]").hidden===false');
 console.log('PASS returning the last customer review to pending restores the original section.');
 const review=customer[0];await api('reviews/moderate?brand='+store.id,{id:review.id,version:review.version+1,status:'approved'});await until('document.querySelector("[data-review-desk-published]").hidden===false&&document.querySelectorAll(".review-desk-published article").length===1');assert.equal(await evaluate('document.querySelector("[data-review-desk-legacy]").hidden'),true);
 for(const width of [1440,768,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width===390});assert.ok(await evaluate('document.querySelector("[data-review-desk-published]").getBoundingClientRect().width<=innerWidth'));}
 assert.deepEqual(errors,[]);console.log('PASS new approval reappears automatically; desktop/tablet/mobile have no browser exceptions.');
}finally{await send('Browser.close').catch(()=>{});ws.close();}
