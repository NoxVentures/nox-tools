import { useState, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { getTheme, setTheme, type Theme } from '../theme'
import styles from '../style/shell.module.css'

const COLLAPSED_KEY = 'nox-tools.sidebar-collapsed'

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

export default function AppShell({ title, children }: { title: string; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [theme, setThemeState] = useState<Theme>(getTheme)

  const toggleCollapsed = () => {
    const next = !collapsed
    setCollapsed(next)
    try {
      window.localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0')
    } catch {
      // ignore storage failures
    }
  }

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    setThemeState(next)
  }

  return (
    <div className={styles.shell} data-collapsed={collapsed ? '1' : '0'}>
      <aside className={styles.sidebar} data-testid="sidebar">
        <div className={styles.brand}>
          <span className={styles.brandShort} aria-hidden={!collapsed}>
            NT
          </span>
          <span className={styles.brandFull} aria-hidden={collapsed}>
            Nox Tools
          </span>
        </div>
        <nav className={styles.nav} aria-label="主导航">
          <NavLink to="/" end className={styles.navLink} title="首页">
            <span className={styles.navIcon} aria-hidden="true">
              ⌂
            </span>
            <span className={styles.navText}>首页</span>
          </NavLink>
        </nav>
        <button
          type="button"
          className={styles.collapseBtn}
          aria-label={collapsed ? '展开导航' : '折叠导航'}
          aria-expanded={!collapsed}
          onClick={toggleCollapsed}
        >
          {collapsed ? '»' : '«'}
        </button>
      </aside>
      <header className={styles.topbar} data-testid="topbar">
        <h1 className={styles.pageTitle}>{title}</h1>
        <button type="button" className={styles.iconBtn} aria-label="切换主题" onClick={toggleTheme}>
          {theme === 'dark' ? '☾' : '☀'}
        </button>
      </header>
      <main className={styles.content}>{children}</main>
    </div>
  )
}
