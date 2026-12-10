import test from 'node:test';
import assert from 'node:assert/strict';
import { jarPath, jarAdminPath, parseJarRoute } from './jarRoutes.ts';
const SAFE='0x1111111111111111111111111111111111111111';
test('jar links round trip on every supported chain',()=>{for(const id of [1,100,10,8453]){const path=jarPath(id,SAFE);assert.deepEqual(parseJarRoute(path),{kind:'valid',chainId:id,safe:SAFE});assert.equal(path.includes('name'),false);assert.deepEqual(parseJarRoute(jarAdminPath(id,SAFE)),{kind:'admin',chainId:id,safe:SAFE});}});
test('invalid jar links cannot fall back to another Safe',()=>{for(const path of ['/jar/base/not-an-address','/jar/arbitrum/'+SAFE,'/jar/base/'+SAFE+'/extra','/elsewhere'])assert.deepEqual(parseJarRoute(path),{kind:'invalid'});assert.deepEqual(parseJarRoute('/'),{kind:'none'});assert.deepEqual(parseJarRoute('/about'),{kind:'about'});assert.deepEqual(parseJarRoute('/demo'),{kind:'demo'});assert.deepEqual(parseJarRoute('/demo/admin'),{kind:'demoAdmin'});assert.throws(()=>jarPath(42161,SAFE));});
