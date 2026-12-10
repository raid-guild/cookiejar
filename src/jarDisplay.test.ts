import test from 'node:test';
import assert from 'node:assert/strict';
import { jarSpendingView } from './jarDisplay';

test('removed spender cannot see stale allowance as spendable', () => {
  assert.deepEqual(jarSpendingView({delegateRegistered:false,limit:'50000000',remaining:'50000000'}), {
    approved:false,configured:false,canSpend:false,availableUnits:'0',
  });
});

test('unconfigured and configured allowances keep their distinct states', () => {
  assert.equal(jarSpendingView({delegateRegistered:false,limit:'0',remaining:'0'}).availableUnits,'0');
  assert.equal(jarSpendingView({delegateRegistered:true,limit:'0',remaining:'0'}).canSpend,false);
  assert.equal(jarSpendingView({delegateRegistered:true,limit:'50000000',remaining:'25000000'}).availableUnits,'25000000');
  const exhausted=jarSpendingView({delegateRegistered:true,limit:'50000000',remaining:'0'});
  assert.equal(exhausted.configured,true);
  assert.equal(exhausted.availableUnits,'0');
});
