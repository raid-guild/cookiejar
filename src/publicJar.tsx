import React,{useEffect,useRef,useState} from 'react';
import {formatUnits,isAddress} from 'viem';

export type PublicJarBalance={chainId:number;safe:string;tokenSymbol:string;balance:string;fetchedAt:number};
export type PublicTransfer={from:string;to:string;amountUnits:string;direction:'in'|'out'|'self';blockNumber:string;transactionHash:string;explorerUrl:string};
export type PublicJarActivity={chainId:number;safe:string;tokenSymbol:string;transfers:PublicTransfer[];scannedFrom:string|null;scannedTo:string;partial:boolean;scanError:string|null;limited:boolean;explorerUrl:string};
type Resource<T>={data:T|null;loading:boolean;error:string;key:string};
const empty=<T,>():Resource<T>=>({data:null,loading:false,error:'',key:''});
export function isCurrentPublicJarRequest(request:number,latest:number,key:string,selected:string,live:boolean){return request===latest&&key===selected&&live;}
export function usePublicJar(chainId:number,safe:string,live:boolean){
 const [balance,setBalance]=useState<Resource<PublicJarBalance>>(empty);
 const [activity,setActivity]=useState<Resource<PublicJarActivity>>(empty);
 const [tick,setTick]=useState(0),generation=useRef(0),lastRefresh=useRef(0);
 const key=live&&isAddress(safe)?`${chainId}:${safe.toLowerCase()}`:'';
 const keyRef=useRef(key);keyRef.current=key;
 const liveRef=useRef(live);liveRef.current=live;
 useEffect(()=>{
  const request=++generation.current;if(!key)return;
  const controller=new AbortController(),timer=window.setTimeout(()=>{
   const current=()=>isCurrentPublicJarRequest(request,generation.current,key,keyRef.current,liveRef.current);
   lastRefresh.current=Date.now();
   for(const [resource,update] of [['',setBalance],['/activity',setActivity]] as const){
    update({data:null,loading:true,error:'',key});
    fetch(`/api/public/jar${resource}?chainId=${chainId}&safe=${safe.toLowerCase()}`,{signal:controller.signal})
     .then(async response=>{const body=await response.json();if(!response.ok)throw new Error(body.error||'Public jar read failed');return body;})
     .then(data=>{if(current())(update as (value:any)=>void)({data,loading:false,error:'',key});})
     .catch(error=>{if(current()&&error.name!=='AbortError')(update as (value:any)=>void)({data:null,loading:false,error:error.message||'Public jar read failed',key});});
   }
  },300);
  return()=>{window.clearTimeout(timer);controller.abort();generation.current++;};
 },[chainId,safe,key,tick]);
 useEffect(()=>{if(!key)return;const refresh=()=>{if(document.hidden||Date.now()-lastRefresh.current<15000)return;setTick(v=>v+1);};window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);return()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};},[key]);
 return {balance:balance.key===key?balance:empty<PublicJarBalance>(),activity:activity.key===key?activity:empty<PublicJarActivity>(),refresh:()=>setTick(v=>v+1)};
}
export function PublicOnchainActivity({resource,refresh}:{resource:Resource<PublicJarActivity>;refresh:()=>void}){
 const data=resource.data;
 return <section className="public-activity"><div className="activity-heading"><div><div className="section-label">03 / PUBLIC CHAIN DATA</div><h2>Recent onchain transfers</h2></div><button disabled={resource.loading} onClick={refresh}>{resource.loading?'LOADING…':'REFRESH'}</button></div><p>Recent {data?.tokenSymbol||'USDC'} transfers into or out of this Safe. This is a bounded blockchain view, not its full history or a list of CookieJar payments.</p>
 {resource.error&&<div role="alert" className="activity-error">{resource.error}</div>}
 {resource.loading&&<div role="status" className="empty">Loading recent transfers…</div>}
 {data&&<><p className="public-range">{data.scannedFrom===null?'Recent blocks could not be read':`Blocks ${data.scannedFrom}–${data.scannedTo}`}{data.partial?' · Partial scan':''}{data.limited?' · More transfers may exist':''}. <a href={data.explorerUrl} target="_blank" rel="noreferrer">OLDER ACTIVITY IN SAFE ↗</a></p>{data.scanError&&<div role="alert" className="activity-error">{data.scanError}</div>}<div className="public-transfer-list">{data.transfers.length?data.transfers.map((row,i)=><div className="public-transfer" key={`${row.transactionHash}:${i}`}><strong>{row.direction==='in'?'IN':row.direction==='out'?'OUT':'SELF'} · {formatUnits(BigInt(row.amountUnits),6)} {data.tokenSymbol}</strong><span>FROM <code title={row.from}>{row.from}</code></span><span>TO <code title={row.to}>{row.to}</code></span><span>BLOCK {row.blockNumber} · <a href={row.explorerUrl} target="_blank" rel="noreferrer">TRANSACTION ↗</a></span></div>):!data.partial?<div className="empty">No transfers found in the scanned blocks.</div>:null}</div></>}
 </section>;
}
