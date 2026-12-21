import tool from '../../components/tool.module.css'
import type { DisperseRecord } from '../../lib/sui/disperse/plan'

const LIMIT = 500

/** Merged recipients of a plan. Long lists show the first 500 rows; the export has all of them. */
export default function EntriesTable({ entries }: { entries: DisperseRecord['entries'] }) {
  return (
    <>
      <div className={tool.tableWrap}>
        <table className={tool.table}>
          <thead>
            <tr>
              <th className={tool.colIdx}>#</th>
              <th>接收地址</th>
              <th className={tool.colAmt}>数量</th>
            </tr>
          </thead>
          <tbody data-testid="entries">
            {entries.slice(0, LIMIT).map((e, i) => (
              <tr key={e.address}>
                <td className={tool.colIdx}>{i + 1}</td>
                <td className={tool.mono}>{e.address}</td>
                <td className={`${tool.colAmt} ${tool.num}`}>{e.amount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {entries.length > LIMIT ? (
        <p className={tool.help} data-testid="entries-limit">
          显示前 {LIMIT} 个，共 {entries.length.toLocaleString()} 个。导出记录包含全部地址。
        </p>
      ) : null}
    </>
  )
}
