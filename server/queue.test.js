import test from 'node:test';
import assert from 'node:assert/strict';
import { hashTypedData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { buildQueuedTransaction, encodeMultiSend, getNextNonce, matchesQueueTransaction, queueRequest, typedTransaction, verifyQueueSignature } from './queue.js';

const safe='0x11684575ffeed0ff0c3ef54b3a02bdee36abe3d0';
const calls=[{to:safe,value:'0',data:'0x12345678'},{to:'0x691f59471bfd2b7d639dcf74671a2d648ed1e331',value:'0',data:'0xabcdef'}];
const account=privateKeyToAccount('0x'+'11'.repeat(32));

test('multiSend serializes ordered CALLs with exact zero value and length',()=>{
 const data=encodeMultiSend(calls).slice(2);
 assert.equal(data.slice(0,2),'00');
 assert.equal(data.slice(2,42),safe.slice(2));
 assert.equal(BigInt('0x'+data.slice(42,106)),0n);
 assert.equal(BigInt('0x'+data.slice(106,170)),4n);
 assert.equal(data.slice(170,178),'12345678');
 assert.equal(data.slice(178,180),'00');
 assert.throws(()=>encodeMultiSend([{...calls[0],value:'1'}]),/Unsupported/);
});

test('next nonce skips pending queue and fails closed on malformed results',async()=>{
 const rpcClient={readContract:async()=>4n};
 const query=async path=>{assert.match(path,/safes=0x11684575ffeed0ff0c3ef54b3a02bdee36abe3d0%3A100/);return {count:1,results:[{safe,chainId:100,nonce:'9'}]};};
 assert.equal(await getNextNonce(100,safe,{rpcClient,request:query}),10n);
 await assert.rejects(getNextNonce(100,safe,{rpcClient,request:async()=>({count:1,results:[]})}),/incomplete/);
 await assert.rejects(getNextNonce(100,safe,{rpcClient,request:async()=>{throw new Error('offline');}}),/offline/);
});

test('Safe transaction hash is checked onchain and signature is owner bound',async()=>{
 let checked=0;
 const state={safe,chainId:100,safeVersion:'1.5.0'};
 const rpcClient={getCode:async()=> '0x1234',readContract:async({functionName,args})=>{if(functionName==='nonce')return 2n;if(functionName==='getTransactionHash'){checked++;const tx={to:args[0],value:'0',data:args[2],operation:args[3],safeTxGas:'0',baseGas:'0',gasPrice:'0',gasToken:args[7],refundReceiver:args[8],nonce:String(args[9])};return hashTypedData(typedTransaction(100,safe,tx));}throw new Error(functionName);}};
 const built=await buildQueuedTransaction(state,{transactions:calls},{rpcClient,request:async()=>({count:0,results:[]})});
 assert.equal(checked,1);assert.equal(built.tx.nonce,'2');assert.equal(built.tx.operation,1);assert.equal(built.tx.to.toLowerCase(),'0x9641d764fc13c8b624c04430c7356c1c7c8102e2');
 const sig=await account.signTypedData(typedTransaction(100,safe,built.tx));
 await verifyQueueSignature(100,safe,built.tx,sig,account.address);
 await assert.rejects(verifyQueueSignature(100,safe,built.tx,sig,'0x2222222222222222222222222222222222222222'),/does not match/);
 await assert.rejects(buildQueuedTransaction(state,{transactions:calls},{rpcClient:{...rpcClient,readContract:async({functionName})=>functionName==='nonce'?2n:'0x'+'00'.repeat(32)},request:async()=>({count:0,results:[]})}),/does not match onchain/);
});

test('queue recovery rejects any hash, Safe, or chain mismatch',()=>{
 const draft={tx_hash:'0x'+'ab'.repeat(32),safe_address:safe,chain_id:100};
 const value={safeTxHash:draft.tx_hash,safe,chainId:'100'};
 assert.equal(matchesQueueTransaction(value,draft),true);
 assert.equal(matchesQueueTransaction({...value,safeTxHash:'0x'+'cd'.repeat(32)},draft),false);
 assert.equal(matchesQueueTransaction({...value,safe:'0x2222222222222222222222222222222222222222'},draft),false);
 assert.equal(matchesQueueTransaction({...value,chainId:1},draft),false);
 assert.equal(matchesQueueTransaction({},draft),false);
});

test('Safe queue timeout covers a response whose body stalls after headers',async()=>{
 const fetchFn=async(_url,{signal})=>new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"count":'));signal.addEventListener('abort',()=>controller.error(new DOMException('aborted','AbortError')));}}),{status:200});
 await assert.rejects(queueRequest('/queue',{fetchFn,timeoutMs:20,apiKey:null}),/timed out/);
});
