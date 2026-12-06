import styles from '../style/shell.module.css'

export default function Home() {
  return (
    <section className={styles.page} aria-labelledby="home-title">
      <h2 id="home-title" className={styles.sectionTitle}>
        首页
      </h2>
      <p className={styles.flatText} data-testid="flat-text">
        工具将在后续任务中迁入。本页不含钱包、交易或凭据功能。
      </p>
      <div className={styles.disabledRow}>
        <button type="button" className={styles.button} disabled aria-disabled="true">
          示例禁用按钮
        </button>
        <span className={styles.disabledHint} data-testid="disabled-hint">
          禁用说明：此按钮仅用于验收禁用态，不可点击。
        </span>
      </div>
    </section>
  )
}
