import { SuiGrpcClient } from '@mysten/sui/grpc'
import type { Transaction } from '@mysten/sui/transactions'
import type { RpcConfig } from './network'
import { WaitLimitError } from './reason'
import type { SuiSigner } from './wallet'

/** Longest wait for the node, once for building a transaction and once for the answer after sending it. */
export const WAIT_LIMIT_MS = 60_000
export const WAIT_LIMIT_SECONDS = WAIT_LIMIT_MS / 1000

interface Steps {
  /** The digest is known; nothing has been sent. Must persist it: a throw here prevents the send. */
  onDigest: (digest: string) => void
  /** Called right before the send. Must persist the state: a throw here prevents the send. */
  onSending: () => void
}

/** Rejects with `message` at the limit. Whatever `work` does later is ignored: the caller has moved on. */
async function withinLimit<T>(work: Promise<T>, message: string, onLimit?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new WaitLimitError(message))
      onLimit?.()
    }, WAIT_LIMIT_MS)
  })
  try {
    return await Promise.race([work, limit])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Build → digest → sign → execute, once, in the order of the source tool (engine.ts `submit`). No retry.
 * A rejection before onSending means nothing was sent, also at the wait limit: a late answer to the build ends here.
 * A rejection after onSending means the outcome is unknown.
 */
export async function submitTransaction(tx: Transaction, rpc: RpcConfig, sender: string, signer: SuiSigner, steps: Steps) {
  const client = new SuiGrpcClient({ network: rpc.network, baseUrl: rpc.rpcUrl })
  tx.setSender(sender)
  const build = async () => {
    const bytes = await tx.build({ client })
    return { bytes, digest: await tx.getDigest({ client }) }
  }
  const { bytes, digest } = await withinLimit(build(), `构建交易时节点 ${WAIT_LIMIT_SECONDS} 秒内没有回应，交易没有发送`)
  steps.onDigest(digest)
  const { signature } = await signer.signTransaction(bytes)
  steps.onSending()
  // Only the transaction bytes and the signature leave this browser.
  const request = new AbortController()
  return withinLimit(
    client.executeTransaction({ transaction: bytes, signatures: [signature], include: { effects: true, objectTypes: true }, signal: request.signal }),
    `交易发出后节点 ${WAIT_LIMIT_SECONDS} 秒内没有回应`,
    () => request.abort(),
  )
}
