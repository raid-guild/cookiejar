import {useCallback,useEffect,useRef,useState} from 'react';
import {isAddress} from 'viem';

export type Entry={id:string;chain_id:number;safe_address:string;spender:string;recipient:string;amount_units:string;reason:string|null;reasonVisible:boolean;status:string;tx_hash:string|null;created_at:number};
type HistoryState={key:string;records:Entry[];error:string;loading:boolean};
const initial:HistoryState={key:'',records:[],error:'',loading:false};
export function historyViewerMatches(viewer:string|null,account:string|null){return viewer?.toLowerCase()===account?.toLowerCase()&&(viewer===null)===(account===null);}
export function historyCredentials(account:string|null):RequestCredentials{return account?'include':'omit';}
export function isCurrentHistoryRequest(request:number,latest:number,key:string,selected:string){return request===latest&&key===selected;}
export async function readJarHistory(chainId:number,safe:string,account:string|null,signal:AbortSignal,fetcher:typeof fetch=fetch):Promise<Entry[]>{
 const response=await fetcher(`/api/history?chainId=${chainId}&safe=${safe.toLowerCase()}`,{credentials:historyCredentials(account),signal});
 const body=await response.json();
 if(!response.ok)throw new Error(body.error||'Records could not be loaded');
 if(!historyViewerMatches(body.viewer,account))throw new Error('Wallet session changed. Reconnect to view private records.');
 return body.records;
}
export function useJarHistory(chainId:number,safe:string,account:string|null,authEpoch:number,live:boolean){
 const key=live&&isAddress(safe)?`${chainId}:${safe.toLowerCase()}:${account?.toLowerCase()||'guest'}:${authEpoch}`:'';
 const currentKey=useRef(key);currentKey.current=key;
 const generation=useRef(0);
 const [state,setState]=useState<HistoryState>(initial),[tick,setTick]=useState(0);
 useEffect(()=>{
  const request=++generation.current;
  if(!key)return;
  const controller=new AbortController();
  setState({key,records:[],error:'',loading:true});
  const timer=window.setTimeout(()=>{
   readJarHistory(chainId,safe,account,controller.signal)
    .then(records=>{
     if(!isCurrentHistoryRequest(request,generation.current,key,currentKey.current))return;
     setState({key,records,error:'',loading:false});
    })
    .catch(error=>{if(isCurrentHistoryRequest(request,generation.current,key,currentKey.current)&&error.name!=='AbortError')setState({key,records:[],error:error.message||'Records could not be loaded',loading:false});});
  },100);
  return()=>{window.clearTimeout(timer);controller.abort();generation.current++;};
 },[key,chainId,safe,account,tick]);
 const refresh=useCallback(()=>setTick(v=>v+1),[]);
 return {...(state.key===key?state:initial),refresh};
}
