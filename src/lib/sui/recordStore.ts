import { isSending, sendLockHeld, type SuiTool } from './sendLock'

export const INTERRUPTED_TEXT = '页面曾关闭或刷新，请先根据交易摘要核对链上状态，不要重复提交'

/** here: written by this page; elsewhere: another tab is sending it now; saved: read back from storage. */
export type RecordPlace = 'here' | 'elsewhere' | 'saved'
export interface RecordView<T> {
  record: T | null
  place: RecordPlace
}

interface Options<T> {
  /** nox-tools.* storage key; one latest record per tool. */
  key: string
  tool: SuiTool
  isRecord: (value: unknown) => value is T
  isRunning: (record: T) => boolean
  /** Turns a record whose page is gone into its "needs verification" form. */
  interrupted: (record: T) => T
}

/**
 * The latest public record of a Sui tool: what was planned, the batch / transaction states and digests.
 * Records never contain a private key; callers build them from the sender address only.
 */
export function createRecordStore<T>({ key, tool, isRecord, isRunning, interrupted }: Options<T>) {
  let view: RecordView<T> = { record: null, place: 'saved' }
  const listeners = new Set<() => void>()
  let poll = 0

  const set = (record: T | null, place: RecordPlace) => {
    view = { record, place }
    listeners.forEach((l) => l())
  }

  const read = (): T | null => {
    try {
      const value: unknown = JSON.parse(window.localStorage.getItem(key) || 'null')
      return isRecord(value) ? value : null
    } catch {
      return null
    }
  }

  const refresh = async () => {
    window.clearTimeout(poll)
    if (isSending(tool)) return
    const saved = read()
    const running = !!saved && isRunning(saved)
    const held = running && (await sendLockHeld(tool))
    if (isSending(tool)) return
    set(saved && running && !held ? interrupted(saved) : saved, held ? 'elsewhere' : 'saved')
    // The other tab may close without writing again; its lock is then released.
    if (held && listeners.size > 0) poll = window.setTimeout(() => void refresh(), 2000)
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key === key || e.key === null) void refresh()
  }

  return {
    getSnapshot: () => view,
    /** Writes to storage, then shows it. Throws when the browser refuses to store. */
    save(record: T) {
      window.localStorage.setItem(key, JSON.stringify(record))
      set(record, 'here')
    },
    /** Shows a state that could not be stored. */
    show(record: T) {
      set(record, 'here')
    },
    subscribe(listener: () => void) {
      if (listeners.size === 0) {
        window.addEventListener('storage', onStorage)
        if (view.place !== 'here') void refresh()
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          window.removeEventListener('storage', onStorage)
          window.clearTimeout(poll)
        }
      }
    },
  }
}
