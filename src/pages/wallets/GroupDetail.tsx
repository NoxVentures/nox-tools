import { useEffect, useState } from 'react'
import type { Chain } from 'viem'
import ui from '../../components/ui.module.css'
import styles from './wallets.module.css'
import type { WalletGroup } from '../../lib/wallet/types'
import { BALANCE_STALE_MS, useBalanceQuery, type BalanceStatus, type WalletRow } from '../../hooks/useBalanceQuery'
import { formatBalance } from '../../lib/balance/config'
import { CHAINS, defaultRpcUrl } from '../../lib/chains'
import { useToast } from '../../components/Toast'
import { BalanceSettingsDialog } from './dialogs'

interface Props {
  group: WalletGroup
  chain: Chain
  onChainChange: (id: number) => void
  onAddWallet: () => void
  onEdit: () => void
  onDelete: () => void
  onDeleteWallet: (index: number) => void
}

/** NV-080 D5: unknown → "—", failed → "查询失败", only a real 0 shows 0. */
function BalanceCell({ value, failed }: { value?: string; failed: boolean }) {
  if (failed) return <span className={styles.balFailed}>查询失败</span>
  if (value === undefined || value === '') return <span className={styles.balUnknown}>—</span>
  return (
    <span className={parseFloat(value) > 0 ? styles.balPositive : styles.balZero} title={value}>
      {formatBalance(value)}
    </span>
  )
}

function StatusLine({ status, now }: { status: BalanceStatus; now: number }) {
  if (status.state === 'querying') return <span>余额查询中…</span>
  if (status.state === 'failed')
    return (
      <span className={styles.statusBad}>
        余额查询失败（{status.reason}），余额未知，不是 0
      </span>
    )
  if (status.state === 'done') {
    const stale = now - status.at > BALANCE_STALE_MS
    return (
      <span className={stale ? styles.statusWarn : undefined} data-stale={stale ? '1' : '0'}>
        {status.token ? 'Token' : '原生代币'}余额查询于 {new Date(status.at).toLocaleTimeString()}
        {status.failed > 0 ? `，其中 ${status.failed} 个地址未返回数据` : `，共 ${status.total} 个地址`}
        {stale ? '（已过期，请重新查询）' : ''}
      </span>
    )
  }
  return <span>余额未查询：选择网络后点「查询余额」</span>
}

export default function GroupDetail({ group, chain, onChainChange, onAddWallet, onEdit, onDelete, onDeleteWallet }: Props) {
  const toast = useToast()
  const { config, updateConfig, rows, status, query } = useBalanceQuery(group, chain, toast)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const busy = status.state === 'querying'

  useEffect(() => {
    if (status.state !== 'done') return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 30 * 1000)
    return () => window.clearInterval(timer)
  }, [status])

  const copy = (address: string) => {
    navigator.clipboard
      .writeText(address)
      .then(() => toast('success', '地址已复制'))
      .catch(() => toast('error', '复制失败'))
  }

  const showToken = !!config.tokenAddress || rows.some((r) => r.tokenBalance !== undefined)
  const canDelete = group.wallets.length > 1
  const symbol = chain.nativeCurrency.symbol

  return (
    <section className={styles.detail} aria-labelledby="group-title" data-testid="group-detail">
      <header className={styles.detailHead}>
        <div className={styles.detailTitleRow}>
          <h2 id="group-title" className={styles.detailTitle} title={group.name}>
            {group.name}
          </h2>
          {group.tag ? <span className={`${ui.tag} ${ui.tagAccent}`} title={group.tag}>{group.tag}</span> : null}
          <span className={ui.tag}>私钥钱包</span>
        </div>
        <div className={styles.detailActions}>
          <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={onAddWallet}>
            添加钱包
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={onEdit}>
            编辑
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnDanger}`} onClick={onDelete}>
            删除钱包组
          </button>
        </div>
      </header>

      <dl className={styles.meta}>
        <div>
          <dt>钱包数量</dt>
          <dd data-testid="wallet-count">{group.walletCount}</dd>
        </div>
        <div>
          <dt>创建时间</dt>
          <dd>{new Date(group.createdAt).toLocaleString()}</dd>
        </div>
        <div>
          <dt>更新时间</dt>
          <dd>{new Date(group.updatedAt).toLocaleString()}</dd>
        </div>
      </dl>

      <div className={styles.balanceBar}>
        <label className={styles.inline}>
          <span className={ui.label}>网络</span>
          <select className={ui.select} value={chain.id} onChange={(e) => onChainChange(Number(e.target.value))} disabled={busy} data-testid="chain-select">
            {CHAINS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <span className={styles.queryTarget}>
          查询：{config.tokenAddress ? <span className={styles.mono} title={config.tokenAddress}>Token {config.tokenAddress.slice(0, 6)}…{config.tokenAddress.slice(-4)}</span> : `${symbol}（原生）`}
          {config.useFastMode === false ? ' · 合约模式' : ' · 急速模式'}
        </span>
        <span className={styles.spacer} />
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => setSettingsOpen(true)} disabled={busy}>
          查询设置
        </button>
        <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`} onClick={query} disabled={busy || group.wallets.length === 0} aria-busy={busy}>
          {busy ? '查询中…' : '查询余额'}
        </button>
      </div>
      <div className={styles.status} role="status" data-testid="balance-status">
        <StatusLine status={status} now={now} />
      </div>

      <div className={styles.tableWrap} aria-busy={busy}>
        <table className={styles.table} data-testid="wallet-table">
          <thead>
            <tr>
              <th className={styles.colIndex}>#</th>
              <th>钱包地址</th>
              <th className={styles.colNum}>{symbol} 余额</th>
              {showToken ? <th className={styles.colNum}>Token 余额</th> : null}
              <th className={styles.colAction}>
                <span className={styles.srOnly}>操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row: WalletRow, index) => (
              <tr key={row.address + index}>
                <td className={styles.colIndex}>{index + 1}</td>
                <td className={styles.addrCell}>
                  <span className={styles.address}>{row.address}</span>
                  <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm} ${styles.copyBtn}`} onClick={() => copy(row.address)} aria-label={`复制地址 ${index + 1}`}>
                    复制
                  </button>
                </td>
                <td className={styles.colNum}>
                  <BalanceCell value={row.balance} failed={!!row.balanceError && !config.tokenAddress} />
                </td>
                {showToken ? (
                  <td className={styles.colNum}>
                    <BalanceCell value={row.tokenBalance} failed={!!row.balanceError && !!config.tokenAddress} />
                  </td>
                ) : null}
                <td className={styles.colAction}>
                  <button
                    type="button"
                    className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                    onClick={() => onDeleteWallet(index)}
                    disabled={!canDelete}
                    title={canDelete ? '删除钱包' : '钱包组至少保留一个钱包'}
                    aria-label={canDelete ? `删除钱包 ${index + 1}` : `删除钱包 ${index + 1}（不可用：钱包组至少保留一个钱包）`}
                  >
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!canDelete ? <p className={styles.hint}>钱包组至少需要保留一个钱包，唯一的钱包不能删除。</p> : null}

      <BalanceSettingsDialog
        open={settingsOpen}
        chain={chain}
        config={config}
        defaultRpc={defaultRpcUrl(chain)}
        onClose={() => setSettingsOpen(false)}
        onSave={(c) => {
          updateConfig(c)
          setSettingsOpen(false)
          toast('success', '查询设置已保存')
        }}
      />
    </section>
  )
}
