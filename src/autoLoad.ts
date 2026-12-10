/** Keeps one pending read for the selected jar while signing or reviewing. */
export class AutoLoadCoordinator {
  private key = '';
  private pending = false;

  select(key: string) {
    if (key === this.key) return;
    this.key = key;
    this.pending = Boolean(key);
  }

  defer() { if (this.key) this.pending = true; }
  cancel() { this.pending = false; }
  ready(busy: boolean, reviewing: boolean, loading: boolean) { return this.pending && !busy && !reviewing && !loading; }
  take(busy: boolean, reviewing: boolean, loading: boolean) {
    if (!this.ready(busy, reviewing, loading)) return false;
    this.pending = false;
    return true;
  }
}

export function isCurrentAllowanceRequest(
  request: number,
  latest: number,
  live: boolean,
  selected: { chainId: number; safe: string },
  target: { chainId: number; safe: string },
  account: string | null,
  owner: string,
) {
  return request === latest && live && selected.chainId === target.chainId &&
    selected.safe.toLowerCase() === target.safe.toLowerCase() &&
    account?.toLowerCase() === owner.toLowerCase();
}
