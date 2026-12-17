import { createPublicClient, formatUnits, http, type Address, type Chain } from 'viem'

/*
 * "Contract mode" balance query (Robots useCustomContract.batchGetTokenBalance, 71067c4): one read-only eth_call
 * to the existing Disperse contract's `batchGetTokenBalance(token, accounts)`. Zero address = native balance.
 * Same contract address and ABI fragment as Robots; nothing is signed or sent.
 */

export const DISPERSE_CONTRACT_ADDRESS: Address = '0x94ce0dd09C5D0bcd3Bfd0F4ADB8759E01451aCA5'
const ZERO: Address = '0x0000000000000000000000000000000000000000'

const BATCH_GET_TOKEN_BALANCE_ABI = [
  {
    inputs: [
      { internalType: 'address', name: 'token', type: 'address' },
      { internalType: 'address[]', name: 'accounts', type: 'address[]' },
    ],
    name: 'batchGetTokenBalance',
    outputs: [{ internalType: 'uint256[]', name: '', type: 'uint256[]' }],
    stateMutability: 'view',
    type: 'function',
  },
] as const

const isAddress = (value: string | null | undefined): value is Address => !!value && /^0x[a-fA-F0-9]{40}$/.test(value)

export async function contractBatchBalances(chain: Chain, rpcUrl: string, tokenAddress: string, addresses: string[]): Promise<string[]> {
  if (addresses.length === 0) throw new Error('地址列表不能为空')
  for (const addr of addresses) if (!isAddress(addr)) throw new Error('存在无效的地址格式')
  const client = createPublicClient({ chain, transport: http(rpcUrl) })
  const result = await client.readContract({
    address: DISPERSE_CONTRACT_ADDRESS,
    abi: BATCH_GET_TOKEN_BALANCE_ABI,
    functionName: 'batchGetTokenBalance',
    args: [isAddress(tokenAddress) ? tokenAddress : ZERO, addresses as Address[]],
  })
  return result.map((balance) => formatUnits(balance, 18))
}
