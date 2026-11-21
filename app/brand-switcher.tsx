'use client';
import {ChevronDown} from 'lucide-react';
import type {StoreChoice} from './store-controls';
export default function BrandSwitcher({stores,value,busy,onSwitch}:{stores:StoreChoice[];value:string;busy:boolean;onSwitch:(value:string)=>void}){
 const active=stores.find(s=>s.id===value),family=active?.brand_family||'Lexar';
 const families=[...new Set(stores.map(s=>s.brand_family||'Lexar'))].sort((a,b)=>a.localeCompare(b));
 const choices=stores.filter(s=>(s.brand_family||'Lexar')===family);
 return <div className="brand-picker"><label>Brand<div className="brand-picker-field"><select aria-label="Active brand" value={family} disabled={busy} onChange={e=>{const next=stores.find(s=>(s.brand_family||'Lexar')===e.target.value);if(next)onSwitch(next.id);}}>{families.map(name=><option key={name}>{name}</option>)}</select><ChevronDown size={16}/></div></label><label>Store<div className="brand-picker-field"><select aria-label="Brand store" value={value} disabled={busy} onChange={e=>onSwitch(e.target.value)}>{choices.map(store=><option value={store.id} key={store.id}>{store.name}</option>)}</select><ChevronDown size={16}/></div></label><small title={active?.domain}>{active?.domain}</small></div>;
}
