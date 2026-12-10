import { createPublicClient, http, parseAbi, decodeFunctionData, decodeEventLog, verifyTypedData } from 'viem';
import { network, MODULE, ZERO, address } from './config.js';

export const MODULE_ABI = parseAbi([
  'function VERSION() view returns (string)',
  'function getTokenAllowance(address safe,address delegate,address token) view returns (uint256[5])',
  'function delegates(address safe,uint48 index) view returns (address delegate,uint48 prev,uint48 next)',
  'function executeAllowanceTransfer(address safe,address token,address to,uint96 amount,address paymentToken,uint96 payment,address delegate,bytes signature)',
  'event ExecuteAllowanceTransfer(address indexed safe,address delegate,address token,address to,uint96 value,uint16 nonce)',
]);
export const SAFE_ABI = parseAbi(['function isModuleEnabled(address module) view returns (bool)', 'function getOwners() view returns (address[])']);
export const ERC20_ABI = parseAbi(['function balanceOf(address owner) view returns (uint256)', 'function decimals() view returns (uint8)', 'event Transfer(address indexed from,address indexed to,uint256 value)']);
const clients = new Map();
export function client(chainId) { const n = network(chainId); if (!clients.has(n.chainId)) clients.set(n.chainId, createPublicClient({ chain: { id:n.chainId, name:n.name, nativeCurrency:{name:'Ether',symbol:'ETH',decimals:18}, rpcUrls:{default:{http:[n.rpc]}} }, transport:http(n.rpc,{timeout:10000,retryCount:1}) })); return clients.get(n.chainId); }
export async function inspect(chainId, safe, delegate) {
  const n=network(chainId), c=client(chainId), s=address(safe), d=address(delegate);
  const [safeCode,moduleCode,tokenCode]=await Promise.all([c.getCode({address:s}),c.getCode({address:MODULE}),c.getCode({address:n.usdc})]);
  if (!safeCode || safeCode==='0x') throw new Error('Safe contract is not deployed on this network');
  if (!moduleCode || moduleCode==='0x') throw new Error('Approved Allowance Module v1.0.0 is not deployed on this network');
  if (!tokenCode || tokenCode==='0x') throw new Error('USDC is not deployed on this network');
  const [version,enabled,decimals,raw,delegateNode,balance]=await Promise.all([
    c.readContract({address:MODULE,abi:MODULE_ABI,functionName:'VERSION'}),
    c.readContract({address:s,abi:SAFE_ABI,functionName:'isModuleEnabled',args:[MODULE]}),
    c.readContract({address:n.usdc,abi:ERC20_ABI,functionName:'decimals'}),
    c.readContract({address:MODULE,abi:MODULE_ABI,functionName:'getTokenAllowance',args:[s,d,n.usdc]}),
    c.readContract({address:MODULE,abi:MODULE_ABI,functionName:'delegates',args:[s,BigInt(d)&((1n<<48n)-1n)]}),
    c.readContract({address:n.usdc,abi:ERC20_ABI,functionName:'balanceOf',args:[s]}),
  ]);
  if (version!=='1.0.0') throw new Error(`Allowance Module version ${version} is unsupported; v1.0.0 is required`);
  if (!enabled) throw new Error('The approved Allowance Module is not enabled on this Safe');
  if (decimals!==6) throw new Error('Configured USDC does not have six decimals');
  const [limit,spent,period,lastReset,nonce]=raw;
  const now=BigInt(Math.floor(Date.now()/60000));
  const nextReset=period>0n ? (lastReset+(period*((now-lastReset)/period+1n)))*60n : 0n;
  return { network:n.name, tokenSymbol:n.tokenSymbol, chainId:n.chainId, safe:s, spender:d, token:n.usdc, module:MODULE, delegateRegistered:delegateNode[0].toLowerCase()===d, limit:String(limit), spent:String(spent), remaining:String(limit>spent?limit-spent:0n), periodMinutes:String(period), nextReset:nextReset?Number(nextReset)*1000:null, nonce:String(nonce), balance:String(balance), explorer:n.explorer, safeUrl:`https://app.safe.global/home?safe=${n.safePrefix}:${s}` };
}
export async function isOwner(chainId,safe,account) { const owners=await client(chainId).readContract({address:address(safe),abi:SAFE_ABI,functionName:'getOwners'}); return owners.some(x=>x.toLowerCase()===address(account)); }
export const ALLOWANCE_TRANSFER_TYPES = { AllowanceTransfer: [
  { name:'safe',type:'address' }, { name:'token',type:'address' }, { name:'to',type:'address' },
  { name:'amount',type:'uint96' }, { name:'paymentToken',type:'address' },
  { name:'payment',type:'uint96' }, { name:'nonce',type:'uint16' },
] };
export function typedTransfer(record) { return { domain:{ chainId:Number(record.chain_id ?? record.chainId), verifyingContract:record.module_address ?? record.module }, types:ALLOWANCE_TRANSFER_TYPES, primaryType:'AllowanceTransfer', message:{ safe:record.safe_address ?? record.safe, token:record.token_address ?? record.token, to:record.recipient, amount:BigInt(record.amount_units ?? record.amount), paymentToken:ZERO, payment:0n, nonce:Number(record.nonce) } }; }
export async function verifyObserved({record,tx,receipt,confirmations=1}) {
  if (!tx || !receipt) return {status:'confirming'};
  const eq=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
  if (!eq(tx.from,record.spender)||!eq(tx.to,record.module)||!eq(receipt.transactionHash,tx.hash)) return {status:'failed',error:'Transaction sender or module does not match'};
  let call;
  try { call=decodeFunctionData({abi:MODULE_ABI,data:tx.input}); } catch { return {status:'failed',error:'Transaction call cannot be decoded'}; }
  const args=call.args||[];
  if(call.functionName!=='executeAllowanceTransfer'||!eq(args[0],record.safe)||!eq(args[1],record.token)||!eq(args[2],record.recipient)||String(args[3])!==record.amount||!eq(args[4],ZERO)||args[5]!==0n||!eq(args[6],record.spender)||typeof args[7]!=='string') return {status:'failed',error:'Transaction call does not match signed record'};
  const direct=args[7]==='0x';
  if(!direct){
    if(!/^0x[0-9a-fA-F]{130}$/.test(args[7]))return {status:'failed',error:'Transaction transfer signature is malformed'};
    try { if(!await verifyTypedData({address:record.spender,...typedTransfer(record),signature:args[7]})) return {status:'failed',error:'Transfer signature does not match signed record nonce'}; } catch { return {status:'failed',error:'Transfer signature is invalid'}; }
  }
  if(receipt.status!=='success') return {status:'failed',error:'Transaction reverted'};
  let moduleEvent=false,wrongNonceEvent=false,transferEvent=false;
  for(const log of receipt.logs||[]) {
    try { if(eq(log.address,record.module)) { const e=decodeEventLog({abi:MODULE_ABI,data:log.data,topics:log.topics}); if(e.eventName==='ExecuteAllowanceTransfer'&&eq(e.args.safe,record.safe)&&eq(e.args.delegate,record.spender)&&eq(e.args.token,record.token)&&eq(e.args.to,record.recipient)&&String(e.args.value)===record.amount){if(String(e.args.nonce)===record.nonce)moduleEvent=true;else wrongNonceEvent=true;} } } catch {}
    try { if(eq(log.address,record.token)) { const e=decodeEventLog({abi:ERC20_ABI,data:log.data,topics:log.topics}); if(e.eventName==='Transfer'&&eq(e.args.from,record.safe)&&eq(e.args.to,record.recipient)&&String(e.args.value)===record.amount) transferEvent=true; } } catch {}
  }
  if(direct&&wrongNonceEvent&&!moduleEvent&&transferEvent)return confirmations>=2?{status:'executed_unmatched',error:'Transfer executed, but its allowance nonce differs from this signed reason. Funds were sent; do not submit again.'}:{status:'confirming'};
  if(!moduleEvent||!transferEvent) return {status:'failed',error:'Expected module and USDC transfer events were not both found'};
  return {status:confirmations>=2?'confirmed':'confirming'};
}
export async function verifyHash(record) {
  const c=client(record.chain_id),hash=record.tx_hash;
  const [tx,receipt,block]=await Promise.all([c.getTransaction({hash}),c.getTransactionReceipt({hash}),c.getBlockNumber()]);
  const confirmations=Number(block-receipt.blockNumber+1n);
  return verifyObserved({record:{...record,safe:record.safe_address,recipient:record.recipient,module:record.module_address,token:record.token_address,amount:record.amount_units},tx,receipt,confirmations});
}
