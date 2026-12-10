import { formatUnits, parseUnits } from 'viem';

export type SpendableAllowance = {
  delegateRegistered: boolean;
  limit: string;
  remaining: string;
  balance: string;
  periodMinutes: string;
  nextReset: number | null;
};

export type PaymentAvailability =
  | { kind: 'empty' | 'invalid' | 'notApproved' | 'noAllowance' | 'exhausted' | 'overAllowance' | 'overBalance'; message: string }
  | { kind: 'ok'; units: bigint };

export function allowanceUsed(allowance: SpendableAllowance | null): boolean {
  return Boolean(allowance?.delegateRegistered && BigInt(allowance.limit) > 0n && BigInt(allowance.remaining) === 0n);
}

export function usedAllowanceMessage(allowance: SpendableAllowance, symbol: string, locale?: string): string {
  if (allowance.periodMinutes === '0') return `This one-time ${symbol} allowance has been used. Ask the Safe signers to renew it.`;
  if (allowance.nextReset) {
    const when = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(allowance.nextReset);
    return `You've used your allowance for this period. Available again after ${when}.`;
  }
  return `You've used your allowance for this period. Refresh Safe to check when it resets.`;
}

export function paymentAvailability(allowance: SpendableAllowance | null, amount: string, symbol: string): PaymentAvailability {
  if (!amount.trim()) return { kind: 'empty', message: 'Enter an amount.' };
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(amount)) return { kind: 'invalid', message: 'Enter a positive amount with up to six decimals.' };
  const units = parseUnits(amount, 6);
  if (units <= 0n) return { kind: 'invalid', message: 'Enter a positive amount with up to six decimals.' };
  if (!allowance) return { kind: 'invalid', message: 'Refresh Safe to load your allowance.' };
  if (!allowance.delegateRegistered) return { kind: 'notApproved', message: 'This wallet is no longer an approved spender for this Safe. Ask the Safe signers to add it again.' };
  if (BigInt(allowance.limit) === 0n) return { kind: 'noAllowance', message: 'This wallet no longer has an allowance on this Safe. Ask the Safe signers to renew it.' };
  if (allowanceUsed(allowance)) return { kind: 'exhausted', message: usedAllowanceMessage(allowance, symbol) };
  if (units > BigInt(allowance.remaining)) return { kind: 'overAllowance', message: `Only ${formatUnits(BigInt(allowance.remaining), 6)} ${symbol} remains in this allowance.` };
  if (units > BigInt(allowance.balance)) return { kind: 'overBalance', message: `The Safe has ${formatUnits(BigInt(allowance.balance), 6)} ${symbol} available.` };
  return { kind: 'ok', units };
}

export async function preflightPayment<T extends SpendableAllowance>(
  fetchAllowance: () => Promise<T>,
  assertCurrent: () => void,
  showAllowance: (allowance: T) => void,
  amount: string,
  symbol: string,
): Promise<T> {
  const latest = await fetchAllowance();
  assertCurrent();
  showAllowance(latest);
  const check = paymentAvailability(latest, amount, symbol);
  if (check.kind !== 'ok') throw new Error(check.message);
  return latest;
}
