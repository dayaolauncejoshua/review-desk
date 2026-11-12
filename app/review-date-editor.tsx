'use client';
import {useState} from 'react';
import type {ReviewRow} from '@/lib/reviews';
type Api=<T>(path:string,data?:unknown,signal?:AbortSignal)=>Promise<T>;
export default function ReviewDateEditor({review,store,api,onBusy,onSaved}:{review:ReviewRow;store:string;api:Api;onBusy:(value:boolean)=>void;onSaved:(review:ReviewRow)=>void}){
 const [value,setValue]=useState(review.reviewed_at?.slice(0,10)||''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function save(){setBusy(true);onBusy(true);setError('');try{const result=await api<{changed:number;conflicts:number;missing:number}>('reviews/bulk?brand='+encodeURIComponent(store),{action:'date',items:[{id:review.id,version:review.version}],reviewedAt:value||null});if(result.conflicts||result.missing)throw Error('This review changed or was removed. Close it, refresh, and try again.');onSaved({...review,reviewed_at:value||null,version:review.version+(result.changed?1:0)});}catch(error){setError((error as Error).message);}finally{setBusy(false);onBusy(false);}}
 return <section className="review-date-editor" aria-label="Edit review date"><label>Review date<input aria-label="Review date" type="date" value={value} disabled={busy} onChange={e=>setValue(e.target.value)}/></label><div><button className="button compact" disabled={busy||!value} onClick={()=>setValue('')}>Clear date</button><button className="button compact primary" disabled={busy||value===(review.reviewed_at||'')} onClick={save}>{busy?'Saving…':'Save date'}</button></div><p className="helper">Use the date from the original customer feedback. Leave blank if unknown. Previous values remain in the activity log.</p>{error&&<p className="form-error" role="alert">{error}</p>}</section>;
}
