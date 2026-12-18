import { useMemo } from 'react'
import { formatUnits } from 'viem'
import ui from '../../components/ui.module.css'
import tool from '../../components/tool.module.css'
import styles from './batchtrade.module.css'
import { useToast } from '../../components/Toast'
import { explorerTx, shortAddr } from '../../lib/format'
import type { Side } from '../../lib/batchtrade/settings'
import type { TradeRow, TradeStatus } from '../../lib/batchtrade/run'

/** Symbols and received-token decimals, fixed when the batch started. Keyed by run id (first part of the row id). */
export interface RunMeta {
  input: string
  output: string
  outDecimals: number
}

const STATUS: Record<TradeStatus, string> = { running: '进行中', pending: '待确认', success: '成功', failed: '失败' }
const SIDE: Record<Side, string> = { buy: '买入', sell: '卖出' }

const shortError = (e: string) => {
  const line = e.split('\n')[0]
  return line.length > 80 ? `${line.slice(0, 80)}…` : line
}
const trim6 = (n: number) => n.toFixed(6).replace(/\.?0+$/, '')

/** Up to 6 decimals for reading; the exact value is in the title. Tiny amounts never read as 0. */
// eslint-disable-next-line react-refresh/only-export-components
export function readable(value: bigint, decimals: number): string {
  if (value === 0n) return '0'
  const n = parseFloat(formatUnits(value, decimals))
  return n < 0.000001 ? '< 0.000001' : trim6(n)
}

export default function ResultsTable({ rows, meta, busy, onClear, onSelectFailed }: { rows: TradeRow[]; meta: Map<string, RunMeta>; busy: boolean; onClear: () => void; onSelectFailed: (addresses: string[]) => void }) {
  const toast = useToast()
  const sorted = useMemo(() => [...rows].sort((a, b) => b.timestamp - a.timestamp), [rows])
  const count = (s: TradeStatus) => rows.filter((r) => r.status === s).length
  const success = count('success')
  const failed = count('failed')
  const done = success + failed
  const metaOf = (r: TradeRow) => meta.get(r.id.split(':')[0])
  const totals = (['buy', 'sell'] as const)
    .map((side) => {
      const by = new Map<string, number>()
      rows.filter((r) => r.side === side).forEach((r) => by.set(metaOf(r)?.input ?? '', (by.get(metaOf(r)?.input ?? '') ?? 0) + parseFloat(r.inputAmount)))
      return [...by].map(([sym, n]) => `${SIDE[side]} ${trim6(n)} ${sym}`)
    })
    .flat()

  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast('success', '已复制'),
      () => toast('error', '复制失败'),
    )

  return (
    <section className={`${tool.card} ${tool.tableCard}`} aria-labelledby="results-title" data-testid="results">
      <header className={tool.stepHead}>
        <h2 id="results-title" className={tool.cardTitle}>
          交易结果
        </h2>
        <span className={styles.stats} data-testid="results-stats">
          共 {rows.length} · <span className={tool.ok}>成功 {success}</span> · <span className={failed ? tool.bad : undefined}>失败 {failed}</span> · 待确认 {count('pending')} · 进行中 {count('running')} · 成功率{' '}
          {done ? `${((success / done) * 100).toFixed(1)}%` : '—'}
        </span>
        <span className={tool.spacer} />
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy || failed === 0} onClick={() => onSelectFailed(rows.filter((r) => r.status === 'failed').map((r) => r.address))} data-testid="select-failed">
          只选失败的钱包
        </button>
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={busy} onClick={onClear} data-testid="clear-results">
          清空结果
        </button>
      </header>
      <div className={tool.tableWrap} tabIndex={0} role="region" aria-label="交易结果表格">
        <table className={`${tool.table} ${styles.results}`}>
          <thead>
            <tr>
              <th>钱包</th>
              <th>方向</th>
              <th>状态</th>
              <th className={tool.colAmt}>付出数量</th>
              <th className={tool.colAmt}>最少收到</th>
              <th>DEX</th>
              <th>交易哈希</th>
              <th>时间</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const m = metaOf(r)
              const url = r.txHash ? explorerTx(r.txHash, r.chainId) : undefined
              return (
                <tr key={r.id} data-testid="result-row" data-status={r.status}>
                  <td className={styles.nowrap}>
                    <button type="button" className={styles.copy} title={`复制 ${r.address}`} onClick={() => void copy(r.address)}>
                      {shortAddr(r.address)}
                    </button>
                  </td>
                  <td className={`${styles.nowrap} ${r.side === 'buy' ? tool.ok : tool.bad}`}>{SIDE[r.side]}</td>
                  <td>
                    <span className={styles.status} data-status={r.status}>
                      {STATUS[r.status]}
                    </span>
                  </td>
                  <td className={`${tool.colAmt} ${tool.num}`}>
                    {r.inputAmount} {m?.input}
                  </td>
                  <td className={`${tool.colAmt} ${tool.num}`} title={r.minOut !== undefined && m ? formatUnits(r.minOut, m.outDecimals) : undefined} data-testid="result-minout">
                    {r.minOut !== undefined && m ? `${readable(r.minOut, m.outDecimals)} ${m.output}` : '—'}
                  </td>
                  <td>{r.version ? r.version.toUpperCase() : '—'}</td>
                  <td className={styles.nowrap}>
                    {r.txHash ? (
                      <>
                        {url ? (
                          <a href={url} target="_blank" rel="noreferrer" className={tool.mono} data-testid="result-hash">
                            {shortAddr(r.txHash)}
                          </a>
                        ) : (
                          <span className={tool.mono}>{shortAddr(r.txHash)}</span>
                        )}{' '}
                        <button type="button" className={styles.copy} onClick={() => void copy(r.txHash!)}>
                          复制
                        </button>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className={styles.nowrap}>{new Date(r.timestamp).toLocaleTimeString()}</td>
                  <td className={r.status === 'failed' ? styles.err : styles.note} title={r.error}>
                    {r.error ? shortError(r.error) : r.status === 'pending' ? '已发送，尚未确认；请勿重复交易' : '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className={`${tool.help} ${styles.totals}`} data-testid="results-totals">
        付出合计（含失败）：{totals.join('，')}
      </p>
    </section>
  )
}
