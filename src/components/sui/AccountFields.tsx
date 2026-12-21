import type { RefObject } from 'react'
import ui from '../ui.module.css'
import styles from './sui.module.css'
import { NETWORK_LABEL, SUI_NETWORKS, type SuiNetwork } from '../../lib/sui/network'

interface Props {
  /** e.g. 发送 / 发行 */
  role: string
  network: SuiNetwork
  rpcUrl: string
  onNetwork: (network: SuiNetwork) => void
  onRpcUrl: (url: string) => void
  /**
   * The key input is uncontrolled: React would mirror a controlled value into the DOM `value` attribute and
   * keep it in component state. Pages read `keyRef.current.value` when needed.
   */
  keyRef: RefObject<HTMLInputElement | null>
  onKeyInput: () => void
  address: string
  onVerify: () => void
  invalidField?: string
}

/** Network, RPC node and private key of a Sui tool. Wrap in a fieldset to lock it while sending. */
export default function AccountFields({ role, network, rpcUrl, onNetwork, onRpcUrl, keyRef, onKeyInput, address, onVerify, invalidField }: Props) {
  return (
    <>
      <div className={styles.pair}>
        <div className={ui.field}>
          <label className={ui.label} htmlFor="sui-network">
            网络
          </label>
          <select
            id="sui-network"
            className={ui.select}
            value={network}
            aria-invalid={invalidField === 'network'}
            onChange={(e) => onNetwork(e.target.value as SuiNetwork)}
            data-testid="sui-network"
          >
            {SUI_NETWORKS.map((n) => (
              <option key={n} value={n}>
                {NETWORK_LABEL[n]}
              </option>
            ))}
          </select>
        </div>
        <div className={ui.field}>
          <label className={`${ui.label} ${ui.req}`} htmlFor="sui-rpc">
            RPC 节点
          </label>
          <input
            id="sui-rpc"
            type="url"
            className={ui.input}
            value={rpcUrl}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={invalidField === 'rpcUrl'}
            aria-describedby="sui-rpc-help"
            onChange={(e) => onRpcUrl(e.target.value)}
            data-testid="sui-rpc"
          />
          <span id="sui-rpc-help" className={ui.help}>
            Sui gRPC 节点，HTTPS，需允许浏览器跨域访问。请确认它属于所选网络，本页不会检查。
          </span>
        </div>
      </div>
      <div className={styles.keyField}>
        <label className={`${ui.label} ${ui.req}`} htmlFor="sui-key">
          {role}钱包私钥
        </label>
        <div className={styles.keyRow}>
          <input
            id="sui-key"
            ref={keyRef}
            type="password"
            className={ui.input}
            maxLength={256}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="suiprivkey1…"
            aria-invalid={invalidField === 'privateKey'}
            aria-describedby="sui-key-help"
            onInput={onKeyInput}
            data-testid="sui-key"
          />
          <button type="button" className={ui.btn} onClick={onVerify} data-testid="sui-verify">
            校验地址
          </button>
        </div>
        <span id="sui-key-help" className={ui.help}>
          只在本页内存中用于签名，不保存、不上传。开始发送后输入框会清空。
        </span>
      </div>
      <p className={styles.address} role="status" data-testid="sui-address">
        <span className={ui.help}>{role}账户</span>
        {address ? <span className={styles.mono}>{address}</span> : <span className={ui.help}>—（填写私钥后点“校验地址”）</span>}
      </p>
    </>
  )
}
