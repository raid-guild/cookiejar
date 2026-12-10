export type JarAllowance = {
  delegateRegistered: boolean;
  limit: string;
  remaining: string;
};

/** A removed delegate can retain old allowance storage, but cannot spend it. */
export function jarSpendingView(allowance: JarAllowance | null) {
  const approved = Boolean(allowance?.delegateRegistered);
  const configured = approved && BigInt(allowance!.limit) > 0n;
  return {
    approved,
    configured,
    canSpend: configured,
    availableUnits: configured ? allowance!.remaining : '0',
  };
}
