import { isAddress } from 'viem';

// Address from Safe's Allowance Module v1.0.0 changelog. Every use is checked onchain.
export const MODULE = '0x691f59471bfd2b7d639dcf74671a2d648ed1e331';
export const ZERO = '0x0000000000000000000000000000000000000000';
export const NETWORKS = Object.freeze({
  1: { name: 'Ethereum', rpc: process.env.RPC_1 || 'https://ethereum-rpc.publicnode.com', explorer: 'https://etherscan.io/tx/', usdc: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', tokenSymbol: 'USDC', safePrefix: 'eth' },
  100: { name: 'Gnosis', rpc: process.env.RPC_100 || 'https://gnosis-rpc.publicnode.com', explorer: 'https://gnosisscan.io/tx/', usdc: '0x2a22f9c3b484c3629090feed35f17ff8f88f76f0', tokenSymbol: 'USDC.e', safePrefix: 'gno' },
  10: { name: 'Optimism', rpc: process.env.RPC_10 || 'https://optimism-rpc.publicnode.com', explorer: 'https://optimistic.etherscan.io/tx/', usdc: '0x0b2c639c533813f4aa9d7837caf62653d097ff85', tokenSymbol: 'USDC', safePrefix: 'oeth' },
  8453: { name: 'Base', rpc: process.env.RPC_8453 || 'https://base-rpc.publicnode.com', explorer: 'https://basescan.org/tx/', usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', tokenSymbol: 'USDC', safePrefix: 'base' },
});
export function network(id) { const n = NETWORKS[Number(id)]; if (!n) throw new Error('Unsupported network'); return { chainId: Number(id), ...n, module: MODULE }; }
export function address(value) { if (typeof value !== 'string' || !isAddress(value)) throw new Error('Invalid address'); return value.toLowerCase(); }
