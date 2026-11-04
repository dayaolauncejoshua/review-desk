import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
const source=readFileSync(new URL('../lib/reviews.ts',import.meta.url),'utf8');
const compiled=transformSync(source,{loader:'ts',format:'esm',target:'es2022'}).code;
const {parseCsv,csvCell,reviewDate,validProxySignature,assertBrand}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
test('CSV preserves unicode, quoted newlines, commas and embedded quotes',()=>{const rows=parseCsv('\uFEFFproduct_id,author,rating,body\r\n1,"Élodie",5,"Line one, with ""quotes""\nLine two"\r\n');assert.equal(rows[0].body,'Line one, with "quotes"\nLine two');assert.equal(rows[0].author,'Élodie');});
test('CSV rejects unmatched quotes, duplicate headers and uneven fields',()=>{for(const csv of ['product_id,author,rating,body\n1,A,5,"broken','product_id,author,author,rating,body\n1,A,B,5,text','product_id,author,rating,body\n1,A,5'])assert.throws(()=>parseCsv(csv));});
test('spreadsheet formulas are neutralized while ordinary text is preserved',()=>{for(const x of ['=SUM(1,2)','+cmd','-cmd','@formula','  =formula','\tformula'])assert.ok(csvCell(x).startsWith('"\''));assert.equal(csvCell('Normal review'),'"Normal review"');});
test('dates preserve calendar-only dates and timestamps without inventing or shifting dates',()=>{assert.equal(reviewDate(''),null);assert.equal(reviewDate('2026-01-02'),'2026-01-02');assert.equal(reviewDate('2026-01-02T01:00:00+02:00'),'2026-01-01T23:00:00.000Z');for(const value of ['2026-02-31','2026-02-31T01:00:00Z','01/02/2026','2999-01-01'])assert.throws(()=>reviewDate(value));});
test('store identifiers accept generated IDs and reject free-form or injected IDs',()=>{assert.equal(assertBrand('lexar'),'lexar');assert.equal(assertBrand('store-'+'a'.repeat(32)),'store-'+'a'.repeat(32));assert.throws(()=>assertBrand('oldpc'));assert.throws(()=>assertBrand("lexar' OR 1=1"));});
test('Shopify documented app-proxy signature vector validates; tampering fails',async()=>{
 // Independent published vector: shopify.dev/docs/apps/build/online-store/app-proxies/authenticate-app-proxies
 // The published digest corresponds to shop-name.myshopify.com; current prose substitutes {shop}.
 const params=new URLSearchParams('extra=1&extra=2&shop=shop-name.myshopify.com&logged_in_customer_id=1&path_prefix=%2Fapps%2Fawesome_reviews&timestamp=1317327555&signature=4c68c8624d737112c91818c11017d24d334b524cb5c2b8ba08daa056f7395ddb');
 const originalNow=Date.now;Date.now=()=>1317327555*1000;
 try{assert.equal(await validProxySignature(params,'hush'),true);params.set('logged_in_customer_id','2');assert.equal(await validProxySignature(params,'hush'),false);}finally{Date.now=originalNow;}
});
test('proxy rejects expired requests, duplicated store identity, and missing signatures',async()=>{const params=new URLSearchParams('shop=a.myshopify.com&timestamp=1&signature='+'0'.repeat(64));assert.equal(await validProxySignature(params,'hush'),false);params.append('shop','b.myshopify.com');assert.equal(await validProxySignature(params,'hush'),false);assert.equal(await validProxySignature(new URLSearchParams(),'hush'),false);});
