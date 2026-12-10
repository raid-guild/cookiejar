import test from 'node:test';
import assert from 'node:assert/strict';
import { allowanceUsed, paymentAvailability, preflightPayment, usedAllowanceMessage, type SpendableAllowance } from './paymentAvailability';

const allowance = (patch: Partial<SpendableAllowance> = {}): SpendableAllowance => ({
  delegateRegistered: true, limit: '50000000', remaining: '50000000', balance: '100000000',
  periodMinutes: '1440', nextReset: Date.UTC(2026, 11, 11, 17, 17), ...patch,
});

test('used recurring and one-time allowances have distinct instructions', () => {
  const recurring = allowance({ remaining: '0' });
  assert.equal(allowanceUsed(recurring), true);
  assert.equal(paymentAvailability(recurring, '1', 'USDC.e').kind, 'exhausted');
  assert.match(usedAllowanceMessage(recurring, 'USDC.e', 'en-US'), /Available again after .*2026.* [A-Z]{2,5}/);
  const once = allowance({ remaining: '0', periodMinutes: '0', nextReset: null });
  assert.match(usedAllowanceMessage(once, 'USDC.e'), /Ask the Safe signers to renew/);
  assert.equal(allowanceUsed(allowance({ limit: '0', remaining: '0' })), false);
});

test('exact base units distinguish amount, allowance, and Safe balance', () => {
  const partial = allowance({ remaining: '1234567' });
  assert.equal(paymentAvailability(partial, '1.234567', 'USDC.e').kind, 'ok');
  assert.deepEqual(paymentAvailability(partial, '1.234568', 'USDC.e'), {
    kind: 'overAllowance', message: 'Only 1.234567 USDC.e remains in this allowance.',
  });
  assert.equal(paymentAvailability(partial, '1.2345678', 'USDC.e').kind, 'invalid');
  assert.equal(paymentAvailability(partial, '0', 'USDC.e').kind, 'invalid');
  assert.equal(paymentAvailability(partial, '-1', 'USDC.e').kind, 'invalid');
  assert.equal(paymentAvailability(allowance({ balance: '2000000' }), '3', 'USDC.e').kind, 'overBalance');
});

test('fresh exhausted allowance blocks before any wallet request and preserves entered payment', async () => {
  const entered = { recipient: '0x1111111111111111111111111111111111111111', amount: '10', reason: 'Test expense' };
  let shown: SpendableAllowance | null = allowance();
  let walletRequests = 0;
  assert.equal(paymentAvailability(shown, entered.amount, 'USDC.e').kind, 'ok');
  await assert.rejects(async () => {
    await preflightPayment(async () => allowance({ remaining: '0' }), () => {}, a => { shown = a; }, entered.amount, 'USDC.e');
    walletRequests++;
  }, /used your allowance/);
  assert.equal(walletRequests, 0);
  assert.equal(paymentAvailability(shown, entered.amount, 'USDC.e').kind, 'exhausted');
  assert.equal(entered.amount, '10');
  assert.equal(entered.reason, 'Test expense');
});

test('fresh revocation blocks before wallet requests even if an old allowance had remaining funds', async () => {
  const old = allowance({ remaining: '40000000' });
  let shown = old;
  let walletRequests = 0;
  assert.equal(paymentAvailability(old, '10', 'USDC.e').kind, 'ok');
  await assert.rejects(async () => {
    await preflightPayment(async () => allowance({ delegateRegistered: false, remaining: '40000000' }), () => {}, a => { shown = a; }, '10', 'USDC.e');
    walletRequests++;
  }, /no longer an approved spender/);
  assert.equal(walletRequests, 0);
  assert.equal(paymentAvailability(shown, '10', 'USDC.e').kind, 'notApproved');
  await assert.rejects(preflightPayment(async () => allowance({ limit: '0', remaining: '40000000' }), () => {}, () => {}, '10', 'USDC.e'), /no longer has an allowance/);
});
