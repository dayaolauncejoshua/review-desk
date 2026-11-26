import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
const context=JSON.parse(readFileSync('outputs/oldpc/test-context.json','utf8')),base='http://127.0.0.1:5173';
let tabs;for(let n=0;n<50;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}
const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});let id=0,mode='real';const pending=new Map(),errors=[];
const send=(method,params={})=>new Promise((r,j)=>{const key=++id;pending.set(key,{r,j});ws.send(JSON.stringify({id:key,method,params}));});
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p.j(Error(JSON.stringify(m.error))):p.r(m.result);}else if(m.method==='Runtime.exceptionThrown'){const details=m.params.exceptionDetails;if(details.exception?.description?.includes('oldpc-review-desk'))errors.push(details.exception.description);}else if(m.method==='Fetch.requestPaused'){
 (async()=>{const url=new URL(m.params.request.url),isProduct=url.searchParams.has('product_id');let data;
 if(mode==='real')data=await(await fetch(base+'/api/storefront-reviews'+url.search)).json();
 else if(mode==='many'){const page=Number(url.searchParams.get('page')||1);data={publishedReviews:true,enabled:true,shop:context.domain,products:[{id:context.product.id,total:30,average:4}],reviews:Array.from({length:Math.min(25,30-(page-1)*25)},(_,i)=>({id:String((page-1)*25+i),author:'TEST pagination author '+((page-1)*25+i),rating:4,body:'TEST plain text <img src=x onerror=alert(1)>',reviewed_at:null})),total:30,average:4,productId:context.product.id,pageSize:25};}
 else if(mode==='paused')data={publishedReviews:true,enabled:false,shop:context.domain,products:[],reviews:[],total:0,average:null,productId:url.searchParams.get('product_id'),pageSize:25};
 else data={publishedReviews:true,enabled:true,shop:context.domain,products:[],reviews:[],total:0,average:null,productId:url.searchParams.get('product_id'),pageSize:25};
 await send('Fetch.fulfillRequest',{requestId:m.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'},{name:'Access-Control-Allow-Origin',value:'*'},{name:'Cache-Control',value:'no-store'}],body:Buffer.from(JSON.stringify(data)).toString('base64')});})().catch(error=>errors.push(String(error)));
 }};
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){const start=Date.now();while(Date.now()-start<45000){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,200));}throw Error('Timeout '+expression);}
try{
 await send('Page.enable');await send('Runtime.enable');await send('Network.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await send('Fetch.enable',{patterns:[{urlPattern:'https://brand-review-desk.broadsunbird.chatgpt.site/api/storefront-reviews*',requestStage:'Request'}]});
 await send('Page.navigate',{url:'https://burnabypeptides.store/products/'+context.product.handle+'?preview_theme_id=183135895799'});
 await until('document.documentElement.dataset.oldpcReviewSource==="desk"&&document.querySelector("[data-oldpc-review-section]")?.textContent.includes("TEST local author")');
 await evaluate('document.querySelector(".age-verify-yes")?.click()');
 const detail=await(await fetch(base+'/api/storefront-reviews?shop='+context.domain+'&product_id='+context.product.id)).json();
 assert.ok(await evaluate(`document.querySelector('[data-oldpc-product-rating="${context.product.id}"]').textContent.includes('(${detail.total} reviews)')`));
 assert.equal(await evaluate('document.querySelector("[data-oldpc-review-section] .bp-prv-vbadge")'),null);
 console.log('PASS unpublished Old PC product page renders only its own approved local fixture reviews and matching rating/count.');
 for(const width of [1440,390]){
 await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width===390});
 await evaluate('(()=>{document.querySelector("[data-oldpc-review-section]").scrollIntoView({block:"start",behavior:"instant"});})()');await new Promise(r=>setTimeout(r,300));
 const layout=await evaluate('(()=>{const e=document.querySelector("[data-oldpc-review-section]");return {width:e.getBoundingClientRect().width,viewport:innerWidth};})()');assert.ok(layout.width<=layout.viewport+1);
 const shot=await send('Page.captureScreenshot',{format:'png'});writeFileSync('outputs/oldpc/reviews-'+width+'.png',Buffer.from(shot.data,'base64'));
 }console.log('PASS existing review-section styling remains responsive at desktop and mobile widths.');
 mode='many';await evaluate('window.oldpcReviewDesk.refresh()');await until('document.querySelectorAll("[data-oldpc-review-section] article").length===25');await evaluate('document.querySelector("[data-oldpc-more]").click()');await until('document.querySelectorAll("[data-oldpc-review-section] article").length===30');assert.ok(await evaluate('!document.querySelector("[data-oldpc-review-section] img")&&!document.querySelector("[data-oldpc-review-section] time")'));console.log('PASS Show more loads all pages; review markup is rendered as plain text and absent dates are not invented.');
 mode='paused';await evaluate('window.oldpcReviewDesk.refresh()');await until('document.documentElement.dataset.oldpcReviewSource==="legacy"');assert.ok(await evaluate('document.querySelector("[data-oldpc-review-section]").textContent.includes("marcus T.")'));console.log('PASS pausing restores the original embedded review section.');
 mode='real';await evaluate('window.oldpcReviewDesk.refresh()');await until('document.querySelector("[data-oldpc-review-section]")?.textContent.includes("TEST local author")');console.log('PASS re-enabling publishing replaces the restored legacy cards again.');
 mode='empty';await evaluate('window.oldpcReviewDesk.refresh()');await until('document.querySelector("[data-oldpc-review-section]")?.textContent.includes("No reviews yet")');assert.ok(await evaluate('!document.querySelector("[data-oldpc-review-section]").textContent.includes("marcus T.")'));console.log('PASS enabled stores with zero approved reviews never display generated counts or embedded cards.');
 mode='real';await send('Page.navigate',{url:'https://burnabypeptides.store/?preview_theme_id=183135895799'});await until('document.documentElement.dataset.oldpcReviewSource==="desk"&&document.querySelector("[data-oldpc-store-average]")');
 const index=await(await fetch(base+'/api/storefront-reviews?shop='+context.domain)).json();assert.equal(await evaluate('document.querySelector("[data-oldpc-store-average]").textContent'),Number(index.average).toFixed(1)+'/5');assert.equal(await evaluate('document.querySelector("[data-bp-store-review-count]").textContent'),new Intl.NumberFormat('en').format(index.total));console.log('PASS hero total and weighted rating match the same store’s approved customer reviews.');
 assert.deepEqual(errors,[]);console.log('PASS no connector runtime exceptions.');
}finally{await send('Browser.close').catch(()=>{});ws.close();}
