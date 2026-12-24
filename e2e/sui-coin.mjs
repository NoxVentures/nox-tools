// NV-251 Sui coin creation regression (T2, T3); NV-275 wait limit and reasons (part waits). Serves dist/ on 127.0.0.1 and drives /sui/coin in Chromium with the
// real Move compiler. Throwaway keys and the in-memory node only: nothing is broadcast (see sui-browser.mjs, which also
// searches requests, console, DOM, storage writes and exports for any piece of a key).
//
// Run: pnpm run build && node e2e/sui-coin.mjs [part …]   parts: dark light rules waits gate (default: all, in parallel)
//      (CHROME_PATH optional; SHOT_DIR=… saves screenshots)
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DIST } from './lib.mjs'
import { ACCENT, KEYS, RPC, haystack, id, isOff, open as openAt, openContext, openPage as openPath, origin, overflow, record, runParts, scanPage, shot, stored as storedAt, style, text, unexpected } from './sui-browser.mjs'
import { PUBLISHED, describePublish } from './sui-node.mjs'

const STORE = 'nox-tools.sui_coin_record'
const [KEY, OTHER] = KEYS
const PATH = '/sui/coin'
const openPage = (context, path = PATH) => openPath(context, path)
const open = (browser, options = {}) => openAt(browser, { path: PATH, store: STORE, ...options })
const stored = (page) => storedAt(page, STORE)
const TYPE = `${PUBLISHED.package}::adapt::ADAPT`
const GOOD = { name: 'Adapt 代币', symbol: 'ADPT', moduleName: 'adapt', decimals: '6', initialSupply: '1000000.5', description: '第一行\n第二行', iconUrl: 'https://example.com/icon.png' }
const fill = async (page, { key = KEY.privateKey, rpc = RPC, ...rest } = {}) => {
  await id(page, 'sui-rpc').fill(rpc)
  await id(page, 'sui-key').fill(key)
  for (const [k, v] of Object.entries({ ...GOOD, ...rest })) await id(page, k).fill(v)
}
const compile = async (page) => {
  await id(page, 'compile').click()
  await id(page, 'coin-preview').waitFor({ timeout: 45000 })
}
const send = async (page) => {
  await id(page, 'publish').click()
  await id(page, 'send').click()
}
const settled = (page, status, timeout = 15000) => page.locator(`[data-testid="coin-record"][data-status="${status}"]`).waitFor({ timeout })
const exported = async (page, card) => {
  const [d] = await Promise.all([page.waitForEvent('download'), id(page, card).getByTestId('export').click()])
  const body = await readFile(await d.path(), 'utf8')
  haystack.push(body)
  return { name: d.suggestedFilename(), json: JSON.parse(body) }
}

// ================================================================================================
async function mainFlow(browser, theme) {
  const T = (s) => `[${theme}] ${s}`
  const { context, page, node } = await open(browser, { theme })
  await id(page, 'summary').waitFor()
  record(T('first visit: testnet, module token, 9 decimals, freeze on, the rest empty'), JSON.stringify(await Promise.all(['sui-network', 'moduleName', 'decimals', 'name', 'symbol', 'initialSupply', 'description', 'iconUrl'].map((t) => id(page, t).inputValue()))) === JSON.stringify(['testnet', 'token', '9', '', '', '', '', '']) && (await id(page, 'freeze').isChecked()))
  record(T('empty state: supply is “—”, never 0; no record'), (await text(page, 'sum-supply')) === '—' && (await id(page, 'record-empty').isVisible()))
  record(T('确认发布 disabled: 0.5, not-allowed'), isOff(await style(id(page, 'publish'))))
  record(T('top bar Sui 发币 active'), (await page.locator('header nav a[aria-current="page"]').textContent()) === 'Sui 发币')
  await shot(page, `${theme}-1440-01-empty`)

  // ---- checks ----
  const refused = async (name, patch, want, field) => {
    await fill(page, patch)
    await id(page, 'compile').click()
    const msg = await text(page, 'error')
    record(T(`refused: ${name}`), msg.includes(want) && (await id(page, field).getAttribute('aria-invalid')) === 'true' && isOff(await style(id(page, 'publish'))), msg)
  }
  await refused('no name', { name: '' }, '请填写名称', 'name')
  await refused('no decimals (must not become 0)', { decimals: '' }, '请填写精度', 'decimals')
  await refused('decimals 19', { decimals: '19' }, '精度必须为 0–18 的整数', 'decimals')
  await refused('decimals 1.5', { decimals: '1.5' }, '精度必须为 0–18 的整数', 'decimals')
  await refused('symbol digit first', { symbol: '1X' }, '符号使用英文字母开头', 'symbol')
  await refused('Move keyword as module', { moduleName: 'module' }, '不能是 Move 关键字', 'moduleName')
  await refused('more places than decimals', { initialSupply: '1.0000001' }, '', 'initialSupply')
  await refused('http icon', { iconUrl: 'http://example.com/a.png' }, 'HTTPS 或 ipfs://', 'iconUrl')
  await refused('no key', { key: '' }, '私钥', 'sui-key')
  await refused('RPC over http', { rpc: 'http://rpc.fixture.invalid' }, '', 'sui-rpc')
  await shot(page, `${theme}-1440-02-refused`)
  record(T('refused input: no request left the page'), node.calls.length === 0)

  // ---- compile ----
  await fill(page)
  await id(page, 'compile').click()
  await page.getByText('正在编译合约').waitFor()
  record(T('compiling: said so, form and buttons locked'), (await Promise.all(['sui-key', 'name', 'decimals', 'compile', 'publish'].map((t) => style(id(page, t))))).every(isOff))
  await shot(page, `${theme}-1440-03-compiling`)
  await id(page, 'coin-preview').waitFor({ timeout: 45000 })
  const pre = await text(page, 'coin-preview')
  record(T('preview: account, network, supply, type, freeze, rights'), [KEY.address, 'Testnet · 测试网', '1000000.5', '0x发布地址::adapt::ADAPT', '永久冻结', '归发行账户', 'Adapt 代币', '第二行'].every((s) => pre.includes(s)), pre)
  record(T('compiling sends nothing and stores nothing'), node.calls.length === 0 && (await stored(page)) === null)
  await shot(page, `${theme}-1440-04-preview`)
  const draft = await exported(page, 'coin-preview')
  record(T('export before publishing: status ready, no contract address'), draft.name === `coin-${draft.json.id}.json` && draft.json.status === 'ready' && !('packageId' in draft.json))
  await id(page, 'symbol').fill('ADP')
  record(T('an edit voids the compiled contract'), isOff(await style(id(page, 'publish'))) && (await id(page, 'coin-preview').count()) === 0 && (await text(page, 'sum-status')) === '配置已变更，请重新编译' && (await text(page, 'sum-supply')) === '—')
  await id(page, 'symbol').fill('ADPT')
  if (theme === 'light') await id(page, 'keep').check()
  await compile(page)

  // ---- confirm and publish ----
  await id(page, 'publish').click()
  const facts = await text(page, 'confirm-facts')
  record(T('confirm: network, RPC, account, supply, type, freeze choice, mint and upgrade rights'), ['Testnet · 测试网', RPC, KEY.address, '1000000.5', '::adapt::ADAPT', theme === 'light' ? '可由发行账户修改' : '永久冻结，无法修改', '增发权、升级权', '归发行账户'].every((s) => facts.includes(s)), facts)
  record(T('confirm: focus on 返回核对, nothing sent yet'), (await page.evaluate(() => document.activeElement.textContent)) === '返回核对' && node.calls.length === 0)
  await shot(page, `${theme}-1440-05-confirm`)
  await page.keyboard.press('Escape')
  record(T('Escape closes the confirmation, nothing sent'), (await page.locator('dialog[open]').count()) === 0 && node.calls.length === 0)
  await send(page)
  await settled(page, 'success')
  record(T('published once, network checked first'), node.executed.length === 1 && node.calls[0] === 'GetServiceInfo')
  const tx = await describePublish(node.executed[0])
  record(T('transaction: publish, UpgradeCap to the account, signed by it'), tx.commands === 'Publish,TransferObjects' && tx.modules.length === 1 && tx.upgradeCapTo === KEY.address && tx.sender === KEY.address && tx.signedBySender)
  record(T('result: coin type, package, TreasuryCap, metadata, UpgradeCap'), (await Promise.all(['coin-type', 'package-id', 'treasury-cap', 'metadata-id', 'upgrade-cap'].map((t) => text(page, t)))).join() === [TYPE, PUBLISHED.package, PUBLISHED.treasury, PUBLISHED.metadata, PUBLISHED.upgrade].join())
  const r = await stored(page)
  record(T('stored record: success, CRLF description as in the source, freeze choice, no key field'), r.status === 'success' && r.coinType === TYPE && r.metadata.description === '第一行\r\n第二行' && r.metadata.freezeMetadata === (theme === 'dark') && !JSON.stringify(r).includes('privateKey'), r)
  record(T('key field cleared, plan used up'), (await id(page, 'sui-key').inputValue()) === '' && isOff(await style(id(page, 'publish'))))
  const link = id(page, 'coin-record').getByTestId('tx')
  record(T('transaction link: testnet explorer, new tab, noopener'), (await link.getAttribute('href')).includes(node.executed[0].digest) && (await link.getAttribute('href')).includes('testnet') && (await link.getAttribute('rel')).includes('noopener'))
  const e = await exported(page, 'coin-record')
  record(T('exported record equals the stored one'), JSON.stringify(e.json) === JSON.stringify(r))
  await shot(page, `${theme}-1440-06-success`)
  await scanPage(page)
  await page.reload()
  await settled(page, 'success')
  record(T('reload keeps the result'), (await text(page, 'coin-type')) === TYPE)

  // ---- on to the disperse tool ----
  await id(page, 'use-coin').click()
  await id(page, 'packageId').waitFor()
  record(T('用此代币去分发: coin type, decimals, network carried over; key empty'), (await Promise.all(['coinType', 'decimals', 'sui-network', 'sui-key'].map((t) => id(page, t).inputValue()))).join('|') === `${TYPE}|6|testnet|` && (await id(page, 'link-notice').isVisible()))
  await shot(page, `${theme}-1440-07-disperse`)
  await context.close()
}

async function rules(browser) {
  const one = async (options, fn) => {
    const c = await open(browser, options)
    try {
      await fn(c)
    } finally {
      await scanPage(c.page).catch(() => {})
      await c.context.close()
    }
  }
  const run = (options, fn) => one(options, async (c) => {
    await fill(c.page)
    await compile(c.page)
    await fn(c)
  })
  // Three at a time: each compile keeps a core busy for seconds.
  await Promise.all([
    run({ node: { execute: () => 'timeout' } }, async ({ page, node }) => {
      await send(page)
      await settled(page, 'unknown', 20000)
      record('no answer after sending: 结果待核实, digest shown, not resent', node.executed.length === 1 && (await text(page, 'record-error')).includes('勿重复发布') && (await text(page, 'coin-record')).includes((await stored(page)).digest) && (await text(page, 'coin-type')) === '—')
      record('结果待核实: warning on top, no “用此代币去分发”', (await id(page, 'unresolved').isVisible()) && (await id(page, 'use-coin').count()) === 0)
      await shot(page, 'dark-1440-08-unknown')
      await fill(page)
      await compile(page)
      await id(page, 'publish').click()
      record('publishing again warns that the open record is replaced', await id(page, 'confirm-unresolved').isVisible())
      await shot(page, 'dark-1440-09-confirm-unresolved')
      await page.waitForTimeout(1500)
      record('nothing is resent on its own', node.executed.length === 1)
    }),
    run({ node: { execute: () => 'failed' }, theme: 'light' }, async ({ page, node }) => {
      await send(page)
      await settled(page, 'failed')
      record('failed on chain: said so, transaction linked, sent once', (await text(page, 'record-error')).includes('链上发布失败') && (await id(page, 'coin-record').getByTestId('tx').isVisible()) && node.executed.length === 1)
      await shot(page, 'light-1440-10-failed')
    }),
    run({ node: { chain: 'mainnet' } }, async ({ page, node }) => {
      await send(page)
      await id(page, 'error').waitFor()
      record('node on mainnet, testnet selected: refused, nothing sent or stored, key kept', (await text(page, 'error')).includes('没有开始发布：RPC 节点属于 Mainnet · 主网') && node.calls.join() === 'GetServiceInfo' && (await stored(page)) === null && (await id(page, 'sui-key').inputValue()) !== '' && (await id(page, 'sui-rpc').getAttribute('aria-invalid')) === 'true')
      await shot(page, 'dark-1440-11-wrong-network')
      await id(page, 'sui-key').evaluate((el, v) => (el.value = v), OTHER.privateKey)
      await send(page)
      await page.getByText('不一致', { exact: false }).last().waitFor()
      record('another key than previewed: refused, nothing sent', node.executed.length === 0 && (await stored(page)) === null)
    }),
  ])
  await Promise.all([
    run({ node: { execute: () => 'hang' } }, async ({ context, page, node }) => {
      await send(page)
      await id(page, 'publishing').waitFor()
      for (let i = 0; i < 200 && !node.executed.length; i++) await page.waitForTimeout(25)
      record('publishing: form locked', (await Promise.all(['sui-key', 'name', 'compile', 'publish'].map((t) => style(id(page, t))))).every(isOff))
      await shot(page, 'dark-1440-12-publishing')
      const coin = await openPage(context)
      await id(coin, 'record-elsewhere').waitFor()
      const other = await openPage(context, '/sui/disperse')
      await id(other, 'summary').waitFor()
      record('second tab: shown as running there; the disperse tool shows no record of its own', (await id(coin, 'coin-record').getAttribute('data-status')) === 'publishing' && (await id(other, 'record-empty').isVisible()))
      await coin.close()
      await other.close()
      await page.reload()
      await settled(page, 'unknown')
      record('reload while publishing: asks before leaving, then 结果待核实, not resent', page.dialogs > 0 && node.executed.length === 1 && (await id(page, 'unresolved').isVisible()))
    }),
    run({ node: { execute: () => 'no-package' } }, async ({ page }) => {
      await send(page)
      await settled(page, 'success')
      record('success without object list: says so, “—” instead of made-up values, no jump', (await id(page, 'no-type').isVisible()) && (await text(page, 'package-id')) === '—' && (await id(page, 'use-coin').count()) === 0)
    }),
    // ---- compiler not available, broken answer, leaving the page ----
    one({ theme: 'light' }, async ({ context, page, node }) => {
      const wasm = /sui_move_wasm_bg.*\.wasm/
      await context.route(wasm, (r) => r.abort())
      await fill(page)
      await id(page, 'compile').click()
      await id(page, 'error').waitFor({ timeout: 30000 })
      record('compiler cannot be loaded: said so, publishing stays off', (await text(page, 'error')).includes('浏览器编译器加载失败') && isOff(await style(id(page, 'publish'))))
      await shot(page, 'light-1440-13-compiler-error')
      await context.unroute(wasm)
      const snapshot = /coin-framework\.json/
      await context.route(snapshot, (r) => r.fulfill({ status: 404, body: '' }))
      await id(page, 'compile').click()
      await page.getByText('框架资源加载失败').waitFor({ timeout: 30000 })
      record('framework missing: said so', true)
      await context.unroute(snapshot)
      await context.route(snapshot, (r) => r.fulfill({ json: { 'sui-framework': { 'Move.toml': '[package]\nname="Sui"\n', 'sources/x.move': 'broken' } } }))
      await id(page, 'compile').click()
      await page.getByText('合约编译失败').waitFor({ timeout: 30000 })
      record('compile error: said so, nothing to publish', (await id(page, 'coin-preview').count()) === 0 && isOff(await style(id(page, 'publish'))))
      await context.unroute(snapshot)
      await compile(page)
      record('works again on retry', (await text(page, 'sum-status')) === '编译成功，待确认')
      const [worker] = await Promise.all([page.waitForEvent('worker'), id(page, 'compile').click()])
      const closed = worker.waitForEvent('close', { timeout: 3000 }).then(() => true, () => false)
      await page.locator('header nav a', { hasText: 'Sui 分发' }).click()
      await id(page, 'packageId').waitFor()
      record('leaving while compiling ends the worker', (await closed) && page.workers().length === 0 && node.calls.length === 0)
    }),
  ])
  await one({ seed: '{broken' }, async ({ page }) => {
    await id(page, 'record-empty').waitFor()
    record('unreadable stored record: page works, empty state', (await text(page, 'sum-supply')) === '—')
  })
}

/** NV-275: wait limit, late answers, failure reasons. The page clock is moved forward; the node is not. */
async function waits(browser) {
  const LIMIT = 60_000
  const outcome = { simulate: 'ok', execute: 'ok' }
  const { context, node } = await openContext(browser, { store: STORE, node: { simulate: () => outcome.simulate, execute: () => outcome.execute } })
  await context.clock.install()
  const page = await openPage(context)
  const publish = async (next) => {
    Object.assign(outcome, { simulate: 'ok', execute: 'ok' }, next)
    await fill(page)
    await compile(page)
    await send(page)
    await id(page, 'publishing').waitFor({ timeout: 3000 }).catch(() => {}) // may already be over
  }
  const until = async (ok) => {
    for (let i = 0; i < 200 && !ok(); i++) await page.waitForTimeout(25)
  }
  const reason = () => id(page, 'record-reason').innerText({ timeout: 3000 }).catch(() => '')
  const snap = async () => JSON.stringify(await stored(page))
  const label = () => text(page, 'coin-status')

  await publish({ simulate: 'held' })
  await until(() => node.simulated === 1)
  await page.clock.fastForward(LIMIT - 5000)
  record('A1 silent while building: still waiting before the limit', (await label()) === '发布中')
  await page.clock.fastForward(6000)
  await settled(page, 'failed', 4000)
  let saved = await snap()
  record('A1 silent while building: 发布失败, 没有发送, no digest', node.executed.length === 0 && !JSON.parse(saved).digest && (await reason()).includes('没有发送') && (await id(page, 'tx').count()) === 0, await reason())
  await shot(page, 'dark-1440-14-build-limit')
  node.release()
  await page.waitForTimeout(800)
  record('A2 late answer to the build: nothing is sent, record unchanged', node.executed.length === 0 && (await snap()) === saved)

  await publish({ execute: 'held' })
  await until(() => node.executed.length === 1)
  await page.clock.fastForward(LIMIT + 1000)
  await settled(page, 'unknown', 4000)
  saved = await snap()
  record('A1 silent after sending: 结果待核实 with its digest, warning on top', JSON.parse(saved).digest === node.executed[0].digest && (await reason()).includes('60 秒') && (await id(page, 'unresolved').isVisible()) && (await id(page, 'tx').isVisible()), await reason())
  await shot(page, 'dark-1440-15-send-limit')
  node.release()
  await page.waitForTimeout(500)
  await page.clock.fastForward(LIMIT)
  record('A2 late answer after sending: stays 结果待核实, sent once', node.executed.length === 1 && (await snap()) === saved)
  await page.reload()
  await settled(page, 'unknown', 4000)
  record('A1 reload keeps the reason', (await reason()).includes('60 秒') && (await snap()) === saved)

  await publish({ simulate: { code: 3, message: 'Gas object does not have enough balance to cover minimal gas spend' } })
  await settled(page, 'failed', 4000)
  record('A3 Gas 不足: readable reason with the original text', (await reason()).includes('SUI 不足以支付 Gas') && (await reason()).includes('minimal gas spend'), await reason())
  await publish({ execute: { failed: { description: 'Publish/Upgrade Error, Missing dependency.' } } })
  await settled(page, 'failed', 4000)
  record('A3 failed on chain: the error of the chain', (await reason()).includes('链上返回：Publish/Upgrade Error, Missing dependency.') && node.executed.length === 2, await reason())
  await shot(page, 'dark-1440-16-chain-reason')
  await scanPage(page)
  await context.close()
}

async function gate(browser) {
  const compiler = (u) => /compiler\.worker|sui_move_wasm|coin-framework/.test(u)
  const files = await readdir(join(DIST, 'sui-compiler'))
  record('licences of the Sui framework and the compiler are served', files.includes('SUI-LICENSE') && files.includes('SUI-MOVE-BUILDER-LICENSE'))
  for (const theme of ['dark', 'light']) {
    const T = (s) => `[${theme}] ${s}`
    for (const width of [390, 1023]) {
      const { context } = await openContext(browser, { theme, width })
      const page = await context.newPage()
      const loaded = []
      page.on('request', (r) => loaded.push(r.url()))
      await page.goto(origin + PATH, { waitUntil: 'networkidle' })
      const dom = await page.evaluate(() => ({ text: document.body.innerText.trim(), n: document.querySelectorAll('input,textarea,button,nox-product-rail').length }))
      record(T(`${width}: only 请在桌面端操作, no control, page and compiler not loaded`), dom.text === '请在桌面端操作' && dom.n === 0 && !loaded.some((u) => compiler(u) || u.includes('SuiCoinPage')), dom)
      await shot(page, `${theme}-${width}-gate`)
      await context.close()
    }
    const { context, page } = await open(browser, { theme, width: 1024 })
    await fill(page, { name: 'W'.repeat(128), symbol: 'W'.repeat(16), moduleName: 'w'.repeat(64), decimals: '0', initialSupply: '18446744073709551615' })
    await compile(page)
    const m = await page.evaluate(() => {
      const last = document.querySelector('header nav').lastElementChild.getBoundingClientRect()
      const btn = document.querySelector('header button').getBoundingClientRect()
      return { rail: document.querySelector('nox-product-rail').getBoundingClientRect().width, top: document.querySelector('[data-testid="topbar"]').getBoundingClientRect().height, navFits: last.right <= btn.left && btn.right <= window.innerWidth }
    })
    record(T('1024, longest values: rail 56, top bar 48, navigation fits, no horizontal overflow'), m.rail === 56 && m.top === 48 && m.navFits && (await overflow(page)) <= 0, m)
    await shot(page, `${theme}-1024-preview`)
    await id(page, 'name').focus()
    await page.keyboard.press('Tab')
    const f = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement)
      return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.outlineOffset].join('|')
    })
    record(T('focus ring 2px accent, offset 2px'), f === `solid|2px|${ACCENT[theme]}|2px`, f)
    await page.setViewportSize({ width: 1023, height: 900 })
    await page.getByText('请在桌面端操作').waitFor()
    record(T('1024 → 1023 unmounts the tool'), (await page.locator('input').count()) === 0)
    await context.close()
  }
  const { context, page } = await open(browser, { path: '/' })
  const loaded = []
  page.on('request', (r) => loaded.push(r.url()))
  for (const path of ['/', '/wallets', '/disperse', '/batchtrade', '/ctswap', '/sui/disperse']) await page.goto(origin + path, { waitUntil: 'load' }).then(() => page.waitForTimeout(150))
  record('other pages load neither this page nor the compiler', loaded.length > 5 && !loaded.some((u) => compiler(u) || u.includes('SuiCoinPage')))
  // The EVM pages read their public RPCs on load; those requests were aborted above and are not this tool's.
  unexpected.length = 0
  loaded.length = 0
  await page.goto(origin + '/')
  await shot(page, 'dark-1440-home')
  await id(page, 'tool-sui-coin').click()
  await id(page, 'summary').waitFor()
  record('home card opens the tool; the compiler waits for the first compile', page.url() === origin + PATH && !loaded.some(compiler))
  await fill(page)
  await compile(page)
  record('compiler and framework come from this site', ['compiler.worker', 'sui_move_wasm_bg', 'coin-framework.json'].every((n) => loaded.some((u) => u.startsWith(origin) && u.includes(n))), loaded)
  await context.close()
}

await runParts({ dark: (b) => mainFlow(b, 'dark'), light: (b) => mainFlow(b, 'light'), rules, waits, gate })
