import { Link } from 'react-router-dom'
import styles from '../style/shell.module.css'

/** Tool directory. */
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
        <Link to="/disperse" className={styles.toolCard} data-testid="tool-disperse">
          <span className={styles.toolName}>批量分发</span>
          <span className={styles.toolDesc}>用浏览器钱包把原生代币或 ERC20 一笔分发给多个地址，可从钱包组导入地址。</span>
          <span className={styles.toolGo}>打开 →</span>
        </Link>
        <Link to="/batchtrade" className={styles.toolCard} data-testid="tool-batchtrade">
          <span className={styles.toolName}>批量交易</span>
          <span className={styles.toolDesc}>用一组钱包在 PancakeSwap 批量买入或卖出同一个代币，自动比较 V2 与 V3 报价。</span>
          <span className={styles.toolGo}>打开 →</span>
        </Link>
        <Link to="/ctswap" className={styles.toolCard} data-testid="tool-ctswap">
          <span className={styles.toolName}>CT Swap</span>
          <span className={styles.toolDesc}>选择一对代币，用一组钱包批量兑换。可走 PancakeSwap；OKX 聚合器尚未接通。</span>
          <span className={styles.toolGo}>打开 →</span>
        </Link>
        <Link to="/sui/disperse" className={styles.toolCard} data-testid="tool-sui-disperse">
          <span className={styles.toolName}>Sui 批量分发</span>
          <span className={styles.toolDesc}>导入 CSV 名单，按批次把 SUI 或任意 Sui 代币发给多个地址。上一批成功后才发下一批。</span>
          <span className={styles.toolGo}>打开 →</span>
        </Link>
        <Link to="/sui/coin" className={styles.toolCard} data-testid="tool-sui-coin">
          <span className={styles.toolName}>Sui 一键发币</span>
          <span className={styles.toolDesc}>填写代币信息，在浏览器内编译合约并发布到 Sui，初始供应量和管理权限归发行账户。</span>
          <span className={styles.toolGo}>打开 →</span>
        </Link>
      </div>
    </section>
  )
}
