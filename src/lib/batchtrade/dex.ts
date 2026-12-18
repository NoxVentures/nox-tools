import { erc20Abi, parseGwei, type Account, type Address, type Hex, type PublicClient, type WalletClient } from 'viem'
import { pancakeQuoterV2Abi, pancakeRouterV2Abi, pancakeSmartRouterAbi } from './abis'
import { V3_FEE_TIERS, dexContracts } from './contracts'
import type { DexMode, DexVersion, TradeConfig } from './settings'

/*
 * DEX traders and selection, migrated from Robots src/services/dex/* and src/utils/trader/tokenApproval.ts
 * (71067c4). Routes, quotes, approval rule, function choice and transaction parameters are unchanged;
 * e2e/parity-batchtrade.mjs compares the signed transactions byte by byte. Robots' console logging is removed.
 */

export interface Route {
  path: Address[]
  amountOut: bigint
}

export interface SwapParams {
  wallet: Address
  tokenIn: Address
  tokenOut: Address
  amountIn: bigint
  amountOutMin: bigint
  route: Route
  deadline: bigint
  config: TradeConfig
  /** Pay with the native coin */
  isNativeIn: boolean
}

export interface DexTrader {
  readonly version: DexVersion
  spender(chainId: number): Address
  findBestRoute(client: PublicClient, chainId: number, tokenIn: Address, tokenOut: Address, amountIn: bigint, intermediates?: Address[]): Promise<Route>
  executeSwap(client: PublicClient, wallet: WalletClient, params: SwapParams): Promise<Hex>
}

const best = <T extends { amountOut: bigint }>(quotes: T[]): T => quotes.reduce((a, b) => (b.amountOut > a.amountOut ? b : a))

const gasOf = (config: TradeConfig) => ({
  gas: config.gasLimit ? BigInt(config.gasLimit) : undefined,
  gasPrice: config.gasPrice ? parseGwei(config.gasPrice) : undefined,
})

/** All V2 paths Robots tries: direct, via WETH, via each intermediate, via WETH + intermediate. */
export function v2Paths(chainId: number, tokenIn: Address, tokenOut: Address, custom: Address[] = []): Address[][] {
  const { weth, commonTokens } = dexContracts(chainId)
  const intermediates = [...new Set([...commonTokens, ...custom])].filter((t) => t !== tokenIn && t !== tokenOut)
  const viaWeth = weth !== tokenIn && weth !== tokenOut
  const paths: Address[][] = [[tokenIn, tokenOut]]
  if (viaWeth) paths.push([tokenIn, weth, tokenOut])
  for (const t of intermediates) paths.push([tokenIn, t, tokenOut])
  if (viaWeth) for (const t of intermediates) if (t !== weth) paths.push([tokenIn, weth, t, tokenOut])
  return paths
}

export const v2Trader: DexTrader = {
  version: 'v2',
  spender: (chainId) => dexContracts(chainId).router,
  async findBestRoute(client, chainId, tokenIn, tokenOut, amountIn, intermediates = []) {
    const { router } = dexContracts(chainId)
    const quotes = await Promise.all(
      v2Paths(chainId, tokenIn, tokenOut, intermediates).map(async (path) => {
        try {
          const amounts = await client.readContract({ address: router, abi: pancakeRouterV2Abi, functionName: 'getAmountsOut', args: [amountIn, path] })
          return { path, amountOut: amounts[amounts.length - 1] }
        } catch {
          return null // no pool on this path
        }
      }),
    )
    const valid = quotes.filter((q): q is Route => q !== null && q.amountOut > 0n)
    if (valid.length === 0) throw new Error('[V2] 找不到有效的交易路径')
    return best(valid)
  },
  async executeSwap(client, wallet, p) {
    const { router, weth } = dexContracts(client.chain!.id)
    const nativeIn = p.tokenIn.toLowerCase() === weth.toLowerCase()
    const nativeOut = p.tokenOut.toLowerCase() === weth.toLowerCase()
    const common = { account: wallet.account!, chain: wallet.chain, address: router, abi: pancakeRouterV2Abi, ...gasOf(p.config) } as const
    if (nativeIn && !nativeOut)
      return wallet.writeContract({ ...common, functionName: 'swapExactETHForTokens', args: [p.amountOutMin, p.route.path, p.wallet, p.deadline], value: p.amountIn })
    const args = [p.amountIn, p.amountOutMin, p.route.path, p.wallet, p.deadline] as const
    if (!nativeIn && nativeOut) return wallet.writeContract({ ...common, functionName: 'swapExactTokensForETH', args })
    return wallet.writeContract({ ...common, functionName: 'swapExactTokensForTokens', args })
  },
}

async function v3Quotes(client: PublicClient, chainId: number, tokenIn: Address, tokenOut: Address, amountIn: bigint) {
  const { quoter } = dexContracts(chainId)
  const quotes = await Promise.all(
    V3_FEE_TIERS.map(async (fee) => {
      try {
        const q = await client.readContract({
          address: quoter,
          abi: pancakeQuoterV2Abi,
          functionName: 'quoteExactInputSingle',
          args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }],
        } as unknown as Parameters<typeof client.readContract>[0])
        return { fee, amountOut: (q as readonly bigint[])[0] }
      } catch {
        return null // no pool at this fee
      }
    }),
  )
  return quotes.filter((q) => q !== null)
}

/** Single-hop V3 swaps only, as in Robots. */
export const v3Trader: DexTrader = {
  version: 'v3',
  spender: (chainId) => dexContracts(chainId).smartRouter,
  async findBestRoute(client, chainId, tokenIn, tokenOut, amountIn) {
    const valid = (await v3Quotes(client, chainId, tokenIn, tokenOut, amountIn)).filter((q) => q.amountOut > 0n)
    if (valid.length === 0) throw new Error('[V3] 找不到有效的交易路径')
    return { path: [tokenIn, tokenOut], amountOut: best(valid).amountOut }
  },
  async executeSwap(client, wallet, p) {
    const chainId = client.chain!.id
    // Robots quotes again right before sending to choose the fee tier; amountOutMinimum stays from the first quote.
    const quotes = await v3Quotes(client, chainId, p.tokenIn, p.tokenOut, p.amountIn)
    if (quotes.length === 0) throw new Error('[V3] 找不到有效的费率档位')
    return wallet.writeContract({
      account: wallet.account!,
      chain: wallet.chain,
      address: dexContracts(chainId).smartRouter,
      abi: pancakeSmartRouterAbi,
      functionName: 'exactInputSingle',
      args: [
        {
          tokenIn: p.tokenIn,
          tokenOut: p.tokenOut,
          fee: best(quotes).fee,
          recipient: p.wallet,
          amountIn: p.amountIn,
          amountOutMinimum: p.amountOutMin,
          sqrtPriceLimitX96: 0n,
        },
      ],
      ...gasOf(p.config),
      value: p.isNativeIn ? p.amountIn : undefined,
    })
  },
}

const MAX_UINT256 = 2n ** 256n - 1n

/** Robots tokenApprovalService.checkAndApprove: unlimited approval when the allowance is below `amount`. */
export async function ensureAllowance(client: PublicClient, wallet: WalletClient, account: Account, token: Address, spender: Address, amount: bigint): Promise<boolean> {
  try {
    const read = { address: token, abi: erc20Abi } as const
    // Robots reads symbol and decimals first and refuses to approve a contract that has neither.
    await Promise.all([client.readContract({ ...read, functionName: 'symbol' }), client.readContract({ ...read, functionName: 'decimals' })])
    const allowance = await client.readContract({ ...read, functionName: 'allowance', args: [account.address, spender] }).catch(() => 0n)
    if (allowance >= amount) return true
    const hash = await wallet.writeContract({ account, chain: wallet.chain, address: token, abi: erc20Abi, functionName: 'approve', args: [spender, MAX_UINT256] })
    const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 1 })
    return receipt.status === 'success'
  } catch {
    return false
  }
}

/** Robots DexSelector: in auto mode quote V2 and V3 once per pair and keep the better one until the pair changes. */
export class DexSelector {
  private cache = new Map<string, DexTrader>()

  async select(mode: DexMode, client: PublicClient, chainId: number, tokenIn: Address, tokenOut: Address, sample: bigint): Promise<DexTrader> {
    if (mode === 'v2') return v2Trader
    if (mode === 'v3') return v3Trader
    const key = `${chainId}-${tokenIn}-${tokenOut}`
    const cached = this.cache.get(key)
    if (cached) return cached
    const quotes = await Promise.all(
      [v2Trader, v3Trader].map((trader) =>
        trader.findBestRoute(client, chainId, tokenIn, tokenOut, sample).then(
          (r) => ({ trader, amountOut: r.amountOut }),
          () => null,
        ),
      ),
    )
    const valid = quotes.filter((q) => q !== null)
    // Neither has a route: Robots continues with V3 and lets the trades report the error.
    const trader = valid.length > 0 ? best(valid).trader : v3Trader
    this.cache.set(key, trader)
    return trader
  }

  clear() {
    this.cache.clear()
  }
}
