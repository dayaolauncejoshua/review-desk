import { env } from 'cloudflare:workers';
import { getChatGPTUser } from '../../chatgpt-auth';
import bionovaCatalog from '@/lib/integrations/bionova.json';
import oldpcCatalog from '@/lib/integrations/oldpc.json';
import { AppError, BRAND_DEFAULTS, STATUSES, assertBrand, shopDomain, storeWebsite, cleanText, csvLine, fingerprint, parseCsv, productId, reviewDate, editedReviewDate, editableReviewText, editableReviewRating, validProxySignature, reviewPicks, type ReviewPick, type ReviewRow } from '@/lib/reviews';

export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const DRAFT_BRAND = 'lexar-draft';
const variables = () => env as unknown as Record<string, string | undefined>;
function database() { if (!env.DB) throw new AppError(503, 'Review database is not configured.'); return env.DB; }
async function body(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get('content-length') || 0) > 3_200_000) throw new AppError(413, 'Request is too large.');
  const raw = await request.text();
  if (raw.length > 3_200_000) throw new AppError(413, 'Request is too large.');
  try { const value = JSON.parse(raw); if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(); return value; }
  catch { throw new AppError(400, 'Send a JSON object.'); }
}
function csrf(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin || request.headers.get('x-review-desk') !== '1') throw new AppError(403, 'This action must originate from your review dashboard.');
}
function conditions(params: URLSearchParams, brand: string) {
  const clauses = ['brand_id = ?'], values: (string | number)[] = [brand];
  const status = params.get('status'), product = params.get('product'), search = params.get('q'), rating = params.get('rating');
  const source=params.get('source');
  if(source&&source!=='all'){if(source==='customer')clauses.push("source IN ('import','storefront')");else if(source==='fictional')clauses.push("source='fictional_preview'");else throw new AppError(400,'Invalid review type.');}
  if (status && status !== 'all') { if (!STATUSES.includes(status as typeof STATUSES[number])) throw new AppError(400, 'Invalid review status.'); clauses.push('status = ?'); values.push(status); }
  if (product) { clauses.push('product_id = ?'); values.push(productId(product)); }
  if (search) {
    const term = cleanText(search, 'Search', 200);
    // Literal substring search avoids D1's short LIKE-pattern limit and treats
    // percent/underscore characters as review text rather than wildcards.
    clauses.push('(instr(lower(body),lower(?))>0 OR instr(lower(author),lower(?))>0 OR instr(lower(product_title),lower(?))>0)');
    values.push(term, term, term);
  }
  if (rating) { if (!/^[1-5]$/.test(rating)) throw new AppError(400, 'Invalid rating.'); clauses.push('rating = ?'); values.push(Number(rating)); }
  for (const [key, operator] of [['from', '>='], ['to', '<=']] as const) {
    const date = params.get(key);
    if (date) { if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !reviewDate(date)) throw new AppError(400, 'Invalid date filter.'); clauses.push(`substr(reviewed_at, 1, 10) ${operator} ?`); values.push(date); }
  }
  if (params.get('from') && params.get('to') && params.get('from')! > params.get('to')!) throw new AppError(400, 'Start date must be before end date.');
  return { sql: clauses.join(' AND '), values };
}
async function getBrands(draft = false) {
  if (draft) return (await database().prepare(`SELECT b.*, (SELECT count(*) FROM products p WHERE p.brand_id=b.id) product_count,
    (SELECT count(*) FROM reviews r WHERE r.brand_id=b.id) review_count FROM brands b WHERE b.id=?`).bind(draft ? DRAFT_BRAND : 'lexar').all()).results.map(row => ({ ...row, id: 'lexar' }));
  return (await database().prepare(`SELECT b.*, 'registered' connection_status,
    (SELECT count(*) FROM products p WHERE p.brand_id=b.id) product_count,
    (SELECT count(*) FROM reviews r WHERE r.brand_id=b.id) review_count
    FROM brands b JOIN registered_stores s ON s.brand_id=b.id WHERE s.removed_at IS NULL ORDER BY b.created_at,b.id`).all()).results;
}
async function getFamilies(){return (await database().prepare("SELECT name FROM brand_families UNION SELECT brand_family name FROM brands UNION SELECT 'Lexar' UNION SELECT 'Bionova' UNION SELECT 'Old PC' ORDER BY name").all<{name:string}>()).results.map(row=>row.name);}
type ImportRecord = { id: string; product: string; title: string; sourceId: string | null; author: string; rating: number; text: string; date: string | null; hash: string; duplicate: boolean };
async function prepareImport(csv: string, brand: string) {
  const rows = parseCsv(csv);
  if (rows.length > 500) throw new AppError(413, 'Import up to 500 reviews per file. Split larger source files into batches; exports always include every matching review.');
  const db = database();
  const catalog = (await db.prepare('SELECT id, handle, title FROM products WHERE brand_id=?').bind(brand).all<{ id: string; handle: string; title: string }>()).results;
  const byId = new Map(catalog.map(p => [p.id, p])), byHandle = new Map(catalog.map(p => [p.handle, p]));
  const seen = new Set<string>(), records: ImportRecord[] = [], issues: { row: number; message: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    try {
      const row = rows[i];
      if (row.brand && row.brand.trim().toLowerCase() !== (brand === DRAFT_BRAND ? 'lexar' : brand)) throw new AppError(400, 'This record belongs to a different store. Use the selected store identifier or leave the brand column empty.');
      const product = row.product_id ? productId(row.product_id.trim()) : byHandle.get(row.product_handle?.trim())?.id;
      if (!product) throw new AppError(400, 'Product handle was not found. Sync the catalog or supply a Shopify product_id.');
      const match = byId.get(product);
      if (row.product_handle && match && row.product_handle.trim() !== match.handle) throw new AppError(400, 'Product ID and handle refer to different products.');
      const author = cleanText(row.author, 'Author', 100), text = cleanText(row.body, 'Review', 10000, 3);
      if (!/^[1-5]$/.test(row.rating.trim())) throw new AppError(400, 'Rating must be a whole number from 1 to 5.');
      const rating = Number(row.rating), date = reviewDate(row.reviewed_at?.trim() || '');
      const sourceId = row.source_review_id?.trim() ? cleanText(row.source_review_id, 'Source review ID', 150) : null;
      const hash = await fingerprint([brand, product, author.toLowerCase(), rating, text, date]);
      const identity = sourceId ? `source:${sourceId}` : `hash:${hash}`;
      const duplicate = seen.has(identity) || seen.has(`hash:${hash}`);
      seen.add(identity); seen.add(`hash:${hash}`);
      records.push({ id: crypto.randomUUID(), product, title: match?.title || row.product_title?.trim() || `Product ${product}`, sourceId, author, rating, text, date, hash, duplicate });
    } catch (error) { issues.push({ row: i + 2, message: error instanceof Error ? error.message : 'Invalid record.' }); }
  }
  for (let start = 0; start < records.length; start += 40) {
    const group = records.slice(start,start+40), hashes = group.map(r=>r.hash), sources = group.flatMap(r=>r.sourceId ? [r.sourceId] : []);
    const sql = `SELECT fingerprint,source_id FROM reviews WHERE brand_id=? AND (fingerprint IN (${hashes.map(()=>'?').join(',')})${sources.length ? ` OR source_id IN (${sources.map(()=>'?').join(',')})` : ''})`;
    const existing = (await db.prepare(sql).bind(brand,...hashes,...sources).all<{fingerprint:string;source_id:string|null}>()).results;
    for (const record of group) if (existing.some(r=>r.fingerprint===record.hash || record.sourceId && r.source_id===record.sourceId)) record.duplicate=true;
  }
  const sampleData = rows.some(row => ['demo','fictional_preview'].includes(row.source?.trim().toLowerCase()) || /^(?:DEMO-|LEXAR-QA-|LEXAR-FICTIONAL-PREVIEW-|FICTIONAL-PREVIEW-)/i.test(row.source_review_id?.trim() || '') || /^\[Fictional preview/i.test(row.body?.trim() || ''));
  return { records, issues, total: rows.length, duplicates: records.filter(r => r.duplicate).length, unlinked: records.filter(r => !byId.has(r.product)).length, sampleData };
}
async function storefront(request: Request) {
  const url = new URL(request.url), db = database();
  const shop = url.searchParams.get('shop');
  const brand = await db.prepare('SELECT brand_id id FROM registered_stores WHERE shop_domain=? AND removed_at IS NULL').bind(shop || '').first<{ id: string }>();
  if (!brand) throw new AppError(401, 'Unknown store.');
  const variables = env as unknown as Record<string, string | undefined>;
  const secret = variables[`SHOPIFY_PROXY_SECRET_${brand.id.replaceAll('-', '_').toUpperCase()}`];
  if (!secret || !await validProxySignature(url.searchParams, secret)) throw new AppError(401, 'Shopify proxy verification failed.');
  const product = productId(url.searchParams.get('product_id'));
  if (!await db.prepare('SELECT id FROM products WHERE brand_id=? AND id=?').bind(brand.id, product).first()) throw new AppError(404, 'Product not found in this store.');
  if (request.method === 'GET') {
    const rawPage = url.searchParams.get('page') || '1';
    if (!/^\d+$/.test(rawPage) || Number(rawPage) > 10000 || Number(rawPage) < 1) throw new AppError(400, 'Invalid page.');
    const page = Number(rawPage);
    const summary = await db.prepare("SELECT count(*) total, avg(rating) average FROM reviews WHERE brand_id=? AND product_id=? AND status='approved' AND source!='fictional_preview'").bind(brand.id, product).first();
    const results = await db.prepare("SELECT id, author, rating, body, reviewed_at FROM reviews WHERE brand_id=? AND product_id=? AND status='approved' AND source!='fictional_preview' ORDER BY received_at DESC, id DESC LIMIT 10 OFFSET ?").bind(brand.id, product, (page - 1) * 10).all();
    return json({ ...summary, reviews: results.results, page });
  }
  if (request.method !== 'POST') throw new AppError(405, 'Method not allowed.');
  const data = await body(request);
  if (data.website) throw new AppError(400, 'Submission rejected.');
  const author = cleanText(data.author, 'Name', 100), text = cleanText(data.body, 'Review', 5000, 10);
  const rating = Number(data.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new AppError(400, 'Choose a rating from 1 to 5.');
  const bucket = Math.floor(Date.now() / 60000), limitKey = `${brand.id}:${bucket}`;
  const rate = await db.prepare('INSERT INTO rate_limits (key,count,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count').bind(limitKey, (bucket + 2) * 60000).first<{ count: number }>();
  if (Number(rate?.count) > 50) throw new AppError(429, 'Too many submissions. Please try again shortly.');
  const now = new Date().toISOString(), hash = await fingerprint([brand.id, product, author.toLowerCase(), rating, text]);
  const title = await db.prepare('SELECT title FROM products WHERE brand_id=? AND id=?').bind(brand.id, product).first<{ title: string }>();
  await db.batch([
    db.prepare("INSERT INTO reviews (id,brand_id,product_id,product_title,author,rating,body,status,source,reviewed_at,received_at,fingerprint,version) VALUES (?,?,?,?,?,?,?,'pending','storefront',?,?,?,1) ON CONFLICT(brand_id,fingerprint) DO NOTHING").bind(crypto.randomUUID(), brand.id, product, title!.title, author, rating, text, now, now, hash),
    db.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(Date.now()),
  ]);
  return json({ message: 'Thank you. Your review has been submitted for moderation.' }, 202);
}
async function route(request: Request, context: { params: Promise<{ path: string[] }> }) {
  try {
    let path = (await context.params).path.join('/');
    if (path === 'storefront-reviews') {
      if (request.method !== 'GET') throw new AppError(405,'Published reviews are read-only.');
      if (variables().REVIEW_DESK_REVIEWS_PUBLIC !== '1') throw new AppError(503,'Review publishing is not enabled.');
      const url = new URL(request.url), domain = shopDomain(url.searchParams.get('shop')), db = database();
      const store = await db.prepare('SELECT b.id,b.website,b.brand_family,s.publishing_enabled,s.removed_at FROM brands b JOIN registered_stores s ON s.brand_id=b.id WHERE s.shop_domain=?').bind(domain).first<{id:string;website:string;publishing_enabled:number;removed_at:string|null}>();
      if (!store) throw new AppError(404,'Store not registered.');
      const origin = request.headers.get('origin'), allowed = [new URL(store.website).origin,'https://'+domain];
      if (origin && !allowed.includes(origin)) throw new AppError(403,'Store origin is not allowed.');
      const responseHeaders = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':origin||allowed[0],'Vary':'Origin'};
      if(url.searchParams.has('featured')){
        if(url.searchParams.get('featured')!=='1'||url.searchParams.has('product_id'))throw new AppError(400,'Choose the featured store feed without a product filter.');
        const ids=(url.searchParams.get('ids')||'').split(',').filter(Boolean);
        if(ids.length>12||new Set(ids).size!==ids.length||ids.some(id=>!/^[A-Za-z0-9_-]{1,100}$/.test(id)))throw new AppError(400,'Choose up to 12 unique featured review IDs.');
        if(store.removed_at||!store.publishing_enabled)return Response.json({publishedReviews:true,featured:true,enabled:false,shop:domain,reviews:[]},{headers:responseHeaders});
        const select="SELECT r.id,r.product_id,p.title product_title,r.author,r.rating,r.body,r.reviewed_at FROM reviews r JOIN products p ON p.brand_id=r.brand_id AND p.id=r.product_id WHERE r.brand_id=? AND r.status='approved' AND r.source IN ('import','storefront')";
        const kept=ids.length?(await db.prepare(select+' AND r.id IN ('+ids.map(()=>'?').join(',')+')').bind(store.id,...ids).all<{id:string}>()).results:[];
        kept.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));
        const excluded=kept.map(row=>row.id),remaining=12-kept.length;
        const extra=remaining?(await db.prepare(select+(excluded.length?' AND r.id NOT IN ('+excluded.map(()=>'?').join(',')+')':'')+' ORDER BY random() LIMIT ?').bind(store.id,...excluded,remaining).all()).results:[];
        return Response.json({publishedReviews:true,featured:true,enabled:true,shop:domain,reviews:[...kept,...extra]},{headers:responseHeaders});
      }
      if (!url.searchParams.has('product_id')) {
        if (store.removed_at || !store.publishing_enabled) return Response.json({publishedReviews:true,enabled:false,shop:domain,products:[]},{headers:responseHeaders});
        const products = await db.prepare("SELECT p.id,p.title,p.handle,count(*) total,avg(r.rating) average FROM products p JOIN reviews r ON r.brand_id=p.brand_id AND r.product_id=p.id WHERE p.brand_id=? AND r.status='approved' AND r.source IN ('import','storefront') GROUP BY p.id,p.title,p.handle ORDER BY p.title").bind(store.id).all();
        const total=products.results.reduce((sum,row)=>sum+Number(row.total),0),weighted=products.results.reduce((sum,row)=>sum+Number(row.total)*Number(row.average),0);
        return Response.json({publishedReviews:true,enabled:true,shop:domain,total,average:total?weighted/total:null,products:products.results},{headers:responseHeaders});
      }
      const product = productId(url.searchParams.get('product_id')), page = Number(url.searchParams.get('page')||'1');
      if (!Number.isInteger(page)||page<1||page>10000) throw new AppError(400,'Invalid page.');
      if(store.removed_at)return Response.json({publishedReviews:true,enabled:false,shop:domain,productId:product,total:0,average:null,reviews:[],page,pageSize:25},{headers:responseHeaders});
      if (!await db.prepare('SELECT id FROM products WHERE brand_id=? AND id=?').bind(store.id,product).first()) throw new AppError(404,'Product not found in this store.');
      if (origin) {
        const now = new Date().toISOString(), cutoff = new Date(Date.now()-60000).toISOString();
        await db.prepare('UPDATE registered_stores SET last_storefront_seen_at=?,last_storefront_product_id=? WHERE brand_id=? AND (last_storefront_seen_at IS NULL OR last_storefront_seen_at<?)').bind(now,product,store.id,cutoff).run();
      }
      if (store.removed_at || !store.publishing_enabled) return Response.json({publishedReviews:true,enabled:false,shop:domain,productId:product,total:0,average:null,reviews:[],page,pageSize:25},{headers:responseHeaders});
      const summary = await db.prepare("SELECT count(*) total,avg(rating) average FROM reviews WHERE brand_id=? AND product_id=? AND status='approved' AND source IN ('import','storefront')").bind(store.id,product).first();
      const records = await db.prepare("SELECT id,author,rating,body,reviewed_at FROM reviews WHERE brand_id=? AND product_id=? AND status='approved' AND source IN ('import','storefront') ORDER BY received_at DESC,id DESC LIMIT 25 OFFSET ?").bind(store.id,product,(page-1)*25).all();
      return Response.json({publishedReviews:true,shop:domain,productId:product,...summary,reviews:records.results,page,pageSize:25},{headers:responseHeaders});
    }
    if (path === 'fictional-preview') {
      if (request.method !== 'GET') throw new AppError(405,'This preview endpoint is read-only.');
      if (variables().REVIEW_DESK_DRAFT_PUBLIC !== '1') throw new AppError(503,'Preview feed is not enabled.');
      const url = new URL(request.url), domain = shopDomain(url.searchParams.get('shop')), product = productId(url.searchParams.get('product_id')), db = database();
      const store = await db.prepare('SELECT b.id,b.website,s.removed_at FROM brands b JOIN registered_stores s ON s.brand_id=b.id WHERE s.shop_domain=?').bind(domain).first<{id:string;website:string;brand_family:string;removed_at:string|null}>();
      if (!store) throw new AppError(404,'Store not registered.');
      const origin = request.headers.get('origin'), allowed = [new URL(store.website).origin,'https://'+domain];
      if (origin && !allowed.includes(origin)) throw new AppError(403,'Store origin is not allowed.');
      if(store.removed_at)return Response.json({fictionalPreview:true,shop:domain,total:0,average:null,reviews:[]},{headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':origin||allowed[0],'Vary':'Origin'}});
      if (!await db.prepare('SELECT id FROM products WHERE brand_id=? AND id=?').bind(store.id,product).first()) throw new AppError(404,'Product not found in this store.');
      const reviews = await db.prepare("SELECT author,rating,body,reviewed_at FROM reviews WHERE brand_id=? AND product_id=? AND source='fictional_preview' AND status='approved' ORDER BY received_at DESC,id DESC LIMIT 50").bind(store.id,product).all();
      const count = await db.prepare("SELECT count(*) total FROM reviews WHERE brand_id=? AND product_id=? AND source='fictional_preview' AND status='approved'").bind(store.id,product).first();
      return Response.json({fictionalPreview:true,shop:domain,...count,reviews:reviews.results},{headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':origin||allowed[0],'Vary':'Origin'}});
    }
    if (path === 'storefront-preview') {
      if (request.method !== 'GET') throw new AppError(405, 'This preview endpoint is read-only.');
      if (variables().REVIEW_DESK_DRAFT_PUBLIC !== '1') throw new AppError(503, 'Draft review connection is awaiting activation.');
      const url = new URL(request.url), product = productId(url.searchParams.get('product_id'));
      const origin = request.headers.get('origin');
      const allowed = ['https://lexarcanada.ca', 'https://www.lexarcanada.ca', 'https://434ean-aa.myshopify.com'];
      if (origin && !allowed.includes(origin)) throw new AppError(403, 'Store origin is not allowed.');
      const db = database();
      if (!await db.prepare('SELECT id FROM products WHERE brand_id=? AND id=?').bind(DRAFT_BRAND, product).first()) throw new AppError(404, 'Product not found in the draft catalog.');
      const summary = await db.prepare("SELECT count(*) total,avg(rating) average FROM reviews WHERE brand_id=? AND product_id=? AND status='approved'").bind(DRAFT_BRAND, product).first();
      const records = await db.prepare("SELECT author,rating,body,reviewed_at FROM reviews WHERE brand_id=? AND product_id=? AND status='approved' ORDER BY received_at DESC,id DESC LIMIT 50").bind(DRAFT_BRAND, product).all();
      return Response.json({ sampleData: true, themeId: '146981748787', ...summary, reviews: records.results }, { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': origin || allowed[0], 'Vary': 'Origin' } });
    }
    const draft = path.startsWith('draft/');
    if (draft) path = path.slice(6);
    if (!draft && path === 'shopify/proxy') return await storefront(request);
    const user = await getChatGPTUser();
    if (!user) throw new AppError(401, 'Sign in to your review workspace.');
    const owner = variables().REVIEW_DESK_OWNER_ID;
    if (owner && owner !== user.userId) throw new AppError(403, 'This workspace belongs to another account.');
    if (request.method !== 'GET') csrf(request);
    const db = database(), url = new URL(request.url), now = new Date().toISOString();
    let workspace = await db.prepare("SELECT owner_id FROM workspaces WHERE id='primary'").first<{ owner_id: string }>();
    if (path === 'bootstrap' && request.method === 'POST') {
      if (!workspace) {
        await db.prepare("INSERT INTO workspaces(id,owner_id,created_at) VALUES ('primary',?,?) ON CONFLICT(id) DO NOTHING").bind(user.userId, now).run();
        workspace = await db.prepare("SELECT owner_id FROM workspaces WHERE id='primary'").first<{ owner_id: string }>();
      }
      if (workspace?.owner_id !== user.userId) throw new AppError(403, 'This workspace belongs to another account.');
      await db.batch(BRAND_DEFAULTS.map(b => db.prepare('INSERT INTO brands(id,name,domain,website,created_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(draft ? DRAFT_BRAND : b.id,draft ? 'Lexar draft testing' : b.name,b.domain,b.website,now)));
      if (!draft) await db.prepare("INSERT INTO registered_stores(brand_id,shop_domain,created_at) SELECT id,domain,created_at FROM brands WHERE id='lexar' ON CONFLICT DO NOTHING").run();
      if (draft) await db.prepare('INSERT INTO products(brand_id,id,handle,title,image,updated_at) SELECT ?,id,handle,title,image,updated_at FROM products WHERE brand_id=? ON CONFLICT(brand_id,id) DO UPDATE SET handle=excluded.handle,title=excluded.title,image=excluded.image,updated_at=excluded.updated_at').bind(DRAFT_BRAND,'lexar').run();
      return json({ ready: true, brands: await getBrands(draft) });
    }
    if (path === 'me' && request.method === 'GET') {
      if (workspace && workspace.owner_id !== user.userId) throw new AppError(403, 'You do not have access to this workspace.');
      const brands = workspace ? await getBrands(draft) : [];
      return json({ ready: !!workspace && (!draft || brands.length>0), brands, families:workspace&&!draft?await getFamilies():[], user: { name: user.displayName, email: user.email }, storefrontActive: false, draftFeedEnabled: variables().REVIEW_DESK_DRAFT_PUBLIC === '1' });
    }
    if (!workspace) throw new AppError(409, 'Create your review workspace first.');
    if (workspace.owner_id !== user.userId) throw new AppError(403, 'You do not have access to this workspace.');
    if(!draft&&path==='stores/families'&&request.method==='GET')return json({families:await getFamilies()});
    if (!draft && (path === 'stores/inactive' || path === 'stores/removed') && request.method === 'GET') {
      const rows=await db.prepare('SELECT b.*,s.removed_at,(SELECT count(*) FROM reviews r WHERE r.brand_id=b.id) review_count,(SELECT count(*) FROM products p WHERE p.brand_id=b.id) product_count FROM brands b JOIN registered_stores s ON s.brand_id=b.id WHERE s.removed_at IS NOT NULL ORDER BY s.removed_at DESC').all();
      return json({stores:rows.results});
    }
    if (!draft && path === 'stores/restore') throw new AppError(410,'Store restoration is no longer available. Refresh Review Desk for permanent deletion.');
    if (!draft && path === 'stores/delete-preview' && request.method === 'GET') {
      const id=assertBrand(url.searchParams.get('id'));
      const store=await db.prepare('SELECT b.id,b.name,b.domain,b.brand_family,s.removed_at,(SELECT count(*) FROM reviews r WHERE r.brand_id=b.id) review_count,(SELECT count(*) FROM products p WHERE p.brand_id=b.id) product_count,(SELECT count(*) FROM import_batches i WHERE i.brand_id=b.id) import_count FROM brands b JOIN registered_stores s ON s.brand_id=b.id WHERE b.id=?').bind(id).first();
      if(!store)throw new AppError(404,'This store no longer exists. Refresh the store list.');
      return json({store});
    }
    if (!draft && path === 'stores/delete' && request.method === 'POST') {
      const data=await body(request),id=assertBrand(data.id),domain=shopDomain(data.confirmDomain);
      if(data.confirmDelete!==true||data.confirmDataLoss!==true)throw new AppError(400,'Confirm permanent deletion of this store and all its Review Desk data.');
      const store=await db.prepare('SELECT brand_id,shop_domain FROM registered_stores WHERE brand_id=?').bind(id).first<{brand_id:string;shop_domain:string}>();
      if(!store)throw new AppError(404,'This store has already been deleted or does not exist.');
      if(store.shop_domain!==domain)throw new AppError(409,'The Shopify address changed. Refresh the deletion preview and confirm the current address.');
      // Fetch before the destructive transaction so a later list-read failure cannot
      // turn a committed deletion into a misleading error response.
      const nextBrands=(await getBrands()).filter(row=>row.id!==id);
      const guard='EXISTS (SELECT 1 FROM registered_stores s WHERE s.brand_id=? AND s.shop_domain=?)';
      const result=await db.batch([
        db.prepare('INSERT INTO brand_families(name,created_at) SELECT b.brand_family,? FROM brands b WHERE b.id=? AND '+guard+' ON CONFLICT(name) DO NOTHING').bind(now,id,id,domain),
        db.prepare('DELETE FROM reviews WHERE brand_id=? AND '+guard).bind(id,id,domain),
        db.prepare('DELETE FROM audit_events WHERE brand_id=? AND '+guard).bind(id,id,domain),
        db.prepare('DELETE FROM import_batches WHERE brand_id=? AND '+guard).bind(id,id,domain),
        db.prepare('DELETE FROM products WHERE brand_id=? AND '+guard).bind(id,id,domain),
        db.prepare('DELETE FROM rate_limits WHERE key LIKE ? AND '+guard).bind(id+':%',id,domain),
        db.prepare('DELETE FROM registered_stores WHERE brand_id=? AND shop_domain=?').bind(id,domain),
        db.prepare('DELETE FROM brands WHERE id=? AND NOT EXISTS (SELECT 1 FROM registered_stores s WHERE s.brand_id=?)').bind(id,id),
      ]);
      if(!result[result.length-1].meta.changes)throw new AppError(409,'This store changed during deletion. Refresh before trying again.');
      return json({deleted:true,id,brands:nextBrands});
    }
    if (!draft && path === 'stores/connect-bionova' && request.method === 'POST') {
      const domain='mbsebz-nt.myshopify.com';
      const previous=await db.prepare("SELECT a.brand_id,s.shop_domain,s.removed_at FROM audit_events a JOIN registered_stores s ON s.brand_id=a.brand_id WHERE a.action='brand_connected' AND a.detail LIKE 'Bionova Florida connected%' ORDER BY a.created_at DESC LIMIT 1").first<{brand_id:string;shop_domain:string;removed_at:string|null}>();
      if(previous?.removed_at)throw new AppError(409,'Bionova Florida was removed. Use Previously removed stores to permanently delete its old data before starting again.');
      if(previous&&previous.shop_domain!==domain)throw new AppError(409,'Bionova Florida now uses another Shopify address. Select its existing workspace and upload the new store catalog instead of reconnecting the original preset.');
      const existing=previous||await db.prepare('SELECT brand_id,removed_at FROM registered_stores WHERE shop_domain=?').bind(domain).first<{brand_id:string;removed_at:string|null}>();
      if(existing?.removed_at)throw new AppError(409,'Bionova Florida was removed. Use Previously removed stores to permanently delete it before starting again.');
      const id=existing?.brand_id||'store-'+crypto.randomUUID().replaceAll('-','');
      const statements=existing?[
        db.prepare('UPDATE brands SET brand_family=? WHERE id=?').bind('Bionova',id),
      ]:[
        db.prepare('INSERT INTO brands(id,name,domain,website,brand_family,created_at) VALUES (?,?,?,?,?,?)').bind(id,'Bionova Florida',domain,'https://bionovaflorida.com','Bionova',now),
        db.prepare('INSERT INTO registered_stores(brand_id,shop_domain,publishing_enabled,created_at) VALUES (?,?,1,?)').bind(id,domain,now),
      ];
      for(const product of bionovaCatalog)statements.push(db.prepare('INSERT INTO products(brand_id,id,handle,title,image,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(brand_id,id) DO UPDATE SET handle=excluded.handle,title=excluded.title,image=excluded.image,updated_at=excluded.updated_at').bind(id,product.id,product.handle,product.title,product.image,now));
      statements.push(db.prepare('UPDATE brands SET catalog_at=? WHERE id=?').bind(now,id));
      statements.push(db.prepare('UPDATE registered_stores SET publishing_enabled=1 WHERE brand_id=?').bind(id));
      statements.push(db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),id,user.userId,'brand_connected','Bionova Florida connected with public catalog snapshot (2026-11-21). Approved-review publishing enabled; Shopify products unchanged.',now));
      try{await db.batch(statements);}catch(error){if(!existing&&await db.prepare('SELECT brand_id FROM registered_stores WHERE shop_domain=?').bind(domain).first())throw new AppError(409,'Bionova was connected in another tab. Refresh and select Bionova.');throw error;}
      return json({id,brands:await getBrands(),count:bionovaCatalog.length},existing?200:201);
    }
    if (!draft && path === 'stores/connect-oldpc' && request.method === 'POST') {
      const domain='dtcnc7-vc.myshopify.com';
      const previous=await db.prepare("SELECT a.brand_id,s.shop_domain,s.removed_at FROM audit_events a JOIN registered_stores s ON s.brand_id=a.brand_id WHERE a.action='brand_connected' AND a.detail LIKE 'Old PC Burnaby connected%' ORDER BY a.created_at DESC LIMIT 1").first<{brand_id:string;shop_domain:string;removed_at:string|null}>();
      if(previous?.removed_at)throw new AppError(409,'Old PC Burnaby was removed. Use Previously removed stores to permanently delete its old data before starting again.');
      if(previous&&previous.shop_domain!==domain)throw new AppError(409,'Old PC Burnaby now uses another Shopify address. Select its existing workspace and upload the new store catalog instead of reconnecting the original preset.');
      const existing=previous||await db.prepare('SELECT brand_id,removed_at FROM registered_stores WHERE shop_domain=?').bind(domain).first<{brand_id:string;removed_at:string|null}>();
      if(existing?.removed_at)throw new AppError(409,'Old PC Burnaby was removed. Use Previously removed stores to permanently delete it before starting again.');
      const id=existing?.brand_id||'store-'+crypto.randomUUID().replaceAll('-','');
      const statements=existing?[
        db.prepare('UPDATE brands SET brand_family=? WHERE id=?').bind('Old PC',id),
      ]:[
        db.prepare('INSERT INTO brands(id,name,domain,website,brand_family,created_at) VALUES (?,?,?,?,?,?)').bind(id,'Old PC Burnaby',domain,'https://burnabypeptides.com','Old PC',now),
        db.prepare('INSERT INTO registered_stores(brand_id,shop_domain,publishing_enabled,created_at) VALUES (?,?,1,?)').bind(id,domain,now),
      ];
      for(const product of oldpcCatalog)statements.push(db.prepare('INSERT INTO products(brand_id,id,handle,title,image,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(brand_id,id) DO UPDATE SET handle=excluded.handle,title=excluded.title,image=excluded.image,updated_at=excluded.updated_at').bind(id,product.id,product.handle,product.title,product.image,now));
      statements.push(db.prepare('UPDATE brands SET catalog_at=? WHERE id=?').bind(now,id));
      statements.push(db.prepare('UPDATE registered_stores SET publishing_enabled=1 WHERE brand_id=?').bind(id));
      statements.push(db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),id,user.userId,'brand_connected','Old PC Burnaby connected with public catalog snapshot (2026-11-26). Approved-review publishing enabled; Shopify products unchanged.',now));
      try{await db.batch(statements);}catch(error){if(!existing&&await db.prepare('SELECT brand_id FROM registered_stores WHERE shop_domain=?').bind(domain).first())throw new AppError(409,'Old PC was connected in another tab. Refresh and select Old PC.');throw error;}
      return json({id,brands:await getBrands(),count:oldpcCatalog.length},existing?200:201);
    }
    if (!draft && path === 'stores' && request.method === 'POST') {
      const data = await body(request), name = cleanText(data.name,'Store name',100), domain = shopDomain(data.domain), website = storeWebsite(data.website,domain),family=cleanText(data.brandFamily||'Lexar','Brand',80);
      if (await db.prepare('SELECT brand_id FROM registered_stores WHERE shop_domain=?').bind(domain).first()) throw new AppError(409,'This Shopify store is already registered. Select it from the store menu, or permanently delete its previous inactive workspace first.');
      const id = 'store-' + crypto.randomUUID().replaceAll('-','');
      try {
        await db.batch([
          db.prepare('INSERT INTO brand_families(name,created_at) VALUES (?,?) ON CONFLICT(name) DO NOTHING').bind(family,now),
          db.prepare('INSERT INTO brands(id,name,domain,website,created_at,brand_family) VALUES (?,?,?,?,?,?)').bind(id,name,domain,website,now,family),
          db.prepare('INSERT INTO registered_stores(brand_id,shop_domain,created_at) VALUES (?,?,?)').bind(id,domain,now),
          db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),id,user.userId,'store_registered',domain,now),
        ]);
      } catch (error) {
        if (await db.prepare('SELECT brand_id FROM registered_stores WHERE shop_domain=?').bind(domain).first()) throw new AppError(409,'This Shopify store is already registered. Select it from the store menu, or permanently delete its previous inactive workspace first.');
        throw error;
      }
      return json({ id, brands: await getBrands() },201);
    }
    const selectedBrand = assertBrand(url.searchParams.get('brand'));
    if (draft && selectedBrand !== 'lexar') throw new AppError(400,'The connected draft test belongs to Lexar. Choose a store in the main workspace to manage genuine reviews.');
    const config = await db.prepare('SELECT b.id,b.name,b.domain,b.website,b.brand_family FROM brands b JOIN registered_stores s ON s.brand_id=b.id WHERE b.id=? AND s.removed_at IS NULL').bind(selectedBrand).first<{id:string;name:string;domain:string;website:string;brand_family:string}>();
    if (!config) throw new AppError(404,'This store is not registered in Review Desk.');
    const brand = draft ? DRAFT_BRAND : selectedBrand;
    if (path.startsWith('connection')) {
      if (draft) throw new AppError(400,'Manage store publishing in the main workspace.');
      if(path==='connection/remove')throw new AppError(410,'Removal has changed to permanent deletion. Refresh Review Desk and use Delete store with its data-loss confirmation.');
      if (path === 'connection/publishing' && request.method === 'POST') {
        const data = await body(request);
        if (typeof data.enabled !== 'boolean') throw new AppError(400,'Choose whether publishing is enabled.');
        await db.batch([
          db.prepare('UPDATE registered_stores SET publishing_enabled=? WHERE brand_id=?').bind(data.enabled?1:0,brand),
          db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),brand,user.userId,data.enabled?'publishing_enabled':'publishing_paused','Approved-review publishing changed from the dashboard',now),
        ]);
      } else if (path === 'connection/reconnect' && request.method === 'POST') {
        const data=await body(request),domain=shopDomain(data.domain),expected=shopDomain(data.expectedDomain);
        if(domain!==config.domain&&data.confirmReconnect!==true)throw new AppError(400,'Confirm the Shopify address change. All existing reviews will be kept.');
        if(expected!==config.domain)throw new AppError(409,'The Shopify address changed in another tab. Refresh before reconnecting.');
        const website=storeWebsite(data.website===undefined?(config.website==='https://'+config.domain?'https://'+domain:config.website):data.website,domain);
        if(domain!==config.domain){
          const taken=await db.prepare('SELECT brand_id FROM registered_stores WHERE shop_domain=? AND brand_id<>?').bind(domain,brand).first();
          if(taken)throw new AppError(409,'This Shopify address is already connected to another workspace. Select that workspace instead; existing reviews have not changed.');
          try{
            const result=await db.batch([
              db.prepare('UPDATE registered_stores SET shop_domain=?,publishing_enabled=0,last_storefront_seen_at=NULL,last_storefront_product_id=NULL WHERE brand_id=? AND shop_domain=?').bind(domain,brand,expected),
              db.prepare('UPDATE brands SET domain=?,website=? WHERE id=? AND changes()=1').bind(domain,website,brand),
              db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) SELECT ?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),brand,user.userId,'store_reconnected',JSON.stringify({from:config.domain,to:domain,previousWebsite:config.website,website,reviewsPreserved:true,publishingPaused:true}),now),
            ]);
            if(!result[0].meta.changes)throw new AppError(409,'The Shopify address changed in another tab. Refresh before reconnecting.');
          }catch(error){if(error instanceof AppError)throw error;if(await db.prepare('SELECT brand_id FROM registered_stores WHERE shop_domain=? AND brand_id<>?').bind(domain,brand).first())throw new AppError(409,'This Shopify address was connected in another tab. No reviews were changed.');throw error;}
        }else if(website!==config.website){
          await db.batch([
            db.prepare('UPDATE brands SET website=? WHERE id=?').bind(website,brand),
            db.prepare('UPDATE registered_stores SET last_storefront_seen_at=NULL,last_storefront_product_id=NULL WHERE brand_id=?').bind(brand),
            db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),brand,user.userId,'store_settings_updated',JSON.stringify({previousWebsite:config.website,website}),now),
          ]);
        }
      } else if (path === 'connection/settings' && request.method === 'POST') {
        const data = await body(request);
        if (data.domain!==undefined||data.shop_domain!==undefined||data.id!==undefined) throw new AppError(400,'The Shopify store identifier cannot be reassigned. Add or select another store.');
        const name=cleanText(data.name,'Store name',100),website=storeWebsite(data.website,config.domain),family=data.brandFamily===undefined?config.brand_family:cleanText(data.brandFamily,'Brand',80);
        await db.batch([
          db.prepare('INSERT INTO brand_families(name,created_at) VALUES (?,?),(?,?) ON CONFLICT(name) DO NOTHING').bind(config.brand_family,now,family,now),
          db.prepare('UPDATE brands SET name=?,website=?,brand_family=? WHERE id=?').bind(name,website,family,brand),
          ...(website!==config.website?[db.prepare('UPDATE registered_stores SET last_storefront_seen_at=NULL,last_storefront_product_id=NULL WHERE brand_id=?').bind(brand)]:[]),
          db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),brand,user.userId,'store_settings_updated',JSON.stringify({name,website,brandFamily:family}),now),
        ]);
      } else if (path!=='connection'||request.method!=='GET') throw new AppError(404,'Connection action not found.');
      const state=await db.prepare('SELECT b.id,b.name,b.domain,b.website,b.brand_family,s.publishing_enabled,s.last_storefront_seen_at,s.last_storefront_product_id FROM brands b JOIN registered_stores s ON s.brand_id=b.id WHERE b.id=?').bind(brand).first();
      const counts=await db.prepare("SELECT sum(status='approved') approved,sum(status='pending') pending,sum(status='approved' AND NOT EXISTS(SELECT 1 FROM products p WHERE p.brand_id=r.brand_id AND p.id=r.product_id)) unlinked_approved FROM reviews r WHERE brand_id=? AND source IN ('import','storefront')").bind(brand).first();
      const products=await db.prepare("SELECT p.id,p.title,p.handle,count(r.id) approved FROM products p LEFT JOIN reviews r ON r.brand_id=p.brand_id AND r.product_id=p.id AND r.status='approved' AND r.source IN ('import','storefront') WHERE p.brand_id=? GROUP BY p.id,p.title,p.handle ORDER BY approved DESC,p.title LIMIT 5000").bind(brand).all();
      return json({store:state,counts,products:products.results,serviceAvailable:variables().REVIEW_DESK_REVIEWS_PUBLIC==='1'});
    }
    if (path === 'products' && request.method === 'GET') {
      const result = await db.prepare('SELECT id,title,handle,image FROM products WHERE brand_id=? ORDER BY title LIMIT 5000').bind(brand).all();
      return json({ products: result.results });
    }
    if (path === 'catalog/import' && request.method === 'POST') {
      const data=await body(request);
      if(data.sourceStore!==config.domain)throw new AppError(400,'The catalog must belong to the selected Shopify store.');
      const catalog=data.catalog as {products?:unknown[]}|undefined;
      if(!catalog||!Array.isArray(catalog.products)||!catalog.products.length||catalog.products.length>5000)throw new AppError(400,'Upload a Shopify product catalog JSON containing 1–5,000 products.');
      const ids=new Set<string>(),handles=new Set<string>();
      const items=catalog.products.map(value=>{
        const item=value as {id:unknown;handle:unknown;title:unknown;images?:{src:string}[]};
        const id=productId(item.id),handle=cleanText(item.handle,'Product handle',255),title=cleanText(item.title,'Product title',255);
        if(!/^[a-z0-9-]+$/.test(handle)||ids.has(id)||handles.has(handle))throw new AppError(400,'Catalog contains invalid or duplicate product identifiers.');
        ids.add(id);handles.add(handle);
        const image=item.images?.[0]?.src||null;
        if(image&&(!image.startsWith('https://')||image.length>2000))throw new AppError(400,'Product image URL must use HTTPS.');
        return{id,handle,title,image};
      });
      for(let start=0;start<items.length;start+=50)await db.batch(items.slice(start,start+50).map(p=>db.prepare('INSERT INTO products(brand_id,id,handle,title,image,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(brand_id,id) DO UPDATE SET handle=excluded.handle,title=excluded.title,image=excluded.image,updated_at=excluded.updated_at').bind(brand,p.id,p.handle,p.title,p.image,now)));
      await db.batch([db.prepare('UPDATE brands SET catalog_at=? WHERE id=?').bind(now,brand),db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),brand,user.userId,'catalog_imported',`${items.length} products uploaded from ${config.domain}`,now)]);
      return json({count:items.length,brands:await getBrands(draft)});
    }
    if (path === 'catalog/sync' && request.method === 'POST') {
      const all: { id: string; handle: string; title: string; image: string | null }[] = [];
      for (let page = 1; page <= 21; page++) {
        const response = await fetch(`https://${config.domain}/products.json?limit=250&page=${page}`, { headers:{Accept:'application/json'}, signal: AbortSignal.timeout(20000), redirect:'error' });
        if (!response.ok) throw new AppError(502, `Shopify catalog returned ${response.status}. Your reviews have not been changed.`);
        const payload = await response.json() as { products?: { id: number; handle: string; title: string; images?: { src: string }[] }[] };
        if (!Array.isArray(payload.products)) throw new AppError(502, 'The storefront did not return a product catalog.');
        if (page === 21 && payload.products.length) throw new AppError(413, 'This catalog requires an authenticated Shopify connection for more than 5,000 products.');
        all.push(...payload.products.map(p => ({ id: productId(p.id), handle: p.handle, title: p.title, image: p.images?.[0]?.src || null })));
        if (payload.products.length < 250) break;
      }
      for (let start = 0; start < all.length; start += 50) await db.batch(all.slice(start,start+50).map(p => db.prepare('INSERT INTO products(brand_id,id,handle,title,image,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(brand_id,id) DO UPDATE SET handle=excluded.handle,title=excluded.title,image=excluded.image,updated_at=excluded.updated_at').bind(brand,p.id,p.handle,p.title,p.image,now)));
      await db.batch([
        db.prepare('UPDATE brands SET catalog_at=? WHERE id=?').bind(now,brand),
        db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),brand,user.userId,'catalog_synced',`${all.length} public products`,now),
      ]);
      return json({ count: all.length, brands: await getBrands(draft) });
    }
    if (path === 'reviews' && request.method === 'GET') {
      const filters = conditions(url.searchParams,brand);
      const scope=conditions(new URLSearchParams({source:url.searchParams.get('source')||'all'}),brand);
      const page = Number(url.searchParams.get('page') || '1');
      if (!Number.isInteger(page) || page < 1 || page > 100000) throw new AppError(400,'Invalid page.');
      const [records, count, summary, distribution] = await db.batch([
        db.prepare(`SELECT * FROM reviews WHERE ${filters.sql} ORDER BY received_at DESC,id DESC LIMIT 25 OFFSET ?`).bind(...filters.values,(page-1)*25),
        db.prepare(`SELECT count(*) total FROM reviews WHERE ${filters.sql}`).bind(...filters.values),
        db.prepare(`SELECT count(*) total, sum(status='pending') pending, sum(status='approved') approved, (SELECT count(*) FROM reviews WHERE brand_id=? AND source='fictional_preview') fictional, avg(CASE WHEN status='approved' AND source!='fictional_preview' THEN rating END) average FROM reviews WHERE ${scope.sql}`).bind(brand,...scope.values),
        db.prepare(`SELECT rating,count(*) total FROM reviews WHERE ${scope.sql} GROUP BY rating`).bind(...scope.values),
      ]);
      return json({ reviews: records.results, total: (count.results[0] as {total:number}).total, summary: summary.results[0], distribution: distribution.results, page, pageSize:25 });
    }
    if (path === 'reviews/bulk-preview' && request.method === 'POST') {
      const data=await body(request);let rows:{id:string;version:number;status:string;source:string}[]=[],missing=0,stale=0;let items:ReviewPick[]=[];
      if(data.mode==='matching'){
        const filters=conditions(url.searchParams,brand);
        rows=(await db.prepare(`SELECT id,version,status,source FROM reviews WHERE ${filters.sql} ORDER BY received_at DESC,id DESC LIMIT 5001`).bind(...filters.values).all<{id:string;version:number;status:string;source:string}>()).results;
        if(rows.length>5000)throw new AppError(413,'Select up to 5,000 matching reviews. Narrow the filters for a larger inbox.');
        items=rows.map(({id,version})=>({id,version}));
      }else if(data.mode==='selected'){
        const selection=reviewPicks(data.items,5000);
        for(let start=0;start<selection.length;start+=40){const group=selection.slice(start,start+40);rows.push(...(await db.prepare(`SELECT id,version,status,source FROM reviews WHERE brand_id=? AND id IN (${group.map(()=>'?').join(',')})`).bind(brand,...group.map(r=>r.id)).all<{id:string;version:number;status:string;source:string}>()).results);}
        const byId=new Map(rows.map(row=>[row.id,row]));missing=selection.filter(row=>!byId.has(row.id)).length;stale=selection.filter(row=>byId.has(row.id)&&byId.get(row.id)!.version!==row.version).length;items=selection.filter(row=>byId.has(row.id));
      }else throw new AppError(400,'Choose selected or matching reviews.');
      return json({items,total:items.length,missing,stale,fictional:rows.filter(r=>r.source==='fictional_preview').length,approved:rows.filter(r=>r.status==='approved').length});
    }
    if (path === 'reviews/bulk' && request.method === 'POST') {
      const data=await body(request),items=reviewPicks(data.items),action=String(data.action);
      if(action!=='delete'&&action!=='date'&&!STATUSES.includes(action as typeof STATUSES[number]))throw new AppError(400,'Invalid bulk action.');
      const newDate=action==='date'?editedReviewDate(data.reviewedAt):null;
      if(action==='delete'&&data.confirmDelete!==true)throw new AppError(400,'Confirm permanent deletion before deleting reviews.');
      const current=new Map<string,{id:string;version:number;status:string;reviewed_at:string|null}>();
      for(let start=0;start<items.length;start+=40){const group=items.slice(start,start+40),rows=await db.prepare(`SELECT id,version,status,reviewed_at FROM reviews WHERE brand_id=? AND id IN (${group.map(()=>'?').join(',')})`).bind(brand,...group.map(r=>r.id)).all<{id:string;version:number;status:string;reviewed_at:string|null}>();for(const row of rows.results)current.set(row.id,row);}
      let unchanged=0,missing=0,conflicts=0;const statements=[];
      for(const item of items){const row=current.get(item.id);if(!row){missing++;continue;}if(row.version!==item.version){conflicts++;continue;}if(action==='date'?row.reviewed_at===newDate:action!=='delete'&&row.status===action){unchanged++;continue;}
        statements.push(action==='date'?db.prepare('UPDATE reviews SET reviewed_at=?,version=version+1 WHERE id=? AND brand_id=? AND version=?').bind(newDate,item.id,brand,item.version):action==='delete'?db.prepare('DELETE FROM reviews WHERE id=? AND brand_id=? AND version=?').bind(item.id,brand,item.version):db.prepare('UPDATE reviews SET status=?,version=version+1 WHERE id=? AND brand_id=? AND version=?').bind(action,item.id,brand,item.version));
        statements.push(db.prepare('INSERT INTO audit_events(id,brand_id,review_id,actor_id,action,from_status,to_status,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),brand,item.id,user.userId,action==='date'?'review_date_changed':action==='delete'?'review_deleted':'status_changed',action==='date'?null:row.status,action==='date'||action==='delete'?null:action,action==='date'?`Review date: ${row.reviewed_at||'Not supplied'} → ${newDate||'Not supplied'}`:'Bulk action from dashboard',now));
      }
      const result=statements.length?await db.batch(statements):[];let changed=0;for(let i=0;i<result.length;i+=2){if(result[i].meta.changes)changed++;else conflicts++;}
      return json({changed,unchanged,missing,conflicts,processed:items.length});
    }
    if (path === 'reviews/rating' && request.method === 'POST') {
      const data=await body(request),id=cleanText(data.id,'Review ID',100),version=data.version,rating=editableReviewRating(data.rating);
      if(typeof version!=='number'||!Number.isInteger(version)||version<1)throw new AppError(400,'Invalid review version.');
      const existing=await db.prepare('SELECT * FROM reviews WHERE id=? AND brand_id=?').bind(id,brand).first<ReviewRow>();
      if(!existing)throw new AppError(404,'Review not found for this store.');
      if(existing.version!==version)throw new AppError(409,'This review changed in another tab. Close it, refresh, and try again.');
      if(existing.rating===rating)return json({review:existing,unchanged:true});
      const result=await db.batch([
        db.prepare('UPDATE reviews SET rating=?,version=version+1 WHERE id=? AND brand_id=? AND version=?').bind(rating,id,brand,version),
        db.prepare('INSERT INTO audit_events(id,brand_id,review_id,actor_id,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),brand,id,user.userId,'review_rating_changed',JSON.stringify({before:existing.rating,after:rating}),now),
      ]);
      if(!result[0].meta.changes)throw new AppError(409,'This review changed in another tab. Close it, refresh, and try again.');
      return json({review:{...existing,rating,version:version+1}});
    }
    if (path === 'reviews/edit' && request.method === 'POST') {
      const data=await body(request),id=cleanText(data.id,'Review ID',100),version=data.version;
      if(typeof version!=='number'||!Number.isInteger(version)||version<1)throw new AppError(400,'Invalid review version.');
      const existing=await db.prepare('SELECT * FROM reviews WHERE id=? AND brand_id=?').bind(id,brand).first<ReviewRow>();
      if(!existing)throw new AppError(404,'Review not found for this store.');
      if(existing.version!==version)throw new AppError(409,'This review changed in another tab. Close it, refresh, and try again.');
      if(!draft&&!['import','fictional_preview'].includes(existing.source))throw new AppError(400,'Text editing is available for imported reviews only.');
      const text=editableReviewText(data.text,existing.source);
      if(text===existing.body)return json({review:existing,unchanged:true});
      const result=await db.batch([
        db.prepare('UPDATE reviews SET body=?,version=version+1 WHERE id=? AND brand_id=? AND version=?').bind(text,id,brand,version),
        db.prepare('INSERT INTO audit_events(id,brand_id,review_id,actor_id,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),brand,id,user.userId,'review_content_edited',JSON.stringify({before:existing.body,after:text}),now),
      ]);
      if(!result[0].meta.changes)throw new AppError(409,'This review changed in another tab. Close it, refresh, and try again.');
      return json({review:{...existing,body:text,version:version+1}});
    }
    if (path === 'reviews/moderate' && request.method === 'POST') {
      const data = await body(request), id = cleanText(data.id,'Review ID',100), status = String(data.status), version = Number(data.version);
      if (!STATUSES.includes(status as typeof STATUSES[number]) || !Number.isInteger(version) || version < 1) throw new AppError(400,'Invalid moderation action.');
      const existing = await db.prepare('SELECT status,version FROM reviews WHERE id=? AND brand_id=?').bind(id,brand).first<{ status:string;version:number }>();
      if (!existing) throw new AppError(404,'Review not found for this brand.');
      if (existing.version !== version) throw new AppError(409,'This review changed in another tab. Refresh before moderating.');
      if (existing.status === status) return json({ unchanged:true });
      const result = await db.batch([
        db.prepare('UPDATE reviews SET status=?,version=version+1 WHERE id=? AND brand_id=? AND version=?').bind(status,id,brand,version),
        db.prepare('INSERT INTO audit_events(id,brand_id,review_id,actor_id,action,from_status,to_status,created_at) SELECT ?,?,?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),brand,id,user.userId,'status_changed',existing.status,status,now),
      ]);
      if (!result[0].meta.changes) throw new AppError(409,'This review changed in another tab. Refresh before moderating.');
      return json({ updated:true });
    }
    if ((path === 'imports/preview' || path === 'imports/apply') && request.method === 'POST') {
      const data = await body(request), csv = cleanText(data.csv,'CSV',3_000_000), prepared = await prepareImport(csv,brand);
      const fictional = !draft && (prepared.sampleData || /^(?:lexar-demo-|.*fictional-preview)/i.test(String(data.filename || '')) || data.previewAcknowledged === true);
      if (path === 'imports/preview') return json({ total:prepared.total,duplicates:prepared.duplicates,unlinked:prepared.unlinked,issues:prepared.issues,sampleData:prepared.sampleData||fictional,preview:prepared.records.slice(0,5) });
      if (draft ? data.sampleAcknowledged !== true : fictional ? data.previewAcknowledged !== true : data.genuine !== true) throw new AppError(400,draft ? 'Confirm these records are samples for the draft testing workspace.' : fictional ? 'Confirm these records are fictional previews, not genuine customer reviews.' : 'Confirm the file contains genuine customer reviews.');
      if (prepared.issues.length) throw new AppError(400,`Fix ${prepared.issues.length} invalid records before importing. No records were imported.`);
      const batchId = crypto.randomUUID(), filename = cleanText(data.filename || 'reviews.csv','Filename',200), fresh = prepared.records.filter(r=>!r.duplicate);
      if (!fresh.length) return json({ inserted:0,duplicates:prepared.duplicates,batchId:null });
      const statements = [db.prepare('INSERT INTO import_batches(id,brand_id,actor_id,filename,total,created_at) VALUES (?,?,?,?,?,?)').bind(batchId,brand,user.userId,filename,prepared.total,now),
        ...fresh.map(r=>db.prepare("INSERT INTO reviews(id,brand_id,product_id,product_title,source_id,author,rating,body,status,source,reviewed_at,received_at,fingerprint,batch_id,version) VALUES (?,?,?,?,?,?,?,?,'pending',?,?,?,?,?,1) ON CONFLICT DO NOTHING").bind(r.id,brand,r.product,r.title,r.sourceId,r.author,r.rating,fictional&&!/^\[Fictional preview/i.test(r.text)?'[Fictional preview — not a customer review] '+r.text:r.text,draft ? 'draft_sample' : fictional ? 'fictional_preview' : 'import',r.date,now,r.hash,batchId)),
        db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),brand,user.userId,'reviews_imported',JSON.stringify({batchId,filename,records:fresh.length}),now)];
      const result = await db.batch(statements);
      const inserted = result.slice(1,-1).reduce((sum,r)=>sum+Number(r.meta.changes||0),0);
      return json({ inserted,duplicates:prepared.total-inserted,batchId });
    }
    if (path === 'export' && request.method === 'GET') {
      const filters = conditions(url.searchParams,brand);
      if (!draft) filters.sql += url.searchParams.get('preview_only') === '1' ? " AND source='fictional_preview'" : " AND source!='fictional_preview'";
      const ceiling = await db.prepare(`SELECT max(rowid) last FROM reviews WHERE ${filters.sql}`).bind(...filters.values).first<{ last:number|null }>();
      const encoder = new TextEncoder(); let cursor = 0, first = true, ended = false;
      const stream = new ReadableStream({
        async pull(controller) {
          try {
            if (first) { controller.enqueue(encoder.encode('\uFEFF'+csvLine(['brand','review_id','source_review_id','product_id','product_title','author','rating','body','reviewed_at','received_at','status','source','purchase_verified']))); first=false; }
            if (ended || !ceiling?.last) { controller.close(); return; }
            const chunk = await db.prepare(`SELECT rowid export_rowid,* FROM reviews WHERE ${filters.sql} AND rowid>? AND rowid<=? ORDER BY rowid LIMIT 250`).bind(...filters.values,cursor,ceiling.last).all<ReviewRow & {export_rowid:number}>();
            for (const r of chunk.results) controller.enqueue(encoder.encode(csvLine([r.brand_id,r.id,r.source_id,r.product_id,r.product_title,r.author,r.rating,r.body,r.reviewed_at,r.received_at,r.status,r.source,false])));
            if (!chunk.results.length || chunk.results.length<250) { ended=true; controller.close(); }
            else cursor=chunk.results[chunk.results.length-1].export_rowid;
          } catch(error) { controller.error(error); }
        }
      });
      return new Response(stream,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${brand}-reviews-${now.slice(0,10)}.csv"`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
    }
    if (path === 'audit' && request.method === 'GET') {
      const events = await db.prepare('SELECT a.*,r.author,r.product_title FROM audit_events a LEFT JOIN reviews r ON r.id=a.review_id AND r.brand_id=a.brand_id WHERE a.brand_id=? ORDER BY a.created_at DESC,a.id DESC LIMIT 100').bind(brand).all();
      return json({ events: events.results });
    }
    throw new AppError(404,'Endpoint not found.');
  } catch(error) {
    if (error instanceof AppError) return json({error:error.message},error.status);
    console.error('[Review Desk]',error);
    return json({error:'The request could not be completed. Your data has not been discarded. Please retry.'},500);
  }
}
export const GET = route;
export const POST = route;
