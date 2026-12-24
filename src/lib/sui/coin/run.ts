import { Transaction } from '@mysten/sui/transactions'
import { assertNodeNetwork } from '../chain'
import { chainReason, rejectionReason } from '../reason'
import { INTERRUPTED_TEXT, createRecordStore } from '../recordStore'
import { withSendLock } from '../sendLock'
import { submitTransaction } from '../submit'
import { assertSender, resolveSigner, type SuiSigner } from '../wallet'
import type { CoinRecord, PreparedCoin } from './plan'

export const COIN_RECORD_KEY = 'nox-tools.sui_coin_record'

function isCoinRecord(value: unknown): value is CoinRecord {
  const r = value as CoinRecord | null
  return !!r && r.kind === 'coin' && typeof r.id === 'string' && typeof r.network === 'string' && !!r.metadata
}

export const coinRecords = createRecordStore<CoinRecord>({
  key: COIN_RECORD_KEY,
  tool: 'coin',
  isRecord: isCoinRecord,
  isRunning: (r) => r.status === 'publishing',
  interrupted: (r) => ({ ...r, status: 'unknown', error: INTERRUPTED_TEXT }),
})

/** Publishes once. Never retries: a transaction whose outcome is open must be checked on chain first. */
async function publish({ record, compiled }: PreparedCoin, signer: SuiSigner) {
  const save = () => coinRecords.save({ ...record })
  let sending = false
  try {
    const tx = new Transaction()
    const [cap] = tx.publish(compiled)
    tx.transferObjects([cap], record.sender)
    const result = await submitTransaction(tx, record, record.sender, signer, {
      onDigest: (digest) => {
        record.digest = digest
        save()
      },
      onSending: () => {
        save()
        sending = true
      },
    })
    if (result.FailedTransaction) {
      record.status = 'failed'
      record.error = '链上发布失败，请查看交易'
      record.reason = chainReason(result.FailedTransaction.status.error?.message, record)
      return
    }
    record.status = 'success'
    const { effects, objectTypes } = result.Transaction
    const pkg = effects.changedObjects.find((o) => o.outputState === 'PackageWrite' && o.idOperation === 'Created')
    if (pkg) {
      record.packageId = pkg.objectId
      record.coinType = `${pkg.objectId}::${record.metadata.moduleName}::${record.metadata.typeName}`
    }
    for (const [id, type] of Object.entries(objectTypes)) {
      if (type.includes('::coin::TreasuryCap<')) record.treasuryCap = id
      if (type.includes('::coin::CoinMetadata<')) record.metadataId = id
      if (type.endsWith('::package::UpgradeCap')) record.upgradeCap = id
    }
  } catch (error) {
    record.status = sending ? 'unknown' : 'failed'
    record.reason = rejectionReason(error, record)
    record.error = sending ? '交易结果待核实，请根据摘要查链，勿重复发布' : '发布准备失败，请检查 RPC、SUI Gas 和网络'
  } finally {
    try {
      save()
    } catch {
      record.error = `${record.error || ''} 浏览器记录保存失败，请立即导出当前记录`
      coinRecords.show({ ...record })
    }
  }
}

/**
 * Starts a confirmed publication. Resolves once the task lock is held, the node is confirmed to be on the selected
 * network and the record is stored. Rejects without sending or touching the stored record otherwise.
 */
export function startPublish(plan: PreparedCoin, privateKey: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (plan.record.status !== 'ready') throw new Error('计划已执行或失效')
    const signer = resolveSigner(privateKey)
    assertSender(signer, plan.record.sender)
    withSendLock('coin', async () => {
      await assertNodeNetwork(plan.record)
      plan.record.status = 'publishing'
      try {
        coinRecords.save({ ...plan.record })
      } catch {
        plan.record.status = 'ready'
        throw new Error('无法保存交易记录，请允许浏览器存储后重试')
      }
      resolve()
      await publish(plan, signer)
    }).catch(reject)
  })
}
