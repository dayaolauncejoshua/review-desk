import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
const base='http://127.0.0.1:5173',context=JSON.parse(readFileSync('outputs/brand-families-context.json','utf8'));
let tabs;for(let n=0;n<40;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}assert.ok(tabs);
const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});let id=0;const pending=new Map(),errors=[];let mock='reviews';
const send=(method,params={})=>new Promise((r,j)=>{const key=++id;pending.set(key,{r,j});ws.send(JSON.stringify({id:key,method,params}));});
ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.j(Error(JSON.stringify(m.error))):p.r(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);else if(m.method==='Fetch.requestPaused'){
 const url=new URL(m.params.request.url),page=Number(url.searchParams.get('page')||1),total=mock==='empty'?0:27;
 const data={publishedReviews:true,shop:'mbsebz-nt.myshopify.com',productId:'15440599974024',total,average:total?4.5:null,page,pageSize:25,reviews:Array.from({length:Math.max(0,Math.min(25,total-(page-1)*25))},(_,i)=>({author:'TEST QA Reviewer '+((page-1)*25+i+1),rating:5,body:'TEST ONLY: isolated browser preview of Bionova product reviews. Never saved or published.',reviewed_at:'2026-01-02'}))};
 send('Fetch.fulfillRequest',{requestId:m.params.requestId,responseCode:mock==='outage'?503:200,responseHeaders:[{name:'Content-Type',value:'application/json'},{name:'Access-Control-Allow-Origin',value:'https://bionovaflorida.com'}],body:Buffer.from(JSON.stringify(data)).toString('base64')}).catch(error=>errors.push(error.message));
}};
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){const start=Date.now();while(Date.now()-start<30000){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,100));}throw Error('Timeout '+expression);}
async function select(label,value){await evaluate(`(()=>{const e=[...document.querySelectorAll('select')].find(x=>x.getAttribute('aria-label')===${JSON.stringify(label)}&&x.offsetParent!==null);if(!e)throw Error('Missing visible selector');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);}
const ready=()=>until('document.querySelector(".review-table-wrap")?.getAttribute("aria-busy")==="false"');
try{
 await send('Page.enable');await send('Runtime.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:base+'/signin-with-chatgpt?return_to='+encodeURIComponent('/?store='+context.a.id)});await ready();
 assert.equal(await evaluate('document.querySelector(".sidebar .brand-picker select").value'),context.a.brand_family);
 await select('Active brand','Bionova');await until('document.querySelector("#active-store")?.value==='+JSON.stringify(context.bio.id));await ready();
 assert.equal(await evaluate('document.querySelectorAll(".sidebar .brand-picker select")[1].options.length'),1);
 assert.ok(await evaluate('document.querySelector(".page-heading").textContent.includes("Bionova Florida")'));
 assert.ok(await evaluate('!document.querySelector(".review-table")?.textContent.includes("TEST Author")'));
 await send('Page.reload');await ready();assert.equal(await evaluate('document.querySelector("#active-store").value'),context.bio.id);
 console.log('PASS top-left brand/store selectors isolate Bionova and persist after refresh.');
 await evaluate('[...document.querySelectorAll("nav button")].find(e=>e.textContent.includes("Store connection")).click()');await until('document.querySelector(".publishing-settings input")');
 assert.equal(await evaluate('document.querySelector(".publishing-settings input").value'),'Bionova');assert.equal(await evaluate('document.querySelectorAll(".publishing-settings input")[2].value'),'https://bionovaflorida.com');console.log('PASS each brand store exposes its own details.');
 for(const width of [768,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width===390});assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));assert.ok(await evaluate('document.querySelector(".mobile-brand-picker select")?.offsetParent!==null'));}
 await select('Active brand',context.a.brand_family);await until('document.querySelector("#active-store")?.value==='+JSON.stringify(context.a.id));console.log('PASS brand switching remains available on tablet and mobile.');
 await send('Fetch.enable',{patterns:[{urlPattern:'https://brand-review-desk.broadsunbird.chatgpt.site/api/storefront-reviews*',requestStage:'Request'}]});
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});await send('Page.navigate',{url:'https://bionovaflorida.com/products/tirzepatide-20mg?review_ui_check='+Date.now()});await until('document.querySelectorAll("[data-bionova-reviews] article").length===25');
 assert.equal(await evaluate('document.querySelector("[data-bionova-reviews]").dataset.shop'),'mbsebz-nt.myshopify.com');assert.ok(await evaluate('document.querySelector("[data-review-summary]").textContent.includes("27 reviews")'));
 await evaluate('document.querySelector("[data-review-more]").click()');await until('document.querySelectorAll("[data-bionova-reviews] article").length===27');console.log('PASS Bionova summary and pagination show only the matching store/product response.');
 for(const width of [1440,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width===390});const layout=await evaluate('(()=>{const e=document.querySelector("[data-bionova-reviews]"),r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth,font:getComputedStyle(e.querySelector(".bn-reviews__body")).fontSize};})()');assert.ok(layout.left>=0&&layout.right<=layout.width+1);assert.equal(layout.font,'16px');}
 mock='outage';await new Promise(r=>setTimeout(r,5500));assert.equal(await evaluate('document.querySelectorAll("[data-bionova-reviews] article").length'),27);console.log('PASS transient feed errors preserve previously loaded reviews.');
 mock='empty';await until('document.querySelectorAll("[data-bionova-reviews] article").length===0');assert.equal(await evaluate('document.querySelector("[data-review-message]").textContent'),'No reviews yet.');assert.ok(await evaluate('document.querySelector("[data-review-summary]").hidden'));console.log('PASS removing approvals restores the empty state without invented stars or ratings.');
 await send('Fetch.disable');await send('Page.reload');await until('document.querySelector("[data-review-message]") && document.querySelector("[data-review-message]").textContent!=="Loading reviews…"');await evaluate('document.querySelector("[data-bionova-reviews]").scrollIntoView({block:"center"})');
 const screenshot=await send('Page.captureScreenshot',{format:'png'});writeFileSync('outputs/bionova/live-reviews-mobile.png',Buffer.from(screenshot.data,'base64'));
 assert.equal(errors.length,0,errors.join('\n'));console.log('PASS live theme desktop/mobile fit, actual typography and no runtime exceptions.');
}finally{await send('Browser.close').catch(()=>{});ws.close();}
