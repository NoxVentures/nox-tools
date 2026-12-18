// NV-207 batch trade regression (T1–T3). Serves dist/ on 127.0.0.1 and drives /batchtrade in Chromium.
//
// - Keys are throwaway keys derived in batchtrade-fixtures.mjs. Every JSON-RPC request is answered by an in-memory
//   chain; signed transactions are recorded there and never broadcast. Every other non-local request is aborted.
// - The run checks that no private key appears in any request, console message, page error, the page DOM or the
//   saved settings, and that only signed transactions (eth_sendRawTransaction) ever reach the fixture RPC.
// - RAW_OUT=file.json writes the raw transactions of the fixed-input flows (compared with the Robots build).
//
// Run: pnpm run build && node e2e/batchtrade.mjs   (CHROME_PATH optional; SHOT_DIR=… saves screenshots)
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { parseEther, parseUnits } from 'viem'
import { recorder, startServer } from './lib.mjs'
import { MAX, SIGN_METHODS, TOKEN, USD, createWorld, toJson, walletOf } from './batchtrade-fixtures.mjs'

const SHOT_DIR = process.env.SHOT_DIR || ''
const NOW = 1_790_000_000_000
const V2_ROUTER = '0x10ed43c718714eb63d5aa57b78b54704e256024e'
const V3_ROUTER = '0x13f4ea83d0bd40e75c8222255bc855a974568dd4'
const ACCENT = { dark: 'rgb(47, 212, 124)', light: 'rgb(8, 119, 71)' }
const CONFIG = 'nox-tools.batch_trade_config'
const { record, finish } = recorder()
const haystack = []
const unexpected = []
const methods = {}
const usedKeys = new Set()
const rawOut = {}

const groupOf = (gi, from, n) => {
  const wallets = Array.from({ length: n }, (_, i) => walletOf(from + i))
  wallets.forEach((w) => usedKeys.add(w.privateKey.slice(2)))
  const at = '2026-12-18T00:00:00.000Z'
  return { id: String(1700000000000 + gi), name: `交易组 ${gi + 1}`, tag: gi ? '' : 'trade', wallets, walletCount: n, createdAt: at, updatedAt: at }
}
const GROUPS = [groupOf(0, 0, 5), groupOf(1, 5, 3)]
const FIXED = { traderToken: TOKEN, amountOrRange: 0.01, tradeConfig: { slippage: '5', gasLimit: '300000', gasPrice: '0.5' }, dexMode: 'v2' }

const { server, origin } = await startServer()
if (SHOT_DIR) await mkdir(SHOT_DIR, { recursive: true })
// Grow the viewport to the content instead of fullPage, which shifts the sticky top bar.
const shot = async (page, name) => {
  if (!SHOT_DIR) return
  const size = page.viewportSize()
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) })
  await page.screenshot({ path: join(SHOT_DIR, `after-${name}.png`) })
  await page.setViewportSize(size)
}

async function open(browser, { theme = 'dark', width = 1440, height = 900, groups = GROUPS, config = null, world = {}, path = '/batchtrade', clock = '' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' })
  if (clock === 'fake') await context.clock.install()
  if (clock === 'fixed') await context.clock.setFixedTime(NOW)
  const { w, handle } = createWorld(world)
  w.methods = methods
  await context.addInitScript(
    ({ theme, groups, config, key }) => {
      if (window.sessionStorage.getItem('__seeded')) return
      window.sessionStorage.setItem('__seeded', '1')
      localStorage.setItem('nox-tools.theme', theme)
      if (groups) localStorage.setItem('nox-tools.wallet_groups', JSON.stringify(groups))
      if (config) localStorage.setItem(key, JSON.stringify(config))
    },
    { theme, groups, config, key: CONFIG },
  )
  await context.route('**/*', async (route) => {
    const r = route.request()
    if (new URL(r.url()).origin === origin) return route.continue()
    const body = r.postData() || ''
    haystack.push(r.url(), JSON.stringify(r.headers()), body)
    if (r.method() !== 'POST' || !body.includes('"jsonrpc"')) {
      unexpected.push(r.url())
      return route.abort()
    }
    const res = await handle(JSON.parse(body))
    return route.fulfill({ status: res.status, contentType: 'application/json', body: JSON.stringify(res.body) }).catch(() => {}) // page may be gone
  })
  const page = await context.newPage()
  page.on('console', (m) => haystack.push(m.text()))
  page.on('pageerror', (e) => {
    haystack.push(String(e))
    record('no page error', false, String(e))
  })
  page.on('dialog', (d) => void d.accept())
  await page.goto(origin + path)
  return { context, page, w }
}
const id = (page, t) => page.getByTestId(t)
const text = (page, t) => id(page, t).textContent()
const style = (loc) => loc.evaluate((el) => ({ disabled: el.matches(':disabled'), opacity: getComputedStyle(el).opacity, cursor: getComputedStyle(el).cursor }))
const isOff = (s) => s.disabled && s.opacity === '0.5' && s.cursor === 'not-allowed'
const importGroup = async (page, n = 0) => {
  await id(page, 'open-group').click()
  await id(page, 'group-select').selectOption(GROUPS[n].id)
  await id(page, 'group-dialog').getByRole('button', { name: '导入', exact: true }).click()
  await id(page, 'wallet-table').waitFor()
}
const tokenReady = (page) => id(page, 'trader-info').filter({ hasText: 'TST' }).waitFor()
const trade = async (page, side) => {
  await id(page, side).click()
  await id(page, 'confirm-trade').click()
}
const rowsWith = (page, status, n) => page.waitForFunction(([s, n]) => document.querySelectorAll(`[data-testid="result-row"][data-status="${s}"]`).length === n, [status, n])
const idle = (page) => id(page, 'buy').waitFor()
const keysInPage = async (page) => {
  const all = await page.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll('textarea,input')].map((e) => e.value).join('\n') + localStorage.getItem('nox-tools.batch_trade_config'))
  return [...usedKeys].filter((k) => all.toLowerCase().includes(k)).length
}

// ================================================================================================
async function mainFlow(browser, theme) {
  const T = (s) => `[${theme}] ${s}`
  // ---- empty ----
  {
    const { context, page } = await open(browser, { theme, groups: null })
    await id(page, 'wallets-empty').waitFor()
    record(T('empty: wallets empty, guide to wallet page'), (await text(page, 'wallets-empty')).includes('钱包页'))
    record(T('empty: buy / sell / import disabled (0.5, not-allowed)'), isOff(await style(id(page, 'buy'))) && isOff(await style(id(page, 'sell'))) && isOff(await style(id(page, 'open-group'))))
    record(T('empty: reason given'), (await text(page, 'problem')).includes('子币合约地址'), await text(page, 'problem'))
    record(T('top bar 批量交易 active'), (await page.locator('header nav a[aria-current="page"]').textContent())?.includes('批量交易'))
    await shot(page, `${theme}-1440-empty`)
    await context.close()
  }
  const { context, page, w } = await open(browser, { theme, config: FIXED, clock: 'fixed' })
  await tokenReady(page)
  record(T('token info: symbol + decimals'), (await text(page, 'trader-info')).includes('精度 18'))
  record(T('default network BSC; only BSC / ETH / BSC testnet offered'), (await id(page, 'network-select').inputValue()) === '56' && (await id(page, 'network-select').locator('option').evaluateAll((o) => o.map((x) => x.value).join())) === '56,1,97')
  record(T('no wallets: reason given'), (await text(page, 'problem')).includes('请先添加钱包'))

  // ---- wallets: group, pasted keys, duplicates ----
  await id(page, 'open-group').click()
  await shot(page, `${theme}-1440-group-dialog`)
  await page.keyboard.press('Escape')
  await importGroup(page, 0)
  record(T('group import: 5 wallets, all selected, lower-case addresses'), (await text(page, 'wallet-count')).includes('共 5 个，已选 5 个') && (await id(page, 'wallet-row').first().textContent()).includes(GROUPS[0].wallets[0].address.toLowerCase()))
  await id(page, 'open-keys').click()
  const add = id(page, 'keys-dialog').getByRole('button', { name: '添加', exact: true })
  await id(page, 'keys-input').fill('0x1234 hello')
  await add.click()
  record(T('paste: invalid input explained, not echoed'), (await text(page, 'keys-error')).includes('没有识别到') && !(await text(page, 'keys-error')).includes('1234'))
  await id(page, 'keys-input').fill(GROUPS[0].wallets[0].privateKey)
  await add.click()
  record(T('paste: duplicate wallet refused'), (await text(page, 'keys-error')).includes('已经在列表中'))
  await id(page, 'keys-input').fill(`${GROUPS[1].wallets[0].address} ${GROUPS[1].wallets[0].privateKey}\n${GROUPS[1].wallets[1].privateKey.slice(2)}`)
  await add.click()
  record(T('paste: "address key" line and key without 0x added'), (await text(page, 'wallet-count')).includes('共 7 个，已选 7 个'))
  record(T('no private key in DOM, fields or saved settings'), (await keysInPage(page)) === 0)

  // ---- balances ----
  record(T('balances start as 未查询'), (await id(page, 'cell-token').first().textContent()) === '未查询')
  w.failBalanceOf = [GROUPS[0].wallets[1].address.toLowerCase()]
  await id(page, 'query-balances').click()
  await id(page, 'cell-token').nth(0).filter({ hasText: '1234.56789' }).waitFor()
  record(T('balances: token and native'), (await id(page, 'cell-base').nth(0).textContent()) === '2.5')
  record(T('balances: failed read shows 查询失败, not 0'), (await id(page, 'cell-token').nth(1).textContent()) === '查询失败' && (await id(page, 'cell-base').nth(1).textContent()) === '2.5')
  w.failBalanceOf = []
  // ---- selection / removal ----
  await page.getByLabel(`移除 ${GROUPS[1].wallets[1].address.toLowerCase()}`).click()
  await page.getByLabel(`选择 ${GROUPS[1].wallets[0].address.toLowerCase()}`).uncheck()
  record(T('remove one, deselect one: 6 / 5'), (await text(page, 'wallet-count')).includes('共 6 个，已选 5 个'))
  await shot(page, `${theme}-1440-ready`)

  // ---- settings ----
  await id(page, 'open-settings').click()
  record(T('settings: fixed amount shown'), (await id(page, 'set-fixedAmount').inputValue()) === '0.01')
  await id(page, 'amount-range').click()
  await id(page, 'set-minAmount').fill('2')
  await id(page, 'set-maxAmount').fill('1')
  await id(page, 'set-batchSize').fill('0')
  await id(page, 'settings-dialog').getByRole('button', { name: '保存' }).click()
  const errors = await id(page, 'settings-dialog').locator('[role="alert"]').allTextContents()
  record(T('settings: min ≥ max and batch size 0 refused'), errors.includes('最大值必须大于最小值') && errors.includes('请输入正整数'), errors)
  await shot(page, `${theme}-1440-settings`)
  await page.keyboard.press('Escape')
  record(T('settings: cancel keeps values'), (await text(page, 'sum-list')).includes('0.01'))

  // ---- V2 buy ----
  await id(page, 'buy').click()
  record(T('confirm: network, amount, wallets'), /BNB Smart Chain/.test(await text(page, 'trade-confirm')) && (await text(page, 'trade-confirm')).includes('每个钱包 0.01 BNB') && (await text(page, 'confirm-trade')).includes('5 个钱包'))
  await shot(page, `${theme}-1440-confirm-buy`)
  await id(page, 'trade-confirm').getByRole('button', { name: '取消' }).click()
  record(T('confirm cancelled: nothing sent'), w.raw.length === 0)
  await trade(page, 'buy')
  await rowsWith(page, 'success', 5)
  await idle(page)
  {
    const txs = w.raw.splice(0)
    const from = txs.map((t) => t.from).sort().join()
    const ok = txs.length === 5 && txs.every(({ from, tx }) => tx.to === V2_ROUTER && tx.functionName === 'swapExactETHForTokens' && tx.value === parseEther('0.01') && tx.args[2].toLowerCase() === from && tx.args[3] === BigInt(NOW / 1000 + 1200) && tx.gas === 300000n && tx.gasPrice === 500000000n && tx.chainId === 56)
    record(T('V2 buy: 5 selected wallets sign swapExactETHForTokens (value, to, deadline, gas)'), ok && from === GROUPS[0].wallets.map((x) => x.address.toLowerCase()).sort().join(), txs.length)
    if (theme === 'dark') rawOut.buyV2 = txs.map((t) => t.raw).sort()
  }
  record(T('results: stats'), (await text(page, 'results-stats')).includes('成功 5') && (await text(page, 'results-stats')).includes('100.0%'))
  record(T('results: hash links to bscscan'), (await id(page, 'result-hash').first().getAttribute('href')).startsWith('https://bscscan.com/tx/0x'))
  await shot(page, `${theme}-1440-results`)

  // ---- V3 sell ----
  await id(page, 'dex-v3').check()
  await id(page, 'sell').click()
  record(T('confirm sell: approval and wrapped-coin notes'), (await text(page, 'trade-confirm')).includes('无限额度授权') && (await id(page, 'wrapped-note').isVisible()))
  await shot(page, `${theme}-1440-confirm-sell`)
  await id(page, 'confirm-trade').click()
  await rowsWith(page, 'success', 10)
  await idle(page)
  {
    const txs = w.raw.splice(0)
    const approvals = txs.filter((t) => t.tx.functionName === 'approve')
    const swaps = txs.filter((t) => t.tx.functionName === 'exactInputSingle')
    record(T('V3 sell: approve(SmartRouter, MaxUint256) then exactInputSingle, per wallet'), approvals.length === 5 && swaps.length === 5 && approvals.every((t) => t.tx.to === TOKEN && t.tx.args[0].toLowerCase() === V3_ROUTER && t.tx.args[1] === MAX) && swaps.every((t) => t.tx.to === V3_ROUTER && t.tx.value === 0n && t.tx.args[0].amountIn === parseEther('0.01') && t.tx.args[0].recipient.toLowerCase() === t.from))
    if (theme === 'dark') rawOut.sellV3 = txs.map((t) => t.raw).sort()
  }
  // ---- sell again: allowance is enough ----
  await trade(page, 'sell')
  await rowsWith(page, 'success', 15)
  await idle(page)
  record(T('second sell: no new approval'), w.raw.splice(0).every((t) => t.tx.functionName === 'exactInputSingle'))

  // ---- failures ----
  await id(page, 'clear-results').click()
  record(T('clear results'), (await id(page, 'results').count()) === 0)
  const bad = GROUPS[0].wallets[2].address.toLowerCase()
  w.sendError = (tx) => (tx.functionName === 'swapExactETHForTokens' && tx.args[2].toLowerCase() === bad ? 'insufficient funds for gas * price + value' : null)
  await id(page, 'dex-v2').check()
  await trade(page, 'buy')
  await rowsWith(page, 'failed', 1)
  await idle(page)
  w.sendError = () => null
  w.raw.splice(0)
  const failedRow = page.locator('[data-testid="result-row"][data-status="failed"]')
  record(T('failed wallet: reason shown, minimum output —'), /insufficient|exceeds/i.test(await failedRow.textContent()) && (await failedRow.getByTestId('result-minout').textContent()) === '—', await failedRow.textContent())
  await shot(page, `${theme}-1440-failed`)
  await id(page, 'select-failed').click()
  record(T('只选失败的钱包 selects only it'), (await text(page, 'wallet-count')).includes('已选 1 个') && (await page.getByLabel(`选择 ${bad}`).isChecked()))
  w.receipts = 'revert'
  await trade(page, 'buy')
  await rowsWith(page, 'failed', 2)
  record(T('swap reverted on chain is 失败, not 成功'), (await page.locator('[data-testid="result-row"]').first().textContent()).includes('revert') || (await id(page, 'results').textContent()).includes('执行失败'))

  // ---- clear wallets, reload ----
  await idle(page)
  await id(page, 'clear-wallets').click()
  await id(page, 'confirm-dialog').getByRole('button', { name: '清空' }).click()
  record(T('clear wallets (two-step)'), await id(page, 'wallets-empty').isVisible())
  await importGroup(page, 1)
  await page.reload()
  await id(page, 'wallets-empty').waitFor()
  record(T('reload: settings kept, wallets not kept'), (await id(page, 'trader-token').inputValue()) === TOKEN && (await id(page, 'dex-v2').isChecked()))
  await context.close()
}

async function autoAndStop(browser) {
  // ---- auto mode picks the better quote; batches and stop ----
  const { context, page, w } = await open(browser, { config: { ...FIXED, dexMode: 'auto', batchSize: 2, batchDelay: 400 }, world: { v3: 3n }, clock: 'fixed' })
  await tokenReady(page)
  await importGroup(page)
  await trade(page, 'buy')
  await rowsWith(page, 'success', 5)
  await idle(page)
  const txs = w.raw.splice(0)
  record('auto: V3 quote better → V3 for the whole batch (native value)', txs.length === 5 && txs.every((t) => t.tx.functionName === 'exactInputSingle' && t.tx.value === parseEther('0.01')))
  rawOut.buyAuto = txs.map((t) => t.raw).sort()
  w.delay = 150
  await trade(page, 'buy')
  await id(page, 'stop').waitFor()
  const locked = await Promise.all(['trader-token', 'network-select', 'open-keys', 'open-settings', 'dex-v2', 'select-all'].map((t) => id(page, t).evaluate((e) => e.matches(':disabled'))))
  record('running: inputs, network, wallets and settings locked', locked.every(Boolean), locked)
  await shot(page, 'dark-1440-running')
  await id(page, 'stop').click()
  await idle(page)
  record('stop: current batch finishes, later batches never start', w.raw.length === 2, w.raw.length)
  await page.getByTestId('toasts').filter({ hasText: '未执行 3' }).waitFor()
  record('stop: summary names the wallets not run', true)
  // ---- leaving the desktop width ends the run after the current batch ----
  w.raw.splice(0)
  await trade(page, 'buy')
  await id(page, 'stop').waitFor()
  await page.setViewportSize({ width: 1023, height: 900 })
  await page.getByText('请在桌面端操作').waitFor()
  await page.waitForTimeout(3000) // long enough for all three batches
  record('1024→1023 while running: tool unmounted, no further batch', (await id(page, 'batchtrade').count()) === 0 && w.raw.length <= 2, w.raw.length)
  await context.close()
}

async function fallback(browser) {
  const { context, page, w } = await open(browser, { config: { ...FIXED, dexMode: 'auto' }, world: { v3: 3n, sendError: (tx) => (tx.functionName === 'exactInputSingle' ? 'execution aborted' : null) } })
  await tokenReady(page)
  await importGroup(page, 1)
  await trade(page, 'buy')
  await rowsWith(page, 'success', 3)
  record('auto: V3 send error → same wallet trades on V2', w.raw.length === 3 && w.raw.every((t) => t.tx.functionName === 'swapExactETHForTokens'))
  await context.close()
}

async function pending(browser) {
  const { context, page, w } = await open(browser, { config: FIXED, world: { receipts: 'missing' }, clock: 'fake' })
  await tokenReady(page)
  await importGroup(page, 1)
  await trade(page, 'buy')
  await rowsWith(page, 'pending', 3)
  await page.clock.runFor(31_000)
  await idle(page)
  record('not confirmed in 30 s: 待确认, not failed or successful', (await text(page, 'results-stats')).includes('待确认 3'))
  await shot(page, 'dark-1440-pending')
  await page.clock.runFor(20_000)
  record('still no receipt: stays 待确认 (Robots: failed)', (await text(page, 'results-stats')).includes('待确认 3'))
  w.receipts = 'success'
  await page.clock.runFor(10_000)
  await rowsWith(page, 'success', 3)
  record('receipt arrives later: 成功; swap sent once per wallet', w.raw.length === 3)
  // stale balances (NV-080 D5)
  await id(page, 'query-balances').click()
  await id(page, 'cell-token').nth(0).filter({ hasText: '1234.56789' }).waitFor()
  await page.clock.runFor(11 * 60_000)
  await id(page, 'balance-stale').waitFor()
  record('balances older than 10 min flagged as stale', true)
  await shot(page, 'dark-1440-stale')
  await context.close()
}

async function pairs(browser) {
  // token read failure + retry
  {
    const { context, page, w } = await open(browser, { config: FIXED, world: { tokens: {} } })
    await id(page, 'trader-info').filter({ hasText: '读取失败' }).waitFor()
    record('token read failure: reason, trading blocked', isOff(await style(id(page, 'buy'))) && (await text(page, 'problem')).includes('读取失败'))
    await shot(page, 'dark-1440-token-error')
    w.tokens[TOKEN] = { symbol: 'TST', decimals: 18 }
    await id(page, 'trader-info').getByRole('button', { name: '重试' }).click()
    await tokenReady(page)
    record('token read: retry works', true)
    await id(page, 'trader-token').fill('0x12')
    record('invalid address explained', (await text(page, 'trader-info')).includes('格式无效'))
    await context.close()
  }
  // custom base, custom receive, different decimals
  {
    const { context, page, w } = await open(browser, { config: FIXED, world: { tokens: { [TOKEN]: { symbol: 'TST', decimals: 18 }, [USD]: { symbol: 'USDX', decimals: 6 } } } })
    await tokenReady(page)
    await importGroup(page, 1)
    await id(page, 'base-custom').click()
    record('custom base without address: blocked with reason', (await text(page, 'problem')).includes('母币合约地址'))
    await id(page, 'base-token').fill(USD)
    await id(page, 'base-info').filter({ hasText: 'USDX' }).waitFor()
    await id(page, 'sell').click()
    record('sell with different decimals: confirmation states the amount, no warning', (await text(page, 'trade-confirm')).includes('每个钱包 0.01 TST') && (await id(page, 'decimals-warning').count()) === 0)
    await shot(page, 'dark-1440-decimals-sell')
    await id(page, 'confirm-trade').click()
    await rowsWith(page, 'success', 3)
    const swaps = w.raw.filter((t) => t.tx.functionName !== 'approve')
    record('sell 0.01 TST (18) for USDX (6): amountIn is 0.01 TST', swaps.length === 3 && swaps.every((t) => t.tx.functionName === 'swapExactTokensForTokens' && t.tx.args[0] === parseUnits('0.01', 18)))
    await idle(page)
    await shot(page, 'dark-1440-decimals-result')
    await id(page, 'receive-custom').click()
    await id(page, 'receive-token').fill(USD)
    await id(page, 'receive-info').filter({ hasText: 'USDX' }).waitFor()
    await shot(page, 'dark-1440-custom-pair')
    await id(page, 'base-native').click()
    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), CONFIG)
    record('settings saved: base back to native clears its address', saved.baseTokenType === 'native' && saved.baseToken === '' && saved.sellReceiveToken === USD, saved)
    await context.close()
  }
  // default settings: 50% slippage is pointed out
  {
    const { context, page } = await open(browser, { config: { traderToken: TOKEN } })
    await tokenReady(page)
    await importGroup(page, 1)
    record('defaults as Robots (0.005–0.02, 50%, 0.5 Gwei, 300000, 100, auto)', ['0.005 – 0.02', '50%', '0.5 Gwei', '300000', '100', '智能选择'].every((s) => s) && (await text(page, 'sum-list')).replace(/\s/g, '').includes('0.005–0.02（随机）滑点50%GasPrice0.5GweiGasLimit300000每批钱包数100批次间隔0毫秒DEX智能选择'), await text(page, 'sum-list'))
    await id(page, 'buy').click()
    record('50% slippage pointed out before sending', await id(page, 'slippage-warning').isVisible())
    await context.close()
  }
}

async function layout(browser, theme) {
  for (const width of [390, 1023]) {
    const { context, page } = await open(browser, { theme, width, config: FIXED })
    await page.getByText('请在桌面端操作').waitFor()
    record(`[${theme}] ${width}px direct: only the notice, tool not mounted`, (await page.locator('nox-product-rail, [data-testid="batchtrade"]').count()) === 0)
    await shot(page, `${theme}-${width}-gate`)
    await context.close()
  }
  const many = Array.from({ length: 300 }, (_, i) => walletOf(i, 'long'))
  many.forEach((x) => usedKeys.add(x.privateKey.slice(2)))
  const longGroup = { ...GROUPS[0], wallets: many, walletCount: 300, name: '很长的钱包组名称'.repeat(8) }
  for (const width of [1024, 1440]) {
    const { context, page } = await open(browser, { theme, width, height: 800, groups: [longGroup], config: FIXED, world: { tokens: { [TOKEN]: { symbol: 'VERYLONGTOKENSYMBOL'.repeat(3), decimals: 18 } } } })
    await id(page, 'trader-info').filter({ hasText: 'VERYLONG' }).waitFor()
    await importGroup(page, 0)
    await trade(page, 'buy')
    await rowsWith(page, 'success', 300)
    await idle(page)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    const rail = await page.locator('nox-product-rail').evaluate((el) => [el.getBoundingClientRect().width, el.getAttribute('current')].join())
    const top = await id(page, 'topbar').evaluate((el) => el.getBoundingClientRect().height)
    record(`[${theme}] ${width}px: 300 wallets + 300 results + long names, no horizontal overflow`, overflow <= 0, overflow)
    record(`[${theme}] ${width}px: rail 56 current=tools, top bar 48`, rail === '56,tools' && top === 48, { rail, top })
    const tallest = await page.evaluate(() => Math.max(...[...document.querySelectorAll('[data-testid="wallet-row"], [data-testid="result-row"]')].map((r) => r.getBoundingClientRect().height)))
    record(`[${theme}] ${width}px: rows stay on one line`, tallest <= 48, tallest)
    await shot(page, `${theme}-${width}-long`)
    if (width === 1024) {
      await page.keyboard.press('Tab')
      await id(page, 'network-select').focus()
      const ring = await id(page, 'network-select').evaluate((el) => [getComputedStyle(el).outlineWidth, getComputedStyle(el).outlineColor, getComputedStyle(el).outlineOffset].join(' | '))
      record(`[${theme}] focus ring 2px accent offset 2px`, ring === `2px | ${ACCENT[theme]} | 2px`, ring)
    }
    await context.close()
  }
}

async function routes(browser) {
  const { context, page } = await open(browser, { path: '/tools/batchtrade' })
  await page.waitForURL((u) => u.pathname === '/batchtrade')
  record('/tools/batchtrade redirects to /batchtrade', true)
  await page.goto(origin + '/')
  await id(page, 'tool-batchtrade').click()
  await id(page, 'batchtrade').waitFor()
  record('home: 批量交易 card opens the tool', new URL(page.url()).pathname === '/batchtrade')
  await context.close()
}

// Three lanes side by side, each with its own browser process: contexts sharing one headless browser sometimes
// report a 1x1 viewport for a moment, which trips the 1024px gate. Every flow has its own in-memory chain.
const lanes = [
  [(b) => mainFlow(b, 'dark'), autoAndStop, routes],
  [(b) => mainFlow(b, 'light'), pending, fallback, pairs],
  [(b) => layout(b, 'dark'), (b) => layout(b, 'light')],
]
await Promise.all(
  lanes.map(async (lane) => {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
    for (const flow of lane) await flow(browser).catch((e) => record('flow completed', false, String(e?.stack ?? e).slice(0, 900)))
    await browser.close()
  }),
)

const hay = haystack.join('\n').toLowerCase()
record(`key-leak scan: ${usedKeys.size} keys vs every request, console message and page error → 0 hits`, usedKeys.size > 300 && ![...usedKeys].some((k) => hay.includes(k)))
record('no remote-signing method was ever requested', SIGN_METHODS.every((m) => !methods[m]), methods)
record('no unexpected external request', unexpected.length === 0, unexpected.slice(0, 5))

if (process.env.RAW_OUT) await writeFile(process.env.RAW_OUT, toJson(rawOut))
server.close()
finish()
