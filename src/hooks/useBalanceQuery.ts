import { useCallback, useEffect, useRef, useState } from 'react'
import type { Chain } from 'viem'
import type { Wallet, WalletGroup } from '../lib/wallet/types'
import { batchQueryBalances, nativeBalanceOf, tokenBalanceOf, type BatchBalanceResult } from '../lib/balance/batchQuery'
import { contractBatchBalances } from '../lib/balance/contractQuery'
import { loadBalanceConfig, saveBalanceConfig, type BalanceConfig } from '../lib/balance/config'
import { defaultRpcUrl } from '../lib/chains'

/*
 * Balance query for one group (Robots useBalanceQuery + WalletGroupDetail status, 71067c4/NV-125).
 * Query logic is unchanged: fast mode = JSON-RPC batch of 200 with a timeout race; contract mode = Disperse
 * batchGetTokenBalance. A wallet whose value did not come back is "unknown" (balanceError), never 0.
 * The result is page state only (not persisted), as in Robots.
 */

export interface WalletRow extends Wallet {
  balance?: string
  tokenBalance?: string
  balanceError?: boolean
}

/** Robots marks a finished query stale after 10 minutes (NV-080 D5). */
export const BALANCE_STALE_MS = 10 * 60 * 1000

export type BalanceStatus =
  | { state: 'idle' }
  | { state: 'querying' }
  | { state: 'done'; at: number; failed: number; total: number; token: boolean }
  | { state: 'failed'; at: number; reason: string }

export type Notify = (kind: 'success' | 'warning' | 'error', text: string) => void

export function useBalanceQuery(group: WalletGroup, chain: Chain, notify: Notify) {
  const [config, setConfig] = useState<BalanceConfig>(() => loadBalanceConfig(group.id))
  const [rows, setRows] = useState<WalletRow[]>(group.wallets)
  const [status, setStatus] = useState<BalanceStatus>({ state: 'idle' })
  const run = useRef(0)

  // Group switch: reload settings and drop any result. Wallet list change: reset rows (Robots setWalletsData).
  useEffect(() => {
    setConfig(loadBalanceConfig(group.id))
    setStatus({ state: 'idle' })
    run.current += 1
  }, [group.id])
  useEffect(() => {
    setRows(group.wallets)
  }, [group.wallets])
  // Network switch invalidates shown balances: results are keyed to the chain they were queried on, so a
  // switch shows "unknown" in the same render, and a query still in flight is discarded.
  const [resultChain, setResultChain] = useState(chain.id)
  useEffect(() => {
    run.current += 1
  }, [chain.id])
  const current = resultChain === chain.id

  const updateConfig = useCallback(
    (next: BalanceConfig) => {
      saveBalanceConfig(group.id, next)
      setConfig(next)
    },
    [group.id],
  )

  const query = useCallback(async () => {
    const wallets = group.wallets
    if (wallets.length === 0) {
      notify('warning', '没有钱包需要查询')
      return
    }
    const ticket = ++run.current
    setResultChain(chain.id)
    setStatus({ state: 'querying' })
    const addresses = wallets.map((w) => w.address)
    const isToken = !!config.tokenAddress
    const rpcUrl = config.customRpcUrl || defaultRpcUrl(chain)
    const symbol = chain.nativeCurrency.symbol
    const label = isToken ? 'Token 余额' : `${symbol} 余额`
    try {
      if (!rpcUrl) throw new Error('未配置 RPC 节点')
      let balances: (string | undefined)[]
      if (config.useFastMode !== false) {
        const timeoutMs = (config.timeout || 30) * 1000
        let timer: ReturnType<typeof setTimeout> | undefined
        const results = await Promise.race<BatchBalanceResult[]>([
          batchQueryBalances(rpcUrl, addresses, config.tokenAddress || undefined, 200),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('查询超时')), timeoutMs)
          }),
        ]).finally(() => clearTimeout(timer))
        balances = results.map((item) => (isToken ? tokenBalanceOf(item) : nativeBalanceOf(item)))
      } else {
        let timer: ReturnType<typeof setTimeout> | undefined
        balances = await Promise.race<string[]>([
          contractBatchBalances(chain, rpcUrl, config.tokenAddress, addresses),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('查询超时')), config.timeout * 1000)
          }),
        ]).finally(() => clearTimeout(timer))
      }
      if (ticket !== run.current) return
      const failed = balances.filter((b) => b === undefined).length
      setRows(
        wallets.map((w, i) => {
          const value = balances[i]
          return isToken ? { ...w, tokenBalance: value, balanceError: value === undefined } : { ...w, balance: value, balanceError: value === undefined }
        }),
      )
      if (failed === addresses.length) {
        setStatus({ state: 'failed', at: Date.now(), reason: `${addresses.length} 个地址均未返回数据` })
        notify('error', `${label}查询失败：${addresses.length} 个地址均未返回数据`)
      } else {
        setStatus({ state: 'done', at: Date.now(), failed, total: addresses.length, token: isToken })
        if (failed > 0) notify('warning', `${label}查询完成，其中 ${failed} 个地址未返回数据`)
        else notify('success', `${label}查询完成，共 ${addresses.length} 个地址`)
      }
    } catch (error) {
      if (ticket !== run.current) return
      const reason = error instanceof Error && error.message.length < 120 ? error.message : '请求失败'
      setStatus({ state: 'failed', at: Date.now(), reason })
      notify('error', `查询失败：${reason}`)
    }
  }, [group.wallets, config, chain, notify])

  return {
    config,
    updateConfig,
    rows: current ? rows : (group.wallets as WalletRow[]),
    status: current ? status : ({ state: 'idle' } as BalanceStatus),
    query,
  }
}
