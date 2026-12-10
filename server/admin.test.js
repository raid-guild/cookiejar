import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {decodeAbiParameters,decodeFunctionData,encodeAbiParameters,parseAbiParameters} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {createApp} from './index.js';
import {MODULE,network} from './config.js';
import {ADMIN_MODULE_ABI,ADMIN_SAFE_ABI,AdminAccessError,adminFingerprint,isEligibleSpenderCode,prepareAdminBatch,readAdminState,safeBatchChecksum} from './admin.js';

const SAFE='0x1111111111111111111111111111111111111111',OWNER=privateKeyToAccount(`0x${'1'.repeat(64)}`),STRANGER=privateKeyToAccount(`0x${'2'.repeat(64)}`),A='0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabcd',B='0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',OTHER='0x5555555555555555555555555555555555555555',TOKEN=network(100).usdc,ORIGIN='http://127.0.0.1:5173';
const uint48Params=parseAbiParameters('uint48');
const decodedCursor=value=>decodeAbiParameters(uint48Params,encodeAbiParameters(uint48Params,[value]))[0];
const policy=(token,amountUnits='50000000')=>({token,configuredToken:token===TOKEN,amountUnits,spentUnits:'10000000',remainingUnits:'40000000',periodMinutes:'1440',lastResetMin:'33',nonce:'5',active:BigInt(amountUnits)>0n});
function fixture({enabled=false,delegates=[{address:A,policies:[policy(TOKEN),policy(OTHER,'123000')]}]}={}){const state={chainId:100,network:'Gnosis',safe:SAFE,owner:OWNER.address.toLowerCase(),owners:[OWNER.address.toLowerCase()],threshold:'1',safeVersion:'1.5.0',module:MODULE,moduleDeployed:true,moduleVersion:'1.0.0',moduleEnabled:enabled,token:TOKEN,tokenSymbol:'USDC.e',tokenDeployed:true,tokenDecimals:6,delegates,policiesComplete:true};return {...state,fingerprint:adminFingerprint(state)};}
const codeAt=async()=>undefined;

test('reader checks owner, sees disabled module policies on every token, and detects pagination loops',async()=>{
 assert.equal(typeof decodedCursor(0),'number');assert.equal(typeof decodedCursor(1),'number');
 const rpc={getChainId:async()=>100,getCode:async()=> '0x1234',readContract:async ({functionName,args})=>{
  if(functionName==='getOwners')return [OWNER.address];if(functionName==='getThreshold')return 1n;if(functionName==='VERSION')return args?'1.0.0':'1.5.0';
  if(functionName==='isModuleEnabled')return false;if(functionName==='decimals')return 6;
  if(functionName==='getDelegates')return [[A],decodedCursor(0)];if(functionName==='getTokens')return [TOKEN,OTHER];if(functionName==='getTokenAllowance')return [50000000n,10000000n,1440n,33n,5n];throw new Error(functionName);
 }};
 // VERSION is called on both contracts; select by target address.
 const original=rpc.readContract;rpc.readContract=async x=>x.functionName==='VERSION'?(x.address.toLowerCase()===MODULE.toLowerCase()?'1.0.0':'1.5.0'):original(x);
 const state=await readAdminState(100,SAFE,OWNER.address,{rpcClient:rpc});assert.equal(state.moduleEnabled,false);assert.equal(state.delegates[0].policies.length,2);assert.equal(state.delegates[0].policies[1].configuredToken,false);
 const pages={...rpc,readContract:async x=>x.functionName==='getDelegates'?(x.args[1]===0n?[[A],decodedCursor(1)]:[[B],decodedCursor(0)]):x.functionName==='getTokens'?[]:rpc.readContract(x)};
 assert.equal((await readAdminState(100,SAFE,OWNER.address,{rpcClient:pages})).delegates.length,2);
 await assert.rejects(readAdminState(100,SAFE,STRANGER.address,{rpcClient:rpc}),AdminAccessError);
 const loop={...rpc,readContract:async x=>x.functionName==='getDelegates'?[[A],1n]:x.functionName==='getTokens'?[]:rpc.readContract(x)};
 await assert.rejects(readAdminState(100,SAFE,OWNER.address,{rpcClient:loop}),/Duplicate delegate|pagination loop/);
});

test('batch encodes enable, add, set and token-only revoke in order with exact units and Safe checksum',async()=>{
 const state=fixture();const newcomer='0x3333333333333333333333333333333333333333';
 await assert.rejects(prepareAdminBatch(state,[{kind:'set',spender:newcomer,amount:'100'},{kind:'revoke',spender:A}],{codeAt}),/reactivate/);
 const {batch,summary}=await prepareAdminBatch(state,[{kind:'set',spender:newcomer,amount:'100'},{kind:'revoke',spender:A}],{codeAt,acknowledgeReactivation:true,createdAt:123});
 assert.deepEqual(batch.transactions.map(x=>x.contractMethod.name),['enableModule','addDelegate','setAllowance','deleteAllowance']);
 assert.equal(batch.transactions[0].to,SAFE);assert(batch.transactions.slice(1).every(x=>x.to===MODULE&&x.value==='0'));
 const decoded=batch.transactions.map((t,i)=>decodeFunctionData({abi:i===0?ADMIN_SAFE_ABI:ADMIN_MODULE_ABI,data:t.data}));
 assert.equal(decoded[2].args[2],100000000n);assert.equal(decoded[2].args[3],1440);assert.equal(decoded[2].args[4],0);assert.equal(decoded[3].args[1].toLowerCase(),TOKEN);
 assert.equal(summary.reactivated.length,2);assert.equal(batch.meta.checksum,safeBatchChecksum(batch));assert.equal(batch.chainId,'100');
 assert.equal(batch.meta.createdFromSafeAddress,SAFE);
});

test('batch rejects noops, bad amounts, duplicates, contracts and low48 collisions',async()=>{
 const state=fixture({enabled:true});
 await assert.rejects(prepareAdminBatch(state,[{kind:'set',spender:A,amount:'50'}],{codeAt}),/No onchain changes/);
 await assert.rejects(prepareAdminBatch(state,[{kind:'set',spender:A,amount:'0'}],{codeAt}),/positive/);
 await assert.rejects(prepareAdminBatch(state,[{kind:'set',spender:A,amount:'1.0000001'}],{codeAt}),/six decimals/);
 await assert.rejects(prepareAdminBatch(state,[{kind:'set',spender:A,amount:'2'},{kind:'revoke',spender:A}],{codeAt}),/Duplicate/);
 await assert.rejects(prepareAdminBatch(state,[{kind:'set',spender:B,amount:'2'}],{codeAt:async()=> '0x1234'}),new RegExp(`Unsupported contract code for spender ${B}`));
 const colliding=`0x${'b'.repeat(28)}${A.slice(-12)}`;
 assert.equal(BigInt(colliding)&((1n<<48n)-1n),BigInt(A)&((1n<<48n)-1n));
 await assert.rejects(prepareAdminBatch(state,[{kind:'set',spender:colliding,amount:'2'}],{codeAt}),/collides/);
 const changed={...state,delegates:[{...state.delegates[0],policies:[{...state.delegates[0].policies[0],spentUnits:'20000000',nonce:'6',lastResetMin:'144000'},state.delegates[0].policies[1]]}]};assert.equal(adminFingerprint(state),adminFingerprint(changed));
 changed.delegates[0].policies[0].amountUnits='60000000';assert.notEqual(adminFingerprint(state),adminFingerprint(changed));
 const periodChanged={...state,delegates:[{...state.delegates[0],policies:[{...state.delegates[0].policies[0],periodMinutes:'720'},state.delegates[0].policies[1]]}]};assert.notEqual(adminFingerprint(state),adminFingerprint(periodChanged));
 assert.notEqual(adminFingerprint(state),adminFingerprint({...state,threshold:'2'}));
});

test('new spenders accept empty and exact EIP-7702 delegation code while rejecting contracts',async()=>{
 const delegated='0xced608aa29bb92185d9b6340adcbfa263dae075b';
 const plain='0x224aba5d489675a7bd3ce07786fada466b46fa0f';
 const designation='0xEf010063c0c19a282a1b52b07dd5a65b58948a07dae32b';
 for(const code of [undefined,null,'0x',designation])assert.equal(isEligibleSpenderCode(code),true);
 for(const code of ['0x0','0x1234',designation.slice(0,-2),`${designation}00`,`0xef0200${'a'.repeat(40)}`,`0xef0101${'a'.repeat(40)}`])assert.equal(isEligibleSpenderCode(code),false);
 const state=fixture({delegates:[]});
 const {batch}=await prepareAdminBatch(state,[{kind:'set',spender:plain,amount:'50'},{kind:'set',spender:delegated,amount:'50'}],{codeAt:async spender=>spender===delegated?designation:'0x'});
 assert.deepEqual(batch.transactions.map(x=>x.contractMethod.name),['enableModule','addDelegate','setAllowance','addDelegate','setAllowance']);
 assert.equal(batch.transactions.length,5);
 for(const tx of [batch.transactions[2],batch.transactions[4]]){
  const call=decodeFunctionData({abi:ADMIN_MODULE_ABI,data:tx.data});
  assert.equal(call.args[2],50000000n);assert.equal(call.args[3],1440);assert.equal(call.args[4],0);
 }
});

test('disabled module can be enabled with a standard policy or by explicit owner action',async()=>{
 const disabled=fixture();
 await assert.rejects(prepareAdminBatch(disabled,[{kind:'set',spender:A,amount:'50'}],{codeAt}),/reactivate/);
 const same=await prepareAdminBatch(disabled,[{kind:'set',spender:A,amount:'50'}],{codeAt,acknowledgeReactivation:true});
 assert.deepEqual(same.batch.transactions.map(x=>x.contractMethod.name),['enableModule']);assert.equal(same.summary.changes.length,0);
 const fresh=fixture({delegates:[]});
 const enabled=await prepareAdminBatch(fresh,[],{codeAt,enableModule:true});
 assert.deepEqual(enabled.batch.transactions.map(x=>x.contractMethod.name),['enableModule']);
 await assert.rejects(prepareAdminBatch(disabled,[],{codeAt,enableModule:true}),/reactivate/);
 await assert.rejects(prepareAdminBatch(fixture({enabled:true}),[],{codeAt,enableModule:true}),/No onchain changes/);
 await assert.rejects(prepareAdminBatch(fresh,[],{codeAt,enableModule:'yes'}),/Invalid module enable choice/);
});

test('owner-only admin API rechecks owner and fingerprint before prepare',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'cookiejar-admin-'));let owners=[OWNER.address.toLowerCase()],state=fixture({enabled:true,delegates:[]}),reads=0,prepares=0;
 const {app,db}=createApp({databasePath:join(dir,'db.sqlite'),origin:ORIGIN,adminReadFn:async(id,safe,account)=>{reads++;if(!owners.includes(account))throw new AdminAccessError('Not a current owner');return {...state,owners,owner:account};},adminPrepareFn:async()=>{prepares++;return {batch:{version:'1.0'},summary:{}};}});
 try{
  const signin=async wallet=>{const c=await request(app).post('/api/auth/challenge').set('Origin',ORIGIN).send({account:wallet.address});const signature=await wallet.signMessage({message:c.body.message});const r=await request(app).post('/api/auth/verify').set('Origin',ORIGIN).send({id:c.body.id,signature});return r.headers['set-cookie'][0].split(';')[0];};
  const ownerCookie=await signin(OWNER),strangerCookie=await signin(STRANGER);
  const path=`/api/admin/state?chainId=100&safe=${SAFE}`;
  assert.equal((await request(app).get(path)).status,401);assert.equal((await request(app).get(path).set('Cookie',strangerCookie)).status,403);assert.equal((await request(app).get(path).set('Cookie',ownerCookie)).status,200);
  const initialFingerprint=state.fingerprint;
  const post=(cookie,origin=ORIGIN)=>request(app).post('/api/admin/prepare').set('Origin',origin).set('Cookie',cookie).send({chainId:100,safe:SAFE,fingerprint:initialFingerprint,changes:[{kind:'set',spender:B,amount:'100'}]});
  assert.equal((await post(ownerCookie,'https://wrong.example')).status,403);
  state={...state,fingerprint:'0xchanged'};assert.equal((await post(ownerCookie)).status,409);assert.equal(prepares,0);
  state={...state,fingerprint:fixture({enabled:true,delegates:[]}).fingerprint};assert.equal((await post(ownerCookie)).status,200);assert.equal(prepares,1);
  owners=[];assert.equal((await post(ownerCookie)).status,403);assert(reads>=5);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
