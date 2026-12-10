import { isAddress } from 'viem';

export type InjectedProvider = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };

export function sameAccount(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

function firstAccount(value: unknown): string | null {
  return Array.isArray(value) && typeof value[0] === 'string' && isAddress(value[0]) ? value[0] : null;
}

export async function selectedWalletAccount(provider: InjectedProvider, switchAccount: boolean): Promise<string> {
  if (switchAccount) {
    try { await provider.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] }); }
    catch (error) {
      const code = (error as { code?: number })?.code;
      if (code === 4200 || code === -32601) throw new Error('This wallet cannot open an account chooser. Select another account in your wallet extension, then connect it here.');
      throw error;
    }
  } else {
    const available = firstAccount(await provider.request({ method: 'eth_accounts' }));
    if (available) return available;
    await provider.request({ method: 'eth_requestAccounts' });
  }
  const account = firstAccount(await provider.request({ method: 'eth_accounts' }));
  if (!account) throw new Error('No wallet account is selected. Choose an account in your wallet extension.');
  return account;
}

/** Orders cookie mutations and invalidates delayed authentication results. */
export class AuthSequence {
  private generation = 0;
  private tail: Promise<unknown> = Promise.resolve();

  invalidate(): number { return ++this.generation; }
  snapshot(): number { return this.generation; }
  current(generation: number): boolean { return generation === this.generation; }
  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.catch(() => {}).then(operation);
    this.tail = result.catch(() => {});
    return result;
  }
}
