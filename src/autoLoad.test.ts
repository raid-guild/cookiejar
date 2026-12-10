import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoLoadCoordinator, isCurrentAllowanceRequest } from './autoLoad';

test('jar refresh waits until signing and review finish, then starts once', () => {
  const coordinator = new AutoLoadCoordinator();
  coordinator.select('owner:100:safe:0');
  assert.equal(coordinator.take(true, false, false), false);
  assert.equal(coordinator.take(false, true, false), false);
  assert.equal(coordinator.take(false, false, true), false);
  assert.equal(coordinator.take(false, false, false), true);
  assert.equal(coordinator.take(false, false, false), false);
  coordinator.defer();
  assert.equal(coordinator.take(true, false, false), false);
  assert.equal(coordinator.take(false, false, false), true);
  coordinator.select('');
  assert.equal(coordinator.take(false, false, false), false);
});

test('late allowance success, error, and finally cannot change another jar', async () => {
  const a = {chainId:100,safe:'0x1111111111111111111111111111111111111111'};
  const b = {chainId:100,safe:'0x2222222222222222222222222222222222222222'};
  const owner = '0x3333333333333333333333333333333333333333';
  let latest = 1, selected = a, active = true, account: string|null = owner;
  let resolve!: (value: string) => void;
  const pending = new Promise<string>(r => { resolve = r; });
  const applied: string[] = [];
  const current = () => isCurrentAllowanceRequest(1,latest,active,selected,a,account,owner);
  const work = pending.then(value => {if(current())applied.push(value);})
    .catch(() => {if(current())applied.push('error');})
    .finally(() => {if(current())applied.push('finished');});
  selected = b; latest = 2; resolve('old allowance'); await work;
  assert.equal(applied.length, 0);
  let reject!: (reason: Error) => void;
  const failing = new Promise<string>((_, r) => { reject = r; });
  const rejectedWork = failing.then(value => {if(current())applied.push(value);})
    .catch(() => {if(current())applied.push('error');})
    .finally(() => {if(current())applied.push('finished');});
  reject(new Error('old request failed')); await rejectedWork;
  assert.equal(applied.length, 0);
  assert.equal(isCurrentAllowanceRequest(2,latest,active,selected,b,account,owner),true);
  active = false;
  assert.equal(isCurrentAllowanceRequest(2,latest,active,selected,b,account,owner),false);
  active = true; account = null;
  assert.equal(isCurrentAllowanceRequest(2,latest,active,selected,b,account,owner),false);
});
