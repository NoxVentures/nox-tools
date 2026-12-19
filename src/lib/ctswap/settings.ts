import { isAddress } from 'viem'
import { chainById } from '../chains'
import { dexContracts } from '../batchtrade/contracts'
import { DEFAULT_BATCH_TRADE, type AmountRange, type BatchTradeConfig, type DexMode } from '../batchtrade/settings'

/*
 * CT Swap settings (Robots src/hooks/useCTSwapConfig.ts + src/config/ctSwap.ts, 71067c4): same fields, defaults
 * and merge-over-defaults loading. Key per NV-203: `nox-tools.ct_swap_config`. Never holds wallets or keys.
 *
 * OKX: no credentials, request signing or API client here (CHG-19). The route can be chosen but not started until
 * the server-side signer is connected (NV-218).
 */

export type CtDexType = 'okx' | 'pancake_auto' | 'pancake_v2' | 'pancake_v3'
/** randomPercent and keepFixed exist in the Robots config type but have no control on its page. */
export type AmountMode = 'all' | 'random' | 'randomPercent' | 'fixed' | 'keepFixed'

export interface CtSwapConfig {
  fromToken: string
  toToken: string
  customRpc?: string
  randomDelay: boolean
  /** seconds */
  delayMin: number
  delayMax: number
  threads: number
  dexType: CtDexType
  amountMode: AmountMode
  randomAmountMin?: number
  randomAmountMax?: number
  randomPercentMin?: number
  randomPercentMax?: number
  fixedAmount?: number
  keepFixedAmount?: number
  decimalPlaces: number
  /** percent */
  slippage: number
  slippageMode: 'auto' | 'preset' | 'custom'
  walletExecutionOrder: 'sequential' | 'random'
  autoSell: boolean
  loopCount: number
  stopMode: 'count' | 'priceUp' | 'priceDown'
  stopPriceUp?: number
  stopPriceDown?: number
  gasPriceMode: 'fixed' | 'auto' | 'random'
  /** Gwei */
  gasPriceFixed?: string
  gasPriceIncrease: number
  gasLimitMode: 'fixed' | 'auto' | 'random'
  gasLimitFixed?: number
}

export const CT_SWAP_KEY = 'nox-tools.ct_swap_config'

export const DEFAULT_CT_SWAP: CtSwapConfig = {
  fromToken: '',
  toToken: '',
  customRpc: '',
  randomDelay: false,
  delayMin: 0,
  delayMax: 1,
  threads: 1,
  dexType: 'okx',
  amountMode: 'random',
  randomAmountMin: 0,
  randomAmountMax: 0,
  decimalPlaces: 3,
  slippage: 3.0,
  slippageMode: 'preset',
  walletExecutionOrder: 'sequential',
  autoSell: false,
  loopCount: 1,
  stopMode: 'count',
  gasPriceMode: 'auto',
  gasPriceIncrease: 0,
  gasLimitMode: 'fixed',
  gasPriceFixed: '0.1',
  gasLimitFixed: 300000,
}

export function loadCtSwapConfig(): CtSwapConfig {
  try {
    const saved = window.localStorage.getItem(CT_SWAP_KEY)
    if (saved) return { ...DEFAULT_CT_SWAP, ...(JSON.parse(saved) as Partial<CtSwapConfig>) }
  } catch {
    // fall back to defaults
  }
  return DEFAULT_CT_SWAP
}

export function saveCtSwapConfig(config: CtSwapConfig): void {
  try {
    window.localStorage.setItem(CT_SWAP_KEY, JSON.stringify(config))
  } catch {
    // settings still apply to this page visit
  }
}

// ---- tokens -------------------------------------------------------------------------------------

/** Placeholder address Robots uses for the native coin */
export const NATIVE_TOKEN = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'
/** Balance column of the wallet table (Robots queries this address on every network) */
export const BSC_USDT = '0x55d398326f99059fF775485246999027B3197955'

export interface CtToken {
  symbol: string
  name: string
  address: string
  decimals: number
}

const BSC_TOKENS: CtToken[] = [
  { symbol: 'WBNB', name: 'Wrapped BNB', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimals: 18 },
  { symbol: 'USDT', name: 'Tether USD', address: BSC_USDT, decimals: 18 },
  { symbol: 'USDC', name: 'USD Coin', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
  { symbol: 'BUSD', name: 'Binance USD', address: '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56', decimals: 18 },
]

/** Robots COMMON_TOKENS (BSC only there); every network offers at least its native coin. */
export function commonTokens(chainId: number): CtToken[] {
  const { symbol, name, decimals } = chainById(chainId).nativeCurrency
  return [{ symbol, name, address: NATIVE_TOKEN, decimals }, ...(chainId === 56 ? BSC_TOKENS : [])]
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
export const isNative = (address: string) => same(address, NATIVE_TOKEN)
export const commonToken = (chainId: number, address: string) => commonTokens(chainId).find((t) => same(t.address, address))

// ---- Pancake route ------------------------------------------------------------------------------

export const isPancake = (t: CtDexType) => t !== 'okx'
const dexModeOf = (t: CtDexType): DexMode => (t === 'pancake_v2' ? 'v2' : t === 'pancake_v3' ? 'v3' : 'auto')

/** Robots handleStartTradingWithPancake: only a fixed or a random amount; anything else is refused. */
export function pancakeAmount(c: CtSwapConfig): number | AmountRange | undefined {
  if (c.amountMode === 'fixed' && c.fixedAmount) return c.fixedAmount
  if (c.amountMode === 'random' && typeof c.randomAmountMin === 'number' && typeof c.randomAmountMax === 'number') return { min: c.randomAmountMin, max: c.randomAmountMax }
  return undefined
}

/** Robots buildTradeConfig. "auto" gas price does not read the network: the fixed value (or 1 Gwei) is used either way. */
export function tradeConfigOf(c: CtSwapConfig): BatchTradeConfig['tradeConfig'] {
  return {
    slippage: c.slippage.toString(),
    gasPrice: c.gasPriceFixed || '1',
    gasLimit: c.gasLimitMode === 'fixed' && c.gasLimitFixed ? String(c.gasLimitFixed) : undefined,
  }
}

/**
 * The batch trade Robots starts for the Pancake routes: always a BUY of `toToken` paid with the native coin.
 * `fromToken` is ignored there as well; the page says so before sending. Wallets per batch come from the batch
 * trade settings (`batchSize`), batches follow each other without delay.
 */
export function toBatchTrade(c: CtSwapConfig, batchSize: number): BatchTradeConfig {
  const amount = pancakeAmount(c)
  if (amount === undefined) throw new Error('Pancake 路由只支持固定金额或随机金额')
  return { ...DEFAULT_BATCH_TRADE, traderToken: c.toToken, tradeConfig: tradeConfigOf(c), batchDelay: 0, batchSize, amountOrRange: amount, dexMode: dexModeOf(c.dexType) }
}

const DECIMAL = /^\d+(\.\d+)?$/
// String(number) in exponent form (e.g. 1e-7) cannot be converted to token units; Robots fails every trade on it.
const plain = (n: unknown): n is number => typeof n === 'number' && n >= 0 && DECIMAL.test(String(n))

/** First reason why a Pancake batch cannot start (pair and settings only). */
export function pancakeProblem(c: CtSwapConfig, chainId: number): string | undefined {
  if (!c.fromToken || !c.toToken) return '请选择源代币和目标代币'
  if (!isAddress(c.toToken, { strict: false })) return '目标代币地址无效'
  const native = chainById(chainId).nativeCurrency.symbol
  if (isNative(c.toToken) || same(c.toToken, dexContracts(chainId).weth)) return `Pancake 路由用 ${native} 买入，目标代币不能是 ${native} 或 W${native}`
  if (c.amountMode !== 'fixed' && c.amountMode !== 'random') return 'Pancake 路由只支持固定金额或随机金额，请修改设置'
  const amount = pancakeAmount(c)
  const [min, max] = typeof amount === 'object' ? [amount.min, amount.max] : [amount, amount]
  if (!plain(min) || !plain(max) || max <= 0) return '请先设置每个钱包的数量'
  if (min > max) return '随机金额的最小值大于最大值，请修改设置'
  return undefined
}

// ---- settings form ------------------------------------------------------------------------------

/** Text state of the settings dialog. */
export interface CtForm {
  amountMode: AmountMode
  fixedAmount: string
  randomAmountMin: string
  randomAmountMax: string
  slippage: string
  slippageMode: CtSwapConfig['slippageMode']
  gasPriceMode: CtSwapConfig['gasPriceMode']
  gasPriceFixed: string
  gasLimitMode: CtSwapConfig['gasLimitMode']
  gasLimitFixed: string
  customRpc: string
  loopCount: string
  threads: string
  randomDelay: boolean
  delayMin: string
  delayMax: string
  walletExecutionOrder: CtSwapConfig['walletExecutionOrder']
}

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v))

export function toCtForm(c: CtSwapConfig): CtForm {
  return {
    amountMode: c.amountMode,
    fixedAmount: str(c.fixedAmount),
    randomAmountMin: str(c.randomAmountMin),
    randomAmountMax: str(c.randomAmountMax),
    slippage: str(c.slippage),
    slippageMode: c.slippageMode,
    gasPriceMode: c.gasPriceMode,
    gasPriceFixed: str(c.gasPriceFixed),
    gasLimitMode: c.gasLimitMode,
    gasLimitFixed: str(c.gasLimitFixed),
    customRpc: str(c.customRpc),
    loopCount: str(c.loopCount),
    threads: str(c.threads),
    randomDelay: c.randomDelay,
    delayMin: str(c.delayMin),
    delayMax: str(c.delayMax),
    walletExecutionOrder: c.walletExecutionOrder,
  }
}

const within = (s: string, min: number, max: number, pattern: RegExp) => pattern.test(s.trim()) && parseFloat(s) >= min && parseFloat(s) <= max
const INT = /^\d+$/
const ONE_DECIMAL = /^\d+(\.\d)?$/

/** Ranges and precision of the Robots number inputs; amounts additionally must be usable (see `plain`). */
export function validateCtForm(f: CtForm): Partial<Record<keyof CtForm, string>> {
  const e: Partial<Record<keyof CtForm, string>> = {}
  const amount = (s: string) => DECIMAL.test(s.trim()) && plain(parseFloat(s))
  if (f.amountMode === 'fixed' && !(amount(f.fixedAmount) && parseFloat(f.fixedAmount) > 0)) e.fixedAmount = '请输入大于 0 的数量'
  if (f.amountMode === 'random') {
    if (!amount(f.randomAmountMin)) e.randomAmountMin = '请输入 0 或正数'
    if (!(amount(f.randomAmountMax) && parseFloat(f.randomAmountMax) > 0)) e.randomAmountMax = '请输入大于 0 的数量'
    else if (!e.randomAmountMin && parseFloat(f.randomAmountMin) > parseFloat(f.randomAmountMax)) e.randomAmountMax = '最大值不能小于最小值'
  }
  if (!within(f.slippage, 0.1, 50, ONE_DECIMAL)) e.slippage = '请输入 0.1–50，最多一位小数'
  if (f.gasPriceMode === 'fixed' && !within(f.gasPriceFixed, 0.1, 1000, ONE_DECIMAL)) e.gasPriceFixed = '请输入 0.1–1000，最多一位小数'
  if (f.gasLimitMode === 'fixed' && !within(f.gasLimitFixed, 21000, 10_000_000, INT)) e.gasLimitFixed = '请输入 21000–10000000 的整数'
  if (f.customRpc.trim() && !/^https?:\/\/\S+$/i.test(f.customRpc.trim())) e.customRpc = '请输入 http:// 或 https:// 开头的地址'
  if (!within(f.loopCount, 1, 1000, INT)) e.loopCount = '请输入 1–1000 的整数'
  if (!within(f.threads, 1, 50, INT)) e.threads = '请输入 1–50 的整数'
  if (f.randomDelay) {
    if (!within(f.delayMin, 0, 300, DECIMAL)) e.delayMin = '请输入 0–300'
    if (!within(f.delayMax, 0, 300, DECIMAL)) e.delayMax = '请输入 0–300'
  }
  return e
}

/** Only the fields shown for the chosen modes are written; hidden ones keep their saved value, as in Robots. */
export function fromCtForm(f: CtForm): Partial<CtSwapConfig> {
  return {
    amountMode: f.amountMode,
    ...(f.amountMode === 'fixed' ? { fixedAmount: parseFloat(f.fixedAmount) } : {}),
    ...(f.amountMode === 'random' ? { randomAmountMin: parseFloat(f.randomAmountMin), randomAmountMax: parseFloat(f.randomAmountMax) } : {}),
    slippage: parseFloat(f.slippage),
    slippageMode: f.slippageMode,
    gasPriceMode: f.gasPriceMode,
    ...(f.gasPriceMode === 'fixed' ? { gasPriceFixed: String(parseFloat(f.gasPriceFixed)) } : {}),
    gasLimitMode: f.gasLimitMode,
    ...(f.gasLimitMode === 'fixed' ? { gasLimitFixed: Number(f.gasLimitFixed) } : {}),
    customRpc: f.customRpc.trim(),
    loopCount: Number(f.loopCount),
    threads: Number(f.threads),
    randomDelay: f.randomDelay,
    ...(f.randomDelay ? { delayMin: parseFloat(f.delayMin), delayMax: parseFloat(f.delayMax) } : {}),
    walletExecutionOrder: f.walletExecutionOrder,
  }
}
