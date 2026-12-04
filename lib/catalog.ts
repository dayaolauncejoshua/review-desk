import {AppError,cleanText,productId} from './reviews';

export type CatalogProduct={id:string;handle:string;title:string;image:string|null};
export function catalogProducts(value:unknown):CatalogProduct[]{
 if(!Array.isArray(value)||!value.length||value.length>5000)throw new AppError(400,'Upload a Shopify product catalog JSON containing 1–5,000 products.');
 const ids=new Set<string>(),handles=new Set<string>();
 return value.map(value=>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new AppError(400,'Catalog contains an invalid product.');
  const item=value as {id:unknown;handle:unknown;title:unknown;images?:{src?:unknown}[]};
  const id=productId(item.id),handle=cleanText(item.handle,'Product handle',255),title=cleanText(item.title,'Product title',255);
  if(!/^[a-z0-9-]+$/.test(handle)||ids.has(id)||handles.has(handle))throw new AppError(400,'Catalog contains invalid or duplicate product identifiers.');
  ids.add(id);handles.add(handle);
  const image=item.images?.[0]?.src||null;
  if(image&&(typeof image!=='string'||!image.startsWith('https://')||image.length>2000))throw new AppError(400,'Product image URL must use HTTPS.');
  return{id,handle,title,image:image as string|null};
 });
}

// Replace the selected store's complete catalog in one D1 transaction. Reviews
// keep their original product IDs, even when a product is absent from this snapshot.
export async function saveCatalog(db:D1Database,brand:string,items:CatalogProduct[],now:string,actor:string,action:string,detail:string){
 const groups=Array.from({length:Math.ceil(items.length/50)},(_,i)=>items.slice(i*50,i*50+50));
 const writes=groups.map(group=>db.prepare("INSERT INTO products(brand_id,id,handle,title,image,updated_at) SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.handle'),json_extract(value,'$.title'),json_extract(value,'$.image'),? FROM json_each(?) WHERE true ON CONFLICT(brand_id,id) DO UPDATE SET handle=excluded.handle,title=excluded.title,image=excluded.image,updated_at=excluded.updated_at").bind(brand,now,JSON.stringify(group)));
 const results=await db.batch([
  db.prepare('SELECT count(*) removed FROM products WHERE brand_id=? AND id NOT IN (SELECT value FROM json_each(?))').bind(brand,JSON.stringify(items.map(p=>p.id))),
  db.prepare('DELETE FROM products WHERE brand_id=?').bind(brand),...writes,
  db.prepare('UPDATE brands SET catalog_at=? WHERE id=?').bind(now,brand),
  db.prepare('INSERT INTO audit_events(id,brand_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),brand,actor,action,detail+'; complete catalog replaced; existing reviews retained under their original product IDs.',now),
 ]);
 return {removedProducts:Number((results[0].results[0] as {removed:number}).removed)};
}
