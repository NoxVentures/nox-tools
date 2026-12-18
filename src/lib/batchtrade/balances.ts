import { erc20Abi, type Address, type PublicClient } from 'viem'

/*
 * Token + base balances per wallet (Robots useDualTokenBalanceQuery, 71067c4): same reads, batch size and delay.
 * A failed read is `null` (unknown); Robots stored 0 and printed the wallet objects, keys included, to the console.
 */

export interface WalletBalances {
  token: bigint | null
  base: bigint | null
}

const orNull = (p: Promise<bigint>) => p.catch(() => null)

export async function queryBalances(
  client: PublicClient,
  addresses: Address[],
  token: Address,
  base: Address | undefined,
  batchSize: number,
  batchDelay: number,
  onBatch: (partial: Map<string, WalletBalances>) => void,
  cancelled: () => boolean,
): Promise<Map<string, WalletBalances>> {
  const out = new Map<string, WalletBalances>()
  const erc20 = (address: Address, owner: Address) => client.readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] })
  for (let i = 0; i < addresses.length && !cancelled(); i += batchSize) {
    await Promise.all(
      addresses.slice(i, i + batchSize).map(async (a) => {
        const [t, b] = await Promise.all([orNull(erc20(token, a)), orNull(base ? erc20(base, a) : client.getBalance({ address: a }))])
        out.set(a, { token: t, base: b })
      }),
    )
    if (cancelled()) break
    onBatch(new Map(out))
    if (i + batchSize < addresses.length) await new Promise((r) => setTimeout(r, batchDelay))
  }
  return out
}
