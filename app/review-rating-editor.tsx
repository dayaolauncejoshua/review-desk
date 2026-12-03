'use client';
import {useState} from 'react';
import {LoaderCircle, Star} from 'lucide-react';
import type {ReviewRow} from '@/lib/reviews';
type Api=<T>(path:string,data?:unknown,signal?:AbortSignal)=>Promise<T>;
export default function ReviewRatingEditor({review,store,api,disabled,onBusy,onSaved}:{review:ReviewRow;store:string;api:Api;disabled:boolean;onBusy:(value:boolean)=>void;onSaved:(review:ReviewRow)=>void}){
 const [rating,setRating]=useState(review.rating),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function save(){setBusy(true);onBusy(true);setError('');try{const result=await api<{review:ReviewRow}>('reviews/rating?brand='+encodeURIComponent(store),{id:review.id,version:review.version,rating});onSaved(result.review);}catch(error){setError((error as Error).message);}finally{setBusy(false);onBusy(false);}}
 return <section className="review-rating-editor" aria-label="Edit review rating" aria-busy={busy}><strong>Star rating</strong><div className="rating-editor-controls"><div className="rating-options" role="group" aria-label="Star rating">{[1,2,3,4,5].map(value=><button key={value} type="button" className="rating-option" aria-label={value+' star'+(value===1?'':'s')} aria-pressed={rating===value} disabled={disabled||busy} onClick={()=>{setRating(value);setError('');}}><Star size={24} fill={value<=rating?'currentColor':'none'}/></button>)}</div><span>{rating} / 5</span><button className="button compact primary" disabled={disabled||busy||rating===review.rating} onClick={save}>{busy?<><LoaderCircle size={16} className="spin"/>Saving…</>:'Save rating'}</button></div><p className="helper">Use the rating from the original feedback. Previous ratings remain in activity.{review.status==='approved'?' Saved changes update the published rating.':''}</p>{error&&<p className="form-error" role="alert">{error}</p>}</section>;
}
