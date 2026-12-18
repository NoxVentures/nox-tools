import { createWalletClient, erc20Abi, parseEther, parseUnits, type Address, type Hex, type PublicClient, type Transport } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { dexContracts } from './contracts'
import { ensureAllowance, v2Trader, type DexSelector, type DexTrader } from './dex'
import { isRange, resolveTargets, type AmountRange, type BatchTradeConfig, type DexVersion, type Side } from './settings'
import type { TradeWallet } from './wallets'

/*
 * Batch execution, migrated from Robots src/hooks/trader/useBatchTraderV2.ts (71067c4): slippage,
 * deadline, approval, batching and the V3 → V2 fallback are unchanged. One deliberate difference (NV-245): a sold
 * amount is converted with the decimals of the SOLD token; Robots used those of the received token. Keys are used here only to sign
 * locally; they are never logged and only signed transactions reach the RPC.
 */

export const CONFIRM_TIMEOUT_MS = 30_000

/** running: preparing/sending · pending: sent, not confirmed yet · success / failed: final */
export type TradeStatus = 'running' | 'pending' | 'success' | 'failed'

export interface TradeRow {
  id: string
  address: Address
  side: Side
  chainId: number
  status: TradeStatus
  timestamp: number
  inputAmount: string
  version?: DexVersion
  txHash?: Hex
  /** amountOutMin of the sent swap, in units of the received token */
  minOut?: bigint
  error?: string
}

/** Robots getRandomAmount */
export function randomAmount(range: AmountRange): number {
  return parseFloat((Math.random() * (range.max - range.min) + range.min).toFixed(6))
}

/** amountOut × (10000 − ⌊slippage% × 100⌋) ÷ 10000, as Robots */
export function minAmountOut(amountOut: bigint, slippage: string): bigint {
  const bps = Math.floor(parseFloat(slippage) * 100)
  return (amountOut * BigInt(10000 - bps)) / 10000n
}

/** Robots: V3 errors that look like a balance problem are not retried on V2. */
export function isBalanceError(message: string): boolean {
  const m = message.toLowerCase()
  return ['余额不足', 'balance', 'insufficient', 'wbnb', 'weth'].some((s) => m.includes(s))
}

export interface RunContext {
  publicClient: PublicClient
  /** Transport the signed transactions are sent through */
  transport: Transport
  chainId: number
  selector: DexSelector
  shouldStop: () => boolean
  onRow: (row: TradeRow) => void
  confirmTimeoutMs?: number
}

interface Trade {
  side: Side
  token: Address
  target?: Address
  intermediate?: Address
  amount: number
  /** Decimals of the token paid with (18 for the native coin) */
  decimals: number
  config: BatchTradeConfig['tradeConfig']
}

async function tradeOnce(ctx: RunContext, wallet: TradeWallet, trader: DexTrader, t: Trade, start: TradeRow): Promise<TradeRow> {
  const { publicClient, chainId } = ctx
  const row: TradeRow = { ...start, version: trader.version }
  try {
    const account = privateKeyToAccount(wallet.privateKey)
    const walletClient = createWalletClient({ account, chain: publicClient.chain, transport: ctx.transport })
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 60 * 20)
    const { weth } = dexContracts(chainId)
    const isNativeIn = t.side === 'buy' && !t.target
    const other = t.target ?? weth
    const [tokenIn, tokenOut] = t.side === 'buy' ? [other, t.token] : [t.token, other]
    const amountIn = isNativeIn ? parseEther(t.amount.toString()) : parseUnits(t.amount.toString(), t.decimals)

    if (!isNativeIn && !(await ensureAllowance(publicClient, walletClient, account, tokenIn, trader.spender(chainId), amountIn))) {
      throw new Error('代币授权失败')
    }

    const custom = t.intermediate && t.intermediate !== tokenIn && t.intermediate !== tokenOut ? [t.intermediate] : []
    const route = await trader.findBestRoute(publicClient, chainId, tokenIn, tokenOut, amountIn, custom)
    const amountOutMin = minAmountOut(route.amountOut, t.config.slippage)
    const hash = await trader.executeSwap(publicClient, walletClient, {
      wallet: wallet.address,
      tokenIn,
      tokenOut,
      amountIn,
      amountOutMin,
      route,
      deadline,
      config: t.config,
      isNativeIn,
    })
    Object.assign(row, { txHash: hash, minOut: amountOutMin, status: 'pending', timestamp: Date.now() })
    ctx.onRow({ ...row })

    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const receipt = await Promise.race([
        publicClient.waitForTransactionReceipt({ hash, confirmations: 1 }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), ctx.confirmTimeoutMs ?? CONFIRM_TIMEOUT_MS)
        }),
      ])
      // Robots leaves a reverted swap "pending" and later reports it as successful; here it is a failure.
      if (receipt.status === 'success') row.status = 'success'
      else Object.assign(row, { status: 'failed', error: '交易已上链但执行失败（revert）' })
    } catch {
      // Not confirmed in time: stays pending, the page keeps checking the receipt.
    } finally {
      clearTimeout(timer)
    }
  } catch (error) {
    Object.assign(row, { status: 'failed', error: errorText(error), timestamp: Date.now() })
  }
  return row
}

/** Full library message like Robots (the fallback rule reads it); the page shortens it for display. */
function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '未知错误'
}

/** Runs one batch trade. Throws only when nothing could be started (amount, decimals); per-wallet errors become rows. */
export async function runBatchTrade(ctx: RunContext, wallets: TradeWallet[], side: Side, c: BatchTradeConfig, runId: string): Promise<{ started: number }> {
  const { publicClient, chainId } = ctx
  const { weth } = dexContracts(chainId)
  const token = c.traderToken as Address
  const { target, intermediate } = resolveTargets(c, side)
  const amount = c.amountOrRange
  const other = target ?? weth
  const [tokenIn, tokenOut] = side === 'buy' ? [other, token] : [token, other]
  const paid = side === 'sell' ? token : target
  const decimals = paid ? Number(await publicClient.readContract({ address: paid, abi: erc20Abi, functionName: 'decimals' })) : 18
  // Amount used to compare V2 and V3 quotes. Buys keep the 18 decimals of Robots.
  const middle = (isRange(amount) ? (amount.min + amount.max) / 2 : amount).toString()
  const sample = side === 'sell' ? parseUnits(middle, decimals) : parseEther(middle)
  const trader = await ctx.selector.select(c.dexMode, publicClient, chainId, tokenIn, tokenOut, sample)

  const size = Number(c.batchSize)
  let started = 0
  for (let i = 0; i < wallets.length; i += size) {
    if (ctx.shouldStop()) break
    const batch = wallets.slice(i, i + size)
    started += batch.length
    await Promise.all(
      batch.map(async (wallet, j) => {
        const actual = isRange(amount) ? randomAmount(amount) : amount
        const trade: Trade = { side, token, target, intermediate, amount: actual, decimals, config: c.tradeConfig }
        const start: TradeRow = {
          id: `${runId}:${i + j}`,
          address: wallet.address,
          side,
          chainId,
          status: 'running',
          timestamp: Date.now(),
          inputAmount: actual.toString(),
          version: trader.version,
        }
        ctx.onRow(start)
        let row = await tradeOnce(ctx, wallet, trader, trade, start)
        // Auto mode: a V3 failure before anything was sent is retried once on V2. A sent swap is never repeated.
        if (c.dexMode === 'auto' && row.status === 'failed' && !row.txHash && trader.version === 'v3' && !isBalanceError(row.error ?? '')) {
          row = await tradeOnce(ctx, wallet, v2Trader, trade, start)
        }
        ctx.onRow(row)
      }),
    )
    if (i + size < wallets.length) await new Promise((r) => setTimeout(r, c.batchDelay))
  }
  return { started }
}

/** Later check of a swap that was not confirmed in time. null = still no receipt (stays pending, unlike Robots, which called it failed). */
export async function checkReceipt(client: PublicClient, hash: Hex): Promise<'success' | 'failed' | null> {
  try {
    const receipt = await client.getTransactionReceipt({ hash })
    return receipt.status === 'success' ? 'success' : 'failed'
  } catch {
    return null
  }
}
