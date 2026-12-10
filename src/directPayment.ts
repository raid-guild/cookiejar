/** Direct Allowance Module transfers authenticate the approved spender through msg.sender. */
export type DirectRecord = {safe:string;token:string;recipient:string;amountUnits:string;spender:string;module:string;nonce:string};
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;
export type DirectTransferCall = readonly [string,string,string,bigint,typeof ZERO_ADDRESS,0n,string,'0x'];

export function paymentFailureMessage(error:unknown,{submissionAttempted,txHash}:{submissionAttempted:boolean;txHash:string|null}):string{
  if(txHash)return 'Transaction submitted, but CookieJar could not finish updating its record. Check the transaction and Activity before trying again.';
  const candidate=error as {code?:number;data?:{code?:number};message?:string}|null;
  if(candidate?.code===4001||candidate?.data?.code===4001)return 'Wallet request cancelled. No transaction was submitted.';
  if(submissionAttempted)return 'The transaction result is unknown. Check your wallet and Activity before trying again.';
  return candidate?.message||'Could not complete the payment. Check Activity before trying again.';
}

export async function completeDirectPayment<T extends DirectRecord,R>({
  message,signer,signReason,saveReason,afterReason,recheck,verifyWallet,simulate,write,onSubmissionAttempt,onStep,
}:{
  message:string;signer:string;
  signReason:(message:string,signer:string)=>Promise<string>;
  saveReason:(signature:string)=>Promise<T>;
  afterReason:(record:T)=>void;
  recheck:(record:T)=>Promise<void>;
  verifyWallet:()=>Promise<void>;
  simulate:(call:DirectTransferCall,record:T)=>Promise<R>;
  write:(request:R)=>Promise<string>;
  onSubmissionAttempt:()=>void;
  onStep:(step:'reason'|'transfer'|'submitted')=>void;
}):Promise<{record:T;txHash:string}>{
  onStep('reason');
  const reasonSignature=await signReason(message,signer);
  const record=await saveReason(reasonSignature);
  if(record.spender.toLowerCase()!==signer.toLowerCase())throw new Error('Record spender does not match the connected wallet');
  afterReason(record);
  await recheck(record);
  onStep('transfer');
  await verifyWallet();
  const call=[record.safe,record.token,record.recipient,BigInt(record.amountUnits),ZERO_ADDRESS,0n,signer,'0x'] as const;
  const request=await simulate(call,record);
  await verifyWallet();
  onSubmissionAttempt();
  const txHash=await write(request);
  onStep('submitted');
  return {record,txHash};
}
