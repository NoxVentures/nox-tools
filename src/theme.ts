export type Theme = 'dark' | 'light'

export const THEME_STORAGE_KEY = 'nox-tools.theme'

function readStoredTheme(): Theme {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (value === 'light' || value === 'dark') return value
  } catch {
    // storage unavailable (private mode etc.) — fall back to default
  }
  return 'dark'
}

export function getTheme(): Theme {
  const current = document.documentElement.dataset.theme
  return current === 'light' ? 'light' : 'dark'
}

export function initTheme(): Theme {
  const theme = readStoredTheme()
  document.documentElement.dataset.theme = theme
  return theme
}

export function setTheme(next: Theme): void {
  document.documentElement.dataset.theme = next
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next)
  } catch {
    // ignore storage failures; data-theme is still applied
  }
}
