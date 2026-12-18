import { useConfig } from 'wagmi'
import { readContract } from 'wagmi/actions'
import { erc20Abi } from '../../lib/disperse/contracts'
import { allowanceSpender, type Hex, type TokenInfo } from '../../lib/disperse/logic'

/** Robots TokenLoader reads (five readContract calls; wagmi batches them like Robots), allowance spender from generated.ts. */
export function useTokenReader(chainId: number, account: Hex) {
  const config = useConfig()
  return async (address: Hex): Promise<TokenInfo> => {
    const spender = allowanceSpender(chainId) as Hex
    const read = <T,>(functionName: 'name' | 'symbol' | 'decimals' | 'balanceOf' | 'allowance', args?: readonly unknown[]) =>
      readContract(config, { address, abi: erc20Abi, functionName, args, chainId } as Parameters<typeof readContract>[1]) as Promise<T>
    const [name, symbol, decimals, balance, allowance] = await Promise.all([
      read<string>('name'),
      read<string>('symbol'),
      read<number>('decimals'),
      read<bigint>('balanceOf', [account]),
      read<bigint>('allowance', [account, spender]),
    ])
    return { address, name, symbol, decimals: Number(decimals), balance, allowance }
  }
}

