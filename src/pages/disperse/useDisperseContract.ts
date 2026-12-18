import { useCallback, useEffect, useRef, useState } from 'react'
import { useAccount } from 'wagmi'
import { candidateAddresses, isDisperseContract, type Hex } from '../../lib/disperse/logic'

/*
 * Robots DisperseToken.tsx contract check: ask the connected wallet's provider for eth_getCode at the legacy,
 * createx and (after a deploy) custom addresses, and take the first whose code is the Disperse runtime.
 * Runs once per chain, like Robots; `recheck` repeats it on demand (Robots required a page reload).
 */
export type ContractState =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'found'; address: Hex; label: string }
  | { state: 'missing' }
  | { state: 'error'; reason: string }

interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
}

export function useDisperseContract(chainId: number | undefined, customAddress?: Hex) {
  const { connector, status: accountStatus } = useAccount()
  const [status, setStatus] = useState<ContractState>({ state: 'idle' })
  const lastChecked = useRef<string | null>(null)
  const run = useRef(0)

  const check = useCallback(async () => {
    if (!connector || !chainId) return
    const id = ++run.current
    setStatus({ state: 'checking' })
    let provider: Eip1193
    try {
      provider = (await connector.getProvider()) as Eip1193
    } catch {
      if (id === run.current) setStatus({ state: 'error', reason: '无法访问钱包' })
      return
    }
    const results = await Promise.all(
      candidateAddresses(customAddress).map(async (c) => {
        try {
          const code = (await provider.request({ method: 'eth_getCode', params: [c.address, 'latest'] })) as string
          return code && code !== '0x' && isDisperseContract(code) ? c : null
        } catch {
          return null
        }
      }),
    )
    if (id !== run.current) return
    const valid = results.find(Boolean)
    setStatus(valid ? { state: 'found', address: valid.address, label: valid.label } : { state: 'missing' })
  }, [connector, chainId, customAddress])

  // Key on connector id + chain, and only once fully connected: while wagmi reconnects after a reload the
  // connector is the stub restored from storage (no provider yet). A transient gap keeps the last result;
  // only a real change of wallet or network checks again.
  const key = accountStatus === 'connected' && chainId && connector ? `${connector.id}:${chainId}` : null
  useEffect(() => {
    if (!key || lastChecked.current === key) return
    lastChecked.current = key
    void check()
  }, [key, check])

  return { status, recheck: check }
}
