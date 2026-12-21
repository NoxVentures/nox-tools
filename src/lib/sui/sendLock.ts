/*
 * One sending task per browser, shared by every Sui tool (disperse, and coin creation in NV-251).
 * The Web Lock covers other tabs; `active` covers this page.
 */
const LOCK_NAME = 'nox-tools.sui-send'
let active = false

export const isSending = () => active

const warnUnload = (e: BeforeUnloadEvent) => {
  e.preventDefault()
  e.returnValue = ''
}

/** Runs `task` while holding the lock. Rejects without calling `task` when another task is running anywhere. */
export async function withSendLock(task: () => Promise<void>): Promise<void> {
  if (active) throw new Error('已有任务正在执行')
  if (!navigator.locks) throw new Error('当前浏览器不支持安全任务锁，请使用新版 Chrome/Edge')
  active = true
  window.addEventListener('beforeunload', warnUnload)
  try {
    await navigator.locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error('另一个标签页正在发送交易')
      await task()
    })
  } finally {
    active = false
    window.removeEventListener('beforeunload', warnUnload)
  }
}

/** Whether any tab of this browser is sending now. */
export async function sendLockHeld(): Promise<boolean> {
  if (!navigator.locks) return false
  const { held } = await navigator.locks.query()
  return !!held?.some((l) => l.name === LOCK_NAME)
}
