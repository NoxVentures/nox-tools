import { batchQueryBalances, nativeBalanceOf, tokenBalanceOf } from '../balance/batchQuery'
import { BSC_USDT } from './settings'

/*
 * Native balance, USDT balance (BSC) and nonce per wallet: Robots CT Swap handleQueryBalance with the shared
 * batchQueryBalances (same requests, 100 wallets per request, 4 decimals). A failed read is `null` (unknown);
 * Robots stored '0' for it.
 */

export interface CtBalance {
  native: string | null
  /** undefined: not read on this network */
  usdt: string | null | undefined
  nonce: number | null
}

export async function queryCtBalances(rpcUrl: string, chainId: number, addresses: string[]): Promise<Map<string, CtBalance>> {
  const withUsdt = chainId === 56
  const rows = await batchQueryBalances(rpcUrl, addresses, withUsdt ? BSC_USDT : undefined, 100)
  return new Map(
    rows.map((r) => {
      const native = nativeBalanceOf(r) ?? null
      // Without a native balance the whole answer may be missing, so a nonce of 0 cannot be trusted either.
      const nonce = native === null || r.error?.includes('nonce unavailable') ? null : (r.nonce ?? null)
      return [r.address, { native, usdt: withUsdt ? (tokenBalanceOf(r) ?? null) : undefined, nonce }]
    }),
  )
}

export const isZero = (b: CtBalance | undefined) => typeof b?.native === 'string' && parseFloat(b.native) === 0
export const isPositive = (b: CtBalance | undefined) => typeof b?.native === 'string' && parseFloat(b.native) > 0
/** Robots starts only when balance and nonce of every selected wallet are loaded. */
export const isLoaded = (b: CtBalance | undefined) => !!b && b.native !== null && b.nonce !== null
