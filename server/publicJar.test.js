import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicJarReader} from './publicJar.js';
import {network} from './config.js';
const safe='0x1111111111111111111111111111111111111111',other='0x2222222222222222222222222222222222222222';
const hash='0x'+'a'.repeat(64);
function mockClient({logs=()=>[],head=20000n}={}){
 const calls=[];
 const rpc={calls,getCode:async()=> '0x01',readContract:async({functionName})=>functionName==='getOwners'?[safe]:functionName==='decimals'?6:123000000n,getBlockNumber:async()=>head,getLogs:async input=>{calls.push(input);return logs(input);}};
 return rpc;
}
const log=(from,to,value,index=0n)=>({address:network(100).usdc,args:{from,to,value},transactionHash:hash,logIndex:index,blockNumber:20000n,removed:false});
test('public balance does not need module or a wallet; input scope is fixed',async()=>{
 const rpc=mockClient(),reader=createPublicJarReader({rpcFor:()=>rpc});
 const value=await reader.balance(100,safe);
 assert.equal(value.balance,'123000000');assert.equal(value.token,network(100).usdc);
 assert.deepEqual(Object.keys(value).sort(),['balance','chainId','decimals','explorer','fetchedAt','network','safe','token','tokenSymbol'].sort());
 await assert.rejects(reader.balance(42161,safe),/Unsupported/);
 await assert.rejects(reader.activity(100,'bad'),/Invalid/);
});
test('public activity merges incoming, outgoing and self transfers once and limits logs',async()=>{
 const rpc=mockClient({logs:({args})=>args.from?[log(safe,other,1000000n),log(safe,safe,2000000n,1n)]:[log(other,safe,3000000n,2n),log(safe,safe,2000000n,1n)]});
 const reader=createPublicJarReader({rpcFor:()=>rpc});const data=await reader.activity(100,safe);
 assert.equal(data.transfers.length,3);assert.deepEqual(data.transfers.map(x=>x.direction),['in','self','out']);
 assert.equal(data.transfers[0].from,other);assert.equal(data.transfers[0].to,safe);
 assert.equal(data.scannedFrom,'1');assert.equal(data.scannedTo,'20000');assert.equal(data.partial,false);
 assert.equal(rpc.calls.length,8);
 for(const call of rpc.calls){assert.equal(call.address,network(100).usdc);assert(call.toBlock-call.fromBlock<5000n);}
});
test('partial activity and removed or unrelated logs never claim a complete empty scan',async()=>{
 const rpc=mockClient({logs:input=>{if(input.fromBlock<15001n)throw Error('upstream limit');return [log(safe,other,1n),{...log(safe,other,2n,4n),removed:true},{...log(safe,other,3n,5n),address:other}];}});
 const data=await createPublicJarReader({rpcFor:()=>rpc}).activity(100,safe);
 assert.equal(data.partial,true);assert.equal(data.scannedFrom,'15001');assert.equal(data.transfers.length,1);assert.match(data.scanError,/could not be read/);
});
test('failure on first log chunk reports no scanned blocks',async()=>{
 const rpc=mockClient({logs:()=>{throw Error('RPC limit');}});
 const data=await createPublicJarReader({rpcFor:()=>rpc}).activity(100,safe);
 assert.equal(data.partial,true);assert.equal(data.scannedFrom,null);assert.deepEqual(data.transfers,[]);
 assert.match(data.scanError,/could not be read/);
});
test('cache deduplicates, expires, bounds misses, and recovers after failure TTL',async()=>{
 let time=0,reads=0;let resolve;
 const rpc=mockClient();rpc.getCode=()=>{reads++;return new Promise(r=>{resolve=r;});};
 const reader=createPublicJarReader({rpcFor:()=>rpc,now:()=>time,maxActive:1,maxMisses:1});
 const first=reader.balance(100,safe),same=reader.balance(100,safe);
 await Promise.resolve();assert.equal(reads,1);
 time=31000;
 const stillPending=reader.balance(100,safe);
 assert.equal(reads,1);
 await assert.rejects(reader.balance(100,other),e=>e.status===429);
 resolve('0x01');await Promise.all([first,same,stillPending]);assert.equal(reads,1);
 time=62000;const next=reader.balance(100,safe);await Promise.resolve();resolve('0x01');await next;assert.equal(reads,2);
 await assert.rejects(reader.balance(100,other),e=>e.status===429);
});

test('deadline returns bounded error while an unsettled read still owns its concurrency slot',async()=>{
 const rpc=mockClient();rpc.getCode=()=>new Promise(()=>{});
 const reader=createPublicJarReader({rpcFor:()=>rpc,maxActive:1,deadlineMs:5});
 await assert.rejects(reader.balance(100,safe),e=>e.status===503);
 await assert.rejects(reader.balance(100,other),e=>e.status===429);
});

test('failed public reads are cached briefly and an evicted jar is read again',async()=>{
 let time=0,reads=0;const rpc=mockClient();rpc.getCode=async()=>{reads++;if(reads===1)throw new Error('RPC offline');return '0x01';};
 const reader=createPublicJarReader({rpcFor:()=>rpc,now:()=>time,maxEntries:1,maxMisses:10});
 await assert.rejects(reader.balance(100,safe),/RPC offline/);
 await assert.rejects(reader.balance(100,safe),/RPC offline/);assert.equal(reads,1);
 time=8000;await reader.balance(100,safe);assert.equal(reads,2);
 await reader.balance(100,other);assert.equal(reads,3);
 await reader.balance(100,safe);assert.equal(reads,4);
});
