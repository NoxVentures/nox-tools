import { formatEther } from 'ethers'

/*
 * JSON-RPC batch balance query, migrated from Robots `src/utils/batchBalanceQuery.ts` (71067c4, including the
 * NV-125 fixes: responses matched by id, unknown balances carry `error`). Read-only calls only:
 * eth_getBalance, eth_getTransactionCount and an ERC20 balanceOf eth_call. Requests carry addresses, never keys.
 */

const BALANCE_OF_SELECTOR = '0x70a08231'

export interface BatchBalanceResult {
  address: string
  nativeBalance: string
  tokenBalance?: string
  nonce?: number
  error?: string
}

interface RpcRequest {
  jsonrpc: '2.0'
  id: number
  method: string
  params: unknown[]
}

interface RpcResponse {
  id?: unknown
  result?: string
}

export async function batchQueryBalances(
  rpcUrl: string,
  addresses: string[],
  tokenAddress?: string,
  batchSize = 100,
): Promise<BatchBalanceResult[]> {
  const results: BatchBalanceResult[] = []
  for (let i = 0; i < addresses.length; i += batchSize) {
    results.push(...(await queryBatch(rpcUrl, addresses.slice(i, i + batchSize), tokenAddress)))
  }
  return results
}

const toFixed4 = (wei: bigint) => parseFloat(formatEther(wei)).toFixed(4)

async function queryBatch(rpcUrl: string, addresses: string[], tokenAddress?: string): Promise<BatchBalanceResult[]> {
  const requests: RpcRequest[] = []
  let requestId = 1
  const idsByAddress: { balance: number; nonce: number; token?: number }[] = []

  addresses.forEach((address) => {
    idsByAddress.push({ balance: requestId, nonce: requestId + 1, token: tokenAddress ? requestId + 2 : undefined })
    requests.push({ jsonrpc: '2.0', id: requestId++, method: 'eth_getBalance', params: [address, 'latest'] })
    requests.push({ jsonrpc: '2.0', id: requestId++, method: 'eth_getTransactionCount', params: [address, 'latest'] })
    if (tokenAddress) {
      const data = BALANCE_OF_SELECTOR + address.slice(2).padStart(64, '0')
      requests.push({ jsonrpc: '2.0', id: requestId++, method: 'eth_call', params: [{ to: tokenAddress, data }, 'latest'] })
    }
  })

  try {
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requests),
    })
    if (!response.ok) throw new Error(`RPC request failed: ${response.status}`)
    const body: unknown = await response.json()
    if (!Array.isArray(body)) throw new Error('RPC 未返回批量结果')
    const byId = new Map<number, RpcResponse>()
    body.forEach((item: RpcResponse) => {
      if (item && typeof item.id === 'number') byId.set(item.id, item)
    })

    return addresses.map((address, i) => {
      const ids = idsByAddress[i]
      const balanceResponse = byId.get(ids.balance)
      const nonceResponse = byId.get(ids.nonce)
      const tokenResponse = ids.token !== undefined ? byId.get(ids.token) : undefined
      const problems: string[] = []
      try {
        let nativeBalance = '0'
        if (balanceResponse?.result) nativeBalance = toFixed4(BigInt(balanceResponse.result))
        else problems.push('balance unavailable')

        let nonce = 0
        if (nonceResponse?.result) nonce = parseInt(nonceResponse.result, 16)
        else problems.push('nonce unavailable')

        let tokenBalance: string | undefined
        if (tokenAddress) {
          if (tokenResponse?.result && tokenResponse.result !== '0x') {
            try {
              tokenBalance = toFixed4(BigInt(tokenResponse.result))
            } catch {
              problems.push('token balance unparsable')
            }
          } else {
            problems.push('token balance unavailable')
          }
        }
        return { address, nativeBalance, tokenBalance, nonce, ...(problems.length ? { error: problems.join(', ') } : {}) }
      } catch {
        return { address, nativeBalance: '0', nonce: 0, error: 'Parse error' }
      }
    })
  } catch (error) {
    return addresses.map((address) => ({
      address,
      nativeBalance: '0',
      nonce: 0,
      error: error instanceof Error ? error.message : 'Unknown error',
    }))
  }
}

// Only nonce/token problems leave the native balance valid (Robots useBalanceQuery, NV-125).
const FIELD_ONLY_PROBLEMS = new Set(['nonce unavailable', 'token balance unavailable', 'token balance unparsable'])

export const nativeBalanceOf = (item: BatchBalanceResult): string | undefined => {
  if (!item.error) return item.nativeBalance
  return item.error.split(', ').every((p) => FIELD_ONLY_PROBLEMS.has(p)) ? item.nativeBalance : undefined
}

export const tokenBalanceOf = (item: BatchBalanceResult): string | undefined => item.tokenBalance
