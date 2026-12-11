import test from 'node:test';
import assert from 'node:assert/strict';
import {isCurrentPublicJarRequest} from './publicJar';
test('a public response cannot update another jar or a closed spending route',()=>{
 assert.equal(isCurrentPublicJarRequest(1,1,'100:one','100:one',true),true);
 assert.equal(isCurrentPublicJarRequest(1,2,'100:one','100:one',true),false);
 assert.equal(isCurrentPublicJarRequest(1,1,'100:one','100:two',true),false);
 assert.equal(isCurrentPublicJarRequest(1,1,'100:one','100:one',false),false);
});
