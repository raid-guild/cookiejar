import {useEffect,useRef,useState} from 'react';
import {isAddress} from 'viem';

export type PublicJarBalance={chainId:number;safe:string;tokenSymbol:string;balance:string;fetchedAt:number};
type Resource<T>={data:T|null;loading:boolean;error:string;key:string};
const empty=<T,>():Resource<T>=>({data:null,loading:false,error:'',key:''});
export function isCurrentPublicJarRequest(request:number,latest:number,key:string,selected:string,live:boolean){return request===latest&&key===selected&&live;}
export function usePublicJar(chainId:number,safe:string,live:boolean){
 const [balance,setBalance]=useState<Resource<PublicJarBalance>>(empty);
 const [tick,setTick]=useState(0),generation=useRef(0),lastRefresh=useRef(0);
 const key=live&&isAddress(safe)?`${chainId}:${safe.toLowerCase()}`:'';
 const keyRef=useRef(key);keyRef.current=key;
 const liveRef=useRef(live);liveRef.current=live;
 useEffect(()=>{
  const request=++generation.current;if(!key)return;
  const controller=new AbortController(),timer=window.setTimeout(()=>{
   const current=()=>isCurrentPublicJarRequest(request,generation.current,key,keyRef.current,liveRef.current);
   lastRefresh.current=Date.now();
   setBalance({data:null,loading:true,error:'',key});
   fetch(`/api/public/jar?chainId=${chainId}&safe=${safe.toLowerCase()}`,{signal:controller.signal,credentials:'omit'})
    .then(async response=>{const body=await response.json();if(!response.ok)throw new Error(body.error||'Public jar read failed');return body;})
    .then(data=>{if(current())setBalance({data,loading:false,error:'',key});})
    .catch(error=>{if(current()&&error.name!=='AbortError')setBalance({data:null,loading:false,error:error.message||'Public jar read failed',key});});
  },300);
  return()=>{window.clearTimeout(timer);controller.abort();generation.current++;};
 },[chainId,safe,key,tick]);
 useEffect(()=>{if(!key)return;const refresh=()=>{if(document.hidden||Date.now()-lastRefresh.current<15000)return;setTick(v=>v+1);};window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);return()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};},[key]);
 return {balance:balance.key===key?balance:empty<PublicJarBalance>(),refresh:()=>setTick(v=>v+1)};
}
