import { formatUnits } from 'viem'
import { CHAINS } from '../../lib/chains'

/** Exact amount (formatUnits, as Robots shows it); never rounded. */
export function amount(value: bigint, decimals: number): string {
  return formatUnits(value, decimals)
}

export function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a
}

export function explorerTx(hash: string, chainId: number | undefined): string | undefined {
  const chain = CHAINS.find((c) => c.id === chainId)
  const url = chain?.blockExplorers?.default?.url
  return url ? `${url}/tx/${hash}` : undefined
}

export function chainName(chainId: number | undefined): string {
  return CHAINS.find((c) => c.id === chainId)?.name ?? (chainId ? `网络 ${chainId}` : '—')
}

/** NV-080 D5: data older than this is marked stale (same 10 minutes as the wallet balance query). */
export const STALE_MS = 10 * 60 * 1000
