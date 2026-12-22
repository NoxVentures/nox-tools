// NV-208 CT Swap regression (T1–T3). Serves dist/ on 127.0.0.1 and drives /ctswap in Chromium.
//
// - Keys are throwaway keys derived in batchtrade-fixtures.mjs. Every JSON-RPC request is answered by an in-memory
//   chain; signed transactions are recorded there and never broadcast. Every other non-local request is aborted.
// - Key-leak scan: no 16-digit piece of any private key (so also not its first 40 digits, NV-248) may appear in a
//   request, console message, page error, the page DOM or the saved settings.
// - RAW_OUT=file.json writes the raw transactions of the fixed-input flows (compared with the Robots build).
//
// Run: pnpm run build && node e2e/ctswap.mjs   (CHROME_PATH optional; SHOT_DIR=… saves screenshots)
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { parseEther } from 'viem'
import { DIST, recorder, startServer } from './lib.mjs'
import { SIGN_METHODS, TOKEN, createWorld, toJson, walletOf } from './batchtrade-fixtures.mjs'

const SHOT_DIR = process.env.SHOT_DIR || ''
const NOW = 1_790_000_000_000
const V2_ROUTER = '0x10ed43c718714eb63d5aa57b78b54704e256024e'
const NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const CUSTOM_RPC = 'https://custom-rpc.fixture.invalid/'
const ACCENT = { dark: 'rgb(47, 212, 124)', light: 'rgb(8, 119, 71)' }
const CONFIG = 'nox-tools.ct_swap_config'
const { record, finish } = recorder()
const haystack = []
const unexpected = []
const methods = {}
const usedKeys = new Set()
const rawOut = {}

const groupOf = (gi, from, n, label) => {
  const wallets = Array.from({ length: n }, (_, i) => walletOf(from + i, label))
  wallets.forEach((w) => usedKeys.add(w.privateKey.slice(2)))
  const at = '2026-12-19T00:00:00.000Z'
  return { id: String(1700000000000 + gi), name: `兑换组 ${gi + 1}`, tag: gi ? '' : 'swap', wallets, walletCount: n, createdAt: at, updatedAt: at }
}
const GROUPS = [groupOf(0, 0, 5), groupOf(1, 5, 3)]
const FIXED = { fromToken: NATIVE, toToken: TOKEN, dexType: 'pancake_v2', amountMode: 'fixed', fixedAmount: 0.01, slippage: 5, gasPriceFixed: '0.5', gasPriceMode: 'fixed' }
const TOKENS = { [TOKEN]: { symbol: 'TST', decimals: 18 }, [USDT.toLowerCase()]: { symbol: 'USDT', decimals: 18 } }

const { server, origin } = await startServer()
if (SHOT_DIR) await mkdir(SHOT_DIR, { recursive: true })
const shot = async (page, name) => {
  if (!SHOT_DIR) return
  const size = page.viewportSize()
  // A modal is fixed to the viewport: growing it would only repeat the page behind the dialog.
  if (await page.locator('dialog[open]').count()) return page.screenshot({ path: join(SHOT_DIR, `after-${name}.png`) })
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) })
  await page.screenshot({ path: join(SHOT_DIR, `after-${name}.png`) })
  await page.setViewportSize(size)
}

async function open(browser, { theme = 'dark', width = 1440, height = 900, groups = GROUPS, config = null, batch = null, world = {}, path = '/ctswap', clock = '' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' })
  if (clock === 'fake') await context.clock.install()
  if (clock === 'fixed') await context.clock.setFixedTime(NOW)
  const { w, handle } = createWorld({ tokens: { ...TOKENS }, ...world })
  w.methods = methods
  w.hosts = []
  await context.addInitScript(
    ({ theme, groups, config, batch, key }) => {
      if (window.sessionStorage.getItem('__seeded')) return
      window.sessionStorage.setItem('__seeded', '1')
      localStorage.setItem('nox-tools.theme', theme)
      if (groups) localStorage.setItem('nox-tools.wallet_groups', JSON.stringify(groups))
      if (config) localStorage.setItem(key, JSON.stringify(config))
      if (batch) localStorage.setItem('nox-tools.batch_trade_config', JSON.stringify(batch))
    },
    { theme, groups, config, batch, key: CONFIG },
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
    const calls = [JSON.parse(body)].flat()
    w.hosts.push(...calls.map((c) => `${new URL(r.url()).host} ${c.method}`))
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
const ready = (page) => id(page, 'to-info').filter({ hasText: '精度 18' }).waitFor()
const importGroup = async (page, n = 0) => {
  await id(page, 'open-group').click()
  await id(page, 'group-select').selectOption(GROUPS[n].id)
  await id(page, 'group-dialog').getByRole('button', { name: '导入', exact: true }).click()
  await id(page, 'wallet-table').waitFor()
}
const query = async (page) => {
  await id(page, 'query-balances').click()
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="cell-native"]')].every((c) => c.textContent !== '未查询'))
}
const trade = async (page) => {
  await id(page, 'start').click()
  await id(page, 'confirm-trade').click()
}
const rowsWith = (page, status, n) => page.waitForFunction(([s, n]) => document.querySelectorAll(`[data-testid="result-row"][data-status="${s}"]`).length === n, [status, n])
const idle = (page) => id(page, 'start').waitFor()
const save = (page) => id(page, 'ct-settings').getByRole('button', { name: '保存' }).click()
const saved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), CONFIG)

// ---- key pieces ----------------------------------------------------------------------------------
const PIECE = 16
const pieces = new Map()
const hits = (hay) => {
  if (pieces.size !== usedKeys.size * (64 - PIECE + 1)) for (const k of usedKeys) for (let i = 0; i + PIECE <= k.length; i++) pieces.set(k.slice(i, i + PIECE), k)
  const found = new Set()
  for (const [run] of hay.toLowerCase().matchAll(/[0-9a-f]{16,}/g)) for (let i = 0; i + PIECE <= run.length; i++) if (pieces.has(run.slice(i, i + PIECE))) found.add(pieces.get(run.slice(i, i + PIECE)))
  return found.size
}
const keysInPage = async (page) =>
  hits(await page.evaluate((k) => document.documentElement.outerHTML + '\n' + [...document.querySelectorAll('textarea,input')].map((e) => e.value).join('\n') + '\n' + localStorage.getItem(k), CONFIG))

// ================================================================================================
async function mainFlow(browser, theme) {
  const T = (s) => `[${theme}] ${s}`
  // ---- first visit: defaults, OKX not connected ----
  {
    const { context, page, w } = await open(browser, { theme, groups: null })
    await id(page, 'wallets-empty').waitFor()
    record(T('T2 first visit: OKX selected as in Robots, marked 未接通, start off (0.5, not-allowed)'), (await id(page, 'route-okx').isChecked()) && (await text(page, 'okx-notice')).includes('OKX 未接通') && (await text(page, 'problem')).includes('OKX 未接通') && isOff(await style(id(page, 'start'))))
    record(T('empty: wallets empty, guide to wallet page; group import off'), (await text(page, 'wallets-empty')).includes('钱包页') && isOff(await style(id(page, 'open-group'))))
    record(T('top bar CT Swap active'), (await page.locator('header nav a[aria-current="page"]').textContent())?.includes('CT Swap'))
    record(T('T1 no credential input on the page'), (await page.locator('input[type="password"]').count()) === 0 && !/api\s*key|secret|passphrase|密钥|口令/i.test(await page.evaluate(() => document.body.innerText)))
    record(T('opening the page sends no RPC request'), w.hosts.length === 0, w.hosts)
    await shot(page, `${theme}-1440-empty`)
    await context.close()
  }
  const { context, page, w } = await open(browser, { theme, config: FIXED, clock: 'fixed' })
  await ready(page)
  record(T('token info read from the contract'), (await text(page, 'to-token')).includes('TST') && (await text(page, 'from-token')).includes('BNB') && (await text(page, 'from-info')).includes('原生代币'))
  record(T('no wallets: reason given'), (await text(page, 'problem')).includes('请先添加钱包'))

  // ---- wallets ----
  await importGroup(page, 0)
  record(T('A2 group import: 5 wallets, all selected'), (await text(page, 'wallet-count')).includes('共 5 个，已选 5 个'))
  await id(page, 'open-keys').click()
  const add = id(page, 'keys-dialog').getByRole('button', { name: '添加', exact: true })
  const [k1, k2] = GROUPS[1].wallets
  await id(page, 'keys-input').fill('0x1234 hello')
  await add.click()
  record(T('paste: invalid input explained, not echoed'), (await text(page, 'keys-error')).includes('没有识别到') && !(await text(page, 'keys-error')).includes('1234'))
  await id(page, 'keys-input').fill(`${k1.address} ${k1.privateKey}\n${k2.privateKey.slice(2)}`)
  await add.click()
  await page.locator('[data-testid="wallet-row"]').nth(6).waitFor()
  const shown = await id(page, 'wallet-row').evaluateAll((rows) => rows.slice(5).map((r) => r.children[2].getAttribute('title')))
  record(T('NV-248 pasted keys: rows show the derived addresses, not key digits'), shown.join() === [k1, k2].map((x) => x.address.toLowerCase()).join(), shown)
  record(T('no piece of a private key in DOM, fields or saved settings'), (await keysInPage(page)) === 0)

  // ---- balances ----
  record(T('balances start as 未查询; trading needs them'), (await id(page, 'cell-native').first().textContent()) === '未查询' && (await text(page, 'problem')).includes('请先查询钱包余额'))
  const addr = (i) => GROUPS[0].wallets[i].address.toLowerCase()
  w.failNative = [addr(1)]
  w.failBalanceOf = [addr(2)]
  w.nativeOf = { [addr(3)]: 0n }
  await query(page)
  const col = (t) => id(page, t).allTextContents()
  record(T('balances: native, USDT and nonce'), (await col('cell-native'))[0] === '2.5000' && (await col('cell-usdt'))[0] === '1234.5679' && (await col('cell-nonce'))[0] === '0')
  record(T('balances: failed reads show 查询失败, not 0; a real zero shows 0.0000'), (await col('cell-native'))[1] === '查询失败' && (await col('cell-nonce'))[1] === '查询失败' && (await col('cell-usdt'))[2] === '查询失败' && (await col('cell-native'))[3] === '0.0000')
  record(T('unknown balance of a selected wallet blocks trading'), (await text(page, 'problem')).includes('余额未知'))
  await shot(page, `${theme}-1440-balance-error`)
  await id(page, 'pick-zero').click()
  record(T('余额为 0 selects only the real zero'), (await text(page, 'wallet-count')).includes('已选 1 个') && (await page.getByLabel(`选择 ${addr(3)}`).isChecked()))
  await id(page, 'pick-positive').click()
  record(T('余额大于 0 selects the rest with a known balance'), (await text(page, 'wallet-count')).includes('已选 5 个') && !(await page.getByLabel(`选择 ${addr(1)}`).isChecked()))
  await id(page, 'pick-invert').click()
  record(T('反选'), (await text(page, 'wallet-count')).includes('已选 2 个'))
  // ---- zero balance is pointed out, not blocked ----
  w.failNative = []
  w.failBalanceOf = []
  await query(page)
  await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid="cell-native"]')].some((c) => c.textContent === '查询失败'))
  await id(page, 'start').click()
  record(T('zero balance: warned before sending'), (await text(page, 'no-gas')).includes('有 1 个钱包'))
  await page.keyboard.press('Escape')
  w.nativeOf = {}
  // ---- remove ----
  await id(page, 'select-all').check()
  for (const x of GROUPS[0].wallets) await page.getByLabel(`选择 ${x.address.toLowerCase()}`).uncheck()
  await id(page, 'remove-selected').click()
  await id(page, 'confirm-dialog').getByRole('button', { name: '移除' }).click()
  record(T('remove selected (two-step): 5 left, none selected'), (await text(page, 'wallet-count')).includes('共 5 个，已选 0 个'), await text(page, 'wallet-count'))
  await id(page, 'select-all').check()
  await shot(page, `${theme}-1440-ready`)

  // ---- settings ----
  await id(page, 'open-settings').click()
  await id(page, 'ct-amount-random').click()
  await id(page, 'ct-randomAmountMin').fill('2')
  await id(page, 'ct-randomAmountMax').fill('1')
  await id(page, 'ct-slippage').fill('51')
  await id(page, 'ct-loopCount').fill('0')
  await id(page, 'ct-customRpc').fill('rpc.example')
  await save(page)
  const errors = await id(page, 'ct-settings').locator('[role="alert"]').allTextContents()
  record(T('settings: values outside the ranges refused'), errors.length === 4, errors)
  await shot(page, `${theme}-1440-settings`)
  await page.keyboard.press('Escape')
  record(T('settings: cancel keeps values'), (await saved(page)).fixedAmount === 0.01 && (await saved(page)).amountMode === 'fixed')

  // ---- V2 swap ----
  await id(page, 'start').click()
  record(T('confirm: network, amount, gas, wallets'), /BNB Smart Chain/.test(await text(page, 'ct-confirm')) && (await text(page, 'confirm-pay')) === '每个钱包 0.01 BNB' && (await text(page, 'ct-confirm')).includes('0.5 Gwei / 300000') && (await text(page, 'confirm-trade')).includes('5 个钱包'))
  await shot(page, `${theme}-1440-confirm`)
  await id(page, 'ct-confirm').getByRole('button', { name: '取消' }).click()
  record(T('confirm cancelled: nothing sent'), w.raw.length === 0)
  await trade(page)
  await rowsWith(page, 'success', 5)
  await idle(page)
  {
    const txs = w.raw.splice(0)
    const ok = txs.length === 5 && txs.every(({ from, tx }) => tx.to === V2_ROUTER && tx.functionName === 'swapExactETHForTokens' && tx.value === parseEther('0.01') && tx.args[2].toLowerCase() === from && tx.args[3] === BigInt(NOW / 1000 + 1200) && tx.gas === 300000n && tx.gasPrice === 500000000n && tx.chainId === 56)
    record(T('T2 V2: 5 wallets sign swapExactETHForTokens; tokens go to the signing wallet'), ok && txs.map((t) => t.from).sort().join() === GROUPS[0].wallets.map((x) => x.address.toLowerCase()).sort().join(), txs.length)
    if (theme === 'dark') rawOut.v2 = txs.map((t) => t.raw).sort()
  }
  record(T('results: table, hash link and per-wallet count (missing in Robots)'), (await text(page, 'results-stats')).includes('成功 5') && (await id(page, 'result-hash').first().getAttribute('href')).startsWith('https://bscscan.com/tx/0x') && (await col('cell-records')).every((t) => t.trim() === '成功 1'))
  await shot(page, `${theme}-1440-results`)

  // ---- V3 ----
  await id(page, 'route-pancake_v3').check()
  await trade(page)
  await rowsWith(page, 'success', 10)
  await idle(page)
  {
    const txs = w.raw.splice(0)
    record(T('T2 V3: exactInputSingle paid with the native coin, no approval'), txs.length === 5 && txs.every((t) => t.tx.functionName === 'exactInputSingle' && t.tx.value === parseEther('0.01') && t.tx.args[0].recipient.toLowerCase() === t.from))
    if (theme === 'dark') rawOut.v3 = txs.map((t) => t.raw).sort()
  }

  // ---- source token other than the native coin: the page says what is really spent ----
  await id(page, 'from-token').click()
  await shot(page, `${theme}-1440-token-dialog`)
  await id(page, 'token-USDT').click()
  record(T('source USDT on Pancake: page says BNB is spent'), (await text(page, 'pay-note')).includes('不会花费 USDT') && (await text(page, 'pay-note')).includes('BNB'))
  await id(page, 'start').click()
  record(T('… and the confirmation repeats it'), (await text(page, 'confirm-pay')) === '每个钱包 0.01 BNB' && (await text(page, 'confirm-pay-note')).includes('实际花费的是 BNB'))
  await shot(page, `${theme}-1440-confirm-usdt`)
  await page.keyboard.press('Escape')

  // ---- failures ----
  await id(page, 'route-pancake_v2').check()
  w.sendError = (tx) => (tx.args[2].toLowerCase() === addr(2) ? 'insufficient funds for gas * price + value' : null)
  await trade(page)
  await rowsWith(page, 'failed', 1)
  await idle(page)
  w.sendError = () => null
  record(T('failed wallet: counted in its row'), (await id(page, 'cell-records').nth(2).textContent()).includes('失败 1'))
  await shot(page, `${theme}-1440-failed`)
  await id(page, 'pick-failed').click()
  record(T('有失败的 selects only it'), (await text(page, 'wallet-count')).includes('已选 1 个') && (await page.getByLabel(`选择 ${addr(2)}`).isChecked()))
  w.receipts = 'revert'
  await trade(page)
  await rowsWith(page, 'failed', 2)
  await idle(page)
  record(T('swap reverted on chain is 失败'), (await text(page, 'results')).includes('执行失败'))

  // ---- swap sides, reload ----
  await id(page, 'swap-tokens').click()
  await id(page, 'from-token').filter({ hasText: 'TST' }).waitFor()
  record(T('⇄ swaps source and target'), (await text(page, 'from-token')).includes('TST') && (await text(page, 'to-token')).includes('USDT') && (await saved(page)).fromToken === TOKEN)
  await page.reload()
  await id(page, 'wallets-empty').waitFor()
  record(T('reload: settings kept, wallets not kept'), (await text(page, 'to-token')).includes('USDT') && (await id(page, 'route-pancake_v2').isChecked()))
  await context.close()
}

async function settingsFlow(browser) {
  const { context, page, w } = await open(browser, { config: { ...FIXED, gasPriceMode: 'auto', gasPriceFixed: '0.1' } })
  await ready(page)
  await id(page, 'open-settings').click()
  record('auto gas: the dialog says which value Pancake really uses', (await text(page, 'gas-auto-note')).includes('0.1 Gwei'))
  await id(page, 'ct-amount-random').click()
  await id(page, 'ct-randomAmountMin').fill('0.5')
  await id(page, 'ct-randomAmountMax').fill('1.5')
  await id(page, 'slippage-3').click()
  await id(page, 'ct-gaslimit-auto').click()
  await id(page, 'ct-customRpc').fill(CUSTOM_RPC)
  await id(page, 'ct-loopCount').fill('3')
  await id(page, 'ct-threads').fill('4')
  await id(page, 'ct-randomDelay').check()
  await id(page, 'ct-delayMin').fill('1')
  await id(page, 'ct-delayMax').fill('2')
  await id(page, 'ct-order-random').click()
  await shot(page, 'dark-1440-settings-random')
  await save(page)
  const c = await saved(page)
  const want = { amountMode: 'random', randomAmountMin: 0.5, randomAmountMax: 1.5, slippage: 3, slippageMode: 'preset', gasPriceMode: 'auto', gasLimitMode: 'auto', customRpc: CUSTOM_RPC, loopCount: 3, threads: 4, randomDelay: true, delayMin: 1, delayMax: 2, walletExecutionOrder: 'random', fixedAmount: 0.01, decimalPlaces: 3, stopMode: 'count' }
  record('T2 every setting saved under nox-tools.ct_swap_config with the Robots field names', Object.entries(want).every(([k, v]) => c[k] === v), c)
  await ready(page)
  w.hosts.length = 0
  await importGroup(page, 1)
  await query(page)
  record('custom RPC: balance query uses it', w.hosts.length > 0 && w.hosts.every((h) => h.startsWith('custom-rpc.fixture.invalid ')), [...new Set(w.hosts)])
  w.hosts.length = 0
  await trade(page)
  await rowsWith(page, 'success', 3)
  await idle(page)
  record('custom RPC: quotes and signed transactions use the default RPC (as Robots)', w.hosts.some((h) => h.endsWith('eth_sendRawTransaction')) && w.hosts.every((h) => !h.startsWith('custom-rpc')), [...new Set(w.hosts)])
  record('loop count 3: Pancake still swaps once per wallet; random amounts within range', w.raw.length === 3 && w.raw.every((t) => t.tx.value >= parseEther('0.5') && t.tx.value <= parseEther('1.5')))
  // ---- amount modes and targets Pancake refuses ----
  await id(page, 'open-settings').click()
  await id(page, 'ct-amount-all').click()
  await save(page)
  record('all balance on Pancake: refused with reason', isOff(await style(id(page, 'start'))) && (await text(page, 'problem')).includes('只支持固定金额或随机金额'))
  await id(page, 'to-token').click()
  await id(page, 'token-BNB').click()
  record('native coin as target: refused with reason', (await text(page, 'problem')).includes('目标代币不能是 BNB'))
  await id(page, 'route-okx').check()
  record('OKX route: summary shows loop, concurrency and delay; start stays off', (await text(page, 'sum-list')).includes('循环次数3') && (await text(page, 'sum-list')).includes('1–2 秒') && isOff(await style(id(page, 'start'))))
  await shot(page, 'dark-1440-okx')
  // ---- token errors ----
  await id(page, 'to-token').click()
  await id(page, 'token-address').fill('0x12')
  await id(page, 'token-dialog').getByRole('button', { name: '使用此地址' }).click()
  record('token dialog: invalid address refused', (await id(page, 'token-dialog').locator('[role="alert"]').textContent()) === '无效的合约地址')
  w.tokens = {}
  const other = '0x' + 'ef'.repeat(20)
  await id(page, 'token-address').fill(other)
  await id(page, 'token-dialog').getByRole('button', { name: '使用此地址' }).click()
  await id(page, 'to-info').filter({ hasText: '读取失败' }).waitFor()
  await id(page, 'route-pancake_v2').check()
  record('token read failure: shown, trading blocked', isOff(await style(id(page, 'start'))))
  await shot(page, 'dark-1440-token-error')
  w.tokens = { [other]: { symbol: 'NEW', decimals: 18 } }
  await id(page, 'to-info').getByRole('button', { name: '重试' }).click()
  await ready(page)
  record('token read: retry works', (await text(page, 'to-token')).includes('NEW'))
  // ---- network without a token list ----
  await id(page, 'network-select').selectOption('1')
  await id(page, 'from-token').click()
  record('Ethereum: token list offers ETH only, USDT column says BSC only', (await id(page, 'token-ETH').count()) === 1 && (await id(page, 'token-USDT').count()) === 0 && (await id(page, 'cell-usdt').first().textContent()) === '仅 BSC')
  record('changing network drops the old balances', (await id(page, 'cell-native').first().textContent()) === '未查询')
  await context.close()
}

async function loadingAndStop(browser) {
  const { context, page, w } = await open(browser, { config: { ...FIXED, dexType: 'pancake_auto' }, batch: { batchSize: 2 }, world: { v3: 3n }, clock: 'fixed' })
  await ready(page)
  record('wallets per batch come from the batch trade settings and are shown', /每批钱包数（同批量交易设置）2/.test(await text(page, 'sum-list')), await text(page, 'sum-list'))
  await importGroup(page)
  let release
  w.hold = new Promise((ok) => (release = ok))
  await id(page, 'query-balances').click()
  await id(page, 'query-balances').filter({ hasText: '查询中' }).waitFor()
  record('balance query running: button off, reason shown', isOff(await style(id(page, 'query-balances'))) && (await text(page, 'problem')).includes('正在查询余额'))
  await shot(page, 'dark-1440-balance-loading')
  w.hold = null
  release()
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="cell-native"]')].every((c) => c.textContent === '2.5000'))
  await trade(page)
  await rowsWith(page, 'success', 5)
  await idle(page)
  const txs = w.raw.splice(0)
  record('auto: V3 quote better → V3 for the whole batch', txs.length === 5 && txs.every((t) => t.tx.functionName === 'exactInputSingle'))
  rawOut.auto = txs.map((t) => t.raw).sort()
  w.delay = 150
  await trade(page)
  await id(page, 'stop').waitFor()
  const locked = await Promise.all(['from-token', 'to-token', 'swap-tokens', 'network-select', 'open-keys', 'open-settings', 'route-okx', 'select-all', 'query-balances'].map((t) => id(page, t).evaluate((e) => e.matches(':disabled'))))
  record('running: pair, route, network, wallets and settings locked', locked.every(Boolean), locked)
  await shot(page, 'dark-1440-running')
  await id(page, 'stop').click()
  await idle(page)
  record('stop: current batch finishes, later batches never start', w.raw.length === 2, w.raw.length)
  w.raw.splice(0)
  await trade(page)
  await id(page, 'stop').waitFor()
  await page.setViewportSize({ width: 1023, height: 900 })
  await page.getByText('请在桌面端操作').waitFor()
  await page.waitForTimeout(3000) // long enough for all three batches
  record('1024→1023 while running: tool unmounted, no further batch', (await id(page, 'ctswap').count()) === 0 && w.raw.length <= 2, w.raw.length)
  await context.close()
}

async function pendingAndStale(browser) {
  const { context, page, w } = await open(browser, { config: FIXED, world: { receipts: 'missing' }, clock: 'fake' })
  await ready(page)
  await importGroup(page, 1)
  await query(page)
  await trade(page)
  await rowsWith(page, 'pending', 3)
  await page.clock.runFor(31_000)
  await idle(page)
  record('not confirmed in 30 s: 待确认, not failed or successful', (await text(page, 'results-stats')).includes('待确认 3'))
  await shot(page, 'dark-1440-pending')
  w.receipts = 'success'
  await page.clock.runFor(20_000)
  await rowsWith(page, 'success', 3)
  record('receipt arrives later: 成功; swap sent once per wallet', w.raw.length === 3)
  await page.clock.runFor(11 * 60_000)
  await id(page, 'balance-stale').waitFor()
  record('balances older than 10 min flagged as stale', true)
  await shot(page, 'dark-1440-stale')
  w.mode = 'error'
  await id(page, 'query-balances').click()
  await id(page, 'cell-native').first().filter({ hasText: '查询失败' }).waitFor()
  record('RPC down: all balances 查询失败, none 0', (await id(page, 'cell-native').allTextContents()).every((t) => t === '查询失败') && (await id(page, 'cell-nonce').allTextContents()).every((t) => t === '查询失败'))
  await context.close()
}

async function layout(browser, theme) {
  for (const width of [390, 1023]) {
    const { context, page } = await open(browser, { theme, width, config: FIXED })
    await page.getByText('请在桌面端操作').waitFor()
    record(`[${theme}] T3 ${width}px direct: only the notice, tool not mounted`, (await page.locator('nox-product-rail, [data-testid="ctswap"]').count()) === 0)
    await shot(page, `${theme}-${width}-gate`)
    await context.close()
  }
  const longGroup = { ...groupOf(0, 0, 300, 'long'), name: '很长的钱包组名称'.repeat(8) }
  for (const width of [1024, 1440]) {
    const { context, page } = await open(browser, { theme, width, height: 800, groups: [longGroup], config: { ...FIXED, fromToken: USDT }, world: { tokens: { [TOKEN]: { symbol: 'VERYLONGTOKENSYMBOL'.repeat(3), decimals: 18 } } } })
    await id(page, 'to-token').filter({ hasText: 'VERYLONG' }).waitFor()
    await importGroup(page, 0)
    await query(page)
    await trade(page)
    await rowsWith(page, 'success', 300)
    await idle(page)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    const rail = await page.locator('nox-product-rail').evaluate((el) => [el.getBoundingClientRect().width, el.getAttribute('current')].join())
    const top = await id(page, 'topbar').evaluate((el) => el.getBoundingClientRect().height)
    record(`[${theme}] T3 ${width}px: 300 wallets + 300 results + long names, no horizontal overflow`, overflow <= 0, overflow)
    record(`[${theme}] ${width}px: rail 56 current=tools, top bar 48`, rail === '56,tools' && top === 48, { rail, top })
    const tallest = await page.evaluate(() => Math.max(...[...document.querySelectorAll('[data-testid="wallet-row"], [data-testid="result-row"]')].map((r) => r.getBoundingClientRect().height)))
    record(`[${theme}] ${width}px: rows stay on one line`, tallest <= 48, tallest)
    const cut = await page.evaluate(() => [...document.querySelectorAll('[data-testid="wallet-table"], [data-testid="results"] [role="region"]')].map((e) => e.scrollWidth - e.clientWidth))
    record(`[${theme}] ${width}px: wallet table fits without sideways scrolling`, cut[0] <= 0, cut)
    await shot(page, `${theme}-${width}-long`)
    if (width === 1024) {
      await page.keyboard.press('Tab')
      for (const t of ['network-select', 'from-token', 'open-settings']) {
        await id(page, t).focus()
        const ring = await id(page, t).evaluate((el) => [getComputedStyle(el).outlineWidth, getComputedStyle(el).outlineColor, getComputedStyle(el).outlineOffset].join(' | '))
        record(`[${theme}] focus ring 2px accent offset 2px: ${t}`, ring === `2px | ${ACCENT[theme]} | 2px`, ring)
      }
    }
    await context.close()
  }
}

async function routes(browser) {
  const { context, page } = await open(browser, { path: '/tools/ctswap' })
  await page.waitForURL((u) => u.pathname === '/ctswap')
  record('T3 /tools/ctswap redirects to /ctswap', true)
  await page.goto(origin + '/')
  await id(page, 'tool-ctswap').click()
  await id(page, 'ctswap').waitFor()
  record('home: CT Swap card opens the tool', new URL(page.url()).pathname === '/ctswap')
  await context.close()
}

// ---- T1: no OKX credentials or request signing in the build or the sources -------------------------
async function files(dir) {
  const out = []
  for (const e of await readdir(dir, { withFileTypes: true })) out.push(...(e.isDirectory() ? await files(join(dir, e.name)) : [join(dir, e.name)]))
  return out
}
{
  const FORBIDDEN = /OK-ACCESS|okx\.com|okxDexAPI|crypto-js|HmacSHA256|passphrase|secretKey|aggregator\/swap/i
  const FORBIDDEN_IN_SUI = new RegExp(FORBIDDEN.source.replace('|passphrase|secretKey', ''), 'i')
  for (const [name, dir] of [['build', DIST], ['src', join(process.cwd(), 'src')]]) {
    const list = await files(dir)
    const bad = []
    for (const f of list) {
      const code = await readFile(f, 'utf8')
      // `secretKey` and `passphrase` (BIP-39) are also words of the Sui SDK (NV-250). Only the files that handle
      // suiprivkey keys are excused from those two words; the OKX hosts, headers and signing terms still apply.
      const m = (code.includes('suiprivkey') ? FORBIDDEN_IN_SUI : FORBIDDEN).exec(code)
      if (m) bad.push(`${f.slice(dir.length)}: ${m[0]}`)
    }
    record(`T1 ${name}: no OKX credential, signing or client code (${list.length} files)`, list.length > 5 && bad.length === 0, bad)
  }
}

// Parallel lanes, each with its own browser process (contexts sharing one can briefly report a 1x1 viewport).
const lanes = [
  [(b) => mainFlow(b, 'dark'), routes],
  [(b) => mainFlow(b, 'light'), pendingAndStale],
  [settingsFlow, loadingAndStop],
  [(b) => layout(b, 'dark'), (b) => layout(b, 'light')],
]
await Promise.all(
  lanes.map(async (lane) => {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
    for (const flow of lane) await flow(browser).catch((e) => record('flow completed', false, String(e?.stack ?? e).slice(0, 900)))
    await browser.close()
  }),
)

const hay = haystack.join('\n')
record(`key-leak scan: every ${PIECE}-digit piece of ${usedKeys.size} keys vs all requests, console messages and page errors → 0 hits`, usedKeys.size > 300 && hits(hay) === 0, hits(hay))
record('key-leak scan works: the first 40 digits of one key are found when present', hits(`0x${[...usedKeys][0].slice(0, 40)}`) === 1)
record('no remote-signing method was ever requested', SIGN_METHODS.every((m) => !methods[m]), methods)
record('no unexpected external request', unexpected.length === 0, unexpected.slice(0, 5))

if (process.env.RAW_OUT) await writeFile(process.env.RAW_OUT, toJson(rawOut))
server.close()
finish()
