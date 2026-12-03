export const BRAND_DEFAULTS = [
  { id: 'lexar', name: 'Lexar', domain: '434ean-aa.myshopify.com', website: 'https://lexarcanada.ca' },
] as const;
export const STATUSES = ['pending', 'approved', 'rejected', 'archived'] as const;
export type ReviewStatus = typeof STATUSES[number];
export type ReviewPick = {id:string;version:number};
export type BulkAction = ReviewStatus|'delete'|'date';
export type BulkPlan = {items:ReviewPick[];total:number;missing:number;stale:number;fictional:number;approved:number};
export function reviewPicks(value:unknown,max=100):ReviewPick[]{
  if(!Array.isArray(value)||!value.length||value.length>max)throw new AppError(400,`Select between 1 and ${max} reviews.`);
  const ids=new Set<string>();return value.map(item=>{if(!item||typeof item!=='object'||Array.isArray(item))throw new AppError(400,'Invalid review selection.');const id=cleanText(item.id,'Review ID',100),version=item.version;if(typeof version!=='number'||!Number.isInteger(version)||version<1||ids.has(id))throw new AppError(400,'Review selections need unique IDs and valid versions.');ids.add(id);return{id,version};});
}
export type ReviewRow = {
  id: string; brand_id: string; product_id: string; product_title: string; source_id: string | null;
  author: string; rating: number; body: string; status: ReviewStatus; source: string;
  reviewed_at: string | null; received_at: string; version: number; batch_id: string | null;
};
export class AppError extends Error { constructor(public status: number, message: string) { super(message); } }
export function editableReviewRating(value:unknown):number {
  if(typeof value!=='number'||!Number.isInteger(value)||value<1||value>5)throw new AppError(400,'Choose a whole star rating from 1 to 5.');
  return value;
}
export function assertBrand(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:lexar|store-[a-f0-9]{32})$/.test(value)) throw new AppError(400, 'Choose a registered store.');
  return value;
}
export function shopDomain(value: unknown): string {
  const raw = cleanText(value, 'Shopify domain', 255).toLowerCase();
  let url: URL;
  try { url = new URL(raw.includes('://') ? raw : 'https://' + raw); } catch { throw new AppError(400, 'Enter the store’s permanent .myshopify.com address.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(url.hostname)) throw new AppError(400, 'Enter only the store’s permanent .myshopify.com address, for example store-name.myshopify.com.');
  return url.hostname;
}
export function storeWebsite(value: unknown, domain: string): string {
  if (value === undefined || value === null || value === '') return 'https://' + domain;
  const raw = cleanText(value, 'Store website', 255);
  let url: URL;
  try { url = new URL(raw.includes('://') ? raw : 'https://' + raw); } catch { throw new AppError(400, 'Enter a valid HTTPS store website.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(url.hostname) || /\.(?:localhost|local|internal|invalid|test)$/i.test(url.hostname)) throw new AppError(400, 'Enter only the HTTPS public store domain.');
  return url.origin;
}
export function cleanText(value: unknown, label: string, max: number, min = 1): string {
  if (typeof value !== 'string') throw new AppError(400, `${label} is required.`);
  const result = value.trim().normalize('NFC');
  if (result.length < min || result.length > max || /\u0000/.test(result)) throw new AppError(400, `${label} must contain ${min}–${max} characters.`);
  return result;
}
export function productId(value: unknown): string {
  const id = String(value ?? '').replace(/^gid:\/\/shopify\/Product\//, '');
  if (!/^\d{1,20}$/.test(id)) throw new AppError(400, 'A valid Shopify product ID is required.');
  return id;
}
export function editableReviewText(value: unknown, source: string): string {
  let text=cleanText(value,'Review text',10000,3);
  if(source==='fictional_preview'&&!/^\[Fictional preview/i.test(text))text='[Fictional preview — not a customer review] '+text;
  return cleanText(text,'Review text',10000,3);
}
export function reviewDate(value: string): string | null {
  if (!value.trim()) return null;
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) throw new AppError(400, 'Use YYYY-MM-DD or an ISO timestamp for reviewed_at.');
  const date = new Date(value);
  const calendar = new Date(value.slice(0,10) + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0,10) !== value.slice(0,10)) throw new AppError(400, 'Review date is invalid.');
  if (date.getTime() > Date.now() + 86400000) throw new AppError(400, 'Review date cannot be in the future.');
  return value.length === 10 ? value : date.toISOString();
}
export function editedReviewDate(value: unknown): string | null {
  if(value===null || value==='')return null;
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw new AppError(400,'Choose a review date in YYYY-MM-DD format, or clear the date.');
  return reviewDate(value);
}
export function parseCsv(input: string): Record<string, string>[] {
  if (input.length > 3_000_000) throw new AppError(413, 'CSV must be smaller than 3 MB.');
  input = input.replace(/^\uFEFF/, '');
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false, closed = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"') { if (input[i + 1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; } }
      else field += c;
    } else if (c === '"') {
      if (field || closed) throw new AppError(400, 'Malformed CSV quotation.');
      quoted = true;
    } else if (c === ',' || c === '\n' || c === '\r') {
      row.push(field); field = ''; closed = false;
      if (c !== ',') { if (c === '\r' && input[i + 1] === '\n') i++; if (row.some(x => x.trim())) rows.push(row); row = []; }
    } else { if (closed) { if (c === ' ' || c === '\t') continue; throw new AppError(400, 'Unexpected characters after a quoted CSV field.'); } field += c; }
    if (rows.length > 5001) throw new AppError(413, 'Import at most 5,000 reviews per CSV.');
  }
  if (quoted) throw new AppError(400, 'Unterminated CSV quotation.');
  row.push(field); if (row.some(x => x.trim())) rows.push(row);
  const headers = rows.shift()?.map(x => x.trim().toLowerCase()) || [];
  if (!headers.length || headers.some(x => !x) || new Set(headers).size !== headers.length) throw new AppError(400, 'CSV requires unique, non-empty column headers.');
  for (const name of ['author', 'rating', 'body']) if (!headers.includes(name)) throw new AppError(400, `Missing CSV column: ${name}.`);
  if (!headers.includes('product_id') && !headers.includes('product_handle')) throw new AppError(400, 'Include product_id or product_handle.');
  if (!rows.length || rows.length > 5000) throw new AppError(400, 'CSV must contain 1–5,000 review records.');
  return rows.map((values, index) => {
    if (values.length !== headers.length) throw new AppError(400, `CSV record ${index + 2} has ${values.length} fields; expected ${headers.length}.`);
    return Object.fromEntries(headers.map((name, i) => [name, values[i]]));
  });
}
export function csvCell(value: unknown): string {
  let text = value == null ? '' : String(value);
  if (/^\s*[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function csvLine(values: unknown[]): string { return values.map(csvCell).join(',') + '\r\n'; }
export async function fingerprint(values: unknown[]): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(values)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}
export async function validProxySignature(params: URLSearchParams, secret: string): Promise<boolean> {
  if (['shop','timestamp','signature'].some(key=>params.getAll(key).length!==1)) return false;
  const signature = params.get('signature') || '';
  if (!/^[a-f0-9]{64}$/.test(signature)) return false;
  const timestamp = Number(params.get('timestamp'));
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) return false;
  const groups = new Map<string, string[]>();
  params.forEach((value, key) => { if (key !== 'signature') groups.set(key, [...(groups.get(key) || []), value]); });
  const message = [...groups.entries()].map(([key, values]) => `${key}=${values.join(',')}`).sort().join('');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = Uint8Array.from(signature.match(/../g)!, x => parseInt(x, 16));
  return crypto.subtle.verify('HMAC', key, bytes, new TextEncoder().encode(message));
}
