import { Link } from 'react-router-dom'
import styles from '../style/shell.module.css'

/** Tool directory. Only the wallet module is migrated so far; the others stay in Robots until NV-206–208. */
const PENDING = [
  { name: '批量分发', task: 'NV-206', desc: '把原生代币或 Token 分发到钱包组。' },
  { name: '批量交易', task: 'NV-207', desc: '用钱包组在 PancakeSwap 批量买卖。' },
  { name: 'CT Swap', task: 'NV-208', desc: '跨钱包兑换。' },
]

export default function Home() {
  return (
    <section className={styles.page} aria-labelledby="home-title">
      <h1 id="home-title" className={styles.sectionTitle}>
        Nox Tools
      </h1>
      <p className={styles.flatText} data-testid="flat-text">
        本地运行的链上操作工具。钱包与私钥只保存在本浏览器，不需要登录。
      </p>
      <div className={styles.toolGrid}>
        <Link to="/wallets" className={styles.toolCard} data-testid="tool-wallets">
          <span className={styles.toolName}>钱包</span>
          <span className={styles.toolDesc}>生成、导入、导出钱包组并查询余额。其余工具共用这里的钱包组。</span>
          <span className={styles.toolGo}>打开 →</span>
        </Link>
        {PENDING.map((t) => (
          <div key={t.task} className={styles.toolCard} data-pending="1">
            <span className={styles.toolName}>{t.name}</span>
            <span className={styles.toolDesc}>{t.desc}</span>
            <div className={styles.disabledRow}>
              <button type="button" className={styles.button} disabled aria-disabled="true">
                迁移中
              </button>
              <span className={styles.disabledHint} data-testid="disabled-hint">
                尚未迁入（{t.task}），暂请使用 Robots 原工具。
              </span>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
