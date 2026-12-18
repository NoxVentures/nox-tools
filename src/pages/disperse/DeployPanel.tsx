import { useEffect, useRef, useState } from 'react'
import type { BaseError } from 'viem'
import { useBytecode, useWaitForTransactionReceipt, useWriteContract } from 'wagmi'
import ui from '../../components/ui.module.css'
import styles from '../../components/tool.module.css'
import { CREATEX_ADDRESS, DISPERSE_CREATEX, createXDeployAbi } from '../../lib/disperse/contracts'
import type { Hex } from '../../lib/disperse/logic'
import { chainName, explorerTx } from '../../lib/format'

interface Props {
  chainId: number
  onDeployed: (address: Hex) => void
  onRecheck: () => void
}

/*
 * Robots DeployContract: if the expected address already has code, offer to use it; if CreateX is missing,
 * explain; otherwise deploy with CreateX deployCreate2(salt, initcode) for the deterministic address.
 */
export default function DeployPanel({ chainId, onDeployed, onRecheck }: Props) {
  const expected = DISPERSE_CREATEX.address
  const { data: code, isLoading: codeLoading, isError: codeError, refetch: refetchCode } = useBytecode({ address: expected, chainId, query: { retry: false } })
  const { data: createX, isLoading: createXLoading, isError: createXError, refetch: refetchCreateX } = useBytecode({ address: CREATEX_ADDRESS, chainId, query: { retry: false } })
  const { writeContract, data: hash, isPending, error: writeError } = useWriteContract()
  const { isLoading: confirming, isSuccess: confirmed, error: receiptError } = useWaitForTransactionReceipt({ hash })
  const [deployed, setDeployed] = useState<Hex | null>(null)
  const notified = useRef(false)

  useEffect(() => {
    if (hash && !notified.current) {
      // Robots onSettled: the CreateX address is deterministic, so it is known once the wallet returns a hash.
      notified.current = true
      setDeployed(expected)
      onDeployed(expected)
    }
  }, [hash, expected, onDeployed])

  const already = !!code && code !== '0x'
  const hasCreateX = !!createX && createX !== '0x'
  const checking = codeLoading || createXLoading
  const failed = codeError || createXError
  const error = writeError || receiptError
  const net = chainName(chainId)

  const deploy = () => {
    notified.current = false
    writeContract({ address: CREATEX_ADDRESS, abi: createXDeployAbi, functionName: 'deployCreate2', args: [DISPERSE_CREATEX.salt, DISPERSE_CREATEX.initcode] })
  }

  return (
    <section className={styles.card} aria-labelledby="deploy-title" data-testid="deploy-panel">
      <h2 id="deploy-title" className={styles.cardTitle}>
        {net} 上未找到分发合约
      </h2>
      <p className={styles.cardText}>批量分发需要 Disperse 合约。首次在这个网络使用时，可以由当前钱包部署一份（地址固定，部署一次所有人可用）。</p>

      {checking ? (
        <p className={styles.muted} role="status">
          正在检查合约与 CreateX 工厂…
        </p>
      ) : failed ? (
        <div className={`${ui.notice} ${ui.noticeError}`} role="alert">
          <span>
            无法读取链上代码（RPC 无响应），部署状态未知。
            <button
              type="button"
              className={`${ui.btn} ${ui.btnSm} ${styles.inlineBtn}`}
              onClick={() => {
                void refetchCode()
                void refetchCreateX()
              }}
            >
              重试
            </button>
          </span>
        </div>
      ) : already ? (
        <div className={ui.notice} data-testid="deploy-already">
          <span>
            预期地址 <code className={styles.code}>{expected}</code> 已有合约，可直接使用。
            <button type="button" className={`${ui.btn} ${ui.btnSm} ${styles.inlineBtn}`} onClick={onRecheck}>
              重新检测
            </button>
          </span>
        </div>
      ) : !hasCreateX ? (
        <div className={`${ui.notice} ${ui.noticeWarn}`} data-testid="deploy-no-createx">
          <span>
            {net} 上没有 CreateX 工厂合约，需要先部署 CreateX，见{' '}
            <a href="https://github.com/pcaversaccio/createx" target="_blank" rel="noopener noreferrer">
              github.com/pcaversaccio/createx
            </a>
            。
          </span>
        </div>
      ) : (
        <div className={`${styles.txRow} ${styles.deployRow}`}>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={isPending || confirming || !!deployed} onClick={deploy} data-testid="deploy-btn">
            部署分发合约
          </button>
          <div className={styles.txStatus} role="status" aria-live="polite" data-testid="deploy-status">
            {isPending ? <span>请在钱包中确认…</span> : null}
            {confirming ? <span>部署中，等待上链…</span> : null}
            {confirmed && deployed ? (
              <span className={styles.ok}>
                部署成功：<code className={styles.code}>{deployed}</code>
              </span>
            ) : null}
            {error ? <span className={styles.bad}>{(error as BaseError).shortMessage || error.message || '部署失败'}</span> : null}
            {hash ? (
              <a className={styles.hash} href={explorerTx(hash, chainId)} target="_blank" rel="noopener noreferrer">
                {hash}
              </a>
            ) : null}
          </div>
          {confirmed && deployed ? (
            <button type="button" className={ui.btn} onClick={onRecheck}>
              重新检测并继续
            </button>
          ) : null}
        </div>
      )}
    </section>
  )
}
