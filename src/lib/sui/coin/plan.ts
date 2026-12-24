import { rpcConfig, type RpcConfig } from '../network'
import { resolveSigner } from '../wallet'
import type { CompiledCoin } from './build'
import { coinSource, validateMetadata, type CoinInput, type CoinMetadata } from './metadata'

export type CoinStatus = 'ready' | 'publishing' | 'success' | 'failed' | 'unknown'

/** Public record of one publication: shown, stored and exported (same JSON shape as the source tool). No private key. */
export interface CoinRecord extends RpcConfig {
  kind: 'coin'
  id: string
  sender: string
  walletMode: 'custom'
  metadata: CoinMetadata
  status: CoinStatus
  createdAt: string
  digest?: string
  packageId?: string
  coinType?: string
  treasuryCap?: string
  metadataId?: string
  upgradeCap?: string
  error?: string
  /** Why it failed or is open: readable text with the original message (NV-275; the source has no such field). */
  reason?: string
}

export interface PreparedCoin {
  record: CoinRecord
  compiled: CompiledCoin
}

export interface CoinPlanInput extends CoinInput {
  privateKey: string
  network: string
  rpcUrl: string
}

/** Checks every input, then compiles. Order and messages follow the source; no request leaves the site. */
export async function prepareCoin(d: CoinPlanInput, compile: (source: string) => Promise<CompiledCoin>): Promise<PreparedCoin> {
  const rpc = rpcConfig(d.network, d.rpcUrl)
  const sender = resolveSigner(d.privateKey).toSuiAddress()
  const metadata = validateMetadata(d)
  const compiled = await compile(coinSource(metadata))
  return {
    compiled,
    record: { kind: 'coin', id: crypto.randomUUID(), sender, walletMode: 'custom', ...rpc, metadata, status: 'ready', createdAt: new Date().toISOString() },
  }
}
