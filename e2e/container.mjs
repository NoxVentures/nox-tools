/* global fetch */
// NV-260 check of the running container: routes, status codes, file types, caching, headers, file contents and that the
// Content-Security-Policy is active without breaking a page or the Move compiler. No RPC, wallet or chain is contacted.
//
// Run: E2E_ORIGIN=http://127.0.0.1:8080 E2E_DIST=<files copied out of the container> node e2e/container.mjs
import { readFile, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { chromium } from 'playwright'
import { DIST, recorder } from './lib.mjs'
import { testKey } from './sui-node.mjs'

const origin = process.env.E2E_ORIGIN
if (!origin) throw new Error('E2E_ORIGIN is required')
const { record, finish } = recorder()

const PAGES = ['/', '/wallets', '/disperse', '/batchtrade', '/ctswap', '/sui/disperse', '/sui/coin']
const HEADERS = {
  'content-security-policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:*; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
}
const TYPES = { html: /^text\/html/, js: /^(text|application)\/javascript/, css: /^text\/css/, json: /^application\/json/, wasm: /^application\/wasm/, svg: /^image\/svg\+xml/ }
const LONG = 'public, max-age=31536000, immutable'

const get = async (path, headers) => {
  const res = await fetch(origin + path, { redirect: 'manual', headers })
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) }
}
const badHeaders = (h) => Object.entries(HEADERS).filter(([k, v]) => h.get(k) !== v).map(([k]) => `${k}: ${h.get(k)}`)

async function http() {
  const files = (await readdir(DIST, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => relative(DIST, join(f.parentPath, f.name)))
  const index = await readFile(join(DIST, 'index.html'))
  record('image holds only the build output', files.every((f) => f === 'index.html' || /^(assets|sui-compiler)\//.test(f)) && ['js', 'css', 'wasm'].every((e) => files.some((f) => f.endsWith(`.${e}`))), files.filter((f) => !/^(assets|sui-compiler)\//.test(f)))

  const secrets = /-----BEGIN [A-Z ]*PRIVATE KEY-----|suiprivkey1[a-z0-9]{50,}|OK-ACCESS-|zan\.top/
  const leaks = []
  for (const f of files) if (secrets.test(await readFile(join(DIST, f), 'latin1'))) leaks.push(f)
  record('files hold no private key, OKX signing header or keyed RPC provider', leaks.length === 0, leaks)

  for (const path of [...PAGES, '/tools/importWallet', '/no/such/page', '/wallets?x=1']) {
    const r = await get(path)
    record(`page ${path}: 200, the app page, not cached, all headers`, r.status === 200 && TYPES.html.test(r.headers.get('content-type')) && r.body.equals(index) && r.headers.get('cache-control') === 'no-cache' && badHeaders(r.headers).length === 0, [r.status, r.headers.get('cache-control'), ...badHeaders(r.headers)])
  }

  const wrong = []
  for (const f of files.filter((f) => f !== 'index.html')) {
    const r = await get(`/${f}`)
    const type = TYPES[f.split('.').pop()]
    const cache = f.startsWith('assets/') ? LONG : 'no-cache'
    if (r.status !== 200 || !r.body.equals(await readFile(join(DIST, f))) || (type && !type.test(r.headers.get('content-type'))) || r.headers.get('cache-control') !== cache || badHeaders(r.headers).length) wrong.push([f, r.status, r.headers.get('content-type'), r.headers.get('cache-control'), ...badHeaders(r.headers)])
  }
  record(`every build file (${files.length - 1}): 200, same bytes, right type and caching, all headers`, files.length > 10 && wrong.length === 0, wrong)

  for (const path of ['/assets/missing.js', '/assets/', '/sui-compiler/missing.json', '/sui-compiler/']) {
    const r = await get(path)
    record(`missing ${path}: 404, not the app page, not cached, all headers`, r.status === 404 && !r.body.equals(index) && r.headers.get('cache-control') === 'no-cache' && badHeaders(r.headers).length === 0, [r.status, r.headers.get('cache-control'), ...badHeaders(r.headers)])
  }

  const js = files.find((f) => /^assets\/index-.*\.js$/.test(f))
  const wasm = files.find((f) => f.endsWith('.wasm'))
  for (const f of [js, wasm]) {
    const r = await get(`/${f}`, { 'accept-encoding': 'gzip' })
    record(`${f.split('.').pop()} is compressed`, r.headers.get('content-encoding') === 'gzip' && /accept-encoding/i.test(r.headers.get('vary') ?? ''), r.headers.get('content-encoding'))
  }
  const first = await get(`/${js}`)
  const again = await get(`/${js}`, { 'if-modified-since': first.headers.get('last-modified') ?? '' })
  record('revalidating a build file: 304, still cached for long', again.status === 304 && again.headers.get('cache-control') === LONG, [again.status, again.headers.get('cache-control')])
  record('server version is not shown', !/\d/.test(first.headers.get('server') ?? ''), first.headers.get('server'))
}

async function browserChecks() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined })
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await context.route('**/*', (r) => (r.request().url().startsWith(origin) ? r.continue() : r.abort()))
    await context.addInitScript(() => {
      window.__csp = []
      window.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.effectiveDirective} ${e.blockedURI}`))
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => /content security policy/i.test(m.text()) && errors.push(m.text()))
    const problems = async () => [...errors.splice(0), ...(await page.evaluate(() => window.__csp))]
    for (const path of PAGES) {
      await page.goto(origin + path)
      await page.getByTestId('topbar').waitFor()
      await page.waitForLoadState('networkidle')
      const found = await problems()
      record(`open ${path}: page works, nothing blocked by the policy`, new URL(page.url()).pathname === path && found.length === 0, found)
    }

    const id = (t) => page.getByTestId(t)
    for (const [k, v] of Object.entries({ 'sui-rpc': 'https://rpc.fixture.invalid/sui', 'sui-key': testKey(1).privateKey, name: 'Check', symbol: 'CHK', moduleName: 'chk', decimals: '6', initialSupply: '1' })) await id(k).fill(v)
    await id('compile').click()
    const compiled = await id('coin-preview').waitFor({ timeout: 45000 }).then(() => true, () => false)
    const found = await problems()
    record('Sui coin: the Move compiler (worker + WASM) works, nothing blocked', compiled && found.length === 0, found)

    // Control: the policy is really on, so the empty lists above mean something.
    await page.evaluate(() => {
      const s = document.createElement('script')
      s.textContent = 'window.__inline = true'
      document.head.append(s)
    })
    record('control: an injected inline script is blocked', (await page.evaluate(() => window.__inline)) === undefined && (await problems()).length > 0)
  } finally {
    await browser.close()
  }
}

await http()
await browserChecks()
finish()
