import { useEffect, useState } from 'react'
import ui from '../../components/ui.module.css'
import tool from '../../components/tool.module.css'
import sui from '../../components/sui/sui.module.css'
import styles from './suidisperse.module.css'
import { suiTxUrl } from '../../lib/sui/network'
import type { RecordView } from '../../lib/sui/recordStore'
import { stopDisperse } from '../../lib/sui/disperse/run'
import { WAIT_LIMIT_SECONDS } from '../../lib/sui/submit'
import type { DisperseRecord } from '../../lib/sui/disperse/plan'
import EntriesTable from './EntriesTable'
import { PLAN_LABEL, batchLabel, doneCount, exportRecord, unsentCount } from './status'

const WINDOW = 200
const TONE = { success: tool.ok, failed: tool.bad, unknown: tool.warnText } as Record<string, string | undefined>

function Countdown({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(t)
  }, [])
  return <span data-testid="countdown">下一批约 {Math.max(0, Math.ceil((at - now) / 1000))} 秒后发送</span>
}

/** The latest run of this browser: progress, batches with digests, recipients, export. */
export default function RecordPanel({ record, place }: { record: DisperseRecord; place: RecordView<DisperseRecord>['place'] }) {
  const done = doneCount(record)
  const total = record.batches.length
  // Very long plans show the rows around the first batch that is not finished.
  const open = record.batches.findIndex((b) => b.status !== 'success')
  const from = total <= WINDOW ? 0 : Math.min(Math.max(0, (open < 0 ? total : open) - 20), total - WINDOW)
  const rows = record.batches.slice(from, from + WINDOW)
  const unsent = unsentCount(record)
  const unknown = record.batches.filter((b) => b.status === 'unknown')

  return (
    <section className={tool.card} aria-labelledby="record-title" data-testid="record" data-status={record.status} data-place={place}>
      <header className={`${tool.stepHead} ${styles.recordHead}`}>
        <h2 id="record-title" className={tool.cardTitle}>
          {record.status === 'running' ? '正在分发' : '最近一次分发'}
        </h2>
        <span className={`${ui.tag} ${record.status === 'success' ? ui.tagAccent : ''}`} data-testid="record-status">
          {PLAN_LABEL[record.status]}
        </span>
        <span className={tool.help}>{record.config.network.toUpperCase()}</span>
        <span className={tool.spacer} />
        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => exportRecord(record)} data-testid="export">
          导出记录
        </button>
      </header>

      {place === 'elsewhere' ? (
        <div className={ui.notice} data-testid="record-elsewhere">
          另一个标签页正在发送这份名单，这里只显示进度。请保持那个标签页打开。
        </div>
      ) : null}
      {record.error ? (
        <div className={`${ui.notice} ${unknown.length ? ui.noticeWarn : ui.noticeError}`} role="alert" data-testid="record-error">
          <div>
            {record.error}。
            {unknown.length ? `第 ${unknown.map((b) => b.number).join('、')} 批已构建或已发出，但没有拿到结果：请先打开交易核实。` : null}
            {record.reason ? (
              <p className={sui.reason} data-testid="record-reason">
                原因：{record.reason}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {record.stopRequested && record.status === 'running' ? (
        <div className={ui.notice} role="status" data-testid="stopping">
          正在等待当前批次的结果，之后停止。后面的 {unsent} 批不会发送。
        </div>
      ) : null}
      {record.stopRequested && record.status === 'stopped' ? (
        <div className={ui.notice} role="status" data-testid="record-stopped">
          已手动停止。已确认 {done} 批，其余 {unsent} 批没有发送。继续分发时，名单里只保留没有发送的地址。
        </div>
      ) : null}

      <div className={styles.bar} role="progressbar" aria-label="分发进度" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      <p className={styles.progress} role="status" data-testid="record-progress">
        <span>
          已确认 {done} / {total} 批
        </span>
        {record.nextBatchAt ? <Countdown at={record.nextBatchAt} /> : null}
        {record.status === 'running' && place === 'here' && unsent > 0 ? (
          <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={record.stopRequested} onClick={stopDisperse} data-testid="stop">
            {record.nextBatchAt ? '立即停止' : '发完当前批次后停止'}
          </button>
        ) : null}
      </p>

      <dl className={`${tool.facts} ${styles.gap}`}>
        <div className={sui.wide}>
          <dt>发送账户</dt>
          <dd className={tool.mono}>{record.sender}</dd>
        </div>
        <div className={sui.wide}>
          <dt>代币</dt>
          <dd className={tool.mono}>{record.config.coinType}</dd>
        </div>
        <div>
          <dt>总量</dt>
          <dd className={tool.num} data-testid="record-total">
            {record.total}
          </dd>
        </div>
        <div>
          <dt>接收地址</dt>
          <dd className={tool.num}>{record.entries.length.toLocaleString()}</dd>
        </div>
      </dl>

      <div className={tool.tableWrap}>
        <table className={`${tool.table} ${styles.table}`}>
          <thead>
            <tr>
              <th>批次</th>
              <th className={tool.colAmt}>地址数</th>
              <th className={tool.colAmt}>数量</th>
              <th>状态</th>
              <th>交易</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.number} data-testid="batch" data-status={b.status}>
                <td>第 {b.number} 批</td>
                <td className={`${tool.colAmt} ${tool.num}`}>{b.count}</td>
                <td className={`${tool.colAmt} ${tool.num}`}>{b.total}</td>
                <td className={TONE[b.status]}>{batchLabel(b, record.status)}</td>
                <td>
                  {b.digest ? (
                    <a className={sui.link} href={suiTxUrl(record.config.network, b.digest)} target="_blank" rel="noopener noreferrer" title={b.digest}>
                      <span className={`${tool.mono} ${styles.digest}`}>{b.digest}</span> ↗
                    </a>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length < total ? (
        <p className={tool.help} data-testid="batches-limit">
          显示第 {from + 1}–{from + rows.length} 批，共 {total.toLocaleString()} 批。导出记录包含全部批次。
        </p>
      ) : null}

      <details className={styles.details}>
        <summary>接收名单（{record.entries.length.toLocaleString()} 个地址）</summary>
        <EntriesTable entries={record.entries} />
      </details>
      <p className={tool.help}>
        {record.status === 'running'
          ? `切换到其他工具页会继续发送；关闭或刷新标签页会中断后面的批次。节点 ${WAIT_LIMIT_SECONDS} 秒没有回应会停止，不会重发。`
          : '记录只存在本浏览器，下次发送时会被替换。导出文件包含 RPC 地址，不包含私钥。'}
      </p>
    </section>
  )
}
