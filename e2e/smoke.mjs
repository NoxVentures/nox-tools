// NV-214 viewport smoke (shell updated in NV-205 to the CHG-45 product rail + top-bar nav): serves dist/ on
// 127.0.0.1 and checks the desktop gate, shell dimensions, disabled state and flat colour for
// 390/768/1023/1024 × dark/light.
// All non-local requests are aborted; no backend, chain or wallet is contacted.
import { createServer } from 'node:http'
import { readFile, stat, mkdir } from 'node:fs/promises'
import { extname, join, normalize, resolve } from 'node:path'
import { chromium } from 'playwright'

const DIST = resolve(process.cwd(), 'dist')
const SHOT_DIR = process.env.SMOKE_SCREENSHOT_DIR || ''
const GATE_TEXT = '请在桌面端操作'
const WIDTHS = [390, 768, 1023, 1024]
const THEMES = ['dark', 'light']
const FLAT = { dark: 'rgb(154, 166, 173)', light: 'rgb(93, 107, 117)' }
const ACCENT = { dark: 'rgb(47, 212, 124)', light: 'rgb(8, 119, 71)' }

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}

function startServer() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let file = normalize(join(DIST, decodeURIComponent(url.pathname)))
    if (!file.startsWith(DIST)) {
      res.writeHead(403).end()
      return
    }
    try {
      if (!(await stat(file)).isFile()) throw new Error('not a file')
    } catch {
      file = join(DIST, 'index.html') // SPA fallback
    }
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' })
    res.end(body)
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)))
}

const results = []
function record(name, passed, detail) {
  results.push(detail === undefined ? { name, passed } : { name, passed, detail })
}

const near = (a, b, tol) => Math.abs(a - b) <= tol

async function main() {
  await stat(join(DIST, 'index.html')) // fail fast when build is missing
  if (SHOT_DIR) await mkdir(SHOT_DIR, { recursive: true })

  const server = await startServer()
  const origin = `http://127.0.0.1:${server.address().port}`
  const executablePath = process.env.CHROME_PATH || process.env.PLAYWRIGHT_CHROMIUM || undefined
  const browser = await chromium.launch({ executablePath })

  try {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}@${width}`
        const context = await browser.newContext({ viewport: { width, height: 800 } })
        await context.route('**/*', (route) =>
          route.request().url().startsWith(origin) ? route.continue() : route.abort(),
        )
        await context.addInitScript((t) => window.localStorage.setItem('nox-tools.theme', t), theme)
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', (err) => errors.push(String(err)))
        await page.goto(`${origin}/`, { waitUntil: 'networkidle' })

        const dataTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
        record(`${label} data-theme`, dataTheme === theme, dataTheme)
        const text = await page.evaluate(() => document.body.innerText)

        if (width <= 1023) {
          record(`${label} shows desktop notice`, text.includes(GATE_TEXT))
          const shell = await page.evaluate(() => document.querySelectorAll('nox-product-rail, [data-testid="topbar"]').length)
          record(`${label} no rail or top bar`, shell === 0, shell)
        } else {
          record(`${label} no desktop notice`, !text.includes(GATE_TEXT))
          // The disabled style is checked on CT Swap: its start button is off until the OKX route is connected.
          await page.goto(`${origin}/ctswap`, { waitUntil: 'networkidle' })
          const off = await page.evaluate(() => {
            const effOpacity = (el) => {
              let o = 1
              for (let n = el; n; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity)
              return o
            }
            const btn = document.querySelector('[data-testid="start"]')
            const hint = document.querySelector('[data-testid="problem"]')
            return {
              hasBtn: !!btn,
              btnOpacity: btn ? effOpacity(btn) : null,
              btnCursor: btn ? getComputedStyle(btn).cursor : null,
              btnDisabled: btn ? btn.disabled || btn.getAttribute('aria-disabled') === 'true' : false,
              hintOpacity: hint ? effOpacity(hint) : null,
            }
          })
          await page.goto(`${origin}/`, { waitUntil: 'networkidle' })
          const home = await page.evaluate(() => {
            const flat = document.querySelector('[data-testid="flat-text"]')
            return {
              railW: document.querySelector('nox-product-rail').getBoundingClientRect().width,
              railCurrent: document.querySelector('nox-product-rail').getAttribute('current'),
              topbarH: document.querySelector('[data-testid="topbar"]').getBoundingClientRect().height,
              flatColor: flat ? getComputedStyle(flat).color : null,
            }
          })
          const m = { ...off, ...home }
          record(`${label} product rail 56px, current=tools`, near(m.railW, 56, 1) && m.railCurrent === 'tools', m.railW)
          record(`${label} topbar 48px`, near(m.topbarH, 48, 1), m.topbarH)
          record(`${label} disabled button present`, m.hasBtn)
          record(`${label} disabled opacity 0.5`, m.btnOpacity !== null && near(m.btnOpacity, 0.5, 0.01), m.btnOpacity)
          record(`${label} disabled cursor not-allowed`, m.btnCursor === 'not-allowed', m.btnCursor)
          record(`${label} disabled attribute`, m.btnDisabled)
          record(`${label} hint opacity 1`, m.hintOpacity !== null && near(m.hintOpacity, 1, 0.001), m.hintOpacity)
          record(`${label} flat colour`, m.flatColor === FLAT[theme], m.flatColor)

          // Focus ring: first Tab lands on a shell control (rail) with a 2px accent outline.
          await page.keyboard.press('Tab')
          const focus = await page.evaluate(() => {
            // The first stop is the product rail's Hub link, inside its open shadow root.
            let el = document.activeElement
            while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement
            const s = getComputedStyle(el)
            return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor }
          })
          record(
            `${label} focus-visible outline`,
            focus.style === 'solid' && focus.width === '2px' && focus.color === ACCENT[theme],
            focus,
          )
          if (SHOT_DIR) await page.screenshot({ path: join(SHOT_DIR, `${theme}-${width}-focus.png`) })
          await page.keyboard.press('Escape')
          await page.evaluate(() => document.activeElement && document.activeElement.blur())

          // Dragging 1024 → 1023 must unmount the shell and show only the notice.
          await page.setViewportSize({ width: 1023, height: 800 })
          await page.waitForFunction((t) => document.body.innerText.includes(t), GATE_TEXT)
          const after = await page.evaluate(() => ({
            text: document.body.innerText,
            rail: !!document.querySelector('nox-product-rail'),
          }))
          record(
            `${label} resize to 1023 shows notice only`,
            after.text.includes(GATE_TEXT) && !after.rail,
          )
          await page.setViewportSize({ width: 1024, height: 800 })
          await page.waitForSelector('[data-testid="topbar"]')
        }

        if (SHOT_DIR) await page.screenshot({ path: join(SHOT_DIR, `${theme}-${width}.png`) })
        record(`${label} no pageerror`, errors.length === 0, errors.length ? errors : undefined)
        await context.close()
      }
    }
  } finally {
    await browser.close()
    server.close()
  }
}

main()
  .catch((err) => record('smoke run', false, String(err && err.stack ? err.stack : err)))
  .finally(() => {
    console.log(JSON.stringify(results, null, 2))
    const failed = results.filter((r) => !r.passed)
    console.log(`\n${results.length - failed.length}/${results.length} passed`)
    if (failed.length || results.length === 0) process.exitCode = 1
  })
