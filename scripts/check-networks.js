import { createPublicClient, http } from 'viem';
import { NETWORKS, MODULE } from '../server/config.js';
import { MODULE_ABI, ERC20_ABI } from '../server/chain.js';
let failed=false;
for(const [key,n] of Object.entries(NETWORKS)){
  const chainId=Number(key),client=createPublicClient({transport:http(n.rpc,{timeout:10000,retryCount:1})});
  try{
    const actual=await client.getChainId();if(actual!==chainId)throw new Error(`RPC returned chain ${actual}`);
    const [moduleCode,tokenCode]=await Promise.all([client.getCode({address:MODULE}),client.getCode({address:n.usdc})]);
    if(!moduleCode||moduleCode==='0x'||!tokenCode||tokenCode==='0x')throw new Error('Module or token contract is missing');
    const [version,decimals]=await Promise.all([client.readContract({address:MODULE,abi:MODULE_ABI,functionName:'VERSION'}),client.readContract({address:n.usdc,abi:ERC20_ABI,functionName:'decimals'})]);
    if(version!=='1.0.0'||decimals!==6)throw new Error(`Module ${version}, token decimals ${decimals}`);
    console.log(`${n.name} (${chainId}): module v${version}, ${n.tokenSymbol} ${decimals} decimals, contracts present`);
  }catch(error){failed=true;console.error(`${n.name} (${chainId}): ${error.shortMessage||error.message}`);}
}
if(failed)process.exitCode=1;
