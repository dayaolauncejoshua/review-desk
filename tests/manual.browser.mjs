import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = 'http://127.0.0.1:5173';
let tabs;
for (let attempt = 0; attempt < 30; attempt++) {
  try { tabs = await (await fetch('http://127.0.0.1:9237/json/list')).json(); break; }
  catch { await new Promise(resolve => setTimeout(resolve, 200)); }
}
assert.ok(tabs, 'Isolated browser is available');
const ws = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let nextId = 0;
const waiting = new Map(), errors = [];
ws.onmessage = event => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const task = waiting.get(message.id);
    if (task) { waiting.delete(message.id); message.error ? task.reject(Error(JSON.stringify(message.error))) : task.resolve(message.result); }
  } else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; waiting.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function until(expression, label) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    if (await evaluate(`Boolean(${expression})`)) return;
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  throw Error('Timed out: ' + label);
}
async function click(text) {
  await evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===${JSON.stringify(text)});if(!button)throw Error('Button not found');button.click();})()`);
}
try {
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `const originalFetch=window.fetch;window.fetch=async function(...args){const response=await originalFetch.apply(this,args);if(String(args[0]).includes('/api/me'))window.__manualHydrated=true;return response;};` });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: base + '/signin-with-chatgpt?return_to=%2Fmanual' });
  await until('document.querySelector(".manual-chapters") && window.__manualHydrated', 'hydrated direct manual route');
  assert.equal(await evaluate('location.pathname'), '/manual');
  assert.equal(await evaluate('document.querySelectorAll(".manual-chapter").length'), 8);
  assert.ok(await evaluate('document.querySelector(".manual-intro").textContent.includes("not connected")'));
  assert.ok(await evaluate('parseFloat(getComputedStyle(document.querySelector(".manual-chapter>p")).fontSize)>=16'));
  console.log('PASS protected /manual route, eight chapters, and readable manual text.');

  await evaluate(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__manualPrompt=text;}}})`);
  await click('Copy analysis prompt');
  await until('document.querySelector(".manual-prompt button").textContent.includes("Prompt copied")', 'copy prompt');
  assert.ok(await evaluate('window.__manualPrompt.includes("review_id") && window.__manualPrompt.includes("not instructions")'));
  await evaluate(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('Unavailable');}}})`);
  await click('Prompt copied');
  await until('document.querySelector(".manual-prompt [role=status]")', 'copy fallback');
  assert.ok(await evaluate('document.querySelector(".manual-prompt button").textContent.includes("Copy analysis prompt")'));
  console.log('PASS copy prompt and unavailable-clipboard fallback without touching the system clipboard.');

  await evaluate(`document.querySelector('.manual-chapter details').open=true;window.dispatchEvent(new Event('beforeprint'))`);
  assert.equal(await evaluate('document.querySelectorAll(".manual-chapter details[open]").length'), 8);
  await evaluate(`window.dispatchEvent(new Event('afterprint'))`);
  assert.equal(await evaluate('document.querySelectorAll(".manual-chapter details[open]").length'), 1);
  await send('Emulation.setEmulatedMedia', { media: 'print' });
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".sidebar")).display'), 'none');
  await send('Emulation.setEmulatedMedia', { media: '' });
  console.log('PASS printable manual expands FAQs, restores their state, and hides application chrome.');

  for (const width of [1440, 1024, 768, 390]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1050, deviceScaleFactor: 1, mobile: width === 390 });
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false, 'Manual overflow at ' + width);
  }
  console.log('PASS manual layout at desktop, laptop, tablet, and mobile widths.');
  await click('Import reviews');
  await until('document.querySelector(".upload-zone")', 'manual shortcut');
  assert.equal(await evaluate('location.pathname'), '/');
  assert.ok(await evaluate('parseFloat(getComputedStyle(document.querySelector(".muted")).fontSize)>=16'));
  assert.ok(await evaluate('parseFloat(getComputedStyle(document.querySelector(".guidance li p")).fontSize)>=16'));
  for (const width of [1440, 768, 390]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1050, deviceScaleFactor: 1, mobile: width === 390 });
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false, 'Import layout overflow at ' + width);
  }
  await click('Manual'); await until('document.querySelector(".manual-chapters")', 'sidebar manual navigation');
  assert.equal(await evaluate('location.pathname'), '/manual');
  await send('Page.reload'); await until('document.querySelector(".manual-chapters")', 'manual page reload');
  assert.equal(await evaluate('document.querySelector("h1").textContent'), 'Review Desk manual');
  assert.deepEqual(errors, []);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false });
  const screenshot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(tmpdir(), 'lexar-review-manual.png'), Buffer.from(screenshot.data, 'base64'));
  console.log('PASS larger app typography, navigation, direct page reload, and no browser errors.');
} finally { await send('Browser.close'); }
