import { useCallback, useEffect, useRef, useState } from 'react'
import { erc20Abi, isAddress, type Address, type BaseError } from 'viem'
import { readClient, tradeClient, tradeTransport } from '../../lib/batchtrade/client'
import { DexSelector } from '../../lib/batchtrade/dex'
import { checkReceipt, runBatchTrade, type TradeRow } from '../../lib/batchtrade/run'
import { queryBalances, type WalletBalances } from '../../lib/batchtrade/balances'
import { loadBatchTradeConfig, saveBatchTradeConfig, type BatchTradeConfig, type Side } from '../../lib/batchtrade/settings'
import type { TradeWallet } from '../../lib/batchtrade/wallets'

export function useTradeConfig() {
  const [config, setConfig] = useState<BatchTradeConfig>(loadBatchTradeConfig)
  const update = useCallback((patch: Partial<BatchTradeConfig>) => setConfig((prev) => ({ ...prev, ...patch })), [])
  useEffect(() => saveBatchTradeConfig(config), [config])
  return { config, update }
}

export type TokenState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'error'; reason: string }
  | { state: 'ready'; address: Address; symbol: string; decimals: number }

/** symbol + decimals of a token on one network (Robots useReadContract pairs). Re-read when either changes. */
export function useTokenInfo(chainId: number, address: string | undefined, rpcUrl?: string): { info: TokenState; retry: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ key: string; info: TokenState }>({ key: '', info: { state: 'idle' } })
  const valid = !!address && isAddress(address)
  const key = valid ? `${chainId}:${address}:${attempt}:${rpcUrl ?? ''}` : ''
  useEffect(() => {
    if (!key) return undefined
    let live = true
    const read = { address: address as Address, abi: erc20Abi } as const
    const client = readClient(chainId, rpcUrl)
    Promise.all([client.readContract({ ...read, functionName: 'symbol' }), client.readContract({ ...read, functionName: 'decimals' })]).then(
      ([symbol, decimals]) => live && setResult({ key, info: { state: 'ready', address: address as Address, symbol, decimals: Number(decimals) } }),
      (e: BaseError) => live && setResult({ key, info: { state: 'error', reason: (e.shortMessage || e.message || '未知错误').split('\n')[0] } }),
    )
    return () => {
      live = false
    }
  }, [key, address, chainId, rpcUrl])
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  // A result for another token or network is never shown.
  return { info: !key ? { state: 'idle' } : result.key === key ? result.info : { state: 'loading' }, retry }
}

export function useNow(active: boolean, every = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const t = window.setInterval(() => setNow(Date.now()), every)
    return () => window.clearInterval(t)
  }, [active, every])
  return now
}

/** Balances belong to one network + pair (`scope`); they are dropped when it changes. */
export function useTradeBalances(scope: string) {
  const [data, setData] = useState<{ scope: string; map: Map<string, WalletBalances>; at: number }>({ scope, map: new Map(), at: 0 })
  const [querying, setQuerying] = useState(false)
  const run = useRef(0)
  useEffect(() => {
    run.current += 1
    setQuerying(false)
    return () => {
      run.current += 1
    }
  }, [scope])

  const query = useCallback(
    async (chainId: number, wallets: TradeWallet[], token: Address, base: Address | undefined, batchSize: number, batchDelay: number) => {
      const id = ++run.current
      setQuerying(true)
      const map = await queryBalances(
        tradeClient(chainId),
        wallets.map((w) => w.address),
        token,
        base,
        batchSize,
        batchDelay,
        (partial) => run.current === id && setData({ scope, map: partial, at: Date.now() }),
        () => run.current !== id,
      )
      if (run.current !== id) return undefined
      setQuerying(false)
      return [...map.values()].filter((b) => b.token === null || b.base === null).length
    },
    [scope],
  )
  const clear = useCallback(() => {
    run.current += 1
    setQuerying(false)
    setData({ scope, map: new Map(), at: 0 })
  }, [scope])
  const current = data.scope === scope ? data : undefined
  return { balances: current?.map ?? new Map<string, WalletBalances>(), at: current?.at ?? 0, querying, query, clear }
}

const PENDING_POLL_MS = 5_000
const PENDING_AFTER_MS = 10_000
const PENDING_MAX_MS = 3_600_000

export interface RunInfo {
  side: Side
  total: number
  stopping: boolean
}

/** Runs batches, keeps the result rows (across batches, newest first) and follows unconfirmed swaps. */
export function useBatchTrade(pairKey: string) {
  const [rows, setRows] = useState<TradeRow[]>([])
  const [run, setRun] = useState<(RunInfo & { id: string }) | null>(null)
  const stop = useRef(false)
  const busy = useRef(false)
  const seq = useRef(0)
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const [selector] = useState(() => new DexSelector())

  // Robots clears the DEX choice when the pair changes, so the next batch quotes again.
  useEffect(() => selector.clear(), [selector, pairKey])

  // Leaving the page (or shrinking below 1024px) ends the run after the current batch: nobody could stop it any more.
  useEffect(() => {
    stop.current = false
    return () => {
      stop.current = true
    }
  }, [])

  const execute = useCallback(
    async (chainId: number, wallets: TradeWallet[], side: Side, config: BatchTradeConfig, onStart: (runId: string) => void): Promise<{ started: number; rows: TradeRow[] } | undefined> => {
      if (busy.current) return undefined
      busy.current = true
      stop.current = false
      const id = `run${++seq.current}`
      setRun({ id, side, total: wallets.length, stopping: false })
      onStart(id)
      const mine = new Map<string, TradeRow>()
      try {
        const { started } = await runBatchTrade(
          {
            publicClient: tradeClient(chainId),
            transport: tradeTransport(chainId),
            chainId,
            selector,
            shouldStop: () => stop.current,
            onRow: (row) => {
              mine.set(row.id, row)
              setRows((prev) => (prev.some((r) => r.id === row.id) ? prev.map((r) => (r.id === row.id ? row : r)) : [...prev, row]))
            },
          },
          wallets,
          side,
          config,
          id,
        )
        return { started, rows: [...mine.values()] }
      } finally {
        busy.current = false
        setRun(null)
      }
    },
    [selector],
  )

  const requestStop = useCallback(() => {
    stop.current = true
    setRun((r) => (r ? { ...r, stopping: true } : r))
  }, [])

  const hasPending = rows.some((r) => r.status === 'pending')
  useEffect(() => {
    if (!hasPending) return undefined
    let live = true
    let checking = false
    const check = async () => {
      if (checking) return
      checking = true
      const now = Date.now()
      const due = rowsRef.current.filter((r) => r.status === 'pending' && r.txHash && now - r.timestamp > PENDING_AFTER_MS && now - r.timestamp < PENDING_MAX_MS)
      await Promise.all(
        due.map(async (r) => {
          const status = await checkReceipt(tradeClient(r.chainId), r.txHash!)
          if (!status || !live) return
          const patch: Partial<TradeRow> = status === 'success' ? { status } : { status, error: '交易已上链但执行失败（revert）' }
          setRows((prev) => prev.map((x) => (x.id === r.id && x.status === 'pending' ? { ...x, ...patch } : x)))
        }),
      )
      checking = false
    }
    const t = window.setInterval(() => void check(), PENDING_POLL_MS)
    return () => {
      live = false
      window.clearInterval(t)
    }
  }, [hasPending])

  const clearRows = useCallback(() => setRows([]), [])
  return { rows, run, execute, requestStop, clearRows }
}
