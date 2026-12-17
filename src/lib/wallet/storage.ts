import type { WalletGroup } from './types'

/** NV-203 §2: own namespace; Robots' `wallet_groups_session` is never read (other origin anyway). */
export const WALLET_GROUPS_KEY = 'nox-tools.wallet_groups'

export type LoadResult = { ok: true; groups: WalletGroup[] } | { ok: false; groups: WalletGroup[] }

function isGroup(value: unknown): value is WalletGroup {
  if (!value || typeof value !== 'object') return false
  const g = value as Record<string, unknown>
  return (
    typeof g.id === 'string' &&
    typeof g.name === 'string' &&
    typeof g.tag === 'string' &&
    Array.isArray(g.wallets) &&
    g.wallets.every(
      (w) => !!w && typeof (w as Record<string, unknown>).address === 'string' && typeof (w as Record<string, unknown>).privateKey === 'string',
    )
  )
}

export function loadWalletGroups(): LoadResult {
  try {
    const stored = window.localStorage.getItem(WALLET_GROUPS_KEY)
    if (!stored) return { ok: true, groups: [] }
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return { ok: false, groups: [] }
    const groups = parsed.filter(isGroup).map((g) => ({ ...g, walletCount: g.wallets.length }))
    return { ok: groups.length === parsed.length, groups }
  } catch {
    // Do not log: the stored value holds private keys.
    return { ok: false, groups: [] }
  }
}

export function saveWalletGroups(groups: WalletGroup[]): void {
  window.localStorage.setItem(WALLET_GROUPS_KEY, JSON.stringify(groups))
}

export function clearWalletGroups(): void {
  window.localStorage.removeItem(WALLET_GROUPS_KEY)
}
