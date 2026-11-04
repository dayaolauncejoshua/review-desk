import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
const code=transformSync(readFileSync(new URL('../lib/reviews.ts',import.meta.url),'utf8'),{loader:'ts',format:'esm',target:'es2022'}).code;
const {shopDomain,storeWebsite}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('Shopify identities normalize domain-only and HTTPS inputs',()=>{assert.equal(shopDomain(' Shop-2.myshopify.com '),'shop-2.myshopify.com');assert.equal(shopDomain('https://Shop-2.myshopify.com/'),'shop-2.myshopify.com');});
test('Shopify identities reject disguised hosts, protocols, credentials and URL extras',()=>{for(const x of ['shop.myshopify.com.evil.com','evil.com','http://shop.myshopify.com','https://shop.myshopify.com:8443','https://user@shop.myshopify.com','https://shop.myshopify.com/path','https://shop.myshopify.com?q=1','https://shop.myshopify.com#hash','https://127.0.0.1','https://-shop.myshopify.com'])assert.throws(()=>shopDomain(x),x);});
test('website accepts only a public HTTPS origin and defaults to Shopify domain',()=>{assert.equal(storeWebsite('','shop.myshopify.com'),'https://shop.myshopify.com');assert.equal(storeWebsite('EXAMPLE.CA','shop.myshopify.com'),'https://example.ca');for(const x of ['http://example.ca','https://localhost','https://127.0.0.1','https://user:pass@example.ca','https://example.ca/path','https://example.ca?x=1','https://example.ca:8443','https://example.internal'])assert.throws(()=>storeWebsite(x,'shop.myshopify.com'),x);});
