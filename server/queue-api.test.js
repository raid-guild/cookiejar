import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashTypedData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createApp } from './index.js';
import { typedTransaction, jsonTypedTransaction } from './queue.js';
import { ZERO } from './config.js';

const origin='http://127.0.0.1:5173',safe='0x1111111111111111111111111111111111111111';
const owner=privateKeyToAccount('0x'+'11'.repeat(32)),other=privateKeyToAccount('0x'+'22'.repeat(32));
async function login(app,wallet){const challenge=await request(app).post('/api/auth/challenge').set('Origin',origin).send({account:wallet.address});const sig=await wallet.signMessage({message:challenge.body.message});const verified=await request(app).post('/api/auth/verify').set('Origin',origin).send({id:challenge.body.id,signature:sig});return verified.headers['set-cookie'][0].split(';')[0];}
test('queue API binds an owner signature to an immutable reviewed draft and is idempotent',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'cookiejar-queue-'));let fingerprint='current',posts=0,posted;
 const tx={to:safe,value:'0',data:'0x12345678',operation:0,safeTxGas:'0',baseGas:'0',gasPrice:'0',gasToken:ZERO,refundReceiver:ZERO,nonce:'3'};
 const hash=hashTypedData(typedTransaction(100,safe,tx));
 const {app,db}=createApp({databasePath:join(dir,'db.sqlite'),origin,
  adminReadFn:async(chainId,safeAddress,account)=>({chainId,safe:safeAddress,owner:account,owners:[owner.address.toLowerCase()],fingerprint}),
  adminPrepareFn:async()=>({batch:{transactions:[{to:safe,value:'0',data:'0x12345678'}]},summary:{transactionCount:1,changes:[]}}),
  queueBuildFn:async()=>({tx,hash,typedData:jsonTypedTransaction(100,safe,tx)}),
  queueGetFn:async()=>null,queueNextNonceFn:async()=>3n,
  queuePostFn:async(path,{body})=>{posts++;posted=body;return {safeTxHash:hash,safe,chainId:100};}
 });
 try{const cookie=await login(app,owner),badCookie=await login(app,other);const payload={chainId:100,safe,fingerprint,changes:[{kind:'set',spender:other.address,amount:'50'}],enableModule:true};
  const prep=()=>request(app).post('/api/admin/queue/prepare').set('Origin',origin).set('Cookie',cookie).send(payload);
  assert.equal((await request(app).post('/api/admin/queue/prepare').set('Origin','https://evil.test').set('Cookie',cookie).send(payload)).status,403);
  assert.equal((await request(app).post('/api/admin/queue/prepare').set('Origin',origin).set('Cookie',badCookie).send(payload)).status,403);
  const draft=await prep();assert.equal(draft.status,200);assert.equal(draft.body.nonce,'3');
  const signature=await owner.signTypedData(typedTransaction(100,safe,tx));
  const propose=(auth,sig)=>request(app).post('/api/admin/queue/propose').set('Origin',origin).set('Cookie',auth).send({id:draft.body.id,signature:sig,to:other.address,nonce:'999',safe:other.address});
  assert.equal((await propose(badCookie,signature)).status,404);
  assert.equal((await propose(cookie,await other.signTypedData(typedTransaction(100,safe,tx)))).status,400);
  assert.equal((await propose(cookie,signature)).status,200);assert.equal(posts,1);assert.equal(posted.to,safe);assert.equal(posted.nonce,'3');assert.equal(posted.signatures[0],signature);
  assert.equal((await propose(cookie,signature)).status,200);assert.equal(posts,1);
  const next=await prep();fingerprint='changed';assert.equal((await propose(cookie,await owner.signTypedData(typedTransaction(100,safe,tx)))).status,200); // already queued remains idempotent
  assert.equal((await request(app).post('/api/admin/queue/propose').set('Origin',origin).set('Cookie',cookie).send({id:next.body.id,signature})).status,409);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('queue drafts reject expiry, changed configuration, nonce races, and mismatched recovery',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'cookiejar-queue-guards-'));
 let fingerprint='current',nextNonce=3n,queuedResult=null,postFails=false;
 const tx={to:safe,value:'0',data:'0x12345678',operation:0,safeTxGas:'0',baseGas:'0',gasPrice:'0',gasToken:ZERO,refundReceiver:ZERO,nonce:'3'};
 const hash=hashTypedData(typedTransaction(100,safe,tx)),signature=await owner.signTypedData(typedTransaction(100,safe,tx));
 const {app,db}=createApp({databasePath:join(dir,'db.sqlite'),origin,
  adminReadFn:async(chainId,safeAddress,account)=>({chainId,safe:safeAddress,owner:account,owners:[owner.address.toLowerCase()],fingerprint}),
  adminPrepareFn:async()=>({batch:{transactions:[{to:safe,value:'0',data:'0x12345678'}]},summary:{transactionCount:1,changes:[]}}),
  queueBuildFn:async()=>({tx,hash,typedData:jsonTypedTransaction(100,safe,tx)}),
  queueGetFn:async()=>queuedResult,queueNextNonceFn:async()=>nextNonce,
  queuePostFn:async()=>{if(postFails){queuedResult={safeTxHash:hash,safe:'0x2222222222222222222222222222222222222222',chainId:100};throw new Error('upstream failed');}return {safeTxHash:hash,safe,chainId:100};}
 });
 try{
  const cookie=await login(app,owner);
  const prepare=async()=>{const r=await request(app).post('/api/admin/queue/prepare').set('Origin',origin).set('Cookie',cookie).send({chainId:100,safe,fingerprint,changes:[{kind:'set',spender:other.address,amount:'50'}]});assert.equal(r.status,200);return r.body.id;};
  const propose=id=>request(app).post('/api/admin/queue/propose').set('Origin',origin).set('Cookie',cookie).send({id,signature});
  const expired=await prepare();db.prepare('UPDATE admin_queue_drafts SET expires_at=0 WHERE id=?').run(expired);assert.equal((await propose(expired)).status,409);
  const changed=await prepare();fingerprint='changed';assert.equal((await propose(changed)).status,409);fingerprint='current';
  const raced=await prepare();nextNonce=4n;assert.equal((await propose(raced)).status,409);nextNonce=3n;
  const recovered=await prepare();postFails=true;assert.equal((await propose(recovered)).status,400);assert.equal(db.prepare('SELECT status FROM admin_queue_drafts WHERE id=?').get(recovered).status,'prepared');
  queuedResult=null;postFails=false;
  const interrupted=await prepare();db.prepare("UPDATE admin_queue_drafts SET status='submitting' WHERE id=?").run(interrupted);
  queuedResult={safeTxHash:hash,safe,chainId:1};assert.equal((await propose(interrupted)).status,400);assert.equal(db.prepare('SELECT status FROM admin_queue_drafts WHERE id=?').get(interrupted).status,'submitting');
  queuedResult={safeTxHash:hash,safe,chainId:100};assert.equal((await propose(interrupted)).status,200);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
