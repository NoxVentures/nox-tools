import { isAddress, type Address } from 'viem'

/*
 * Batch trade settings (Robots src/hooks/useBatchTradeConfig.ts, 71067c4): same fields, defaults and
 * merge-over-defaults loading. Key per NV-203: `nox-tools.batch_trade_config`. Never holds wallets or keys.
 */

export type DexMode = 'auto' | 'v2' | 'v3'
export type DexVersion = 'v2' | 'v3'
export type Side = 'buy' | 'sell'

export interface AmountRange {
  min: number
  max: number
}

export interface TradeConfig {
  /** Percent, e.g. "50" */
  slippage: string
  gasLimit?: string
  /** Gwei */
  gasPrice: string
}

export interface BatchTradeConfig {
  traderToken: string
  baseToken: string
  baseTokenType: 'native' | 'custom'
  sellReceiveToken: string
  sellReceiveTokenType: 'base' | 'custom'
  tradeConfig: TradeConfig
  /** ms between batches */
  batchDelay: number
  /** wallets traded concurrently per batch */
  batchSize: number
  amountOrRange: number | AmountRange
  dexMode: DexMode
}

export const BATCH_TRADE_KEY = 'nox-tools.batch_trade_config'

export const DEFAULT_BATCH_TRADE: BatchTradeConfig = {
  traderToken: '',
  baseToken: '',
  baseTokenType: 'native',
  sellReceiveToken: '',
  sellReceiveTokenType: 'base',
  tradeConfig: { slippage: '50', gasLimit: '300000', gasPrice: '0.5' },
  batchDelay: 0,
  batchSize: 100,
  amountOrRange: { min: 0.005, max: 0.02 },
  dexMode: 'auto',
}

/** Robots pre-fills a project token; this public repo takes it from the deployment (VITE_NOX_BATCHTRADE_TOKEN) or leaves it empty. */
const INITIAL_TOKEN = (import.meta.env?.VITE_NOX_BATCHTRADE_TOKEN as string | undefined) ?? ''

export function loadBatchTradeConfig(): BatchTradeConfig {
  let config = DEFAULT_BATCH_TRADE
  try {
    const saved = window.localStorage.getItem(BATCH_TRADE_KEY)
    if (saved) config = { ...DEFAULT_BATCH_TRADE, ...(JSON.parse(saved) as Partial<BatchTradeConfig>) }
  } catch {
    // fall back to defaults
  }
  return config.traderToken ? config : { ...config, traderToken: INITIAL_TOKEN }
}

export function saveBatchTradeConfig(config: BatchTradeConfig): void {
  try {
    window.localStorage.setItem(BATCH_TRADE_KEY, JSON.stringify(config))
  } catch {
    // settings still apply to this page visit
  }
}

export function isRange(a: number | AmountRange): a is AmountRange {
  return typeof a === 'object' && a !== null
}

export interface SettingsForm {
  amountType: 'fixed' | 'range'
  fixedAmount: string
  minAmount: string
  maxAmount: string
  slippage: string
  gasPrice: string
  gasLimit: string
  batchSize: string
  batchDelay: string
}

export function toForm(c: BatchTradeConfig): SettingsForm {
  const range = isRange(c.amountOrRange)
  return {
    amountType: range ? 'range' : 'fixed',
    fixedAmount: isRange(c.amountOrRange) ? '0.01' : String(c.amountOrRange),
    minAmount: isRange(c.amountOrRange) ? String(c.amountOrRange.min) : '0.005',
    maxAmount: isRange(c.amountOrRange) ? String(c.amountOrRange.max) : '0.02',
    slippage: c.tradeConfig.slippage,
    gasPrice: c.tradeConfig.gasPrice,
    gasLimit: c.tradeConfig.gasLimit ?? '',
    batchSize: String(c.batchSize),
    batchDelay: String(c.batchDelay),
  }
}

const DECIMAL = /^\d+(\.\d+)?$/
// String(number) in exponent form (e.g. 1e-7) cannot be converted to token units; Robots fails every trade on it.
const plain = (s: string) => DECIMAL.test(s.trim()) && parseFloat(s) > 0 && DECIMAL.test(String(parseFloat(s)))

/**
 * Robots only checks "not empty" and min < max. The extra checks reject values with which every Robots trade
 * fails or the batch loop never ends (batch size 0); values that work in Robots are accepted unchanged.
 */
export function validateForm(f: SettingsForm): Partial<Record<keyof SettingsForm, string>> {
  const e: Partial<Record<keyof SettingsForm, string>> = {}
  if (f.amountType === 'fixed') {
    if (!plain(f.fixedAmount)) e.fixedAmount = '请输入大于 0 的数量'
  } else {
    if (!plain(f.minAmount)) e.minAmount = '请输入大于 0 的数量'
    if (!plain(f.maxAmount)) e.maxAmount = '请输入大于 0 的数量'
    else if (!e.minAmount && parseFloat(f.minAmount) >= parseFloat(f.maxAmount)) e.maxAmount = '最大值必须大于最小值'
  }
  if (!DECIMAL.test(f.slippage.trim()) || parseFloat(f.slippage) > 100) e.slippage = '请输入 0–100 的百分比'
  if (!DECIMAL.test(f.gasPrice.trim())) e.gasPrice = '请输入 Gas Price（Gwei）'
  if (!/^[1-9]\d*$/.test(f.gasLimit.trim())) e.gasLimit = '请输入正整数'
  if (!/^[1-9]\d*$/.test(f.batchSize.trim())) e.batchSize = '请输入正整数'
  if (!/^\d+$/.test(f.batchDelay.trim())) e.batchDelay = '请输入 0 或正整数（毫秒）'
  return e
}

export function fromForm(f: SettingsForm): Pick<BatchTradeConfig, 'amountOrRange' | 'tradeConfig' | 'batchDelay' | 'batchSize'> {
  return {
    amountOrRange: f.amountType === 'range' ? { min: parseFloat(f.minAmount), max: parseFloat(f.maxAmount) } : parseFloat(f.fixedAmount),
    tradeConfig: { slippage: f.slippage.trim(), gasPrice: f.gasPrice.trim(), gasLimit: f.gasLimit.trim() },
    batchDelay: Number(f.batchDelay),
    batchSize: Number(f.batchSize),
  }
}

export interface TradeTargets {
  /** Token paid on buy / received on sell; undefined = native coin */
  target?: Address
  /** Extra intermediate token for V2 routes */
  intermediate?: Address
}

/** Robots handleTraders: which token is spent / received and which one is tried as an intermediate. */
export function resolveTargets(c: BatchTradeConfig, side: Side): TradeTargets {
  const base = c.baseTokenType === 'custom' ? (c.baseToken as Address) : undefined
  if (side === 'buy') return { target: base, intermediate: base }
  return { target: c.sellReceiveTokenType === 'custom' ? (c.sellReceiveToken as Address) : base, intermediate: base }
}

/** Robots handleTraders checks on addresses, in the same order. */
export function configProblem(c: BatchTradeConfig, side: Side): string | undefined {
  if (!c.traderToken || !isAddress(c.traderToken)) return '请输入有效的子币合约地址'
  if (c.baseTokenType === 'custom' && !c.baseToken) return '请输入母币合约地址'
  if (c.baseTokenType === 'custom' && !isAddress(c.baseToken)) return '请输入有效的母币合约地址'
  if (side === 'sell' && c.sellReceiveTokenType === 'custom' && !c.sellReceiveToken) return '请输入卖出接收代币的合约地址'
  if (side === 'sell' && c.sellReceiveTokenType === 'custom' && !isAddress(c.sellReceiveToken)) return '请输入有效的卖出接收代币合约地址'
  if (Object.keys(validateForm(toForm(c))).length > 0) return '交易设置无效，请重新填写'
  return undefined
}
