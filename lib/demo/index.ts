import seed from './data.json';
import { AppError, BRAND_DEFAULTS, STATUSES, cleanText, csvLine, fingerprint, parseCsv, productId, reviewDate, editedReviewDate, editableReviewText, editableReviewRating, reviewPicks, type ReviewRow, type ReviewStatus } from '../reviews';

const STORAGE_KEY = 'lexar-review-desk:demo:v1';
type Product = { id: string; handle: string; title: string; image: string | null };
type Event = { id: string; action: string; review_id?: string; author?: string; product_title?: string; detail?: string; from_status?: string; to_status?: string; created_at: string };
type DemoState = { version: 1; products: Product[]; reviews: ReviewRow[]; events: Event[]; catalogAt: string };

function freshState(empty = false): DemoState {
  return {
    version: 1,
    products: structuredClone(seed.products),
    reviews: empty ? [] : structuredClone(seed.reviews) as ReviewRow[],
    events: [],
    catalogAt: new Date().toISOString(),
  };
}

function save(state: DemoState) {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch { throw new AppError(503, 'Demo changes could not be saved in this browser. Allow browser storage or reset the demo.'); }
}

function read(): DemoState {
  const text = window.localStorage.getItem(STORAGE_KEY);
  if (!text) { const initial = freshState(); save(initial); return initial; }
  try {
    const state = JSON.parse(text) as DemoState;
    if (state.version !== 1 || !Array.isArray(state.reviews) || !Array.isArray(state.products) || !Array.isArray(state.events)) throw Error();
    return state;
  } catch { throw new AppError(400, 'The demo data in this browser is unreadable. Choose Reset demo. Real review records are unaffected.'); }
}

export function resetDemo(empty = false) { save(freshState(empty)); }

function brands(state: DemoState) {
  return [{ ...BRAND_DEFAULTS[0], product_count: state.products.length, review_count: state.reviews.length, catalog_at: state.catalogAt }];
}

function matching(state: DemoState, params: URLSearchParams) {
  const status = params.get('status'), product = params.get('product'), rating = params.get('rating');
  const query = (params.get('q') || '').trim().toLocaleLowerCase();
  const from = params.get('from'), to = params.get('to');
  return state.reviews.filter(row => {
    if (status && status !== 'all' && row.status !== status) return false;
    if (product && row.product_id !== product) return false;
    if (rating && row.rating !== Number(rating)) return false;
    if (query && ![row.author, row.product_title, row.body].some(value => value.toLocaleLowerCase().includes(query))) return false;
    if (from && (!row.reviewed_at || row.reviewed_at.slice(0, 10) < from)) return false;
    if (to && (!row.reviewed_at || row.reviewed_at.slice(0, 10) > to)) return false;
    return true;
  }).sort((a, b) => b.received_at.localeCompare(a.received_at) || b.id.localeCompare(a.id));
}

async function identity(row: Pick<ReviewRow, 'product_id' | 'author' | 'rating' | 'body' | 'reviewed_at'>) {
  return fingerprint(['lexar', row.product_id, row.author.toLowerCase(), row.rating, row.body, row.reviewed_at]);
}

async function importPreview(state: DemoState, input: unknown) {
  const csv = cleanText(input, 'CSV', 3_000_000);
  const rows = parseCsv(csv);
  if (rows.length > 500) throw new AppError(413, 'Import up to 500 reviews per CSV.');
  const hashes = new Set(await Promise.all(state.reviews.map(identity)));
  const sources = new Set(state.reviews.flatMap(row => row.source_id ? [row.source_id] : []));
  const records: { row: ReviewRow; duplicate: boolean }[] = [], issues: { row: number; message: string }[] = [];
  let unlinked = 0;
  for (let i = 0; i < rows.length; i++) {
    try {
      const source = rows[i];
      if (source.brand && source.brand.trim().toLowerCase() !== 'lexar') throw new AppError(400, 'This record belongs to another brand.');
      const id = source.product_id ? productId(source.product_id.trim()) : state.products.find(product => product.handle === source.product_handle?.trim())?.id;
      if (!id) throw new AppError(400, 'Product handle was not found. Provide a matching product ID or handle.');
      const product = state.products.find(product => product.id === id);
      if (product && source.product_handle && source.product_handle.trim() !== product.handle) throw new AppError(400, 'Product ID and handle refer to different products.');
      if (!/^[1-5]$/.test(source.rating.trim())) throw new AppError(400, 'Rating must be a whole number from 1 to 5.');
      const row: ReviewRow = {
        id: crypto.randomUUID(), brand_id: 'lexar', product_id: id,
        product_title: product?.title || source.product_title?.trim() || `Product ${id}`,
        source_id: source.source_review_id?.trim() || null, author: cleanText(source.author, 'Author', 100),
        rating: Number(source.rating), body: cleanText(source.body, 'Review', 10000, 3),
        status: 'pending', source: 'demo', reviewed_at: reviewDate(source.reviewed_at?.trim() || ''),
        received_at: new Date().toISOString(), version: 1, batch_id: null,
      };
      const hash = await identity(row), duplicate = hashes.has(hash) || !!row.source_id && sources.has(row.source_id);
      hashes.add(hash); if (row.source_id) sources.add(row.source_id);
      if (!product) unlinked++;
      records.push({ row, duplicate });
    } catch (error) { issues.push({ row: i + 2, message: error instanceof Error ? error.message : 'Invalid record.' }); }
  }
  return { records, total: rows.length, duplicates: records.filter(record => record.duplicate).length, unlinked, issues };
}

/** Local demo transport only. There is intentionally no fetch or live API fallback. */
export async function demoApi<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const state = read(), url = new URL(path, 'https://demo.invalid/');
  const route = url.pathname.slice(1), params = url.searchParams;
  if (route !== 'me' && route !== 'bootstrap' && params.get('brand') !== 'lexar') throw new AppError(400, 'The demo contains Lexar only.');
  let result: unknown;
  const input = (data || {}) as Record<string, unknown>;
  if (route === 'me' || route === 'bootstrap') result = { ready: true, brands: brands(state), storefrontActive: false };
  else if (route === 'products') result = { products: [...state.products].sort((a, b) => a.title.localeCompare(b.title)) };
  else if (route === 'reviews') {
    const page = Number(params.get('page') || 1);
    if (!Number.isInteger(page) || page < 1) throw new AppError(400, 'Invalid page.');
    const rows = matching(state, params), approved = state.reviews.filter(row => row.status === 'approved');
    result = {
      reviews: rows.slice((page - 1) * 25, page * 25), total: rows.length, page, pageSize: 25,
      summary: { total: state.reviews.length, pending: state.reviews.filter(row => row.status === 'pending').length, approved: approved.length, average: approved.length ? approved.reduce((sum, row) => sum + row.rating, 0) / approved.length : null },
      distribution: [1, 2, 3, 4, 5].map(rating => ({ rating, total: state.reviews.filter(row => row.rating === rating).length })),
    };
  } else if(route==='reviews/bulk-preview'){
    const selection=input.mode==='matching'?matching(state,params).map(({id,version})=>({id,version})):input.mode==='selected'?reviewPicks(input.items,5000):null;
    if(!selection)throw new AppError(400,'Choose selected or matching reviews.');
    const rows=selection.flatMap(item=>state.reviews.find(row=>row.id===item.id)||[]),items=selection.filter(item=>rows.some(row=>row.id===item.id));
    result={items,total:items.length,missing:selection.length-items.length,stale:items.filter(item=>rows.find(row=>row.id===item.id)!.version!==item.version).length,fictional:rows.length,approved:rows.filter(row=>row.status==='approved').length};
  } else if(route==='reviews/bulk'){
    const items=reviewPicks(input.items),action=String(input.action);if(action!=='delete'&&action!=='date'&&!STATUSES.includes(action as ReviewStatus))throw new AppError(400,'Invalid bulk action.');if(action==='delete'&&input.confirmDelete!==true)throw new AppError(400,'Confirm permanent deletion.');
    const newDate=action==='date'?editedReviewDate(input.reviewedAt):null;
    let changed=0,unchanged=0,missing=0,conflicts=0;for(const item of items){const row=state.reviews.find(row=>row.id===item.id);if(!row){missing++;continue;}if(row.version!==item.version){conflicts++;continue;}if(action==='date'?row.reviewed_at===newDate:action!=='delete'&&row.status===action){unchanged++;continue;}state.events.unshift({id:crypto.randomUUID(),action:action==='date'?'review_date_changed':action==='delete'?'review_deleted':'status_changed',review_id:row.id,...(action==='date'?{}:{from_status:row.status}),...(action==='delete'||action==='date'?{}:{to_status:action}),detail:action==='date'?`Review date: ${row.reviewed_at||'Not supplied'} → ${newDate||'Not supplied'}`:'Bulk action in demo',created_at:new Date().toISOString()});if(action==='delete')state.reviews=state.reviews.filter(record=>record.id!==row.id);else{if(action==='date')row.reviewed_at=newDate;else row.status=action as ReviewStatus;row.version++;}changed++;}save(state);result={changed,unchanged,missing,conflicts,processed:items.length};
  } else if(route==='reviews/rating'){
    const rating=editableReviewRating(input.rating),row=state.reviews.find(r=>r.id===input.id);if(!row)throw new AppError(404,'Review not found.');if(row.version!==input.version)throw new AppError(409,'This review changed in another tab.');const unchanged=row.rating===rating;if(!unchanged){state.events.unshift({id:crypto.randomUUID(),review_id:row.id,author:row.author,product_title:row.product_title,action:'review_rating_changed',detail:JSON.stringify({before:row.rating,after:rating}),created_at:new Date().toISOString()});row.rating=rating;row.version++;save(state);}result={review:row,unchanged};
  } else if(route==='reviews/edit'){
    const row=state.reviews.find(r=>r.id===input.id);if(!row)throw new AppError(404,'Review not found.');if(row.version!==input.version)throw new AppError(409,'This review changed in another tab.');const text=editableReviewText(input.text,row.source);if(text!==row.body){state.events.unshift({id:crypto.randomUUID(),review_id:row.id,author:row.author,product_title:row.product_title,action:'review_content_edited',detail:JSON.stringify({before:row.body,after:text}),created_at:new Date().toISOString()});row.body=text;row.version++;save(state);}result={review:row};
  } else if (route === 'reviews/moderate') {
    const row = state.reviews.find(row => row.id === input.id);
    if (!row) throw new AppError(404, 'Review not found in this demo.');
    if (row.version !== input.version) throw new AppError(409, 'This sample changed in another tab. Refresh and try again.');
    if (!STATUSES.includes(input.status as ReviewStatus)) throw new AppError(400, 'Invalid moderation action.');
    if (row.status !== input.status) {
      state.events.unshift({ id: crypto.randomUUID(), action: 'status_changed', review_id: row.id, author: row.author, product_title: row.product_title, from_status: row.status, to_status: String(input.status), created_at: new Date().toISOString() });
      row.status = input.status as ReviewStatus; row.version++; save(state);
    }
    result = { updated: true };
  } else if (route === 'audit') result = { events: state.events.slice(0, 100) };
  else if (route === 'imports/preview' || route === 'imports/apply') {
    const prepared = await importPreview(state, input.csv);
    if (route === 'imports/preview') result = { ...prepared, records: undefined, preview: prepared.records.slice(0, 5).map(({ row }) => ({ author: row.author, rating: row.rating, text: row.body, title: row.product_title })) };
    else {
      if (input.genuine !== true) throw new AppError(400, 'Confirm you want to add these samples to the demo.');
      if (prepared.issues.length) throw new AppError(400, 'Fix every invalid record before importing. No sample reviews were added.');
      const fresh = prepared.records.filter(record => !record.duplicate).map(record => record.row), batchId = crypto.randomUUID();
      fresh.forEach(row => { row.batch_id = batchId; }); state.reviews.push(...fresh);
      if (fresh.length) state.events.unshift({ id: crypto.randomUUID(), action: 'reviews_imported', detail: `${fresh.length} samples imported`, created_at: new Date().toISOString() });
      save(state); result = { inserted: fresh.length, duplicates: prepared.duplicates, batchId };
    }
  } else if (route === 'catalog/sync' || route === 'catalog/import') {
    if (route === 'catalog/import') {
      if (input.sourceStore !== BRAND_DEFAULTS[0].domain) throw new AppError(400, 'Choose the Lexar product catalog.');
      const catalog = input.catalog as { products?: Record<string, unknown>[] };
      if (!Array.isArray(catalog?.products) || !catalog.products.length || catalog.products.length > 5000) throw new AppError(400, 'Choose a valid product catalog JSON.');
      const products = catalog.products.map(product => ({ id: productId(product.id), handle: cleanText(product.handle, 'Handle', 255), title: cleanText(product.title, 'Title', 255), image: ((product.images as { src: string }[] | undefined)?.[0]?.src) || null }));
      for (const product of products) { const index = state.products.findIndex(row => row.id === product.id); if (index < 0) state.products.push(product); else state.products[index] = product; }
    } else state.products = structuredClone(seed.products);
    state.catalogAt = new Date().toISOString();
    state.events.unshift({ id: crypto.randomUUID(), action: route === 'catalog/sync' ? 'catalog_synced' : 'catalog_imported', detail: `${state.products.length} demo catalog products`, created_at: state.catalogAt });
    save(state); result = { count: state.products.length, brands: brands(state) };
  } else throw new AppError(404, 'This action is unavailable in the demo. No live request was sent.');
  return structuredClone(result) as T;
}

export function demoExportCsv(params: URLSearchParams): string {
  if (params.get('brand') !== 'lexar') throw new AppError(400, 'Choose the Lexar demo.');
  const rows = matching(read(), params);
  return '\uFEFF' + csvLine(['brand', 'review_id', 'source_review_id', 'product_id', 'product_title', 'author', 'rating', 'body', 'reviewed_at', 'received_at', 'status', 'source', 'purchase_verified']) + rows.map(row => csvLine([row.brand_id, row.id, row.source_id, row.product_id, row.product_title, row.author, row.rating, row.body, row.reviewed_at, row.received_at, row.status, 'demo', false])).join('');
}

export function downloadDemoExport(params: URLSearchParams) {
  const blob = new Blob([demoExportCsv(params)], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'lexar-demo-export.csv'; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
