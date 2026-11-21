'use client';
import {useState} from 'react';
import type {ReviewRow} from '@/lib/reviews';
type Api=<T>(path:string,data?:unknown,signal?:AbortSignal)=>Promise<T>;
export default function ReviewContentEditor({review,store,api,disabled,onBusy,onSaved,sampleMode}:{review:ReviewRow;store:string;api:Api;disabled:boolean;onBusy:(value:boolean)=>void;onSaved:(review:ReviewRow)=>void;sampleMode:boolean}){
 const [editing,setEditing]=useState(false),[text,setText]=useState(review.body),[busy,setBusy]=useState(false),[error,setError]=useState('');
 if(!sampleMode&&!['import','fictional_preview'].includes(review.source))return null;
 async function save(){setBusy(true);onBusy(true);setError('');try{const result=await api<{review:ReviewRow}>('reviews/edit?brand='+encodeURIComponent(store),{id:review.id,version:review.version,text});onSaved(result.review);}catch(error){setError((error as Error).message);}finally{setBusy(false);onBusy(false);}}
 if(!editing)return <button className="button compact" disabled={disabled} onClick={()=>setEditing(true)}>Edit review text</button>;
 return <section className="review-content-editor" aria-label="Edit imported review text"><label>Review text<textarea aria-label="Review text" rows={7} maxLength={10000} value={text} disabled={busy||disabled} onChange={e=>setText(e.target.value)}/></label><p className="helper">Correct the imported text using the original feedback. Previous text remains in the activity log. {review.status==='approved'?'Saved edits also update the published review. ':''}{review.source==='fictional_preview'?'The fictional-preview label is retained.':''}</p><div className="detail-actions"><button className="button" disabled={busy||disabled} onClick={()=>{setText(review.body);setEditing(false);setError('');}}>Cancel edit</button><button className="button primary" disabled={busy||disabled||text.trim().length<3||text===review.body} onClick={save}>{busy?'Saving…':'Save review text'}</button></div>{error&&<p className="form-error" role="alert">{error}</p>}</section>;
}
export function ReviewTextChange({detail}:{detail:string|null}){
 let change:{before:string;after:string};try{change=JSON.parse(detail||'');if(typeof change.before!=='string'||typeof change.after!=='string')return null;}catch{return null;}
 return <details className="review-text-history"><summary>View text change</summary><strong>Previous text</strong><p>{change.before}</p><strong>Saved text</strong><p>{change.after}</p></details>;
}
