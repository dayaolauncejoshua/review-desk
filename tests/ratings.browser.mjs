import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:5173',context={};
const login=await fetch(base+'/signin-with-chatgpt?return_to=/',{redirect:'manual'}),cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
async function api(path){const r=await fetch(base+'/api/'+path,{headers:{Cookie:cookie}});assert.ok(r.ok);return r.json();}
let tabs;for(let n=0;n<40;n++){try{tabs=await(await fetch('http://127.0.0.1:9237/json/list')).json();break;}catch{await new Promise(r=>setTimeout(r,200));}}assert.ok(tabs);
const ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});let id=0;const pending=new Map(),errors=[];
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.j(Error(JSON.stringify(m.error))):p.r(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};
const send=(method,params={})=>new Promise((r,j)=>{const key=++id;pending.set(key,{r,j});ws.send(JSON.stringify({id:key,method,params}));});
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function until(expression){const start=Date.now();while(Date.now()-start<25000){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,100));}throw Error('Timeout '+expression);}
const click=text=>evaluate(`(()=>{const e=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing button '+${JSON.stringify(text)});e.click();})()`);
async function fill(selector,value){await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);}
try{
 await send('Page.enable');await send('Runtime.enable');
 await send('Page.navigate',{url:base+'/demo'});await until('document.querySelector(".review-open")');await evaluate('document.querySelector(".review-open").click()');await until('document.querySelector(".review-rating-editor")');
 const original=await evaluate('Number(document.querySelector(".rating-editor-controls>span").textContent.split("/")[0])'),next=original===1?5:1;
 await evaluate('document.querySelectorAll(".rating-option")['+(next-1)+'].click()');assert.equal(await evaluate('document.querySelector(".rating-option[aria-pressed=true]").getAttribute("aria-label")'),next+' star'+(next===1?'':'s'));
 await click('Save rating');await until('document.querySelector(".toast")?.textContent.includes("Review rating saved")');
 assert.equal(await evaluate('document.querySelector(".rating-editor-controls>span").textContent'),next+' / 5');assert.ok(await evaluate('document.querySelector(".rating-editor-controls>.button").disabled'));console.log('PASS star selection and saved rating confirmation.');
 await evaluate('document.querySelector(".review-dialog header .icon-button").click()');await click('Activity log');await until('document.querySelector(".timeline")?.textContent.includes("Star rating: '+original+' → '+next+'")');console.log('PASS previous and saved ratings visible in activity.');
 await evaluate('document.querySelector(".sidebar nav button").click()');await until('document.querySelector(".review-open")');await evaluate('document.querySelector(".review-open").click()');await until('document.querySelector(".review-rating-editor")');
 for(const width of [1440,768,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width===390});assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));assert.ok(await evaluate('(()=>{const r=document.querySelector(".rating-editor-controls>.button").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;})()'));}console.log('PASS rating controls fit desktop, tablet and mobile.');
 assert.equal(errors.length,0,errors.join('\n'));console.log('PASS no browser runtime exceptions.');
}finally{await send('Browser.close').catch(()=>{});ws.close();}
