import { isAddress } from 'viem';

export const JAR_NETWORKS = {ethereum: 1, gnosis: 100, optimism: 10, base: 8453} as const;
const SLUGS: Record<number, keyof typeof JAR_NETWORKS> = {1:'ethereum',100:'gnosis',10:'optimism',8453:'base'};
export type JarLocation = { chainId: number; safe: string };
export type ParsedJarRoute = { kind: 'none' } | { kind: 'about' } | { kind: 'demo' | 'demoAdmin' } |  { kind: 'invalid' } | ({ kind: 'valid' | 'admin' } & JarLocation);
export function parseJarRoute(pathname: string): ParsedJarRoute {
  if (pathname === '/' || pathname === '') return {kind:'none'};
  if (pathname === '/about') return {kind:'about'};
  if (pathname === '/demo') return {kind:'demo'};
  if (pathname === '/demo/admin') return {kind:'demoAdmin'};
  if (!pathname.startsWith('/jar/')) return {kind:'invalid'};
  const parts = pathname.split('/');
  if((parts.length!==4&&!(parts.length===5&&parts[4]==='admin')) || !Object.prototype.hasOwnProperty.call(JAR_NETWORKS, parts[2]) || !isAddress(parts[3])) return {kind:'invalid'};
  return {kind:parts.length===5?'admin':'valid',chainId:JAR_NETWORKS[parts[2] as keyof typeof JAR_NETWORKS],safe:parts[3].toLowerCase()};
}
export function jarPath(chainId: number, safe: string): string {
  const slug=SLUGS[chainId];
  if(!slug || !isAddress(safe)) throw new Error('Invalid jar network or Safe address');
  return `/jar/${slug}/${safe.toLowerCase()}`;
}

export function jarAdminPath(chainId:number,safe:string):string{return `${jarPath(chainId,safe)}/admin`; }
