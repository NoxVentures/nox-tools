import { base, bsc, bscTestnet, linea, mainnet, type Chain } from 'viem/chains'

/*
 * Networks supported by the Robots tools (wagmi.ts: eth, bsc, bsc-test, base, linea). Robots followed the
 * connected wallet's network with BSC (56) as fallback; this tool needs no wallet, so the network is chosen
 * on the page and remembered locally. Default stays BSC.
 *
 * RPC: public defaults from viem. A deployment can override per chain with VITE_NOX_RPC_URLS
 * (JSON {"56":"https://…"}); per-group custom RPC in the balance settings wins over both.
 * Robots' built-in provider URLs (which embed an API key) are deliberately not copied into this public repo.
 */
export const CHAINS: Chain[] = [bsc, mainnet, bscTestnet, base, linea]
export const DEFAULT_CHAIN_ID = bsc.id
export const CHAIN_KEY = 'nox-tools.chain_id'

const RPC_OVERRIDES: Record<string, string> = (() => {
  try {
    const raw = import.meta.env.VITE_NOX_RPC_URLS as string | undefined
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
})()

export function chainById(id: number): Chain {
  return CHAINS.find((c) => c.id === id) ?? bsc
}

export function defaultRpcUrl(chain: Chain): string | undefined {
  const override = RPC_OVERRIDES[String(chain.id)]
  if (override && /^https?:\/\//i.test(override)) return override
  return chain.rpcUrls.default.http[0]
}

export function loadChainId(): number {
  try {
    const id = Number(window.localStorage.getItem(CHAIN_KEY))
    if (CHAINS.some((c) => c.id === id)) return id
  } catch {
    // ignore
  }
  return DEFAULT_CHAIN_ID
}

export function saveChainId(id: number): void {
  try {
    window.localStorage.setItem(CHAIN_KEY, String(id))
  } catch {
    // ignore
  }
}
