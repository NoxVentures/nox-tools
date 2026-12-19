import { useCallback, useEffect, useRef, useState } from 'react'
import { queryCtBalances, type CtBalance } from '../../lib/ctswap/balances'

/** Balances belong to one network + RPC (`scope`); a late answer for another one is dropped. */
export function useCtBalances(scope: string) {
  const [data, setData] = useState<{ scope: string; map: Map<string, CtBalance>; at: number }>({ scope, map: new Map(), at: 0 })
  const [querying, setQuerying] = useState(false)
  const run = useRef(0)
  useEffect(() => {
    run.current += 1
    setQuerying(false)
    return () => {
      run.current += 1
    }
  }, [scope])

  /** Number of wallets with a failed read; undefined when the query was superseded. */
  const query = useCallback(
    async (rpcUrl: string, chainId: number, addresses: string[]) => {
      const id = ++run.current
      setQuerying(true)
      const map = await queryCtBalances(rpcUrl, chainId, addresses)
      if (run.current !== id) return undefined
      setQuerying(false)
      setData({ scope, map, at: Date.now() })
      return [...map.values()].filter((b) => b.native === null || b.usdt === null || b.nonce === null).length
    },
    [scope],
  )
  const current = data.scope === scope ? data : undefined
  return { balances: current?.map ?? new Map<string, CtBalance>(), at: current?.at ?? 0, querying, query }
}
