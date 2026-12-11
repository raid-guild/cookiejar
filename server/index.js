import express from 'express';
import Database from 'better-sqlite3';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyMessage, parseUnits, isHex } from 'viem';
import { NETWORKS, MODULE, address, network } from './config.js';
import { inspect as inspectChain, isOwner as isOwnerChain, verifyHash as verifyHashChain } from './chain.js';
import { readAdminState, prepareAdminBatch, AdminAccessError } from './admin.js';
import { createPublicJarReader } from './publicJar.js';
import { buildQueuedTransaction, getNextNonce, getQueuedHash, matchesQueueTransaction, queueRequest, queueUrl, verifyQueueSignature } from './queue.js';

function checkedOrigin(value){
  let url;try{url=new URL(value);}catch{throw new Error('APP_ORIGIN must be an exact http(s) origin');}
  if(!['http:','https:'].includes(url.protocol)||!url.hostname||url.origin!==value||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('APP_ORIGIN must be an exact http(s) origin');
  if(url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw new Error('Nonlocal APP_ORIGIN requires HTTPS');
  return url;
}
export function createApp({databasePath=resolve('data/spend.sqlite'), origin=process.env.APP_ORIGIN||'http://127.0.0.1:5173', staticDirectory=null, inspectFn=inspectChain, isOwnerFn=isOwnerChain, verifyHashFn=verifyHashChain, adminReadFn=readAdminState, adminPrepareFn=prepareAdminBatch, queueBuildFn=buildQueuedTransaction, queueNextNonceFn=getNextNonce, queueGetFn=getQueuedHash, queuePostFn=queueRequest, publicJarReader=createPublicJarReader()}={}) {
const originUrl=checkedOrigin(origin);
const app=express(), inspect=inspectFn, isOwner=isOwnerFn, verifyHash=verifyHashFn;
mkdirSync(dirname(databasePath),{recursive:true});
const db=new Database(databasePath);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.exec(`CREATE TABLE IF NOT EXISTS challenges(id TEXT PRIMARY KEY, account TEXT NOT NULL, message TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, account TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY, account TEXT NOT NULL, chain_id INTEGER NOT NULL, safe_address TEXT NOT NULL, module_address TEXT NOT NULL, token_address TEXT NOT NULL, spender TEXT NOT NULL, recipient TEXT NOT NULL, amount_units TEXT NOT NULL, reason TEXT NOT NULL, nonce TEXT NOT NULL, message TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, chain_id INTEGER NOT NULL, safe_address TEXT NOT NULL, module_address TEXT NOT NULL, token_address TEXT NOT NULL, spender TEXT NOT NULL, recipient TEXT NOT NULL, amount_units TEXT NOT NULL, reason TEXT NOT NULL, nonce TEXT NOT NULL, message TEXT NOT NULL, signature TEXT NOT NULL, status TEXT NOT NULL, tx_hash TEXT, error TEXT, created_at INTEGER NOT NULL, confirmed_at INTEGER, UNIQUE(chain_id,tx_hash));
CREATE INDEX IF NOT EXISTS record_scope ON records(chain_id,safe_address,spender,created_at DESC);
CREATE TABLE IF NOT EXISTS jars(id TEXT PRIMARY KEY, account TEXT NOT NULL, chain_id INTEGER NOT NULL, safe_address TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(account,chain_id,safe_address));
CREATE INDEX IF NOT EXISTS jars_account ON jars(account,updated_at DESC);
CREATE TABLE IF NOT EXISTS admin_queue_drafts(id TEXT PRIMARY KEY, account TEXT NOT NULL, chain_id INTEGER NOT NULL, safe_address TEXT NOT NULL, fingerprint TEXT NOT NULL, changes_json TEXT NOT NULL, options_json TEXT NOT NULL, calls_json TEXT NOT NULL, tx_json TEXT NOT NULL, tx_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'prepared', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS admin_queue_scope ON admin_queue_drafts(account,created_at DESC);`);
const now=()=>Date.now(), hash=s=>createHash('sha256').update(s).digest('hex');
const attempts=new Map();
function prune(){const time=now();for(const table of ['challenges','sessions','drafts'])db.prepare(`DELETE FROM ${table} WHERE expires_at<?`).run(time);db.prepare("DELETE FROM admin_queue_drafts WHERE expires_at<? AND status='prepared'").run(time);db.prepare('DELETE FROM admin_queue_drafts WHERE created_at<?').run(time-7*86400000);for(const [ip,item] of attempts)if(item.until<time)attempts.delete(ip);}
app.disable('x-powered-by');
app.use(express.json({limit:'12kb'}));
app.use((req,res,next)=>{ if(['POST','PUT','PATCH','DELETE'].includes(req.method)&&req.get('Origin')!==origin) return res.status(403).json({error:'Request origin is not allowed'}); next(); });
function session(req){const token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('safe_spend='))?.slice(11); if(!token)return null; const row=db.prepare('SELECT * FROM sessions WHERE token_hash=? AND expires_at>?').get(hash(token),now());return row||null;}
function requireSession(req,res,next){const s=session(req);if(!s)return res.status(401).json({error:'Connect and sign in with your wallet'});req.account=s.account;next();}
function wrap(fn){return (req,res,next)=>Promise.resolve(fn(req,res)).catch(next);}
app.get('/api/networks',(_,res)=>res.json({networks:Object.entries(NETWORKS).map(([id,n])=>({chainId:Number(id),name:n.name,explorer:n.explorer,usdc:n.usdc,tokenSymbol:n.tokenSymbol,module:MODULE}))}));
app.get('/api/public/jar',wrap(async(req,res)=>{const data=await publicJarReader.balance(req.query.chainId,req.query.safe);res.setHeader('Cache-Control','public, max-age=15');res.json(data);}));
app.get('/api/health',(_,res)=>{try{db.prepare('SELECT 1').get();res.json({ok:true});}catch{res.status(503).json({ok:false});}});
app.get('/api/session',(req,res)=>res.json({account:session(req)?.account||null}));
app.post('/api/auth/challenge',wrap(async(req,res)=>{prune();const ip=req.ip||'unknown',current=attempts.get(ip),time=now();if(current&&current.until>time&&current.count>=30)return res.status(429).json({error:'Too many sign-in requests; try again shortly'});if(attempts.size>5000)attempts.clear();attempts.set(ip,current&&current.until>time?{count:current.count+1,until:current.until}:{count:1,until:time+300000});const account=address(req.body?.account),id=randomUUID(),message=`CookieJar sign-in\nOrigin: ${origin}\nAccount: ${account}\nNonce: ${id}\nExpires: ${new Date(now()+300000).toISOString()}`;db.prepare('INSERT INTO challenges VALUES(?,?,?,?)').run(id,account,message,now()+300000);res.json({id,message});}));
app.post('/api/auth/verify',wrap(async(req,res)=>{const {id,signature}=req.body||{};const c=db.prepare('SELECT * FROM challenges WHERE id=? AND expires_at>?').get(id,now());if(!c||typeof signature!=='string'||!isHex(signature))throw new Error('Challenge expired or invalid');if(!await verifyMessage({address:c.account,message:c.message,signature}))throw new Error('Wallet signature does not match');const token=randomBytes(32).toString('hex');db.transaction(()=>{const used=db.prepare('DELETE FROM challenges WHERE id=? AND expires_at>?').run(id,now()).changes;if(used!==1)throw new Error('Challenge expired or already used');db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(token),c.account,now()+12*3600000);})();res.setHeader('Set-Cookie',`safe_spend=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${originUrl.protocol==='https:'?'; Secure':''}`);res.json({account:c.account});}));
app.post('/api/auth/logout',(req,res)=>{const token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('safe_spend='))?.slice(11);if(token)db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token));res.setHeader('Set-Cookie',`safe_spend=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${originUrl.protocol==='https:'?'; Secure':''}`);res.json({ok:true});});
function jarName(value){if(typeof value!=='string')throw new Error('Jar name is required');const name=value.trim();if(name.length<1||name.length>80)throw new Error('Jar name must be 1–80 characters');return name;}
function jarResult(row){return {id:row.id,chainId:row.chain_id,safe:row.safe_address,name:row.name,createdAt:row.created_at,updatedAt:row.updated_at};}
app.get('/api/jars',requireSession,(req,res)=>{const rows=db.prepare('SELECT * FROM jars WHERE account=? ORDER BY updated_at DESC,name COLLATE NOCASE').all(req.account);res.json({jars:rows.map(jarResult)});});
app.post('/api/jars',requireSession,wrap(async(req,res)=>{const chainId=network(req.body?.chainId).chainId,safe=address(req.body?.safe),name=jarName(req.body?.name),id=randomUUID(),created=now();try{db.prepare('INSERT INTO jars VALUES(?,?,?,?,?,?,?)').run(id,req.account,chainId,safe,name,created,created);}catch(e){if(String(e).includes('UNIQUE'))return res.status(409).json({error:'This jar is already in My Jars'});throw e;}res.status(201).json({jar:jarResult({id,chain_id:chainId,safe_address:safe,name,created_at:created,updated_at:created})});}));
app.patch('/api/jars/:id',requireSession,wrap(async(req,res)=>{const name=jarName(req.body?.name),updated=now();const change=db.prepare('UPDATE jars SET name=?,updated_at=? WHERE id=? AND account=?').run(name,updated,req.params.id,req.account).changes;if(!change)return res.status(404).json({error:'Jar not found'});res.json({jar:jarResult(db.prepare('SELECT * FROM jars WHERE id=? AND account=?').get(req.params.id,req.account))});}));
app.delete('/api/jars/:id',requireSession,(req,res)=>{const change=db.prepare('DELETE FROM jars WHERE id=? AND account=?').run(req.params.id,req.account).changes;if(!change)return res.status(404).json({error:'Jar not found'});res.json({ok:true});});
app.get('/api/admin/state',requireSession,wrap(async(req,res)=>{const n=network(req.query.chainId),safe=address(req.query.safe);const state=await adminReadFn(n.chainId,safe,req.account);if(!state.owners?.some(o=>o.toLowerCase()===req.account))return res.status(403).json({error:'This wallet is not a current Safe owner'});res.json({state});}));
app.post('/api/admin/prepare',requireSession,wrap(async(req,res)=>{const n=network(req.body?.chainId),safe=address(req.body?.safe);const state=await adminReadFn(n.chainId,safe,req.account);if(!state.owners?.some(o=>o.toLowerCase()===req.account))return res.status(403).json({error:'This wallet is not a current Safe owner'});if(typeof req.body?.fingerprint!=='string'||state.fingerprint!==req.body.fingerprint)return res.status(409).json({error:'Safe configuration changed. Refresh onchain state and review the changes again.'});const result=await adminPrepareFn(state,req.body?.changes,{acknowledgeReactivation:req.body?.acknowledgeReactivation===true,enableModule:req.body?.enableModule===undefined?false:req.body.enableModule});res.json(result);}));
app.post('/api/admin/queue/prepare',requireSession,wrap(async(req,res)=>{
  prune();const n=network(req.body?.chainId),safe=address(req.body?.safe),state=await adminReadFn(n.chainId,safe,req.account);
  if(!state.owners?.some(o=>o.toLowerCase()===req.account))return res.status(403).json({error:'This wallet is not a current Safe owner'});
  if(state.fingerprint!==req.body?.fingerprint)return res.status(409).json({error:'Safe configuration changed. Refresh and review again.'});
  const recent=db.prepare('SELECT COUNT(*) AS count FROM admin_queue_drafts WHERE account=? AND created_at>?').get(req.account,now()-600000).count;
  if(recent>=10)return res.status(429).json({error:'Too many queue drafts; try again in a few minutes'});
  const options={acknowledgeReactivation:req.body?.acknowledgeReactivation===true,enableModule:req.body?.enableModule===undefined?false:req.body.enableModule};
  const result=await adminPrepareFn(state,req.body?.changes,options);
  const built=await queueBuildFn(state,result.batch),id=randomUUID(),created=now(),expires=created+10*60000;
  db.prepare('INSERT INTO admin_queue_drafts(id,account,chain_id,safe_address,fingerprint,changes_json,options_json,calls_json,tx_json,tx_hash,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,req.account,n.chainId,safe,state.fingerprint,JSON.stringify(req.body.changes),JSON.stringify(options),JSON.stringify(result.batch.transactions),JSON.stringify(built.tx),built.hash,expires,created);
  res.json({id,hash:built.hash,nonce:built.tx.nonce,typedData:built.typedData,expiresAt:expires,summary:result.summary,queueUrl:queueUrl(n.chainId,safe)});
}));
app.post('/api/admin/queue/propose',requireSession,wrap(async(req,res)=>{
  const draft=db.prepare('SELECT * FROM admin_queue_drafts WHERE id=? AND account=?').get(req.body?.id,req.account);
  if(!draft)return res.status(404).json({error:'Queue draft not found'});
  if(draft.status==='queued')return res.json({hash:draft.tx_hash,queueUrl:queueUrl(draft.chain_id,draft.safe_address),status:'queued'});
  if(draft.status==='submitting'){const found=await queueGetFn(draft.tx_hash);if(found){if(!matchesQueueTransaction(found,draft))throw new Error('Safe queue response did not match the reviewed transaction');db.prepare("UPDATE admin_queue_drafts SET status='queued' WHERE id=?").run(draft.id);return res.json({hash:draft.tx_hash,queueUrl:queueUrl(draft.chain_id,draft.safe_address),status:'queued'});}if(now()-draft.created_at<120000)return res.status(409).json({error:'Queue submission is still in progress; check again shortly'});db.prepare("UPDATE admin_queue_drafts SET status='prepared' WHERE id=? AND status='submitting'").run(draft.id);}
  if(draft.expires_at<=now())return res.status(409).json({error:'Queue review expired; prepare a new draft'});
  const state=await adminReadFn(draft.chain_id,draft.safe_address,req.account);
  if(!state.owners?.some(o=>o.toLowerCase()===req.account))return res.status(403).json({error:'Wallet is no longer a Safe owner'});
  if(state.fingerprint!==draft.fingerprint)return res.status(409).json({error:'Safe configuration changed; review the batch again'});
  const result=await adminPrepareFn(state,JSON.parse(draft.changes_json),JSON.parse(draft.options_json));
  if(JSON.stringify(result.batch.transactions)!==draft.calls_json)return res.status(409).json({error:'Safe calls changed; review the batch again'});
  const tx=JSON.parse(draft.tx_json);
  await verifyQueueSignature(draft.chain_id,draft.safe_address,tx,req.body?.signature,req.account);
  const existing=await queueGetFn(draft.tx_hash);
  if(existing){if(!matchesQueueTransaction(existing,draft))throw new Error('Safe queue returned an unrelated transaction');db.prepare("UPDATE admin_queue_drafts SET status='queued' WHERE id=?").run(draft.id);return res.json({hash:draft.tx_hash,queueUrl:queueUrl(draft.chain_id,draft.safe_address),status:'queued'});}
  const next=await queueNextNonceFn(draft.chain_id,draft.safe_address);
  if(BigInt(next)>BigInt(tx.nonce))return res.status(409).json({error:'Safe queue nonce changed; prepare and sign a new review'});
  if(BigInt(next)<BigInt(tx.nonce))return res.status(409).json({error:'Safe queue changed; prepare and sign a new review'});
  const claiming=db.prepare("UPDATE admin_queue_drafts SET status='submitting' WHERE id=? AND status='prepared'").run(draft.id).changes;
  if(!claiming)return res.status(409).json({error:'Queue submission is already in progress; check again shortly'});
  let posted;
  try{posted=await queuePostFn('',{method:'POST',body:{chainId:draft.chain_id,safe:draft.safe_address,...tx,signatures:[req.body.signature],originName:'CookieJar',originUrl:origin}});}
  catch(e){let found=null;try{found=await queueGetFn(draft.tx_hash);}catch{}if(!found){db.prepare("UPDATE admin_queue_drafts SET status='prepared' WHERE id=?").run(draft.id);throw e;}posted=found;}
  if(!matchesQueueTransaction(posted,draft)){db.prepare("UPDATE admin_queue_drafts SET status='prepared' WHERE id=?").run(draft.id);throw new Error('Safe queue response did not match the reviewed transaction');}
  db.prepare("UPDATE admin_queue_drafts SET status='queued' WHERE id=?").run(draft.id);
  res.json({hash:draft.tx_hash,queueUrl:queueUrl(draft.chain_id,draft.safe_address),status:'queued'});
}));
app.get('/api/allowance',requireSession,wrap(async(req,res)=>{const s=address(req.query.safe),n=network(req.query.chainId);res.json(await inspect(n.chainId,s,req.account));}));
function reasonValue(x){if(typeof x!=='string')throw new Error('A reason is required');const r=x.trim();if(r.length<3||r.length>500)throw new Error('Reason must be 3–500 characters');return r;}
function amountValue(x){if(typeof x!=='string'||!/^\d{1,23}(\.\d{1,6})?$/.test(x))throw new Error('Enter a positive USDC amount with up to 6 decimals');const v=parseUnits(x,6);if(v<=0n||v>=(1n<<96n))throw new Error('Amount is outside the supported range');return v;}
app.post('/api/drafts',requireSession,wrap(async(req,res)=>{
  const chainId=network(req.body?.chainId).chainId,safe=address(req.body?.safe),recipient=address(req.body?.recipient),amount=amountValue(req.body?.amount),reason=reasonValue(req.body?.reason);
  const state=await inspect(chainId,safe,req.account);
  if(!state.delegateRegistered||BigInt(state.nonce)<1n)throw new Error('This wallet is not an active spender on the Safe');
  if(amount>BigInt(state.remaining))throw new Error('Amount exceeds the remaining allowance');
  if(amount>BigInt(state.balance))throw new Error('Safe USDC balance is too low');
  const id=randomUUID(),expires=now()+10*60000;
  const message=`CookieJar payment reason v1\nOrigin: ${origin}\nRecord: ${id}\nChain: ${chainId}\nSafe: ${safe}\nModule: ${state.module.toLowerCase()}\nToken: ${state.token.toLowerCase()}\nSpender: ${req.account}\nRecipient: ${recipient}\nAmount (USDC base units): ${amount}\nAllowance nonce: ${state.nonce}\nReason: ${reason}\nExpires: ${new Date(expires).toISOString()}`;
  db.prepare('INSERT INTO drafts(id,account,chain_id,safe_address,module_address,token_address,spender,recipient,amount_units,reason,nonce,message,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,req.account,chainId,safe,state.module.toLowerCase(),state.token.toLowerCase(),req.account,recipient,String(amount),reason,state.nonce,message,expires);
  res.json({id,message,expiresAt:expires});
}));
app.post('/api/records',requireSession,wrap(async(req,res)=>{
  const d=db.prepare('SELECT * FROM drafts WHERE id=? AND account=? AND expires_at>? AND used=0').get(req.body?.id,req.account,now());
  if(!d||typeof req.body?.signature!=='string'||!isHex(req.body.signature))throw new Error('Draft expired or invalid');
  if(!await verifyMessage({address:req.account,message:d.message,signature:req.body.signature}))throw new Error('Reason signature does not match');
  const state=await inspect(d.chain_id,d.safe_address,req.account);
  if(!state.delegateRegistered||state.nonce!==d.nonce||BigInt(state.remaining)<BigInt(d.amount_units))throw new Error('Allowance changed; review and sign a new reason');
  db.transaction(()=>{const changed=db.prepare('UPDATE drafts SET used=1 WHERE id=? AND used=0').run(d.id).changes;if(!changed)throw new Error('Draft already used');db.prepare('INSERT INTO records(id,chain_id,safe_address,module_address,token_address,spender,recipient,amount_units,reason,nonce,message,signature,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(d.id,d.chain_id,d.safe_address,d.module_address,d.token_address,d.spender,d.recipient,d.amount_units,d.reason,d.nonce,d.message,req.body.signature,'prepared',now());})();
  res.json({id:d.id,chainId:d.chain_id,safe:d.safe_address,module:d.module_address,token:d.token_address,spender:d.spender,recipient:d.recipient,amountUnits:d.amount_units,nonce:d.nonce,status:'prepared'});
}));
app.post('/api/records/:id/submit',requireSession,wrap(async(req,res)=>{
  const r=db.prepare('SELECT * FROM records WHERE id=? AND spender=?').get(req.params.id,req.account);
  if(!r||r.status!=='prepared')throw new Error('Record not found or already submitted');
  const txHash=req.body?.txHash;if(typeof txHash!=='string'||!/^0x[0-9a-fA-F]{64}$/.test(txHash))throw new Error('Invalid transaction hash');
  try{db.prepare("UPDATE records SET tx_hash=?,status='submitted' WHERE id=? AND status='prepared'").run(txHash.toLowerCase(),r.id);}catch(e){if(String(e).includes('UNIQUE'))throw new Error('Transaction is already linked to another record');throw e;}
  res.json({ok:true});
}));
app.post('/api/records/:id/refresh',requireSession,wrap(async(req,res)=>{
  const r=db.prepare('SELECT * FROM records WHERE id=? AND spender=?').get(req.params.id,req.account);if(!r)throw new Error('Record not found');
  if(['confirmed','executed_unmatched'].includes(r.status))return res.json({status:r.status,error:r.error});
  if(!r.tx_hash)return res.json({status:r.status,error:r.error});
  let result;try{result=await verifyHash(r);}catch(e){result={status:'confirming',error:'Waiting for transaction data'};}
  db.prepare('UPDATE records SET status=?,error=?,confirmed_at=? WHERE id=?').run(result.status,result.error||null,result.status==='confirmed'?now():null,r.id);
  res.json(result);
}));
app.get('/api/history',wrap(async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  res.vary('Cookie');
  const chainId=network(req.query.chainId).chainId,safe=address(req.query.safe),viewer=session(req)?.account||null;
  let owner=false,approved=false;
  if(viewer){
    try{owner=await isOwner(chainId,safe,viewer)===true;}catch{}
    if(!owner){
      try{const state=await inspect(chainId,safe,viewer);approved=state.delegateRegistered===true&&BigInt(state.limit)>0n;}catch{}
    }
  }
  const rows=db.prepare('SELECT id,chain_id,safe_address,spender,recipient,amount_units,reason,status,tx_hash,created_at FROM records WHERE chain_id=? AND safe_address=? AND (tx_hash IS NOT NULL OR ?=1 OR (?=1 AND spender=?)) ORDER BY created_at DESC LIMIT 100').all(chainId,safe,owner?1:0,approved?1:0,viewer||'');
  res.json({viewer,owner,records:rows.map(row=>{
    const reasonVisible=owner||(approved&&row.spender===viewer);
    return {id:row.id,chain_id:row.chain_id,safe_address:row.safe_address,spender:row.spender,recipient:row.recipient,amount_units:row.amount_units,status:row.status,tx_hash:row.tx_hash,created_at:row.created_at,reason:reasonVisible?row.reason:null,reasonVisible};
  })});
}));
app.use('/api',(req,res)=>res.status(404).json({error:'API route not found'}));
if(staticDirectory){
  const root=resolve(staticDirectory),index=join(root,'index.html');
  if(!existsSync(index))throw new Error(`Built app not found at ${index}; run npm run build`);
  app.use(express.static(root,{index:false,setHeaders(res,file){res.setHeader('Cache-Control',/\/assets\/[^/]+-[\w-]{8,}\./.test(file)?'public, max-age=31536000, immutable':'no-cache');}}));
  app.get(/^\/$|^\/about$|^\/demo(?:\/admin)?$|^\/jar\/.*$/,(_,res)=>{res.setHeader('Cache-Control','no-store');res.sendFile(index);});
}
app.use((req,res)=>res.status(404).type('text/plain').send('Not found'));
app.use((err,req,res,next)=>{const msg=err instanceof Error?err.message:'Request failed';const code=err instanceof AdminAccessError?403:err.status===429?429:err.status===409?409:err.status===422?422:err.status===404?404:err.status&&err.status>=500?503:/Invalid|invalid|does not match|Unsupported|expired|required|exceeds|changed|not found|already|outside|low|version|not deployed|not enabled|not active|Jar name|delegate|allowance|spending change|spender|module|token|pagination|Policy list|Token list|configuration preparation|Safe version|onchain changes|reactivat|Safe queue|MultiSend|Direct queueing|No calls|Owner signature|Queue review|Safe calls/.test(msg)?400:500;res.status(code).json({error:code===500?'Unable to complete request; check API and RPC connectivity':msg});});
return {app,db,prune};
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const production=process.env.COOKIEJAR_MODE==='production',port=Number(process.env.PORT||process.env.API_PORT||(production?4173:3001)),host=process.env.HOST||'127.0.0.1';
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('PORT must be between 1 and 65535');
  if(host!=='127.0.0.1'&&host!=='localhost'&&!process.env.APP_ORIGIN)throw new Error('Set APP_ORIGIN explicitly before binding to a nonlocal HOST');
  const origin=process.env.APP_ORIGIN||(production?`http://127.0.0.1:${port}`:'http://127.0.0.1:5173');
  if(!['127.0.0.1','localhost','::1'].includes(host)&&['localhost','127.0.0.1','[::1]'].includes(checkedOrigin(origin).hostname))throw new Error('A nonlocal HOST requires a nonlocal HTTPS APP_ORIGIN');
  const {app,db,prune}=createApp({databasePath:process.env.DATABASE_PATH||resolve('data/spend.sqlite'),origin,staticDirectory:production?resolve('dist'):null});
  const server=app.listen(port,host,()=>console.log(`CookieJar ${production?'app':'API'} listening on ${host}:${port}`));
  const timer=setInterval(prune,30*60000);timer.unref();
  const shutdown=()=>{clearInterval(timer);server.close(()=>{db.close();process.exit(0);});};
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
}
