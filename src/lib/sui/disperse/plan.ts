import { isValidSuiObjectId } from '@mysten/sui/utils'
import { InputError, integer } from '../input'
import { rpcConfig, type RpcConfig } from '../network'
import { U64_MAX, formatUnits } from '../units'
import { resolveSigner } from '../wallet'
import { chunkEntries, parseDisperseCsv, type DisperseEntry } from './csv'

export type BatchStatus = 'pending' | 'waiting' | 'preparing' | 'sending' | 'success' | 'failed' | 'unknown'

export interface BatchRecord {
  number: number
  count: number
  total: string
  status: BatchStatus
  digest?: string
}

export interface DisperseConfig extends RpcConfig {
  packageId: string
  coinType: string
  decimals: number
  batchSize: number
  batchIntervalSeconds: number
}

/** Public record of one plan: shown, stored and exported (same JSON shape as the source tool). No private key. */
export interface DisperseRecord {
  kind: 'airdrop'
  id: string
  sender: string
  config: DisperseConfig
  entries: { address: string; amount: string }[]
  total: string
  batches: BatchRecord[]
  status: 'preview' | 'running' | 'success' | 'stopped'
  nextBatchAt?: number
  error?: string
  /** Why it stopped: readable text with the original message (NV-275; the source has no such field). */
  reason?: string
  /** The user asked to stop. Kept after a stop that left no failed or open batch. */
  stopRequested?: true
}

export interface PreparedPlan {
  record: DisperseRecord
  batches: DisperseEntry[][]
}

export interface PlanInput {
  privateKey: string
  network: string
  rpcUrl: string
  packageId: string
  coinType: string
  decimals: string | number
  batchSize: string | number
  batchIntervalSeconds: string | number
  csv: string
}

export const MAX_BATCH_SIZE = 100
export const MAX_INTERVAL_SECONDS = 3600
export const MAX_ENTRIES = 20000

const COIN_TYPE = /^0x[0-9a-fA-F]+::[A-Za-z_][A-Za-z0-9_]*::[A-Za-z_][A-Za-z0-9_]*(<.*>)?$/

const sum = (entries: DisperseEntry[]) => entries.reduce((s, e) => s + e.amount, 0n)

/** Checks every input and splits the list. Local only: no request is made. Order and messages follow the source. */
export function preparePlan(d: PlanInput): PreparedPlan {
  const rpc = rpcConfig(d.network, d.rpcUrl)
  const sender = resolveSigner(d.privateKey).toSuiAddress()
  const decimals = integer(d.decimals, 0, 18, 'decimals', '精度')
  const batchSize = integer(d.batchSize, 1, MAX_BATCH_SIZE, 'batchSize', '每批数量')
  const batchIntervalSeconds = integer(d.batchIntervalSeconds, 1, MAX_INTERVAL_SECONDS, 'batchIntervalSeconds', '批次间隔')
  if (!isValidSuiObjectId(d.packageId)) throw new InputError('packageId', 'Package ID 无效')
  if (!COIN_TYPE.test(d.coinType)) throw new InputError('coinType', 'Coin Type 无效')

  let entries: DisperseEntry[]
  try {
    entries = parseDisperseCsv(d.csv, decimals)
  } catch (error) {
    throw new InputError('csv', (error as Error).message)
  }
  if (entries.length > MAX_ENTRIES) throw new InputError('csv', '最多 20,000 个地址')

  const batches = chunkEntries(entries, batchSize)
  return {
    batches,
    record: {
      kind: 'airdrop',
      id: crypto.randomUUID(),
      sender,
      config: { ...rpc, packageId: d.packageId, coinType: d.coinType, decimals, batchSize, batchIntervalSeconds },
      entries: entries.map((e) => ({ address: e.address, amount: formatUnits(e.amount, decimals) })),
      total: formatUnits(sum(entries), decimals),
      batches: batches.map((b, i) => {
        const total = sum(b)
        if (total > U64_MAX) throw new InputError('csv', '批次总额超出 u64')
        return { number: i + 1, count: b.length, total: formatUnits(total, decimals), status: 'pending' }
      }),
      status: 'preview',
    },
  }
}
