'use client';
import {useEffect,useState} from 'react';
import DeleteStoreDialog from './delete-store-dialog';
import type {StoreChoice} from './store-controls';
export default function InactiveStores({onDeleted,onBusy}:{onDeleted:(stores:StoreChoice[])=>void;onBusy:(busy:boolean)=>void}){
 const [stores,setStores]=useState<StoreChoice[]>([]),[target,setTarget]=useState<StoreChoice|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{const controller=new AbortController();fetch('/api/stores/inactive',{cache:'no-store',signal:controller.signal}).then(async r=>{const data=await r.json() as {stores:StoreChoice[];error?:string};if(!r.ok)throw Error(data.error||'Could not load previously removed stores.');if(!controller.signal.aborted)setStores(data.stores);}).catch(error=>{if(!controller.signal.aborted)setError((error as Error).message);});return()=>controller.abort();},[]);
 if(!stores.length&&!error)return notice?<p role="status">{notice}</p>:null;
 return <details className="removed-stores"><summary>Previously removed stores ({stores.length})</summary><p>These still have saved data from the old removal flow. Delete them permanently here to free their Shopify addresses. Restoration is no longer available.</p>{stores.map(store=><div className="removed-store-row" key={store.id}><div><strong>{store.name}</strong><small>{store.domain} · {store.review_count} saved reviews</small></div><button className="button danger" disabled={busy} onClick={()=>setTarget(store)}>Delete permanently</button></div>)}{error&&<p className="form-error" role="alert">{error}</p>}<DeleteStoreDialog store={target} onClose={()=>setTarget(null)} onBusy={value=>{setBusy(value);onBusy(value);}} onDeleted={choices=>{setStores(items=>items.filter(item=>item.id!==target?.id));onDeleted(choices);}} onFeedback={(message,failed)=>{if(failed)setError(message);else setNotice(message);}}/></details>;
}
