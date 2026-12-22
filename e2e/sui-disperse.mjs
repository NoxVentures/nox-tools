/* global Storage, URLSearchParams, sessionStorage */
// NV-250 Sui disperse regression (T2, T3). Serves dist/ on 127.0.0.1 and drives /sui/disperse in Chromium.
//
// - Keys are throwaway keys derived in sui-node.mjs. Every request to the RPC host is answered by an in-memory node;
//   transactions are recorded there and never broadcast. Every other non-local request is aborted and reported.
// - Key-leak scan: every request (URL, headers, body, also base64-decoded), console message, page error, storage write,
//   exported file and the page DOM is searched for any 16-character piece of a key (suiprivkey, hex, base64).
//
// Run: pnpm run build && node e2e/sui-disperse.mjs [part …]   parts: dark light rules gate (default: all, in parallel)
//      (CHROME_PATH optional; SHOT_DIR=… saves screenshots)
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { DIST, recorder, startServer } from './lib.mjs'
import { PACKAGE_ID, SUI, TOKEN, addr, createNode, describe, listCsv, testKey } from './sui-node.mjs'

const PARTS = process.argv.slice(2)
const SHOT_DIR = process.env.SHOT_DIR || ''
const RPC = 'https://rpc.fixture.invalid/sui'
const STORE = 'nox-tools.sui_disperse_record'
const ACCENT = { dark: 'rgb(47, 212, 124)', light: 'rgb(8, 119, 71)' }
const { record, finish } = recorder()
const KEYS = [testKey(1), testKey(2, 'Secp256k1')]
const [KEY, OTHER] = KEYS
const haystack = []
const unexpected = []
let requests = 0
let storageWrites = 0

if (SHOT_DIR) await mkdir(SHOT_DIR, { recursive: true })
const { server, origin } = await startServer()
const shot = async (page, name) => {
  if (!SHOT_DIR) return
  const size = page.viewportSize()
  if (await page.locator('dialog[open]').count()) return page.screenshot({ path: join(SHOT_DIR, `after-${name}.png`) })
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) })
  await page.screenshot({ path: join(SHOT_DIR, `after-${name}.png`) })
  await page.setViewportSize(size)
}

async function openContext(browser, { theme = 'dark', width = 1440, height = 900, node = {}, seed = null } = {}) {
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
    { theme, seed, key: STORE },
  )
  await context.route('**/*', async (route) => {
    const r = route.request()
    const url = r.url()
    if (new URL(url).origin === origin) return route.continue()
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
async function openPage(context, path = '/sui/disperse') {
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
const open = async (browser, options = {}) => {
  const c = await openContext(browser, options)
  return { ...c, page: await openPage(c.context, options.path) }
}

const id = (page, t) => page.getByTestId(t)
const text = (page, t) => id(page, t).innerText()
const style = (loc) => loc.evaluate((el) => ({ disabled: el.matches(':disabled'), opacity: getComputedStyle(el).opacity, cursor: getComputedStyle(el).cursor }))
const isOff = (s) => s.disabled && s.opacity === '0.5' && s.cursor === 'not-allowed'
const fill = async (page, { key = KEY.privateKey, rpc = RPC, packageId = PACKAGE_ID, csv = listCsv(5), ...rest } = {}) => {
  await id(page, 'sui-rpc').fill(rpc)
  await id(page, 'sui-key').fill(key)
  await id(page, 'packageId').fill(packageId)
  for (const [k, v] of Object.entries({ batchSize: '2', batchIntervalSeconds: '1', ...rest })) await id(page, k).fill(v)
  await id(page, 'csv').fill(csv)
}
const check = (page) => id(page, 'preview').click()
const send = async (page) => {
  await id(page, 'execute').click()
  await id(page, 'send').click()
}
const settled = (page, status, timeout = 15000) => page.locator(`[data-testid="record"][data-status="${status}"]`).waitFor({ timeout })
const states = (page) => page.locator('[data-testid="batch"]').evaluateAll((rows) => rows.map((r) => r.dataset.status).join())
const labels = (page) => page.locator('[data-testid="batch"] td:nth-child(4)').allInnerTexts()
const stored = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), STORE)
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
async function scanPage(page) {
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
const leaks = (parts) => {
  const hay = parts.join('\n')
  const low = hay.toLowerCase()
  return pieces.filter((p) => hay.includes(p) || low.includes(p.toLowerCase())).length
}

// ================================================================================================
async function mainFlow(browser, theme) {
  const T = (s) => `[${theme}] ${s}`
  const { context, page, node } = await open(browser, { theme })
  await id(page, 'summary').waitFor()
  record(T('first visit: testnet, default RPC, Package ID empty, SUI, 9, 100 per batch, 10 s'), JSON.stringify(await Promise.all(['sui-network', 'sui-rpc', 'packageId', 'coinType', 'decimals', 'batchSize', 'batchIntervalSeconds'].map((t) => id(page, t).inputValue()))) === JSON.stringify(['testnet', 'https://fullnode.testnet.sui.io:443', '', SUI, '9', '100', '10']))
  record(T('empty state: totals are “—”, never 0; no record'), (await Promise.all(['sum-total', 'sum-count', 'sum-batches', 'sum-wait'].map((t) => text(page, t)))).join() === '—,—,—,—' && (await id(page, 'record-empty').isVisible()))
  record(T('确认分发 disabled: 0.5, not-allowed'), isOff(await style(id(page, 'execute'))))
  record(T('top bar Sui 分发 active'), (await page.locator('header nav a[aria-current="page"]').textContent()) === 'Sui 分发')
  await shot(page, `${theme}-1440-01-empty`)
  await id(page, 'sui-network').selectOption('mainnet')
  record(T('changing the network fills its default RPC'), (await id(page, 'sui-rpc').inputValue()) === 'https://fullnode.mainnet.sui.io:443')
  await id(page, 'sui-network').selectOption('testnet')

  // ---- checks ----
  const refused = async (name, patch, want, field) => {
    await fill(page, patch)
    await check(page)
    const msg = await text(page, 'error')
    record(T(`refused: ${name}`), msg.includes(want) && (await id(page, field).getAttribute('aria-invalid')) === 'true' && isOff(await style(id(page, 'execute'))), msg)
  }
  await refused('no Package ID', { packageId: '' }, '请填写合约 Package ID', 'packageId')
  await refused('no key', { key: '' }, '请输入发送钱包私钥', 'sui-key')
  await refused('invalid key, not echoed', { key: KEY.privateKey.slice(0, -3) + 'qqq' }, '私钥格式无效', 'sui-key')
  await refused('RPC with a query string', { rpc: RPC + '?token=1' }, '不能包含账号、查询参数或片段', 'sui-rpc')
  await refused('101 per batch', { batchSize: '101' }, '每批数量必须是 1–100 的整数', 'batchSize')
  await refused('no precision', { decimals: '' }, '请填写代币精度', 'decimals')
  await id(page, 'decimals').fill('9')
  await refused('one bad row voids the whole list', { csv: listCsv(2) + '\n0xnope,1' }, '第 4 行 SUI 地址无效', 'csv')
  await shot(page, `${theme}-1440-02-error`)

  // ---- preview ----
  await fill(page, { csv: listCsv(5, '1.25') + `\n${addr(1)},0.75` })
  await id(page, 'sui-verify').click()
  record(T('校验地址 shows the address of the key'), (await text(page, 'sui-address')).includes(KEY.address))
  await check(page)
  record(T('preview: same address merged, total, 3 batches, wait 2 s'), (await Promise.all(['sum-total', 'sum-count', 'sum-batches', 'sum-wait'].map((t) => text(page, t)))).join('|') === '7|5|3|2 秒', await text(page, 'summary'))
  record(T('preview lists the merged amount'), (await page.locator('[data-testid="preview-card"] tbody tr').first().innerText()).replace(/\s+/g, ' ') === `1 ${addr(1)} 2`)
  record(T('preview makes no request'), node.calls.length === 0)
  await shot(page, `${theme}-1440-03-preview`)
  await id(page, 'batchSize').fill('3')
  record(T('any edit voids the preview'), (await text(page, 'sum-status')) === '配置已变更，请重新预览' && (await text(page, 'sum-total')) === '—' && isOff(await style(id(page, 'execute'))))
  await id(page, 'batchSize').fill('2')
  await check(page)
  await id(page, 'execute').click()
  const facts = await text(page, 'confirm-facts')
  record(T('confirm lists network, RPC, sender, contract, coin, total, batches'), ['测试网', RPC, KEY.address, PACKAGE_ID, SUI, '7', '5 个', '3 批，每批最多 2 个地址，间隔 1 秒'].every((s) => facts.includes(s)), facts)
  await shot(page, `${theme}-1440-04-confirm`)
  await page.keyboard.press('Escape')
  record(T('Esc closes the dialog, nothing sent'), !(await id(page, 'confirm').isVisible()) && node.calls.length === 0)

  // ---- full run ----
  await send(page)
  await page.locator('[data-testid="batch"][data-status="waiting"]').waitFor()
  const locked = await Promise.all(['sui-key', 'sui-rpc', 'packageId', 'csv', 'preview', 'execute'].map((t) => style(id(page, t))))
  record(T('while sending: form locked (0.5, not-allowed), key field cleared, countdown shown'), locked.every(isOff) && (await id(page, 'sui-key').inputValue()) === '' && /下一批约 \d+ 秒后发送/.test(await text(page, 'record-progress')), locked)
  record(T('starting brings the progress into view'), await page.evaluate(() => document.querySelector('[data-testid="record-progress"]').getBoundingClientRect().bottom <= window.innerHeight))
  await shot(page, `${theme}-1440-05-running`)
  await settled(page, 'success')
  const txs = await Promise.all(node.executed.map(describe))
  record(T('T2 full run: 3 transactions, 2/2/1 recipients, amounts, coin, package, signed by the sender'),
    txs.map((t) => t.recipients.length).join() === '2,2,1' && txs.flatMap((t) => t.recipients).join() === [1, 2, 3, 4, 5].map(addr).join() && txs.flatMap((t) => t.amounts).join() === '2000000000,1250000000,1250000000,1250000000,1250000000' && txs.every((t) => t.signedBySender && t.sender === KEY.address && t.target === `${PACKAGE_ID}::batch_airdrop::disperse_token`), txs)
  const gaps = node.executed.slice(1).map((e, i) => e.at - node.executed[i].at)
  record(T('T2 next batch only after success and at least the interval'), gaps.every((g) => g >= 1000), gaps)
  record(T('progress 3 / 3, all 成功, digests link to suiscan testnet'), (await text(page, 'record-progress')).includes('已确认 3 / 3 批') && (await labels(page)).join() === '成功,成功,成功' && (await page.locator('[data-testid="batch"] a').evaluateAll((a) => a.map((x) => x.href))).join() === node.executed.map((e) => `https://suiscan.xyz/testnet/tx/${e.digest}`).join())
  const [download] = await Promise.all([page.waitForEvent('download'), id(page, 'export').click()])
  const file = await readFile(await download.path(), 'utf8')
  haystack.push(file)
  const rec = await stored(page)
  record(T('export: airdrop-<id>.json equals the stored record'), download.suggestedFilename() === `airdrop-${rec.id}.json` && JSON.stringify(JSON.parse(file)) === JSON.stringify(rec) && rec.status === 'success' && rec.entries.length === 5)
  await shot(page, `${theme}-1440-06-success`)
  await scanPage(page)
  await context.close()

  // ---- stops ----
  const stop = async (name, options, want, wantLabels, sent, shotName) => {
    const s = await open(browser, { theme, node: options })
    await fill(s.page)
    await check(s.page)
    await send(s.page)
    await settled(s.page, 'stopped')
    await s.page.waitForTimeout(1500) // longer than the interval: nothing may follow
    const got = [await states(s.page), (await labels(s.page)).join(), s.node.executed.length]
    record(T(`T2 ${name}: ${wantLabels}; ${sent} sent, no retry`), got.join('|') === [want, wantLabels, sent].join('|') && (await text(s.page, 'record-error')).includes('勿重发完整名单'), got)
    await shot(s.page, `${theme}-1440-${shotName}`)
    await scanPage(s.page)
    await s.context.close()
  }
  const at = (n, kind) => (i) => (i === n ? kind : 'ok')
  await Promise.all([
    stop('second batch fails on chain', { execute: at(1, 'failed') }, 'success,failed,pending', '成功,链上失败,未发送', 2, '07-failed'),
    stop('second batch times out', { execute: at(1, 'timeout') }, 'success,unknown,pending', '成功,结果待核实,未发送', 2, '08-unknown'),
    stop('connection lost on the first batch', { execute: at(0, 'drop') }, 'unknown,pending,pending', '结果待核实,未发送,未发送', 1, '09-lost'),
    stop('second batch cannot be built', { simulate: at(1, 'failed') }, 'success,preparing,pending', '成功,未发送,未发送', 1, '10-not-built'),
  ])
}

async function rules(browser) {
  // ---- reload while the outcome is open ----
  {
    const { context, page, node } = await open(browser, { node: { execute: (i) => (i === 1 ? 'hang' : 'ok') } })
    await fill(page)
    await check(page)
    await send(page)
    await page.locator('[data-testid="batch"][data-status="sending"]').nth(0).waitFor()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="batch"]')[1].dataset.status === 'sending')

    // another tab of the same browser
    const tab = await openPage(context)
    await tab.locator('[data-testid="record"][data-place="elsewhere"]').waitFor()
    record('second tab: shows the running task of the first tab, not “interrupted”', (await states(tab)) === 'success,sending,pending' && (await id(tab, 'record-elsewhere').isVisible()) && isOff(await style(id(tab, 'preview'))))
    const before = await stored(tab)

    // leave the tool inside the first tab: the task goes on, the page shows it again
    await page.getByRole('link', { name: '钱包', exact: true }).click()
    await page.getByRole('link', { name: 'Sui 分发' }).click()
    await settled(page, 'running')
    record('switching tools keeps the task; coming back shows it', (await states(page)) === 'success,sending,pending')

    await page.reload()
    await settled(page, 'stopped')
    record('T2 reload: the browser asks before leaving', page.dialogs >= 1, page.dialogs)
    record('T2 reload: open batch → 结果待核实 with its digest, first stays 成功, third 未发送', (await states(page)) === 'success,unknown,pending' && (await labels(page)).join() === '成功,结果待核实,未发送' && (await page.locator('[data-testid="batch"] a').count()) === 2 && (await text(page, 'record-error')).includes('页面曾关闭或刷新'))
    await shot(page, 'dark-1440-11-recovered')
    await id(page, 'unresolved').getByRole('button', { name: '查看记录' }).click()
    record('T2 reload: a notice at the top leads to the record', await page.evaluate(() => { const r = document.querySelector('[data-testid="record"]').getBoundingClientRect(); return r.top >= 48 && r.top < window.innerHeight }))
    await page.waitForTimeout(1500)
    record('T2 reload: nothing is sent again', node.executed.length === 2 && before.batches[1].digest === node.executed[1].digest)
    await settled(tab, 'stopped')
    record('second tab: after the first tab is gone the batch becomes 结果待核实', (await states(tab)) === 'success,unknown,pending')

    // a new run warns first
    await fill(page, { csv: listCsv(1) })
    await check(page)
    await id(page, 'execute').click()
    record('a new run warns that an unverified record would be replaced', await id(page, 'confirm-unresolved').isVisible())
    await shot(page, 'dark-1440-12-confirm-unresolved')
    await context.close()
  }
  // ---- two tabs with a checked plan each ----
  {
    const { context, page: a, node } = await open(browser, { node: { execute: () => 'hang' } })
    const b = await openPage(context)
    for (const p of [a, b]) {
      await fill(p)
      await check(p)
    }
    await id(b, 'execute').click()
    await send(a)
    await a.locator('[data-testid="batch"][data-status="sending"]').waitFor()
    const saved = JSON.stringify(await stored(a))
    await id(b, 'send').click()
    await id(b, 'error').waitFor()
    record('T2 one task per browser: the second tab is refused, sends nothing, leaves the record alone', (await text(b, 'error')).includes('另一个标签页正在发送交易') && node.executed.length === 1 && JSON.stringify(await stored(b)) === saved)
    await context.close()
  }
  // ---- network of the node (NV-254) ----
  {
    const { context, page, node } = await open(browser, { node: { chain: 'mainnet' } })
    await fill(page)
    await check(page)
    await send(page)
    await id(page, 'error').waitFor()
    record('NV-254 testnet selected, node on mainnet: refused, says which network, RPC field marked', (await text(page, 'error')).includes('没有开始发送：RPC 节点属于 Mainnet · 主网，与所选的 Testnet · 测试网 不一致') && (await id(page, 'sui-rpc').getAttribute('aria-invalid')) === 'true', await text(page, 'error'))
    record('NV-254 refused: only the read-only node request, nothing sent or stored, form open again, key kept', node.calls.join() === 'GetServiceInfo' && node.executed.length === 0 && (await stored(page)) === null && (await id(page, 'record-empty').isVisible()) && (await id(page, 'sui-key').inputValue()) !== '' && !(await style(id(page, 'execute'))).disabled, node.calls)
    await shot(page, 'dark-1440-14-wrong-network')
    // choosing the node's network makes the same list sendable
    await id(page, 'sui-network').selectOption('mainnet')
    await id(page, 'sui-rpc').fill(RPC)
    record('NV-254 changing the network voids the preview', isOff(await style(id(page, 'execute'))))
    await check(page)
    await send(page)
    await settled(page, 'success')
    record('NV-254 matching network: sent as before', node.executed.length === 3 && (await stored(page)).config.network === 'mainnet')
    await scanPage(page)
    await context.close()
  }
  {
    const { context, page, node } = await open(browser, { theme: 'light', node: { chain: 'hang' } })
    await fill(page)
    await check(page)
    await send(page)
    await page.getByText('正在核对节点网络').waitFor()
    record('NV-254 while checking: said so, form locked, nothing stored', (await Promise.all(['sui-key', 'sui-rpc', 'csv', 'preview', 'execute'].map((t) => style(id(page, t))))).every(isOff) && (await stored(page)) === null)
    await shot(page, 'light-1440-15-checking')
    await id(page, 'error').waitFor({ timeout: 20000 })
    record('NV-254 silent node: refused at the time limit, can be retried', (await text(page, 'error')).includes('无法确认 RPC 节点属于哪个网络') && node.executed.length === 0 && (await stored(page)) === null && !(await style(id(page, 'execute'))).disabled)
    await shot(page, 'light-1440-16-no-answer')
    await context.close()
  }
  // ---- another key at the time of sending ----
  {
    const { context, page, node } = await open(browser)
    await fill(page)
    await check(page)
    await id(page, 'sui-key').evaluate((el, v) => (el.value = v), OTHER.privateKey)
    await send(page)
    await id(page, 'error').waitFor()
    record('another key than previewed (e.g. autofill without input event): refused, nothing sent', (await text(page, 'error')).includes('发送钱包与预览不一致') && node.calls.length === 0)
    // edits typed as another scheme
    await fill(page, { key: OTHER.privateKey, coinType: TOKEN, decimals: '6', csv: listCsv(2, '3.5') })
    await check(page)
    await send(page)
    await settled(page, 'success')
    const [tx] = await Promise.all(node.executed.map(describe))
    record('token with a secp256k1 key: type argument, amounts, sender', tx.typeArguments.join() === TOKEN && tx.amounts.join() === '3500000,3500000' && tx.split === '7000000' && tx.sender === OTHER.address && tx.signedBySender)
    await scanPage(page)
    await context.close()
  }
  // ---- file, sample, template ----
  {
    const { context, page } = await open(browser)
    await fill(page, { csv: '', batchSize: '100' })
    await id(page, 'file').setInputFiles({ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from(`\uFEFFaddress,amount\r\n${addr(1)},1\n${addr(2)},2\r\n`) })
    await page.getByText('已读取 list.csv').waitFor()
    await check(page)
    record('file with BOM and mixed line endings', (await text(page, 'sum-total')) === '3' && (await text(page, 'sum-count')) === '2')
    await id(page, 'file').setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(2_000_001, 'a') })
    await id(page, 'error').waitFor()
    record('file over 2 MB refused, list and preview kept', (await text(page, 'error')).includes('文件超过 2 MB') && (await text(page, 'sum-total')) === '3')
    await id(page, 'sample').click()
    await check(page)
    record('示例 fills a valid list', (await text(page, 'sum-total')) === '0.03')
    const [d] = await Promise.all([page.waitForEvent('download'), id(page, 'template').click()])
    record('模板 downloads airdrop-template.csv', d.suggestedFilename() === 'airdrop-template.csv' && (await readFile(await d.path(), 'utf8')).startsWith('address,amount\n0x1111'))
    const list = (n, amount) => id(page, 'file').setInputFiles({ name: `${n}.csv`, mimeType: 'text/csv', buffer: Buffer.from(listCsv(n, amount)) }).then(() => page.getByText(`已读取 ${n}.csv`).waitFor())
    await list(20001)
    await check(page)
    record('20,001 addresses refused', (await text(page, 'error')).includes('最多 20,000 个地址'))
    await list(20000, '0.5')
    await id(page, 'batchSize').fill('1')
    await check(page)
    record('20,000 addresses: first 500 rows shown and said so', (await text(page, 'sum-total')) === '10000' && (await page.locator('[data-testid="entries"] tr').count()) === 500 && (await text(page, 'entries-limit')).includes('20,000'))
    record('long list: no horizontal overflow', (await overflow(page)) <= 0)
    await context.close()
  }
  // ---- links from the coin tool ----
  {
    const { context, page } = await open(browser)
    const values = async (query) => {
      await page.goto(`${origin}/sui/disperse${query}`)
      await id(page, 'summary').waitFor()
      return (await Promise.all(['coinType', 'decimals', 'sui-network', 'sui-rpc'].map((t) => id(page, t).inputValue()))).join('|')
    }
    const q = (o) => '?' + new URLSearchParams(o)
    const T = 'https://fullnode.testnet.sui.io:443'
    const M = 'https://fullnode.mainnet.sui.io:443'
    record('link: coinType, decimals, network', (await values(q({ coinType: TOKEN, decimals: '6', network: 'mainnet' }))) === `${TOKEN}|6|mainnet|${M}` && (await id(page, 'link-notice').isVisible()))
    await shot(page, 'dark-1440-13-linked')
    record('link: decimals 0', (await values(q({ coinType: TOKEN, decimals: '0', network: 'devnet' }))).startsWith(`${TOKEN}|0|devnet|`))
    record('link: unknown network keeps testnet', (await values(q({ coinType: TOKEN, decimals: '6', network: 'evil' }))) === `${TOKEN}|6|testnet|${T}`)
    record('link: missing or invalid decimals leave the field empty', (await values(q({ coinType: TOKEN }))) === `${TOKEN}||testnet|${T}` && (await values(q({ coinType: TOKEN, decimals: '19' }))) === `${TOKEN}||testnet|${T}`)
    record('link: other parameters without coinType are ignored', (await values(q({ decimals: '2', network: 'mainnet' }))) === `${SUI}|9|testnet|${T}`)
    await context.close()
  }
  // ---- stored records ----
  {
    const { context, page } = await open(browser, { seed: '{broken' })
    await id(page, 'record-empty').waitFor()
    record('unreadable stored record: page works, empty state', (await text(page, 'sum-total')) === '—')
    await context.close()
    const many = Array.from({ length: 1000 }, (_, i) => ({ number: i + 1, count: 1, total: '1', status: i < 600 ? 'success' : i === 600 ? 'preparing' : 'pending' }))
    const seed = { kind: 'airdrop', id: 'x', sender: KEY.address, config: { network: 'testnet', rpcUrl: RPC, packageId: PACKAGE_ID, coinType: SUI, decimals: 9, batchSize: 1, batchIntervalSeconds: 1 }, entries: many.map((_, i) => ({ address: addr(i + 1), amount: '1' })), total: '1000', batches: many, status: 'running', nextBatchAt: 1 }
    const s = await open(browser, { seed })
    await settled(s.page, 'stopped')
    record('1,000 batches: rows around the open batch, count stated', (await s.page.locator('[data-testid="batch"]').count()) === 200 && (await s.page.locator('[data-testid="batch"][data-status="unknown"]').count()) === 1 && (await text(s.page, 'batches-limit')).includes('共 1,000 批') && (await text(s.page, 'record-progress')).includes('600 / 1000'))
    await s.context.close()
  }
}

async function gate(browser) {
  const assets = (await readdir(join(DIST, 'assets'))).filter((f) => f.endsWith('.js'))
  const withSdk = []
  for (const f of assets) if ((await readFile(join(DIST, 'assets', f), 'utf8')).includes('batch_airdrop::disperse_token')) withSdk.push(f)
  record('the Sui SDK is in a chunk of its own', withSdk.length === 1, withSdk)
  for (const theme of ['dark', 'light']) {
    const T = (s) => `[${theme}] ${s}`
    for (const width of [390, 1023]) {
      const { context } = await openContext(browser, { theme, width })
      const page = await context.newPage()
      const loaded = []
      page.on('request', (r) => loaded.push(r.url()))
      await page.goto(origin + '/sui/disperse', { waitUntil: 'networkidle' })
      const dom = await page.evaluate(() => ({ text: document.body.innerText.trim(), n: document.querySelectorAll('input,textarea,button,nox-product-rail').length }))
      record(T(`${width}: only 请在桌面端操作, no control, SDK not loaded`), dom.text === '请在桌面端操作' && dom.n === 0 && !loaded.some((u) => withSdk.some((f) => u.includes(f))), dom)
      await shot(page, `${theme}-${width}-gate`)
      await context.close()
    }
    for (const width of [1024, 1440]) {
      const { context, page } = await open(browser, { theme, width })
      await fill(page, { csv: listCsv(4, '18446744.073709551') })
      await check(page)
      await id(page, 'preview-card').waitFor()
      const m = await page.evaluate(() => {
        const nav = document.querySelector('header nav')
        const last = nav.lastElementChild.getBoundingClientRect()
        const btn = document.querySelector('header button').getBoundingClientRect()
        return { rail: document.querySelector('nox-product-rail').getBoundingClientRect().width, top: document.querySelector('[data-testid="topbar"]').getBoundingClientRect().height, navFits: last.right <= btn.left && btn.right <= window.innerWidth }
      })
      record(T(`${width}: rail 56, top bar 48, navigation fits, no horizontal overflow`), m.rail === 56 && m.top === 48 && m.navFits && (await overflow(page)) <= 0, m)
      await shot(page, `${theme}-${width}-preview`)
      await id(page, 'packageId').focus()
      await page.keyboard.press('Tab')
      const f = await page.evaluate(() => {
        const s = getComputedStyle(document.activeElement)
        return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.outlineOffset].join('|')
      })
      record(T(`${width}: focus ring 2px accent, offset 2px`), f === `solid|2px|${ACCENT[theme]}|2px`, f)
      if (width === 1024) {
        await page.setViewportSize({ width: 1023, height: 900 })
        await page.getByText('请在桌面端操作').waitFor()
        record(T('1024 → 1023 unmounts the tool'), (await page.locator('input').count()) === 0)
      }
      await context.close()
    }
  }
  const { context, page } = await open(browser, { path: '/' })
  const loaded = []
  page.on('request', (r) => loaded.push(r.url()))
  for (const path of ['/', '/wallets', '/disperse', '/batchtrade', '/ctswap']) await page.goto(origin + path, { waitUntil: 'load' }).then(() => page.waitForTimeout(150))
  record('other pages never load the Sui SDK', loaded.length > 5 && !loaded.some((u) => withSdk.some((f) => u.includes(f))))
  // The EVM pages read their public RPCs on load; those requests were aborted above and are not this tool's.
  unexpected.length = 0
  await page.goto(origin + '/')
  await shot(page, 'dark-1440-home')
  await id(page, 'tool-sui-disperse').click()
  await id(page, 'summary').waitFor()
  record('home card opens the tool', page.url() === origin + '/sui/disperse')
  await context.close()
}

const all = { dark: (b) => mainFlow(b, 'dark'), light: (b) => mainFlow(b, 'light'), rules, gate }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined })
try {
  const names = PARTS.length ? PARTS : Object.keys(all)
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
