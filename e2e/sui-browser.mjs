/* global Storage, sessionStorage */
// Browser harness of the Sui tools' e2e tests: simulated node, request guard, key-leak scan, screenshots.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { recorder, startServer } from './lib.mjs'
import { createNode, testKey } from './sui-node.mjs'

const SHOT_DIR = process.env.SHOT_DIR || ''
export const RPC = 'https://rpc.fixture.invalid/sui'
export const ACCENT = { dark: 'rgb(47, 212, 124)', light: 'rgb(8, 119, 71)' }
export const { record, finish } = recorder()
export const KEYS = [testKey(1), testKey(2, 'Secp256k1')]
export const haystack = []
export const unexpected = []
let requests = 0
let storageWrites = 0

if (SHOT_DIR) await mkdir(SHOT_DIR, { recursive: true })
export const { server, origin } = await startServer()
export const shot = async (page, name) => {
  if (!SHOT_DIR) return
  const size = page.viewportSize()
  if (await page.locator('dialog[open]').count()) return page.screenshot({ path: join(SHOT_DIR, `after-${name}.png`) })
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) })
  await page.screenshot({ path: join(SHOT_DIR, `after-${name}.png`) })
  await page.setViewportSize(size)
}

export async function openContext(browser, { theme = 'dark', width = 1440, height = 900, node = {}, seed = null, store } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', acceptDownloads: true })
  const n = createNode(node)
  await context.exposeBinding('__stored', (_s, k, v) => {
    storageWrites++
    haystack.push(k, v)
  })
  await context.addInitScript(
    ({ theme, seed, key }) => {
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (k, v) {
        window.__stored(k, String(v))
        return set.call(this, k, v)
      }
      if (window.localStorage.getItem('nox-tools.theme')) return
      set.call(window.localStorage, 'nox-tools.theme', theme)
      if (seed) set.call(window.localStorage, key, typeof seed === 'string' ? seed : JSON.stringify(seed))
    },
    { theme, seed, key: store },
  )
  await context.route('**/*', async (route) => {
    const r = route.request()
    const url = r.url()
    if (new URL(url).origin === origin) {
      haystack.push(url, r.postData() ?? '')
      return route.continue()
    }
    requests++
    const body = r.postDataBuffer() ?? Buffer.alloc(0)
    const decoded = Buffer.from(body.toString('latin1'), 'base64')
    haystack.push(url, JSON.stringify(r.headers()), body.toString('latin1'), decoded.toString('latin1'), decoded.toString('hex'))
    if (!url.startsWith(RPC)) {
      unexpected.push(url)
      return route.abort()
    }
    const res = await n.handle(url, body)
    if (!res) return route.abort('connectionreset').catch(() => {})
    return route.fulfill({ ...res, headers: { ...res.headers, 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' } }).catch(() => {}) // page may be gone
  })
  return { context, node: n }
}
export async function openPage(context, path) {
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('console', (m) => haystack.push(m.text()))
  page.on('pageerror', (e) => {
    haystack.push(String(e))
    record('no page error', false, String(e))
  })
  page.dialogs = 0
  page.on('dialog', (d) => {
    page.dialogs++
    void d.accept()
  })
  await page.goto(origin + path)
  return page
}
export const open = async (browser, options = {}) => {
  const c = await openContext(browser, options)
  return { ...c, page: await openPage(c.context, options.path) }
}

export const id = (page, t) => page.getByTestId(t)
export const text = (page, t) => id(page, t).innerText()
export const style = (loc) => loc.evaluate((el) => ({ disabled: el.matches(':disabled'), opacity: getComputedStyle(el).opacity, cursor: getComputedStyle(el).cursor }))
export const isOff = (s) => s.disabled && s.opacity === '0.5' && s.cursor === 'not-allowed'
export const stored = (page, store) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), store)
export const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
export async function scanPage(page) {
  haystack.push(
    await page.evaluate(() => document.documentElement.outerHTML + '\n' + [...document.querySelectorAll('textarea,input:not([type=password]):not([type=file])')].map((e) => e.value).join('\n') + '\n' + JSON.stringify(localStorage) + JSON.stringify(sessionStorage)),
  )
}

// ---- key pieces -----------------------------------------------------------------------------------
const PIECE = 16
const forms = KEYS.flatMap((k) => {
  const seed = Buffer.from(k.hex, 'hex')
  // base64 depends on the position of the bytes: cover the three alignments.
  const b64 = [0, 1, 2].map((n) => Buffer.concat([Buffer.alloc(n), seed]).toString('base64').slice(n ? 4 : 0, -4))
  return [k.privateKey.slice('suiprivkey1'.length), k.hex, seed.toString('latin1'), ...b64]
})
const pieces = [...new Set(forms.flatMap((f) => Array.from({ length: f.length - PIECE + 1 }, (_, i) => f.slice(i, i + PIECE))))]
export const leaks = (parts) => {
  const hay = parts.join('\n')
  const low = hay.toLowerCase()
  return pieces.filter((p) => hay.includes(p) || low.includes(p.toLowerCase())).length
}

/** Runs the named parts (default: all) in parallel in one browser, then the request guard and the key-leak scan. */
export async function runParts(all) {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined })
  const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(all)
  try {
    const done = await Promise.allSettled(names.map((n) => all[n](browser)))
    done.forEach((r, i) => r.status === 'rejected' && record(`${names[i]} finished`, false, String(r.reason?.stack ?? r.reason).slice(0, 1500)))
  } finally {
    await browser.close()
    server.close()
  }
  record('T2 no request except to the simulated node', unexpected.length === 0, unexpected.slice(0, 5))
  if (requests) {
    record(`T2 key-leak scan: no piece of any key in ${requests} requests, ${storageWrites} storage writes, console, DOM, exports`, leaks(haystack) === 0 && storageWrites > 0, leaks(haystack))
    record('key-leak scan finds a planted key (control)', KEYS.every((k) => leaks([k.privateKey]) > 0 && leaks([k.hex.toUpperCase()]) > 0 && leaks([Buffer.from('ab' + k.hex, 'hex').toString('base64')]) > 0))
  }
  finish()
}
