import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../public/shopify/oldpc-review-desk.js',import.meta.url),'utf8');
async function run(shop,product='',paused=false){const requests=[],config={dataset:{shop,product,enabled:'true'}},document={hidden:false,documentElement:{lang:'en',dataset:{oldpcReviewSource:'pending'}},querySelector:()=>config,querySelectorAll:selector=>selector==='[data-oldpc-review-section]'&&product?[{}]:[],addEventListener(){},removeEventListener(){}};
 const window={},context={window,document,Intl,URLSearchParams,AbortController,setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},fetch:async url=>{requests.push(new URL(url));return{status:200,ok:true,json:async()=>({publishedReviews:true,shop:'h4bsc2-5y.myshopify.com',enabled:!paused,total:0,products:[],reviews:[],productId:'88776655',pageSize:25})};}};
 vm.runInNewContext(source,context);await new Promise(resolve=>setImmediate(resolve));return{requests,document,window};}
test('formatted shop attribute whitespace does not invalidate an otherwise valid feed',async()=>{const state=await run('\n      h4bsc2-5y.myshopify.com\n    ');assert.equal(state.requests[0].searchParams.get('shop'),'h4bsc2-5y.myshopify.com');assert.equal(state.document.documentElement.dataset.oldpcReviewSource,'desk');});
test('shop identifier comparison tolerates formatted uppercase values',async()=>{const state=await run('  H4BSC2-5Y.MYSHOPIFY.COM  ');assert.equal(state.document.documentElement.dataset.oldpcReviewSource,'desk');});
test('formatted product attributes send the canonical product ID',async()=>{const state=await run('h4bsc2-5y.myshopify.com','\n 88776655 \n',true);assert.equal(state.requests.find(url=>url.searchParams.has('product_id')).searchParams.get('product_id'),'88776655');assert.equal(state.document.documentElement.dataset.oldpcReviewSource,'legacy');});
