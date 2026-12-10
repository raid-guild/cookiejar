import test from 'node:test';
import assert from 'node:assert/strict';
import {completeDirectPayment,paymentFailureMessage} from './directPayment';

const account='0x1111111111111111111111111111111111111111';
const record={safe:'0x2222222222222222222222222222222222222222',token:'0x3333333333333333333333333333333333333333',recipient:'0x4444444444444444444444444444444444444444',amountUnits:'5000000',spender:account,module:'0x5555555555555555555555555555555555555555',nonce:'2'};
function workflow(overrides:Record<string,any>={}){
 const calls:string[]=[];
 const args={message:'Signed reason',signer:account,
  signReason:async(_message:string,_signer:string)=>{calls.push('personal_sign');return '0xsigned';},
  saveReason:async(_signature:string)=>{calls.push('saveReason');return record;},
  afterReason:()=>calls.push('afterReason'),
  recheck:async()=>{calls.push('recheck');},
  verifyWallet:async()=>{calls.push('verifyWallet');},
  simulate:async(call:any)=>{calls.push('simulate');assert.equal(call[7],'0x');assert.equal(call[3],5000000n);return {to:record.module,call};},
  write:async()=>{calls.push('writeContract');return '0x'+'a'.repeat(64);},
  onSubmissionAttempt:()=>calls.push('attempted'),onStep:(step:string)=>calls.push(step),...overrides};
 return {calls,args};
}
test('direct payment requests one reason signature and one transaction approval',async()=>{
 const {calls,args}=workflow();const result=await completeDirectPayment(args);
 assert.equal(result.txHash,'0x'+'a'.repeat(64));
 assert.deepEqual(calls,['reason','personal_sign','saveReason','afterReason','recheck','transfer','verifyWallet','simulate','verifyWallet','attempted','writeContract','submitted']);
 assert.equal(calls.filter(x=>x==='personal_sign').length,1);
 assert.equal(calls.filter(x=>x==='writeContract').length,1);
});
test('simulation failure cannot be mistaken for uncertain transaction submission',async()=>{
 let attempted=false;
 const {args}=workflow({simulate:async()=>{throw new Error('Simulation reverted');},onSubmissionAttempt:()=>{attempted=true;}});
 await assert.rejects(completeDirectPayment(args),/Simulation reverted/);assert.equal(attempted,false);
});
test('wallet cancellation and uncertain write are distinguishable',async()=>{
 let attempted=false;
 const {args}=workflow({write:async()=>{throw Object.assign(new Error('Rejected'),{code:4001});},onSubmissionAttempt:()=>{attempted=true;}});
 await assert.rejects(completeDirectPayment(args),{code:4001});assert.equal(attempted,true);
 attempted=false;
 const second=workflow({write:async()=>{throw new Error('RPC timed out');},onSubmissionAttempt:()=>{attempted=true;}});
 await assert.rejects(completeDirectPayment(second.args),/RPC timed out/);assert.equal(attempted,true);
});

test('payment error text distinguishes cancelled approval, preflight failure, and unknown submission',()=>{
 assert.match(paymentFailureMessage(Object.assign(new Error('rejected'),{code:4001}),{submissionAttempted:true,txHash:null}),/cancelled.*No transaction was submitted/);
 assert.equal(paymentFailureMessage(new Error('Simulation reverted'),{submissionAttempted:false,txHash:null}),'Simulation reverted');
 assert.match(paymentFailureMessage(new Error('RPC timed out'),{submissionAttempted:true,txHash:null}),/result is unknown/);
 assert.match(paymentFailureMessage(new Error('API unavailable'),{submissionAttempted:true,txHash:'0x'+'a'.repeat(64)}),/Transaction submitted/);
});
