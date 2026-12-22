/*
 * One sending task per browser, shared by every Sui tool (disperse and coin creation).
 * The Web Lock covers other tabs; `active` covers this page. A second lock names the tool that is sending, so that
 * each tool can tell its own running task from another tool's.
 */
const LOCK_NAME = 'nox-tools.sui-send'
export type SuiTool = 'disperse' | 'coin'
const toolLock = (tool: SuiTool) => `${LOCK_NAME}.${tool}`
let active: SuiTool | null = null

/** Whether this page is sending for `tool`. */
export const isSending = (tool: SuiTool) => active === tool

const warnUnload = (e: BeforeUnloadEvent) => {
  e.preventDefault()
  e.returnValue = ''
}

/** Runs `task` while holding the lock. Rejects without calling `task` when another task is running anywhere. */
export async function withSendLock(tool: SuiTool, task: () => Promise<void>): Promise<void> {
  if (active) throw new Error('已有任务正在执行')
  if (!navigator.locks) throw new Error('当前浏览器不支持安全任务锁，请使用新版 Chrome/Edge')
  active = tool
  window.addEventListener('beforeunload', warnUnload)
  try {
    await navigator.locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error('另一个标签页正在发送交易')
      // Only the holder of the lock above asks for this one, so it is free or about to be.
      await navigator.locks.request(toolLock(tool), task)
    })
  } finally {
    active = null
    window.removeEventListener('beforeunload', warnUnload)
  }
}

/** Whether any tab of this browser is sending for `tool` now. */
export async function sendLockHeld(tool: SuiTool): Promise<boolean> {
  if (!navigator.locks) return false
  const { held } = await navigator.locks.query()
  return !!held?.some((l) => l.name === toolLock(tool))
}
