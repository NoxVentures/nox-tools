import { useState, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { getTheme, setTheme, type Theme } from '../theme'
import { NAV_ITEMS } from './nav'
import styles from '../style/shell.module.css'
import '../vendor/ui-shell/product-rail.js'
import '../vendor/ui-shell/product-rail.css'

/*
 * CHG-45 / NV-238 shell: the unified product rail (NoxVentures/sso packages/ui-shell @ ded9e89, vendored
 * unchanged) is the only left column; this app's own pages are in the 48px top bar. Added in NV-205 because
 * nox-tools had no separate rail task (same pattern as Robots NV-243).
 *
 * Rail links are deployment config: VITE_NOX_HUB_URL and VITE_NOX_PRODUCT_LINKS (JSON {"terminal":"https://…"}).
 * Unconfigured entries render disabled. The rail reads no session and makes no request.
 */
declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'nox-product-rail': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        current?: string
        lang?: string
        'hub-href'?: string
        links?: string
      }
    }
  }
}

const HUB_HREF = (import.meta.env.VITE_NOX_HUB_URL as string | undefined) || ''
const PRODUCT_LINKS = (() => {
  try {
    const raw = import.meta.env.VITE_NOX_PRODUCT_LINKS as string | undefined
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return JSON.stringify(parsed && typeof parsed === 'object' ? parsed : {})
  } catch {
    return '{}'
  }
})()

export default function AppShell({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(getTheme)

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    setThemeState(next)
  }

  return (
    <div className={styles.shell}>
      <nox-product-rail current="tools" lang="zh" hub-href={HUB_HREF} links={PRODUCT_LINKS} data-testid="product-rail" />
      <div className={styles.main}>
        <header className={styles.topbar} data-testid="topbar">
          <span className={styles.brand}>Nox Tools</span>
          <nav className={styles.nav} aria-label="页面导航">
            {NAV_ITEMS.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.to === '/'} className={styles.navLink}>
                {item.label}
              </NavLink>
            ))}
          </nav>
          <span className={styles.topbarSpacer} />
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
            title={theme === 'dark' ? '浅色主题' : '深色主题'}
            onClick={toggleTheme}
          >
            {theme === 'dark' ? '☾' : '☀'}
          </button>
        </header>
        <main className={styles.content}>{children}</main>
      </div>
    </div>
  )
}
