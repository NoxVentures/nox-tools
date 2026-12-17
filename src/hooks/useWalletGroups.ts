import { useCallback, useEffect, useRef, useState } from 'react'
import { clearWalletGroups, loadWalletGroups, saveWalletGroups } from '../lib/wallet/storage'
import { walletFromPrivateKey } from '../lib/wallet/keys'
import type { WalletGroup, WalletGroupInput } from '../lib/wallet/types'
import { removeBalanceConfig } from '../lib/balance/config'

/*
 * Local wallet groups (Robots useWalletStorage + the page's add/delete handlers). Operations and data are the
 * same; state updates are functional so rapid actions cannot overwrite each other. Group ids keep the Robots
 * format (Date.now()), bumped by one if two groups are created in the same millisecond.
 */

export type StorageState = 'ok' | 'corrupt' | 'write-failed'

function nextId(groups: WalletGroup[]): string {
  let id = Date.now()
  const taken = new Set(groups.map((g) => g.id))
  while (taken.has(String(id))) id += 1
  return String(id)
}

export function useWalletGroups() {
  const [initial] = useState(loadWalletGroups)
  const [groups, setGroups] = useState<WalletGroup[]>(initial.groups)
  const [storage, setStorage] = useState<StorageState>(initial.ok ? 'ok' : 'corrupt')

  // Source of truth for synchronous read-modify-write; React state mirrors it for rendering.
  const current = useRef<WalletGroup[]>(initial.groups)

  const commit = useCallback((update: (prev: WalletGroup[]) => WalletGroup[]) => {
    const next = update(current.current)
    try {
      saveWalletGroups(next)
    } catch {
      setStorage('write-failed')
      throw new Error('无法写入浏览器本地存储（可能已满或被禁用）')
    }
    current.current = next
    setGroups(next)
    setStorage('ok')
    return next
  }, [])

  // Warn before leaving while wallets exist (Robots behaviour); data stays in this browser either way.
  useEffect(() => {
    if (groups.length === 0) return undefined
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [groups.length])

  const addGroup = useCallback(
    (input: WalletGroupInput): WalletGroup => {
      const wallets = input.privateKeys.map(walletFromPrivateKey)
      const now = new Date().toISOString()
      const created: WalletGroup = {
        id: nextId(current.current),
        name: input.name,
        tag: input.tag,
        wallets,
        walletCount: wallets.length,
        createdAt: now,
        updatedAt: now,
      }
      commit((prev) => [...prev, created])
      return created
    },
    [commit],
  )

  const addWallets = useCallback(
    (groupId: string, privateKeys: string[]) => {
      const fresh = privateKeys.map(walletFromPrivateKey)
      commit((prev) =>
        prev.map((g) => {
          if (g.id !== groupId) return g
          const wallets = [...g.wallets, ...fresh]
          return { ...g, wallets, walletCount: wallets.length, updatedAt: new Date().toISOString() }
        }),
      )
      return fresh.length
    },
    [commit],
  )

  const removeWallet = useCallback(
    (groupId: string, walletIndex: number) => {
      commit((prev) =>
        prev.map((g) => {
          if (g.id !== groupId) return g
          if (g.wallets.length <= 1) throw new Error('钱包组至少需要保留一个钱包')
          const wallets = g.wallets.filter((_, i) => i !== walletIndex)
          return { ...g, wallets, walletCount: wallets.length, updatedAt: new Date().toISOString() }
        }),
      )
    },
    [commit],
  )

  const renameGroup = useCallback(
    (groupId: string, updates: { name: string; tag: string }) => {
      commit((prev) => prev.map((g) => (g.id === groupId ? { ...g, ...updates, updatedAt: new Date().toISOString() } : g)))
    },
    [commit],
  )

  const deleteGroup = useCallback(
    (groupId: string) => {
      commit((prev) => prev.filter((g) => g.id !== groupId))
      removeBalanceConfig(groupId)
    },
    [commit],
  )

  const clearAll = useCallback(() => {
    current.current.forEach((g) => removeBalanceConfig(g.id))
    clearWalletGroups()
    current.current = []
    setGroups([])
    setStorage('ok')
  }, [])

  return { groups, storage, addGroup, addWallets, removeWallet, renameGroup, deleteGroup, clearAll }
}
