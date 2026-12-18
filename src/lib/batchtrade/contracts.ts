import type { Address } from 'viem'

/*
 * PancakeSwap (and Uniswap V2 on Ethereum) addresses, copied from Robots src/config/pancakeswap.ts,
 * src/config/pancakeswapV3.ts, src/utils/trader/routeFinder.ts and src/constants/okxRouter.ts (71067c4).
 * Address casing is kept: Robots compares some of these strings case-sensitively when it builds routes.
 */

export interface DexContracts {
  /** V2 router */
  router: Address
  /** Wrapped native coin */
  weth: Address
  /** V3 SmartRouter */
  smartRouter: Address
  /** V3 QuoterV2 */
  quoter: Address
  /** Extra intermediate tokens tried for V2 routes */
  commonTokens: Address[]
}

const CONTRACTS: Record<number, DexContracts> = {
  // BSC
  56: {
    router: '0x10ED43C718714eb63d5aA57B78B54704E256024E',
    weth: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    smartRouter: '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4',
    quoter: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997',
    commonTokens: [
      '0x55d398326f99059fF775485246999027B3197955', // USDT
      '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', // USDC
      '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56', // BUSD
    ],
  },
  // BSC testnet
  97: {
    router: '0x87fd5305e6a40f378da124864b2d479c2028bd86',
    weth: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd',
    smartRouter: '0x9a489505a00cE272eAa5e07Dba6491314CaE3796',
    quoter: '0xbC203d7f83677c7ed3F7acEc959963E7F4ECC5C2',
    commonTokens: [],
  },
  // Ethereum: V2 = Uniswap V2 router, V3 = PancakeSwap V3
  1: {
    router: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
    weth: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    smartRouter: '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4',
    quoter: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997',
    commonTokens: [
      '0xdAC17F958D2ee523a2206206994597C13D831ec7', // USDT
      '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', // USDC
      '0x6B175474E89094C44Da98b954EedeAC495271d0F', // DAI
    ],
  },
}

/** Robots okxRouter.ts `supperSwapChain`: networks on which batch trading is allowed. */
export const TRADE_CHAIN_IDS = [56, 1, 97] as const

export function isTradeChain(chainId: number): boolean {
  return (TRADE_CHAIN_IDS as readonly number[]).includes(chainId)
}

/** Robots fell back to the BSC addresses on unknown networks; that would send funds to a wrong contract, so this throws. */
export function dexContracts(chainId: number): DexContracts {
  const c = CONTRACTS[chainId]
  if (!c) throw new Error(`网络 ${chainId} 不支持批量交易`)
  return c
}

/** V3 fee tiers: 0.01%, 0.05%, 0.25%, 1% */
export const V3_FEE_TIERS = [100, 500, 2500, 10000] as const
