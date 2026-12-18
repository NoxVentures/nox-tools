import { useEffect, useRef } from 'react'
import type { BaseError } from 'viem'
import { useWaitForTransactionReceipt, useWriteContract } from 'wagmi'
import ui from '../../components/ui.module.css'
import styles from '../../components/tool.module.css'
import type { BuiltCall } from '../../lib/disperse/logic'
import { explorerTx } from '../../lib/format'

interface Props {
  label: string
  call: BuiltCall | null
  disabled?: boolean
  primary?: boolean
  chainId?: number
  testId: string
  /** Called once the transaction is confirmed (used to re-read balance and allowance). */
  onConfirmed?: () => void
}

/*
 * Robots TransactionButton: one writeContract per click with the parameters from buildCall; the wallet signs,
 * then the receipt is awaited. States are shown next to the button; the hash links to the block explorer.
 */
export default function TxButton({ label, call, disabled, primary, chainId, testId, onConfirmed }: Props) {
  const { writeContract, data: hash, isPending, error: writeError, reset } = useWriteContract()
  const { isLoading: confirming, isSuccess: confirmed, error: receiptError } = useWaitForTransactionReceipt({ hash })
  const notified = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (confirmed && hash && notified.current !== hash) {
      notified.current = hash
      onConfirmed?.()
    }
  }, [confirmed, hash, onConfirmed])

  const error = writeError || receiptError
  const busy = isPending || confirming

  const send = () => {
    if (!call) return
    reset()
    writeContract({ address: call.address, abi: call.abi, functionName: call.functionName, args: call.args, value: call.value } as Parameters<typeof writeContract>[0])
  }

  const link = hash ? explorerTx(hash, chainId) : undefined

  return (
    <div className={styles.txRow} data-testid={testId}>
      <button type="button" className={`${ui.btn} ${primary ? ui.btnPrimary : ''} ${styles.txBtn}`} disabled={disabled || busy || !call} onClick={send}>
        {label}
      </button>
      <div className={styles.txStatus} role="status" aria-live="polite" data-testid={`${testId}-status`}>
        {isPending ? <span>请在钱包中确认…</span> : null}
        {confirming ? <span>已提交，等待上链…</span> : null}
        {confirmed ? <span className={styles.ok}>交易成功</span> : null}
        {error ? <span className={styles.bad}>{(error as BaseError).shortMessage || error.message || '交易失败'}</span> : null}
        {hash ? (
          link ? (
            <a className={styles.hash} href={link} target="_blank" rel="noopener noreferrer" data-testid={`${testId}-hash`}>
              {hash}
            </a>
          ) : (
            <span className={styles.hash} data-testid={`${testId}-hash`}>
              {hash}
            </span>
          )
        ) : null}
      </div>
    </div>
  )
}
