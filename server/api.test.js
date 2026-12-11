import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { createApp } from './index.js';
import { MODULE, network } from './config.js';
import { createPublicJarReader } from './publicJar.js';
const ORIGIN='http://127.0.0.1:5173',SAFE='0x1111111111111111111111111111111111111111',TO='0x3333333333333333333333333333333333333333',HASH='0x'+'a'.repeat(64);
const a=privateKeyToAccount('0x'+'1'.repeat(64)),b=privateKeyToAccount('0x'+'2'.repeat(64)),owner=privateKeyToAccount('0x'+'3'.repeat(64));
function setup(inspectFn,ownerFn){const dir=mkdtempSync(join(tmpdir(),'cookiejar-test-'));const mockInspect=async(id,safe,delegate)=>({chainId:id,safe,spender:delegate,token:network(id).usdc,module:MODULE,delegateRegistered:true,limit:'100000000',remaining:'100000000',balance:'100000000',nonce:'3'});const {app,db}=createApp({databasePath:join(dir,'db.sqlite'),origin:ORIGIN,inspectFn:inspectFn||mockInspect,isOwnerFn:ownerFn|| (async(id,safe,account)=>account===owner.address.toLowerCase()),verifyHashFn:async()=>({status:'confirmed'})});return {app,db,cleanup:()=>{db.close();rmSync(dir,{recursive:true,force:true});}};}
async function login(app,wallet){const q=await request(app).post('/api/auth/challenge').set('Origin',ORIGIN).send({account:wallet.address});assert.equal(q.status,200);const signature=await wallet.signMessage({message:q.body.message});const r=await request(app).post('/api/auth/verify').set('Origin',ORIGIN).send({id:q.body.id,signature});assert.equal(r.status,200);return r.headers['set-cookie'][0].split(';')[0];}
async function draft(app,wallet,cookie,reason='Payroll reimbursement'){const q=await request(app).post('/api/drafts').set('Origin',ORIGIN).set('Cookie',cookie).send({chainId:1,safe:SAFE,recipient:TO,amount:'5.25',reason});assert.equal(q.status,200);return q.body;}
async function record(app,wallet,cookie){const d=await draft(app,wallet,cookie);const signature=await wallet.signMessage({message:d.message});const r=await request(app).post('/api/records').set('Origin',ORIGIN).set('Cookie',cookie).send({id:d.id,signature});assert.equal(r.status,200);return r.body;}
test('wallet challenge is origin-bound, tamper-safe, expired and single-use even concurrently',async()=>{const {app,db,cleanup}=setup();try{
 const forbidden=await request(app).post('/api/auth/challenge').set('Origin','https://evil.test').send({account:a.address});assert.equal(forbidden.status,403);
 const q=await request(app).post('/api/auth/challenge').set('Origin',ORIGIN).send({account:a.address});const wrong=await b.signMessage({message:q.body.message});assert.equal((await request(app).post('/api/auth/verify').set('Origin',ORIGIN).send({id:q.body.id,signature:wrong})).status,400);
 const valid=await a.signMessage({message:q.body.message});const pair=await Promise.all([request(app).post('/api/auth/verify').set('Origin',ORIGIN).send({id:q.body.id,signature:valid}),request(app).post('/api/auth/verify').set('Origin',ORIGIN).send({id:q.body.id,signature:valid})]);assert.deepEqual(pair.map(x=>x.status).sort(),[200,400]);
 const exp=await request(app).post('/api/auth/challenge').set('Origin',ORIGIN).send({account:a.address});db.prepare('UPDATE challenges SET expires_at=0 WHERE id=?').run(exp.body.id);assert.equal((await request(app).post('/api/auth/verify').set('Origin',ORIGIN).send({id:exp.body.id,signature:await a.signMessage({message:exp.body.message})})).status,400);
}finally{cleanup();}});
test('draft ownership, signature tamper, expiry and replay are enforced',async()=>{const {app,db,cleanup}=setup();try{const ca=await login(app,a),cb=await login(app,b);const d=await draft(app,a,ca);const good=await a.signMessage({message:d.message});assert.equal((await request(app).post('/api/records').set('Origin',ORIGIN).set('Cookie',cb).send({id:d.id,signature:good})).status,400);assert.equal((await request(app).post('/api/records').set('Origin',ORIGIN).set('Cookie',ca).send({id:d.id,signature:await b.signMessage({message:d.message})})).status,400);assert.equal((await request(app).post('/api/records').set('Origin',ORIGIN).set('Cookie',ca).send({id:d.id,signature:good})).status,200);assert.equal((await request(app).post('/api/records').set('Origin',ORIGIN).set('Cookie',ca).send({id:d.id,signature:good})).status,400);const e=await draft(app,a,ca);db.prepare('UPDATE drafts SET expires_at=0 WHERE id=?').run(e.id);assert.equal((await request(app).post('/api/records').set('Origin',ORIGIN).set('Cookie',ca).send({id:e.id,signature:await a.signMessage({message:e.message})})).status,400);}finally{cleanup();}});
test('history scope, unique transaction hash and refresh recovery',async()=>{const {app,cleanup}=setup();try{const ca=await login(app,a),cb=await login(app,b),co=await login(app,owner);const ra=await record(app,a,ca),rb=await record(app,b,cb);const submit=path=>request(app).post(path).set('Origin',ORIGIN).set('Cookie',ca).send({txHash:HASH});assert.equal((await submit(`/api/records/${ra.id}/submit`)).status,200);assert.equal((await request(app).post(`/api/records/${rb.id}/submit`).set('Origin',ORIGIN).set('Cookie',cb).send({txHash:HASH})).status,400);const own=await request(app).get(`/api/history?chainId=1&safe=${SAFE}`).set('Cookie',ca);assert.deepEqual(own.body.records.map(x=>x.id),[ra.id]);const all=await request(app).get(`/api/history?chainId=1&safe=${SAFE}`).set('Cookie',co);assert.equal(all.body.records.length,2);assert.equal((await request(app).post(`/api/records/${ra.id}/refresh`).set('Origin',ORIGIN).set('Cookie',ca).send({})).body.status,'confirmed');assert.equal((await request(app).post(`/api/records/${ra.id}/refresh`).set('Origin',ORIGIN).set('Cookie',cb).send({})).status,400);}finally{cleanup();}});
test('My Jars require a wallet and keep names personal across networks',async()=>{const {app,cleanup}=setup();try{
 const ca=await login(app,a),cb=await login(app,b);
 assert.equal((await request(app).get('/api/jars')).status,401);
 const save=(cookie,chainId,safe,name)=>request(app).post('/api/jars').set('Origin',ORIGIN).set('Cookie',cookie).send({chainId,safe,name});
 const first=await save(ca,100,SAFE,'  Gnosis reserve  ');assert.equal(first.status,201);assert.equal(first.body.jar.name,'Gnosis reserve');
 assert.equal((await save(ca,100,SAFE.toUpperCase().replace('0X','0x'),'Duplicate')).status,409);
 assert.equal((await save(ca,8453,SAFE,'Base reserve')).status,201);
 assert.equal((await save(cb,100,SAFE,'Private name')).status,201);
 const mine=await request(app).get('/api/jars').set('Cookie',ca);assert.equal(mine.body.jars.length,2);assert.equal(mine.body.jars.some(j=>j.name==='Private name'),false);
 const theirs=await request(app).get('/api/jars').set('Cookie',cb);assert.deepEqual(theirs.body.jars.map(j=>j.name),['Private name']);
 const id=first.body.jar.id;
 assert.equal((await request(app).patch(`/api/jars/${id}`).set('Origin',ORIGIN).set('Cookie',cb).send({name:'Hijacked'})).status,404);
 assert.equal((await request(app).delete(`/api/jars/${id}`).set('Origin',ORIGIN).set('Cookie',cb)).status,404);
 assert.equal((await request(app).patch(`/api/jars/${id}`).set('Origin',ORIGIN).set('Cookie',ca).send({name:'Primary reserve'})).body.jar.name,'Primary reserve');
 assert.equal((await request(app).delete(`/api/jars/${id}`).set('Origin',ORIGIN).set('Cookie',ca)).status,200);
 assert.equal((await request(app).get('/api/jars').set('Cookie',ca)).body.jars.length,1);
}finally{cleanup();}});
test('My Jars rejects invalid inputs and mutation origins',async()=>{const {app,cleanup}=setup();try{const cookie=await login(app,a);const save=(payload,origin=ORIGIN)=>request(app).post('/api/jars').set('Origin',origin).set('Cookie',cookie).send(payload);for(const payload of [{chainId:42161,safe:SAFE,name:'x'},{chainId:100,safe:'bad',name:'x'},{chainId:100,safe:SAFE,name:' '},{chainId:100,safe:SAFE,name:'x'.repeat(81)}])assert.equal((await save(payload)).status,400);assert.equal((await save({chainId:100,safe:SAFE,name:'x'},'https://evil.test')).status,403);assert.equal((await request(app).get('/api/jars').set('Cookie',cookie)).body.jars.length,0);}finally{cleanup();}});
test('My Jars persist when the local SQLite database reopens',async()=>{const dir=mkdtempSync(join(tmpdir(),'cookiejar-reopen-')),databasePath=join(dir,'db.sqlite');let first=createApp({databasePath,origin:ORIGIN});try{const cookie=await login(first.app,a);assert.equal((await request(first.app).post('/api/jars').set('Origin',ORIGIN).set('Cookie',cookie).send({chainId:100,safe:SAFE,name:'Operations'})).status,201);first.db.close();const second=createApp({databasePath,origin:ORIGIN});try{const jars=await request(second.app).get('/api/jars').set('Cookie',cookie);assert.deepEqual(jars.body.jars.map(j=>j.name),['Operations']);}finally{second.db.close();}}finally{try{first.db.close();}catch{}rmSync(dir,{recursive:true,force:true});}});

test('unapproved wallet can read jar balance but not spend or see another wallet history',async()=>{
 const inspectFn=async(id,safe,delegate)=>({chainId:id,safe,spender:delegate,token:network(id).usdc,module:MODULE,delegateRegistered:delegate===a.address.toLowerCase(),limit:delegate===a.address.toLowerCase()?'50000000':'0',remaining:delegate===a.address.toLowerCase()?'50000000':'0',balance:'123000000',nonce:'3'});
 const {app,cleanup}=setup(inspectFn);
 try{
  const approved=await login(app,a),visitor=await login(app,b);
  const ownRecord=await record(app,a,approved);
  const view=await request(app).get(`/api/allowance?chainId=1&safe=${SAFE}`).set('Cookie',visitor);
  assert.equal(view.status,200);
  assert.equal(view.body.balance,'123000000');
  assert.equal(view.body.delegateRegistered,false);
  const blocked=await request(app).post('/api/drafts').set('Origin',ORIGIN).set('Cookie',visitor).send({chainId:1,safe:SAFE,recipient:TO,amount:'1',reason:'Test reason'});
  assert.equal(blocked.status,400);
  const history=await request(app).get(`/api/history?chainId=1&safe=${SAFE}`).set('Cookie',visitor);
  assert.equal(history.status,200);
  assert.equal(history.body.owner,false);
  assert.deepEqual(history.body.records,[]);
  assert.equal(ownRecord.spender.toLowerCase(),a.address.toLowerCase());
  assert.equal((await request(app).get(`/api/allowance?chainId=1&safe=${SAFE}`)).status,401);
  assert.equal((await request(app).get(`/api/history?chainId=1&safe=${SAFE}`)).status,200);
 }finally{cleanup();}
});

test('public balance has no record data and removed transfer scanner returns 404',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'cookiejar-public-test-'));
 let logs=0;
 const rpc={getCode:async()=> '0x01',readContract:async({functionName})=>functionName==='getOwners'?[SAFE]:functionName==='decimals'?6:123000000n,getLogs:async()=>{logs++;return [];}};
 const publicJarReader=createPublicJarReader({rpcFor:()=>rpc});
 const {app,db}=createApp({databasePath:join(dir,'db.sqlite'),origin:ORIGIN,publicJarReader});
 try{
  const publicBalance=await request(app).get(`/api/public/jar?chainId=100&safe=${SAFE}`);
  assert.equal(publicBalance.status,200);
  assert.deepEqual(Object.keys(publicBalance.body).sort(),['chainId','network','safe','token','tokenSymbol','decimals','balance','explorer','fetchedAt'].sort());
  assert.equal((await request(app).get(`/api/public/jar/activity?chainId=100&safe=${SAFE}`)).status,404);
  assert.equal(logs,0);
  assert.equal((await request(app).get(`/api/allowance?chainId=100&safe=${SAFE}`)).status,401);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('public record projection redacts reasons and current Safe permissions control private rows',async()=>{
 let approved=true,zeroLimit=false,inspectionFails=false,ownerFails=false,registered=true,exhausted=false;
 const inspectFn=async(id,safe,delegate)=>{if(inspectionFails)throw new Error('RPC offline');return {chainId:id,safe,spender:delegate,token:network(id).usdc,module:MODULE,delegateRegistered:registered,limit:zeroLimit?'0':'100000000',remaining:exhausted?'0':'100000000',balance:'100000000',nonce:'3'};};
 const ownerFn=async(id,safe,who)=>{if(ownerFails)throw new Error('Owner RPC offline');return who===owner.address.toLowerCase();};
 const {app,db,cleanup}=setup(inspectFn,ownerFn);
 try{
  const ca=await login(app,a),cb=await login(app,b),co=await login(app,owner);
  const ra=await record(app,a,ca),rb=await record(app,b,cb);
  db.prepare("UPDATE records SET tx_hash=?,status='submitted',error=?,message=?,nonce=? WHERE id=?").run(HASH,'PRIVATE_ERROR','PRIVATE_MESSAGE','SECRET_NONCE',ra.id);
  exhausted=true;
  const endpoint=`/api/history?chainId=1&safe=${SAFE}`;
  const anon=await request(app).get(endpoint);
  assert.equal(anon.status,200);assert.equal(anon.body.viewer,null);assert.equal(anon.body.owner,false);assert.deepEqual(anon.body.records.map(x=>x.id),[ra.id]);
  assert.equal(anon.body.records[0].reason,null);assert.equal(anon.body.records[0].reasonVisible,false);
  assert.deepEqual(Object.keys(anon.body.records[0]).sort(),['id','chain_id','safe_address','spender','recipient','amount_units','status','tx_hash','created_at','reason','reasonVisible'].sort());
  assert.match(anon.headers['cache-control'],/private.*no-store/);assert.match(anon.headers.vary,/Cookie/i);
  for(const secret of ['Payroll reimbursement','PRIVATE_ERROR','PRIVATE_MESSAGE','SECRET_NONCE','signature'])assert.equal(JSON.stringify(anon.body).includes(secret),false);
  const unrelated=await request(app).get(endpoint).set('Cookie',cb);
  assert.equal(unrelated.body.records.length,2);assert.equal(unrelated.body.records.find(x=>x.id===ra.id).reason,null);
  assert.equal(unrelated.body.records.find(x=>x.id===rb.id).reason,'Payroll reimbursement');
  const activeExhausted=await request(app).get(endpoint).set('Cookie',ca);assert.equal(activeExhausted.body.records.find(x=>x.id===ra.id).reasonVisible,true);
  const ownerView=await request(app).get(endpoint).set('Cookie',co);
  assert.deepEqual(ownerView.body.records.map(x=>x.id).sort(),[ra.id,rb.id].sort());
  assert(ownerView.body.records.every(x=>x.reasonVisible));
  assert(ownerView.body.records.every(x=>x.reason==='Payroll reimbursement'));
  zeroLimit=true;
  const exhaustedButActive=await request(app).get(endpoint).set('Cookie',ca);
  assert.equal(exhaustedButActive.body.records.find(x=>x.id===ra.id).reasonVisible,false);
  zeroLimit=false;approved=false;registered=approved;
  const revoked=await request(app).get(endpoint).set('Cookie',ca);
  assert.equal(revoked.body.records.length,1);assert.equal(revoked.body.records[0].reason,null);
  registered=true;inspectionFails=true;
  const failedInspection=await request(app).get(endpoint).set('Cookie',ca);
  assert.equal(failedInspection.body.records[0].reasonVisible,false);
  inspectionFails=false;ownerFails=true;
  const failedOwner=await request(app).get(endpoint).set('Cookie',co);
  assert.equal(failedOwner.body.records.length,1);assert.equal(failedOwner.body.records[0].reason,null);
  assert.equal((await request(app).post(`/api/records/${ra.id}/refresh`).set('Origin',ORIGIN).send({})).status,401);
  assert.equal((await request(app).post(`/api/records/${ra.id}/refresh`).set('Origin',ORIGIN).set('Cookie',cb).send({})).status,400);
 }finally{cleanup();}
});
