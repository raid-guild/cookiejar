import { createPublicClient, http, parseAbiItem } from 'viem';
import { address, network } from './config.js';
import { ERC20_ABI, SAFE_ABI } from './chain.js';

const transferEvent=parseAbiItem('event Transfer(address indexed from,address indexed to,uint256 value)');
const MAX_ROWS=20,CHUNK=5000n;
const lookback=id=>id===100||id===8453?20000n:10000n;
const lower=value=>String(value).toLowerCase();
const publicClients=new Map();
function publicClient(chainId){
 const n=network(chainId);
 if(!publicClients.has(n.chainId))publicClients.set(n.chainId,createPublicClient({chain:{id:n.chainId,name:n.name,nativeCurrency:{name:'Ether',symbol:'ETH',decimals:18},rpcUrls:{default:{http:[n.rpc]}}},transport:http(n.rpc,{timeout:2500,retryCount:0})}));
 return publicClients.get(n.chainId);
}

/** Public data is assembled only from configured contracts and onchain logs. */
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
 async function activity(chainId,safe){
  const {n,s,key}=params(chainId,safe);
  return cached(`activity:${key}`,async()=>{
   const c=rpcFor(n.chainId);await verifySafe(c,s);
   const decimals=await c.readContract({address:n.usdc,abi:ERC20_ABI,functionName:'decimals'});
   if(Number(decimals)!==6)throw new Error('Configured token does not have six decimals');
   const head=await c.getBlockNumber(),oldest=head>=lookback(n.chainId)-1n?head-lookback(n.chainId)+1n:0n;
   const rows=[],seen=new Set();let next=head,partial=false,scanError=null,scannedFrom=null;
   while(next>=oldest&&rows.length<MAX_ROWS){
    const from=next>=CHUNK-1n?next-CHUNK+1n:0n,fromBlock=from<oldest?oldest:from;
    let outgoing,incoming;
    try{
     [outgoing,incoming]=await Promise.all([
      c.getLogs({address:n.usdc,event:transferEvent,args:{from:s},fromBlock,toBlock:next}),
      c.getLogs({address:n.usdc,event:transferEvent,args:{to:s},fromBlock,toBlock:next}),
     ]);
    }catch{partial=true;scanError='Some recent blocks could not be read. Try again later.';break;}
    scannedFrom=fromBlock;
    for(const log of [...outgoing,...incoming]){
     const fromAddress=log.args?.from,toAddress=log.args?.to,value=log.args?.value;
     if(log.removed||lower(log.address)!==lower(n.usdc)||typeof fromAddress!=='string'||typeof toAddress!=='string'||typeof value!=='bigint'||typeof log.transactionHash!=='string'||log.logIndex==null||log.blockNumber==null||log.blockNumber<fromBlock||log.blockNumber>next||(![fromAddress,toAddress].some(x=>lower(x)===s)))continue;
     const id=`${lower(log.transactionHash)}:${String(log.logIndex)}`;if(seen.has(id))continue;seen.add(id);
     rows.push({from:fromAddress,to:toAddress,amountUnits:String(value),direction:lower(fromAddress)===s&&lower(toAddress)===s?'self':lower(fromAddress)===s?'out':'in',blockNumber:String(log.blockNumber),transactionHash:log.transactionHash,logIndex:Number(log.logIndex),explorerUrl:`${n.explorer}${log.transactionHash}`});
    }
    if(fromBlock===0n)break;
    next=fromBlock-1n;
   }
   rows.sort((a,b)=>BigInt(a.blockNumber)===BigInt(b.blockNumber)?b.logIndex-a.logIndex:BigInt(a.blockNumber)>BigInt(b.blockNumber)?-1:1);
   const transfers=rows.slice(0,MAX_ROWS).map(({logIndex,...row})=>row);
   const scannedTo=head;
   return {chainId:n.chainId,network:n.name,safe:s,token:n.usdc,tokenSymbol:n.tokenSymbol,transfers,scannedFrom:scannedFrom===null?null:String(scannedFrom),scannedTo:String(scannedTo),partial,scanError,windowStart:String(oldest),limited:rows.length>=MAX_ROWS||(!partial&&scannedFrom!==null&&scannedFrom>oldest),explorerUrl:`https://app.safe.global/transactions/history?safe=${n.safePrefix}:${s}`,fetchedAt:now()};
  });
 }
 return {balance,activity};
}
