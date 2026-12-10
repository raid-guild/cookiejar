import { encodeFunctionData, keccak256, parseAbi, parseUnits, stringToHex } from 'viem';
import { address, network, MODULE } from './config.js';
import { client, ERC20_ABI, MODULE_ABI, SAFE_ABI } from './chain.js';

export const ADMIN_MODULE_ABI=parseAbi([
 'function getDelegates(address safe,uint48 start,uint8 pageSize) view returns (address[] results,uint48 next)',
 'function getTokens(address safe,address delegate) view returns (address[])',
 'function addDelegate(address delegate)',
 'function setAllowance(address delegate,address token,uint96 allowanceAmount,uint16 resetTimeMin,uint32 resetBaseMin)',
 'function deleteAllowance(address delegate,address token)',
]);
export const ADMIN_SAFE_ABI=parseAbi(['function VERSION() view returns (string)','function getThreshold() view returns (uint256)','function enableModule(address module)']);
export class AdminAccessError extends Error {}
const MAX_DELEGATES=200,MAX_TOKENS=64,MAX_POLICIES=500,MAX_CHANGES=50,MAX_AMOUNT=(1n<<96n)-1n;
const eq=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const low48=a=>BigInt(a)&((1n<<48n)-1n);
const hasCode=code=>!!code&&code!=='0x';
export const isEligibleSpenderCode=code=>code===undefined||code===null||code==='0x'||typeof code==='string'&&/^0xef0100[0-9a-f]{40}$/i.test(code);

export async function readAdminState(chainId,safe,owner,{rpcClient=client(chainId)}={}){
 const n=network(chainId),s=address(safe),o=address(owner);
 if(await rpcClient.getChainId()!==n.chainId)throw new Error('RPC chain ID does not match the selected network');
 if(!hasCode(await rpcClient.getCode({address:s})))throw new Error('Safe contract is not deployed on this network');
 const owners=(await rpcClient.readContract({address:s,abi:SAFE_ABI,functionName:'getOwners'})).map(address);
 if(!owners.includes(o))throw new AdminAccessError('This wallet is not a current owner of this Safe');
 const [threshold,safeVersion,moduleCode,tokenCode]=await Promise.all([
   rpcClient.readContract({address:s,abi:ADMIN_SAFE_ABI,functionName:'getThreshold'}),
   rpcClient.readContract({address:s,abi:ADMIN_SAFE_ABI,functionName:'VERSION'}),
   rpcClient.getCode({address:MODULE}),
   rpcClient.getCode({address:n.usdc}),
 ]);
 const moduleDeployed=hasCode(moduleCode),tokenDeployed=hasCode(tokenCode);
 const [moduleVersion,moduleEnabled,tokenDecimals]=await Promise.all([
   moduleDeployed?rpcClient.readContract({address:MODULE,abi:MODULE_ABI,functionName:'VERSION'}):null,
   rpcClient.readContract({address:s,abi:SAFE_ABI,functionName:'isModuleEnabled',args:[MODULE]}),
   tokenDeployed?rpcClient.readContract({address:n.usdc,abi:ERC20_ABI,functionName:'decimals'}):null,
 ]);
 const delegates=[];let totalPolicies=0;
 if(moduleDeployed&&moduleVersion==='1.0.0'){
   let cursor=0n;const seenCursors=new Set();const seenDelegates=new Set();
   for(let page=0;page<5;page++){
     if(seenCursors.has(String(cursor)))throw new Error('Delegate pagination loop detected; configuration preparation is blocked');
     seenCursors.add(String(cursor));
     const [addresses,next]=await rpcClient.readContract({address:MODULE,abi:ADMIN_MODULE_ABI,functionName:'getDelegates',args:[s,cursor,50]});
     for(const item of addresses){
       const delegate=address(item);
       if(seenDelegates.has(delegate))throw new Error('Duplicate delegate in module list; configuration preparation is blocked');
       seenDelegates.add(delegate);
       if(delegates.length>=MAX_DELEGATES)throw new Error('Delegate list exceeds safe inspection limit; configuration preparation is blocked');
       const tokens=(await rpcClient.readContract({address:MODULE,abi:ADMIN_MODULE_ABI,functionName:'getTokens',args:[s,delegate]})).map(address);
       if(tokens.length>MAX_TOKENS)throw new Error('Token list exceeds safe inspection limit; configuration preparation is blocked');
       const seenTokens=new Set();const policies=[];
       for(const token of tokens){
         if(seenTokens.has(token))throw new Error('Duplicate token in module list; configuration preparation is blocked');
         seenTokens.add(token);totalPolicies++;if(totalPolicies>MAX_POLICIES)throw new Error('Policy list exceeds safe inspection limit; configuration preparation is blocked');
         const [amount,spent,period,lastReset,nonce]=await rpcClient.readContract({address:MODULE,abi:MODULE_ABI,functionName:'getTokenAllowance',args:[s,delegate,token]});
         policies.push({token,configuredToken:eq(token,n.usdc),amountUnits:String(amount),spentUnits:String(spent),remainingUnits:String(amount>spent?amount-spent:0n),periodMinutes:String(period),lastResetMin:String(lastReset),nonce:String(nonce),active:amount>0n});
       }
       delegates.push({address:delegate,policies});
     }
     const nextCursor=BigInt(next);
     if(nextCursor===0n)break;
     cursor=nextCursor;
     if(page===4)throw new Error('Delegate pagination did not finish; configuration preparation is blocked');
   }
 }
 const state={chainId:n.chainId,network:n.name,safe:s,owner:o,owners,threshold:String(threshold),safeVersion,module:MODULE,moduleDeployed,moduleVersion,moduleEnabled,token:n.usdc,tokenSymbol:n.tokenSymbol,tokenDeployed,tokenDecimals:tokenDecimals===null?null:Number(tokenDecimals),delegates,policiesComplete:moduleDeployed&&moduleVersion==='1.0.0'};
 return {...state,fingerprint:adminFingerprint(state)};
}
export function adminFingerprint(state){
 const policies=state.delegates.flatMap(d=>d.policies.map(p=>[d.address.toLowerCase(),p.token.toLowerCase(),p.amountUnits,p.periodMinutes])).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 const stable={chainId:state.chainId,safe:state.safe.toLowerCase(),owners:state.owners.map(x=>x.toLowerCase()).sort(),threshold:state.threshold,safeVersion:state.safeVersion,module:state.module.toLowerCase(),moduleDeployed:state.moduleDeployed,moduleVersion:state.moduleVersion,moduleEnabled:state.moduleEnabled,token:state.token.toLowerCase(),tokenDeployed:state.tokenDeployed,tokenDecimals:state.tokenDecimals,delegates:state.delegates.map(d=>d.address.toLowerCase()).sort(),policies};
 return keccak256(stringToHex(JSON.stringify(stable)));
}
function exactAmount(value){if(typeof value!=='string'||!/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value))throw new Error('Enter a positive token amount with up to six decimals');const amount=parseUnits(value,6);if(amount<=0n||amount>MAX_AMOUNT)throw new Error('Amount must be positive and fit uint96');return amount;}
const fields=(names,types)=>names.map((name,i)=>({internalType:types[i],name,type:types[i]}));
const methods={
 enableModule:{inputs:fields(['module'],['address']),name:'enableModule',payable:false},
 addDelegate:{inputs:fields(['delegate'],['address']),name:'addDelegate',payable:false},
 setAllowance:{inputs:fields(['delegate','token','allowanceAmount','resetTimeMin','resetBaseMin'],['address','address','uint96','uint16','uint32']),name:'setAllowance',payable:false},
 deleteAllowance:{inputs:fields(['delegate','token'],['address','address']),name:'deleteAllowance',payable:false},
};
function transaction(to,abi,method,args,values){return {to,value:'0',data:encodeFunctionData({abi,functionName:method,args}),contractMethod:methods[method],contractInputsValues:values};}
// Matches Safe Transaction Builder's serializeJSONObject and addChecksum functions.
export function safeBatchChecksum(batch){
 function serialize(value){if(Array.isArray(value))return `[${value.map(serialize).join(',')}]`;if(value!==null&&typeof value==='object'){const keys=Object.keys(value).sort();let acc=`{${JSON.stringify(keys,(_,v)=>v===undefined?null:v)}`;for(const key of keys)acc+=`${serialize(value[key])},`;return `${acc}}`;}return JSON.stringify(value===undefined?null:value);}
 const {checksum,...meta}=batch.meta;
 return keccak256(stringToHex(serialize({...batch,meta:{...meta,name:null}})));
}
export async function prepareAdminBatch(state,changes,{codeAt=async a=>client(state.chainId).getCode({address:a}),acknowledgeReactivation=false,enableModule=false,createdAt=Date.now()}={}){
 if(!state.policiesComplete||!state.moduleDeployed||state.moduleVersion!=='1.0.0'||!state.tokenDeployed||state.tokenDecimals!==6)throw new Error('Compatible module and six-decimal token are required to prepare a batch');
 const version=typeof state.safeVersion==='string'?state.safeVersion.match(/^(\d+)\.(\d+)\.(\d+)/):null;
 if(!version||Number(version[1])<1||(Number(version[1])===1&&(Number(version[2])<1||(Number(version[2])===1&&Number(version[3])<1))))throw new Error('This Safe version is not compatible with Allowance Module v1.0.0');
 if(typeof enableModule!=='boolean')throw new Error('Invalid module enable choice');
 if(!Array.isArray(changes)||changes.length>MAX_CHANGES||(!changes.length&&!enableModule))throw new Error('Enter 1–50 spending changes or request module enablement');
 const registry=new Map(state.delegates.map(d=>[d.address.toLowerCase(),d]));
 const indexes=new Map(state.delegates.map(d=>[String(low48(d.address)),d.address.toLowerCase()]));
 const seen=new Set(),planned=[];let positiveRequested=false;
 for(const item of changes){
   if(!item||!['set','revoke'].includes(item.kind))throw new Error('Unsupported spending change');
   const spender=address(item.spender);
   if(seen.has(spender))throw new Error('Duplicate or conflicting spender changes');seen.add(spender);
   const delegate=registry.get(spender),policy=delegate?.policies.find(p=>eq(p.token,state.token));
   if(item.kind==='revoke'){
     if(item.amount!==undefined)throw new Error('Revoke does not accept an amount');
     if(policy&&BigInt(policy.amountUnits)>0n)planned.push({kind:'revoke',spender});
     continue;
   }
   const amount=exactAmount(item.amount);
   positiveRequested=true;
   if(policy&&BigInt(policy.amountUnits)===amount&&BigInt(policy.periodMinutes)===1440n)continue;
   if(!delegate){
     const index=low48(spender);if(index===0n)throw new Error('Spender address has an unsupported zero delegate index');
     const prior=indexes.get(String(index));if(prior&&prior!==spender)throw new Error('Spender address collides with an existing delegate index');
     indexes.set(String(index),spender);
     if(!isEligibleSpenderCode(await codeAt(spender)))throw new Error(`Unsupported contract code for spender ${spender}; use an EOA or EIP-7702 delegated EOA wallet`);
   }
   planned.push({kind:'set',spender,amountUnits:String(amount),newDelegate:!delegate});
 }
 const needsEnable=!state.moduleEnabled&&(enableModule||positiveRequested);
 if(!planned.length&&!needsEnable)throw new Error('No onchain changes to prepare');
 const reactivated=needsEnable?state.delegates.flatMap(d=>d.policies.filter(p=>p.active).map(p=>({spender:d.address,token:p.token,amountUnits:p.amountUnits,periodMinutes:p.periodMinutes}))):[];
 if(reactivated.length&&!acknowledgeReactivation)throw new Error('Enabling this module would reactivate existing nonzero allowances; acknowledge every listed policy before preparing');
 const transactions=[];
 if(needsEnable)transactions.push(transaction(state.safe,ADMIN_SAFE_ABI,'enableModule',[MODULE],{module:MODULE}));
 for(const step of planned){
   if(step.kind==='revoke')transactions.push(transaction(MODULE,ADMIN_MODULE_ABI,'deleteAllowance',[step.spender,state.token],{delegate:step.spender,token:state.token}));
   else{
     if(step.newDelegate)transactions.push(transaction(MODULE,ADMIN_MODULE_ABI,'addDelegate',[step.spender],{delegate:step.spender}));
     transactions.push(transaction(MODULE,ADMIN_MODULE_ABI,'setAllowance',[step.spender,state.token,BigInt(step.amountUnits),1440,0],{delegate:step.spender,token:state.token,allowanceAmount:step.amountUnits,resetTimeMin:'1440',resetBaseMin:'0'}));
   }
 }
 const batch={version:'1.0',chainId:String(state.chainId),createdAt,meta:{name:'CookieJar spending changes',description:'Prepared in CookieJar. Review every action in Safe before threshold signing and execution.',createdFromSafeAddress:state.safe,createdFromOwnerAddress:state.owner},transactions};
 batch.meta.checksum=safeBatchChecksum(batch);
 return {batch,summary:{changes:planned,needsEnable,reactivated,transactionCount:transactions.length,status:'prepared_awaiting_safe_execution'}};
}
