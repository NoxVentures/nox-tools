import { SuiGrpcClient } from '@mysten/sui/grpc'
import type { Transaction } from '@mysten/sui/transactions'
import type { RpcConfig } from './network'
import type { SuiSigner } from './wallet'

interface Steps {
  /** The digest is known; nothing has been sent. Must persist it: a throw here prevents the send. */
  onDigest: (digest: string) => void
  /** Called right before the send. Must persist the state: a throw here prevents the send. */
  onSending: () => void
}

/**
 * Build → digest → sign → execute, once, in the order of the source tool (engine.ts `submit`). No retry.
 * A rejection after onSending means the outcome is unknown.
 */
export async function submitTransaction(tx: Transaction, rpc: RpcConfig, sender: string, signer: SuiSigner, steps: Steps) {
  const client = new SuiGrpcClient({ network: rpc.network, baseUrl: rpc.rpcUrl })
  tx.setSender(sender)
  const bytes = await tx.build({ client })
  steps.onDigest(await tx.getDigest({ client }))
  const { signature } = await signer.signTransaction(bytes)
  steps.onSending()
  // Only the transaction bytes and the signature leave this browser.
  return client.executeTransaction({ transaction: bytes, signatures: [signature], include: { effects: true, objectTypes: true } })
}
