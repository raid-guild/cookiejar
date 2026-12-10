import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthSequence, sameAccount, selectedWalletAccount } from './walletAccount';

const first = '0x1111111111111111111111111111111111111111';
const second = '0x2222222222222222222222222222222222222222';

test('switch asks the injected wallet to choose an account and reads the result', async () => {
  const calls: string[] = [];
  const provider = { request: async ({ method }: { method: string }) => {
    calls.push(method);
    if (method === 'wallet_requestPermissions') return [{ parentCapability: 'eth_accounts' }];
    if (method === 'eth_accounts') return [second];
    throw new Error('unexpected wallet method');
  } };
  assert.equal(await selectedWalletAccount(provider, true), second);
  assert.deepEqual(calls, ['wallet_requestPermissions', 'eth_accounts']);
  assert.equal(sameAccount(first, first.toUpperCase().replace('0X', '0x')), true);
});

test('cancelled and unsupported account chooser do not fall back to another wallet method', async () => {
  const calls: string[] = [];
  const provider = { request: async ({ method }: { method: string }) => {
    calls.push(method);
    throw Object.assign(new Error('Cancelled'), { code: 4001 });
  } };
  await assert.rejects(selectedWalletAccount(provider, true), /Cancelled/);
  assert.deepEqual(calls, ['wallet_requestPermissions']);
  const unsupported = { request: async () => { throw Object.assign(new Error('unsupported'), { code: 4200 }); } };
  await assert.rejects(selectedWalletAccount(unsupported, true), /Select another account in your wallet extension/);
});

test('initial connect reads selected account before requesting permission', async () => {
  const calls: string[] = [];
  const provider = { request: async ({ method }: { method: string }) => { calls.push(method); return [first]; } };
  assert.equal(await selectedWalletAccount(provider, false), first);
  assert.deepEqual(calls, ['eth_accounts']);
});

test('cookie logout completes before another sign-in and stale auth is rejected', async () => {
  const sequence = new AuthSequence();
  const order: string[] = [];
  let finishLogout!: () => void;
  const waitLogout = new Promise<void>(resolve => { finishLogout = resolve; });
  const oldGeneration = sequence.snapshot();
  const logout = sequence.run(async () => { order.push('logout-start'); await waitLogout; order.push('logout-done'); });
  const newGeneration = sequence.invalidate();
  const signIn = sequence.run(async () => { order.push('sign-in'); return second; });
  assert.equal(sequence.current(oldGeneration), false);
  assert.equal(sequence.current(newGeneration), true);
  finishLogout();
  await Promise.all([logout, signIn]);
  assert.deepEqual(order, ['logout-start', 'logout-done', 'sign-in']);
});
