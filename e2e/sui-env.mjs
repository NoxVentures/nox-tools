/* global clearTimeout */
// Browser stand-ins for running the Sui modules (and the source tool) in Node: storage, Web Locks, timers.
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const real = { setTimeout: globalThis.setTimeout, fetch: globalThis.fetch }
/** lockHeld: false, or the tool another tab is sending for ('disperse' | 'coin'). */
/*
 * limitMs: the wait limit of submit.ts, set by the test; it is not a batch interval. limitAfter: fire it after this many
 * real milliseconds (null: never within a test).
 */
export const env = { limitMs: 0, limitAfter: null, storage: new Map(), writes: [], waits: [], failSave: null, lockHeld: false, listeners: new Map() }
const localStorage = {
  getItem: (k) => env.storage.get(k) ?? null,
  setItem: (k, v) => {
    env.writes.push([k, v])
    if (env.failSave?.(v)) throw new Error('QuotaExceededError')
    env.storage.set(k, v)
  },
}
globalThis.window = {
  localStorage,
  addEventListener: (t, f) => env.listeners.set(t, f),
  removeEventListener: (t) => env.listeners.delete(t),
  setTimeout: (...a) => globalThis.setTimeout(...a),
  clearTimeout: (t) => clearTimeout(t),
}
Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true })
const LOCK = 'nox-tools.sui-send'
const mine = new Set()
const others = () => (env.lockHeld ? [LOCK, `${LOCK}.${env.lockHeld}`] : [])
const locks = {
  request: async (name, options, fn = options) => {
    if (mine.has(name) || others().includes(name) || (env.lockHeld && name === 'sui-drop-send')) {
      if (!options.ifAvailable) throw new Error(`would wait for ${name}`)
      return fn(null)
    }
    mine.add(name)
    try {
      return await fn({ name })
    } finally {
      mine.delete(name)
    }
  },
  query: async () => ({ held: [...mine, ...others()].map((name) => ({ name })) }),
}
Object.defineProperty(globalThis, 'navigator', { value: { locks }, configurable: true })
export const reset = () => Object.assign(env, { limitAfter: null, storage: new Map(), writes: [], waits: [], failSave: null, lockHeld: false })
// Batch intervals (whole seconds) are recorded and skipped, only while a plan runs.
const skipWaits = (fn, ms, ...a) => {
  if (ms === env.limitMs) return real.setTimeout(fn, env.limitAfter ?? ms, ...a)
  if (ms >= 1000 && ms % 1000 === 0 && ms <= 3600_000) {
    env.waits.push(ms)
    return real.setTimeout(fn, 0, ...a)
  }
  return real.setTimeout(fn, ms, ...a)
}

/** Loads TypeScript modules through Vite. `root` is set for the source tool. */
export async function loader(root) {
  // watch: null — on Linux Vite's file watcher sets its own 1 s timers, which would be recorded as batch intervals.
  const vite = await createServer({
    ...(root ? { configFile: false, root: resolve(root) } : {}),
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true },
  })
  return { load: (paths) => Promise.all(paths.map((p) => vite.ssrLoadModule(p))), close: () => vite.close() }
}

export const hash = (x) => createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex')
export const attempt = (fn) => {
  try {
    return { ok: JSON.parse(JSON.stringify(fn(), (_, v) => (typeof v === 'bigint' ? `${v}n` : v))) }
  } catch (e) {
    return { error: e.message }
  }
}
/** Runs `fn` with every request answered by the simulated node. */
export const inNode = async (node, fn) => {
  globalThis.fetch = node.fetch
  globalThis.setTimeout = skipWaits
  try {
    return await fn()
  } finally {
    globalThis.fetch = real.fetch
    globalThis.setTimeout = real.setTimeout
  }
}
export const sleep = (ms) => new Promise((r) => real.setTimeout(r, ms))
export const until = async (ok) => {
  for (let i = 0; i < 3000 && !(await ok()); i++) await sleep(2)
}
