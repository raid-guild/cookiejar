import { createPublicClient, http } from 'viem';
import { address, network } from './config.js';
import { ERC20_ABI, SAFE_ABI } from './chain.js';

const publicClients=new Map();
function publicClient(chainId){
 const n=network(chainId);
 if(!publicClients.has(n.chainId))publicClients.set(n.chainId,createPublicClient({chain:{id:n.chainId,name:n.name,nativeCurrency:{name:'Ether',symbol:'ETH',decimals:18},rpcUrls:{default:{http:[n.rpc]}}},transport:http(n.rpc,{timeout:2500,retryCount:0})}));
 return publicClients.get(n.chainId);
}

/** Public balance is read from the configured Safe and token contracts. */
export function createPublicJarReader({rpcFor=publicClient,now=Date.now,maxEntries=200,maxActive=4,maxMisses=40,deadlineMs=20000}={}){
 const cache=new Map(),pending=new Map();let active=0,windowStart=now(),misses=0;
 function cached(key,work){
  if(pending.has(key))return pending.get(key);
  const time=now(),entry=cache.get(key);
  if(entry&&entry.expires>time){cache.delete(key);cache.set(key,entry);return entry.error?Promise.reject(entry.error):Promise.resolve(entry.value);}
  if(time-windowStart>=60000){windowStart=time;misses=0;}
  if(active>=maxActive||misses>=maxMisses){const error=new Error('Public jar reads are busy; retry shortly');error.status=429;return Promise.reject(error);}
  active++;misses++;
  const task=Promise.resolve().then(work);
  task.then(()=>{active--;},()=>{active--;});
  let timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{const error=new Error('Public chain read timed out; retry shortly');error.status=503;reject(error);},deadlineMs);});
  const result=Promise.race([task,deadline]).then(value=>{cache.set(key,{expires:now()+30000,value});return value;},error=>{cache.set(key,{expires:now()+7000,error});throw error;}).finally(()=>{clearTimeout(timer);pending.delete(key);while(cache.size>maxEntries)cache.delete(cache.keys().next().value);});
  pending.set(key,result);
  return result;
 }
 async function verifySafe(c,s){
  const code=await c.getCode({address:s});
  if(!code||code==='0x'){const error=new Error('Safe contract is not deployed on this network');error.status=404;throw error;}
  await c.readContract({address:s,abi:SAFE_ABI,functionName:'getOwners'});
 }
 function params(chainId,safe){const n=network(chainId),s=address(safe);return {n,s,key:`${n.chainId}:${s}`};}
 async function balance(chainId,safe){
  const {n,s,key}=params(chainId,safe);
  return cached(`balance:${key}`,async()=>{
   const c=rpcFor(n.chainId);await verifySafe(c,s);
   const [decimals,amount]=await Promise.all([
    c.readContract({address:n.usdc,abi:ERC20_ABI,functionName:'decimals'}),
    c.readContract({address:n.usdc,abi:ERC20_ABI,functionName:'balanceOf',args:[s]}),
   ]);
   if(Number(decimals)!==6)throw new Error('Configured token does not have six decimals');
   return {chainId:n.chainId,network:n.name,safe:s,token:n.usdc,tokenSymbol:n.tokenSymbol,decimals:6,balance:String(amount),explorer:n.explorer,fetchedAt:now()};
  });
 }
 return {balance};
}
