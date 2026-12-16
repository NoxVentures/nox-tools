import styles from '../style/shell.module.css'

/** NV-080 D2: narrow viewports only see this notice; no shell, tools or login controls are mounted. */
export default function DesktopGate() {
  return (
    <main className={`desktop-required ${styles.gate}`} aria-labelledby="desktop-required-title">
      <h1 id="desktop-required-title" className={styles.gateTitle}>
        请在桌面端操作
      </h1>
    </main>
  )
}
