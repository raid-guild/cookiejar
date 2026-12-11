import test from 'node:test';
import assert from 'node:assert/strict';
import {historyCredentials,historyViewerMatches,isCurrentHistoryRequest,readJarHistory} from './history';

test('anonymous history requests omit cookies and response viewer must match',()=>{
 assert.equal(historyCredentials(null),'omit');
 assert.equal(historyCredentials('0xabc'),'include');
 assert.equal(historyViewerMatches(null,null),true);
 assert.equal(historyViewerMatches('0xABC','0xabc'),true);
 assert.equal(historyViewerMatches('0xabc',null),false);
 assert.equal(historyViewerMatches(null,'0xabc'),false);
 assert.equal(historyViewerMatches('0xdef','0xabc'),false);
});

test('history request generations reject A to B to A stale responses',()=>{
 const a='100:0xsafe:0xa:1',b='100:0xsafe:0xb:2';
 const firstA=1,secondB=2,thirdA=3;
 assert.equal(isCurrentHistoryRequest(firstA,thirdA,a,a),false);
 assert.equal(isCurrentHistoryRequest(secondB,thirdA,b,a),false);
 assert.equal(isCurrentHistoryRequest(thirdA,thirdA,a,a),true);
 assert.equal(isCurrentHistoryRequest(thirdA,thirdA,a,b),false);
});

test('history reader omits cookies for guests and rejects a mismatched session viewer',async()=>{
 const calls:{url:string;credentials:RequestCredentials|undefined}[]=[];
 const fetcher=(async (url:string,options:RequestInit)=>{
  calls.push({url,credentials:options.credentials});
  return {ok:true,json:async()=>({viewer:null,records:[]})} as Response;
 }) as typeof fetch;
 await readJarHistory(100,'0xABC',null,new AbortController().signal,fetcher);
 assert.deepEqual(calls,[{url:'/api/history?chainId=100&safe=0xabc',credentials:'omit'}]);
 await assert.rejects(readJarHistory(100,'0xABC','0x123',new AbortController().signal,fetcher),/Wallet session changed/);
 assert.equal(calls[1].credentials,'include');
});
