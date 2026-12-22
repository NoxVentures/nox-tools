import { Transaction } from '@mysten/sui/transactions'
import { assertNodeNetwork } from '../chain'
import { INTERRUPTED_TEXT, createRecordStore } from '../recordStore'
import { withSendLock } from '../sendLock'
import { submitTransaction } from '../submit'
import { assertSender, resolveSigner, type SuiSigner } from '../wallet'
import type { DisperseEntry } from './csv'
import type { DisperseConfig, DisperseRecord, PreparedPlan } from './plan'

export const DISPERSE_RECORD_KEY = 'nox-tools.sui_disperse_record'

function isDisperseRecord(value: unknown): value is DisperseRecord {
  const r = value as DisperseRecord | null
  return !!r && r.kind === 'airdrop' && typeof r.id === 'string' && !!r.config && Array.isArray(r.entries) && Array.isArray(r.batches)
}

export const disperseRecords = createRecordStore<DisperseRecord>({
  key: DISPERSE_RECORD_KEY,
  tool: 'disperse',
  isRecord: isDisperseRecord,
  isRunning: (r) => r.status === 'running',
  interrupted: (r) => ({
    ...r,
    status: 'stopped',
    error: INTERRUPTED_TEXT,
    nextBatchAt: undefined,
    batches: r.batches.map((b) => (b.status === 'sending' || b.status === 'preparing' ? { ...b, status: 'unknown' } : b)),
  }),
})

export function disperseTransaction(config: DisperseConfig, entries: DisperseEntry[]): Transaction {
  const tx = new Transaction()
  const coin = tx.coin({ type: config.coinType, balance: entries.reduce((s, e) => s + e.amount, 0n) })
  tx.moveCall({
    target: `${config.packageId}::batch_airdrop::disperse_token`,
    typeArguments: [config.coinType],
    arguments: [
      coin,
      tx.pure.vector(
        'address',
        entries.map((e) => e.address),
      ),
      tx.pure.vector(
        'u64',
        entries.map((e) => e.amount),
      ),
    ],
  })
  return tx
}

/** Sends the batches one after another. Stops at the first failure or unknown outcome; never retries. */
async function runBatches(plan: PreparedPlan, signer: SuiSigner) {
  const record = plan.record
  // Every state is published as a new object; `entries` is shared because it never changes.
  const copy = (): DisperseRecord => ({ ...record, batches: record.batches.map((b) => ({ ...b })) })
  const save = () => disperseRecords.save(copy())
  try {
    for (const [i, entries] of plan.batches.entries()) {
      const batch = record.batches[i]
      if (i) {
        const wait = record.config.batchIntervalSeconds * 1000
        batch.status = 'waiting'
        record.nextBatchAt = Date.now() + wait
        save()
        await new Promise((r) => setTimeout(r, wait))
        delete record.nextBatchAt
      }
      const tx = disperseTransaction(record.config, entries)
      batch.status = 'preparing'
      save()
      const result = await submitTransaction(tx, record.config, record.sender, signer, {
        onDigest: (digest) => {
          batch.digest = digest
          save()
        },
        onSending: () => {
          batch.status = 'sending'
          save()
        },
      })
      if (result.FailedTransaction) {
        batch.status = 'failed'
        throw new Error('链上执行失败')
      }
      batch.status = 'success'
      save()
    }
    record.status = 'success'
  } catch {
    for (const b of record.batches) if (b.status === 'sending') b.status = 'unknown'
    record.status = 'stopped'
    record.error = '分发已停止。请核对已完成批次和交易摘要，勿重发完整名单'
  } finally {
    delete record.nextBatchAt
    try {
      save()
    } catch {
      record.error = `${record.error || ''} 浏览器记录保存失败，请立即导出当前记录`
      disperseRecords.show(copy())
    }
  }
}

/**
 * Starts a confirmed plan. Resolves once the task lock is held, the node is confirmed to be on the selected network
 * and the record is stored, then keeps sending in this page (also while another tool is open). Rejects without sending or touching the stored record otherwise.
 */
export function startDisperse(plan: PreparedPlan, privateKey: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (plan.record.status !== 'preview') throw new Error('计划已执行或失效')
    const signer = resolveSigner(privateKey)
    assertSender(signer, plan.record.sender)
    withSendLock('disperse', async () => {
      await assertNodeNetwork(plan.record.config)
      plan.record.status = 'running'
      try {
        disperseRecords.save({ ...plan.record })
      } catch {
        plan.record.status = 'preview'
        throw new Error('无法保存交易记录，请允许浏览器存储后重试')
      }
      resolve()
      await runBatches(plan, signer)
    }).catch(reject)
  })
}
