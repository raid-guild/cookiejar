import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFunctionData, encodeEventTopics, encodeAbiParameters } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { MODULE_ABI, ERC20_ABI, verifyObserved, typedTransfer } from './chain.js';
import { network, MODULE } from './config.js';
const A='0x1111111111111111111111111111111111111111',C='0x3333333333333333333333333333333333333333',T='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',Z='0x0000000000000000000000000000000000000000',H='0x'+'a'.repeat(64);
const signer=privateKeyToAccount('0x'+'1'.repeat(64)),B=signer.address;
const rec={chainId:1,safe:A,spender:B,recipient:C,token:T,module:MODULE,amount:'5000000',nonce:'3'};
const sig=await signer.signTypedData(typedTransfer(rec));
const makeInput=(signature=sig,nonceAmount=5000000n)=>encodeFunctionData({abi:MODULE_ABI,functionName:'executeAllowanceTransfer',args:[A,T,C,nonceAmount,Z,0n,B,signature]});
const eventLog={address:MODULE,topics:encodeEventTopics({abi:MODULE_ABI,eventName:'ExecuteAllowanceTransfer',args:{safe:A}}),data:encodeAbiParameters([{type:'address'},{type:'address'},{type:'address'},{type:'uint96'},{type:'uint16'}],[B,T,C,5000000n,3])};
const transferLog={address:T,topics:encodeEventTopics({abi:ERC20_ABI,eventName:'Transfer',args:{from:A,to:C}}),data:encodeAbiParameters([{type:'uint256'}],[5000000n])};
const tx={hash:H,from:B,to:MODULE,input:makeInput()};
const receipt={transactionHash:H,status:'success',logs:[eventLog,transferLog]};
test('valid typed transfer confirms only after two blocks',async()=>{assert.deepEqual(await verifyObserved({record:rec,tx,receipt,confirmations:2}),{status:'confirmed'});assert.deepEqual(await verifyObserved({record:rec,tx,receipt,confirmations:1}),{status:'confirming'});});
test('nonce race invalidates typed signature and rejects mismatched event',async()=>{assert.equal((await verifyObserved({record:{...rec,nonce:'4'},tx,receipt,confirmations:2})).status,'failed');const wrong=await signer.signTypedData(typedTransfer({...rec,nonce:'4'}));assert.equal((await verifyObserved({record:rec,tx:{...tx,input:makeInput(wrong)},receipt,confirmations:2})).status,'failed');});
test('rejects unrelated transaction sender, target, amount and malformed signature',async()=>{for(const altered of [{from:A},{to:C},{input:makeInput(sig,4000000n)},{input:makeInput('0x12')}]){assert.equal((await verifyObserved({record:rec,tx:{...tx,...altered},receipt,confirmations:2})).status,'failed');}});
test('requires module and token events including nonce',async()=>{assert.equal((await verifyObserved({record:rec,tx,receipt:{...receipt,logs:[eventLog]},confirmations:2})).status,'failed');assert.equal((await verifyObserved({record:rec,tx,receipt:{...receipt,status:'reverted'},confirmations:2})).status,'failed');});
test('direct approved spender needs no transfer signature but still needs exact transfer evidence',async()=>{
 const direct={...tx,input:makeInput('0x')};
 assert.equal((await verifyObserved({record:rec,tx:direct,receipt,confirmations:1})).status,'confirming');
 assert.equal((await verifyObserved({record:rec,tx:direct,receipt,confirmations:2})).status,'confirmed');
 for(const altered of [{from:C},{to:C},{input:makeInput('0x',4000000n)},{input:makeInput('0x1234')}])assert.equal((await verifyObserved({record:rec,tx:{...direct,...altered},receipt,confirmations:2})).status,'failed');
 assert.equal((await verifyObserved({record:rec,tx:direct,receipt:{...receipt,logs:[eventLog]},confirmations:2})).status,'failed');
});
test('direct successful transfer with changed nonce is explicitly marked executed',async()=>{
 const wrongNonceEvent={...eventLog,data:encodeAbiParameters([{type:'address'},{type:'address'},{type:'address'},{type:'uint96'},{type:'uint16'}],[B,T,C,5000000n,4])};
 const directTx={...tx,input:makeInput('0x')},mismatchedReceipt={...receipt,logs:[wrongNonceEvent,transferLog]};
 assert.equal((await verifyObserved({record:rec,tx:directTx,receipt:mismatchedReceipt,confirmations:1})).status,'confirming');
 const result=await verifyObserved({record:rec,tx:directTx,receipt:mismatchedReceipt,confirmations:2});
 assert.equal(result.status,'executed_unmatched');assert.match(result.error,/Funds were sent; do not submit again/);
});
test('direct transfer rejects changed Safe, token, recipient, delegate, and reimbursement',async()=>{
 const base=[A,T,C,5000000n,Z,0n,B,'0x'];
 for(const [index,replacement] of [[0,C],[1,C],[2,A],[4,T],[5,1n],[6,A]]){
  const args=[...base];args[index]=replacement;
  const altered={...tx,input:encodeFunctionData({abi:MODULE_ABI,functionName:'executeAllowanceTransfer',args})};
  assert.equal((await verifyObserved({record:rec,tx:altered,receipt,confirmations:2})).status,'failed');
 }
});
test('only configured networks resolve',()=>{assert.equal(network(100).tokenSymbol,'USDC.e');assert.throws(()=>network(42161),/Unsupported/);});
