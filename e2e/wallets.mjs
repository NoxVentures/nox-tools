/* global setTimeout */
// NV-205 wallet tool regression (T1–T3). Serves dist/ on 127.0.0.1 and drives /wallets in Chromium.
//
// - Private keys are generated at run time (ethers createRandom); none are stored in the repo.
// - Every non-local request is intercepted: the fixture RPC answers JSON-RPC (balances), everything else is
//   aborted and reported. No real chain, RPC or backend is contacted; nothing is signed or sent.
// - Key-leak check: every request (URL, headers, body), console message and page error of the whole run is
//   scanned for every private key that existed during the run.
//
// Run: pnpm run build && node e2e/wallets.mjs   (CHROME_PATH optional; SHOT_DIR=… saves screenshots)
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { Wallet, parseEther, toBeHex } from 'ethers'
import { decodeFunctionData, encodeFunctionResult } from 'viem'
import * as XLSX from 'xlsx'
import { recorder, startServer, near } from './lib.mjs'

const SHOT_DIR = process.env.SHOT_DIR || ''
const FIXTURE_RPC = 'https://rpc.fixture.test/'
const DEFAULT_BSC_RPC_HOST = '56.rpc.thirdweb.com' // viem default for chain 56 (intercepted, never reached)
const DISPERSE = '0x94ce0dd09c5d0bcd3bfd0f4adb8759e01451aca5'
const TOKEN = '0x' + 'cd'.repeat(20)
const STORE = 'nox-tools.wallet_groups'
const ACCENT = { dark: 'rgb(47, 212, 124)', light: 'rgb(8, 119, 71)' }

const BATCH_ABI = [
  {
    inputs: [
      { name: 'token', type: 'address' },
      { name: 'accounts', type: 'address[]' },
    ],
    name: 'batchGetTokenBalance',
    outputs: [{ name: '', type: 'uint256[]' }],
    stateMutability: 'view',
    type: 'function',
  },
]

const { record, finish } = recorder()

// ---- key bookkeeping for the leak scan ------------------------------------------------------------
const allKeys = new Set() // 64-hex bodies, lowercase
const noteKey = (k) => allKeys.add(k.toLowerCase().replace(/^0x/, ''))
const freshKey = () => {
  const k = Wallet.createRandom().privateKey
  noteKey(k)
  return k
}
const haystack = [] // strings that left the page or were logged

// ---- fixture RPC ---------------------------------------------------------------------------------
const rpc = { mode: 'ok', index: new Map(), calls: [], hosts: new Set() }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const idx = (addr) => rpc.index.get(String(addr).toLowerCase()) ?? 0
const wei = (n) => toBeHex(parseEther(String(n)))

function answer(req) {
  const { id, method, params } = req
  if (method === 'eth_chainId') return { jsonrpc: '2.0', id, result: '0x38' }
  if (method === 'eth_getBalance') {
    if (rpc.mode === 'partial' && idx(params[0]) === 1) return null // dropped → unknown, not 0
    return { jsonrpc: '2.0', id, result: idx(params[0]) === 0 ? '0x0' : wei(idx(params[0]) * 0.5) }
  }
  if (method === 'eth_getTransactionCount') return { jsonrpc: '2.0', id, result: '0x1' }
  if (method === 'eth_call') {
    const { to, data } = params[0]
    if (String(to).toLowerCase() === DISPERSE) {
      const { args } = decodeFunctionData({ abi: BATCH_ABI, data })
      const token = args[0] !== '0x0000000000000000000000000000000000000000'
      const values = args[1].map((a) => parseEther(String(idx(a) * (token ? 1.5 : 0.5))))
      return { jsonrpc: '2.0', id, result: encodeFunctionResult({ abi: BATCH_ABI, functionName: 'batchGetTokenBalance', result: values }) }
    }
    if (data.startsWith('0x70a08231')) {
      const addr = '0x' + data.slice(-40)
      return { jsonrpc: '2.0', id, result: toBeHex(parseEther(String(idx(addr) * 1.5)), 32) }
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'fixture: unsupported' } }
}

async function handleRpc(route) {
  const body = JSON.parse(route.request().postData() || 'null')
  rpc.calls.push(body)
  rpc.hosts.add(new URL(route.request().url()).host)
  if (rpc.mode === 'error') return route.fulfill({ status: 500, body: 'fixture error' })
  if (rpc.mode === 'slow') await sleep(1500)
  const out = Array.isArray(body) ? body.map(answer).filter(Boolean).reverse() : answer(body) // reversed: ids, not order
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) })
}

// ---- browser helpers -----------------------------------------------------------------------------
let browser
let origin
const unexpected = []

async function open({ width = 1440, height = 900, theme = 'dark', path = '/wallets', seed, clock } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, serviceWorkers: 'block' })
  await context.route('**/*', async (route) => {
    const req = route.request()
    haystack.push(req.url(), JSON.stringify(req.headers()), req.postData() || '')
    const url = req.url()
    if (url.startsWith(origin)) return route.continue()
    const host = new URL(url).host
    if (url.startsWith(FIXTURE_RPC) || host === DEFAULT_BSC_RPC_HOST) return handleRpc(route)
    unexpected.push(url)
    return route.abort()
  })
  await context.addInitScript(
    ({ theme, seed }) => {
      if (window.sessionStorage.getItem('__seeded')) return
      window.sessionStorage.setItem('__seeded', '1')
      window.localStorage.setItem('nox-tools.theme', theme)
      if (seed) window.localStorage.setItem('nox-tools.wallet_groups', JSON.stringify(seed))
    },
    { theme, seed },
  )
  const page = await context.newPage()
  if (clock) await page.clock.install()
  const errors = []
  page.on('console', (m) => haystack.push(m.text()))
  page.on('pageerror', (e) => {
    errors.push(String(e))
    haystack.push(String(e))
  })
  page.on('dialog', (d) => d.accept())
  await page.goto(origin + path, { waitUntil: 'networkidle' })
  return { context, page, errors }
}

const store = (page) => page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) || '[]'), STORE)
const text = (page) => page.evaluate(() => document.body.innerText)
const shot = async (page, name) => {
  if (SHOT_DIR) await page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: false })
}
const dlg = (page, id) => page.getByTestId(id)
const tableRows = (page) =>
  page.$$eval('[data-testid=wallet-table] tbody tr', (rows) => rows.map((r) => [...r.cells].map((c) => c.innerText.trim())))
const indexGroup = (group) => {
  rpc.index = new Map(group.wallets.map((w, i) => [w.address.toLowerCase(), i]))
}

async function createGenerate(page, { name, tag, count }) {
  await page.getByRole('button', { name: '生成钱包组', exact: true }).first().click()
  const d = dlg(page, 'create-dialog')
  await d.getByLabel('钱包组名称').fill(name)
  await d.getByLabel('标签').fill(tag)
  await d.getByLabel('生成数量').fill(String(count))
  await d.getByRole('button', { name: '生成钱包组' }).click()
}

async function createImport(page, { name, tag, keysText }) {
  await page.getByRole('button', { name: '导入私钥', exact: true }).first().click()
  const d = dlg(page, 'create-dialog')
  await d.getByLabel('钱包组名称').fill(name)
  await d.getByLabel('标签').fill(tag)
  await d.getByTestId('keys-input').fill(keysText)
  await d.getByRole('button', { name: '导入钱包组' }).click()
}

async function confirmDanger(page, label) {
  await dlg(page, 'confirm-dialog').getByRole('button', { name: label }).click()
}

async function saveSettings(page, { token, rpcUrl, fast, timeout }) {
  await page.getByRole('button', { name: '查询设置' }).click()
  const d = dlg(page, 'settings-dialog')
  if (token !== undefined) await d.getByLabel('Token 合约地址').fill(token)
  if (rpcUrl !== undefined) await d.getByLabel('自定义 RPC').fill(rpcUrl)
  if (timeout !== undefined) await d.getByLabel('超时').fill(String(timeout))
  if (fast !== undefined) await d.getByRole('checkbox').setChecked(fast)
  await d.getByRole('button', { name: '保存设置' }).click()
}

async function queryAndWait(page) {
  await page.getByRole('button', { name: '查询余额' }).click()
  await page.waitForFunction(() => !document.querySelector('[data-testid=balance-status]')?.textContent?.includes('查询中'))
}

// ---- scenarios -----------------------------------------------------------------------------------
async function t1Lifecycle(theme) {
  const L = `T1 ${theme}`
  const { context, page, errors } = await open({ theme })

  // Empty state + disabled styles (NV-080 D3)
  record(`${L} empty state`, await page.getByTestId('empty-state').isVisible())
  const disabled = await page.evaluate(() =>
    ['清空全部', '导出 Excel'].map((t) => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === t)
      return { t, disabled: b.disabled, opacity: getComputedStyle(b).opacity, cursor: getComputedStyle(b).cursor }
    }),
  )
  record(`${L} disabled export/clear 0.5 not-allowed`, disabled.every((d) => d.disabled && d.opacity === '0.5' && d.cursor === 'not-allowed'), disabled)
  await shot(page, `${theme}-1440-empty`)

  // Generate: validation then success
  await page.getByRole('button', { name: '生成钱包组', exact: true }).first().click()
  const d = dlg(page, 'create-dialog')
  await d.getByLabel('生成数量').fill('2001')
  await d.getByRole('button', { name: '生成钱包组' }).click()
  const vt = await d.innerText()
  record(`${L} generate validation`, vt.includes('请输入钱包组名称') && vt.includes('请输入标签') && vt.includes('1–2000'), vt)
  await shot(page, `${theme}-1440-dialog-generate`)
  await d.getByRole('button', { name: '取消' }).click()

  await createGenerate(page, { name: '主钱包', tag: '做市', count: 3 })
  await page.getByTestId('group-detail').waitFor()
  let groups = await store(page)
  groups.forEach((g) => g.wallets.forEach((w) => noteKey(w.privateKey)))
  const g0 = groups[0]
  const derivedOk = g0.wallets.every((w) => new Wallet(w.privateKey).address === w.address)
  record(`${L} generate 3 wallets stored`, groups.length === 1 && g0.walletCount === 3 && g0.wallets.length === 3 && derivedOk, { n: g0?.wallets.length })
  record(`${L} generate fields`, g0.name === '主钱包' && g0.tag === '做市' && /^\d+$/.test(g0.id) && !!g0.createdAt && !!g0.updatedAt)

  // Import: mixed separators, no-0x, uppercase; addresses = ethers derivation; stored key normalised
  const k = [freshKey(), freshKey(), freshKey(), freshKey()]
  const keysText = `${k[0]}\n${k[1].slice(2)}, ${'0x' + k[2].slice(2).toUpperCase()}\t${k[3]}\n`
  // invalid entry first: nothing is imported and the error names positions, not keys
  const bad = '0x1234'
  await createImport(page, { name: '导入组', tag: '迁移', keysText: keysText + ' ' + bad + ' zz' })
  const err = await dlg(page, 'create-dialog').getByRole('alert').innerText()
  record(`${L} import invalid rejected by position`, /有 2 个私钥无效/.test(err) && err.includes('第 5 个') && err.includes('第 6 个') && !err.includes(k[0].slice(2, 12)), err)
  record(`${L} import invalid nothing stored`, (await store(page)).length === 1)
  await shot(page, `${theme}-1440-dialog-import-error`)
  await dlg(page, 'create-dialog').getByTestId('keys-input').fill(keysText)
  record(`${L} import count hint`, (await dlg(page, 'create-dialog').getByTestId('keys-count').innerText()).includes('已识别 4 个私钥'))
  await dlg(page, 'create-dialog').getByRole('button', { name: '导入钱包组' }).click()
  await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || '[]').length === 2, STORE)
  groups = await store(page)
  const imp = groups[1]
  const expect = k.map((key) => new Wallet(key))
  record(
    `${L} import addresses & keys match ethers`,
    imp.wallets.length === 4 && imp.wallets.every((w, i) => w.address === expect[i].address && w.privateKey === expect[i].privateKey),
    imp.wallets.map((w) => w.address),
  )
  record(`${L} imported group selected`, (await page.locator('#group-title').innerText()) === '导入组')
  const body = (await text(page)).toLowerCase()
  record(`${L} keys never rendered in page`, [...allKeys].every((key) => !body.includes(key)))

  // Add wallets: generate 2, manual 1, invalid manual
  await page.getByRole('button', { name: '添加钱包' }).click()
  await dlg(page, 'add-dialog').getByLabel('生成数量').fill('21')
  await dlg(page, 'add-dialog').getByRole('button', { name: '添加钱包' }).click()
  record(`${L} add generate limit 20`, (await dlg(page, 'add-dialog').innerText()).includes('1–20'))
  await dlg(page, 'add-dialog').getByLabel('生成数量').fill('2')
  await dlg(page, 'add-dialog').getByRole('button', { name: '添加钱包' }).click()
  await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k))[1].wallets.length === 6, STORE)
  const manual = freshKey()
  await page.getByRole('button', { name: '添加钱包' }).click()
  await dlg(page, 'add-dialog').getByRole('radio', { name: '手动添加私钥' }).click()
  await dlg(page, 'add-dialog').getByTestId('add-key-input').fill('0xnothex')
  await dlg(page, 'add-dialog').getByRole('button', { name: '添加钱包' }).click()
  const addErr = await dlg(page, 'add-dialog').innerText()
  record(`${L} add manual invalid`, addErr.includes('私钥'), addErr.slice(0, 80))
  await dlg(page, 'add-dialog').getByTestId('add-key-input').fill(manual)
  await dlg(page, 'add-dialog').getByRole('button', { name: '添加钱包' }).click()
  await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k))[1].wallets.length === 7, STORE)
  groups = await store(page)
  groups.forEach((g) => g.wallets.forEach((w) => noteKey(w.privateKey)))
  record(`${L} add wallets → 7, count synced`, groups[1].walletCount === 7 && groups[1].wallets[6].address === new Wallet(manual).address)
  record(`${L} selection stays on edited group`, (await page.locator('#group-title').innerText()) === '导入组')

  // Edit
  await page.getByRole('button', { name: '编辑' }).click()
  await dlg(page, 'edit-dialog').getByLabel('钱包组名称').fill('x'.repeat(51))
  await dlg(page, 'edit-dialog').getByRole('button', { name: '保存' }).click()
  record(`${L} edit name max 50`, (await dlg(page, 'edit-dialog').innerText()).includes('50'))
  await dlg(page, 'edit-dialog').getByLabel('钱包组名称').fill('导入组-改')
  await dlg(page, 'edit-dialog').getByLabel('标签').fill('新标签')
  await dlg(page, 'edit-dialog').getByRole('button', { name: '保存' }).click()
  groups = await store(page)
  record(`${L} edit saved`, groups[1].name === '导入组-改' && groups[1].tag === '新标签' && groups[1].updatedAt >= groups[1].createdAt)

  // Delete one wallet (two-step)
  const before = (await store(page))[1].wallets.map((w) => w.address)
  await page.getByRole('button', { name: '删除钱包 2', exact: true }).click()
  await shot(page, `${theme}-1440-confirm-delete-wallet`)
  await confirmDanger(page, '删除钱包')
  groups = await store(page)
  record(`${L} delete wallet #2`, groups[1].wallets.length === 6 && !groups[1].wallets.some((w) => w.address === before[1]) && groups[1].walletCount === 6)

  // Export xlsx (download stays local; content parsed here)
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出 Excel' }).click()])
  const file = await download.path()
  const wb = XLSX.read(await readFile(file))
  const sheet = (n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 })
  const s1 = sheet('主钱包_做市')
  const s2 = sheet('导入组-改_新标签')
  const sum = sheet('汇总')
  record(
    `${L} export xlsx content`,
    /^钱包组导出_\d{4}-\d{2}-\d{2}\.xlsx$/.test(download.suggestedFilename()) &&
      JSON.stringify(s1[0]) === JSON.stringify(['钱包序号', '钱包地址', '私钥']) &&
      s1.length === 4 &&
      s2.length === 7 &&
      s2.slice(1).every((r, i) => r[1] === groups[1].wallets[i].address && r[2] === groups[1].wallets[i].privateKey) &&
      sum.length === 3 && sum[2][2] === 6,
    { sheets: wb.SheetNames, name: download.suggestedFilename() },
  )

  // Reload persists (beforeunload accepted by handler)
  await page.reload({ waitUntil: 'networkidle' })
  record(`${L} persisted after reload`, (await store(page)).length === 2 && (await page.getByTestId('stats').innerText()).includes('2 个钱包组 · 9 个钱包'))

  // beforeunload prompt while wallets exist
  const p2 = await context.newPage()
  await p2.goto(origin + '/wallets', { waitUntil: 'networkidle' })
  await p2.getByTestId('group-detail').click({ position: { x: 5, y: 5 } }) // user activation, required for the prompt
  const dialogType = new Promise((ok) => p2.once('dialog', (dd) => ok(dd.type())))
  await p2.close({ runBeforeUnload: true })
  record(`${L} beforeunload warning`, (await Promise.race([dialogType, sleep(3000).then(() => 'none')])) === 'beforeunload')

  // Delete group, then clear all
  await page.locator('[role=option]', { hasText: '主钱包' }).click()
  await page.getByRole('button', { name: '删除钱包组' }).click()
  await confirmDanger(page, '删除钱包组')
  groups = await store(page)
  record(`${L} delete group`, groups.length === 1 && groups[0].name === '导入组-改')
  await page.getByRole('button', { name: '清空全部' }).click()
  await shot(page, `${theme}-1440-confirm-clear`)
  await confirmDanger(page, '清空全部')
  const left = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('nox-tools.wallet') || k.startsWith('nox-tools.balance')))
  record(`${L} clear all removes groups + configs`, left.length === 0 && (await page.getByTestId('empty-state').isVisible()), left)
  record(`${L} no pageerror`, errors.length === 0, errors)
  await context.close()
}

function seedGroup({ id = '1765900000000', name = '余额组', tag = '夹具', count = 4 } = {}) {
  const wallets = Array.from({ length: count }, () => {
    const w = new Wallet(freshKey())
    return { privateKey: w.privateKey, address: w.address }
  })
  return { id, name, tag, wallets, walletCount: count, createdAt: '2026-12-17T01:00:00.000Z', updatedAt: '2026-12-17T02:00:00.000Z' }
}

async function t2Balances(theme) {
  const L = `T2 ${theme}`
  const g = seedGroup()
  indexGroup(g)
  const { context, page, errors } = await open({ theme, seed: [g] })

  let rows = await tableRows(page)
  record(`${L} unknown before query shows —`, rows.length === 4 && rows.every((r) => r[2] === '—'), rows.map((r) => r[2]))
  record(`${L} status idle text`, (await page.getByTestId('balance-status').innerText()).includes('余额未查询'))
  record(`${L} default chain BSC`, (await page.getByTestId('chain-select').inputValue()) === '56')

  // Default RPC (no custom): chain 56 default, fast mode
  rpc.mode = 'ok'
  rpc.calls = []
  rpc.hosts = new Set()
  await queryAndWait(page)
  rows = await tableRows(page)
  record(`${L} default RPC host used`, rpc.hosts.has(DEFAULT_BSC_RPC_HOST), [...rpc.hosts])
  const batch = rpc.calls[0]
  record(
    `${L} fast mode batch = getBalance+nonce per address`,
    Array.isArray(batch) && batch.length === 8 && batch.filter((r) => r.method === 'eth_getBalance').length === 4,
    batch?.map((r) => r.method),
  )
  record(`${L} balances by id (reversed response)`, JSON.stringify(rows.map((r) => r[2])) === JSON.stringify(['0', '0.500000', '1.0000', '1.5000']), rows.map((r) => r[2]))
  record(`${L} status done`, /原生代币余额查询于 .*共 4 个地址/.test(await page.getByTestId('balance-status').innerText()))
  await shot(page, `${theme}-1440-balances`)

  // Partial: one address missing → 查询失败, not 0
  await saveSettings(page, { rpcUrl: FIXTURE_RPC })
  rpc.mode = 'partial'
  rpc.hosts = new Set()
  await queryAndWait(page)
  rows = await tableRows(page)
  record(`${L} custom RPC used`, rpc.hosts.has('rpc.fixture.test') && !rpc.hosts.has(DEFAULT_BSC_RPC_HOST), [...rpc.hosts])
  record(`${L} partial → 查询失败 not 0`, rows[1][2] === '查询失败' && rows[0][2] === '0' && rows[2][2] === '1.0000', rows.map((r) => r[2]))
  record(`${L} partial status`, (await page.getByTestId('balance-status').innerText()).includes('其中 1 个地址未返回数据'))

  // Error: HTTP 500 → all unknown, status failed
  rpc.mode = 'error'
  await queryAndWait(page)
  rows = await tableRows(page)
  record(`${L} error → all 查询失败`, rows.every((r) => r[2] === '查询失败'), rows.map((r) => r[2]))
  record(`${L} error status says unknown not 0`, (await page.getByTestId('balance-status').innerText()).includes('不是 0'))
  await shot(page, `${theme}-1440-balances-error`)

  // Loading: slow fixture, button disabled with 0.5
  rpc.mode = 'slow'
  await page.getByRole('button', { name: '查询余额' }).click()
  await page.waitForFunction(() => document.querySelector('[data-testid=balance-status]').textContent.includes('查询中'))
  const busy = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '查询中…')
    return b && { disabled: b.disabled, opacity: getComputedStyle(b).opacity, cursor: getComputedStyle(b).cursor }
  })
  record(`${L} loading state disabled 0.5`, !!busy && busy.disabled && busy.opacity === '0.5' && busy.cursor === 'not-allowed', busy)
  await shot(page, `${theme}-1440-balances-loading`)
  await page.waitForFunction(() => !document.querySelector('[data-testid=balance-status]').textContent.includes('查询中'))

  // Token via settings (fast mode): eth_call balanceOf, token column
  rpc.mode = 'ok'
  rpc.calls = []
  await saveSettings(page, { token: TOKEN })
  await queryAndWait(page)
  rows = await tableRows(page)
  const calls = rpc.calls[0]
  record(`${L} token balanceOf calls`, calls.filter((c) => c.method === 'eth_call' && c.params[0].to === TOKEN).length === 4)
  record(`${L} token column values`, JSON.stringify(rows.map((r) => r[3])) === JSON.stringify(['0', '1.5000', '3.0000', '4.5000']), rows.map((r) => r[3]))
  const cfg = await page.evaluate((id) => JSON.parse(localStorage.getItem('nox-tools.balance_config.' + id)), g.id)
  record(`${L} balance config stored per group`, cfg.tokenAddress === TOKEN && cfg.customRpcUrl === FIXTURE_RPC && cfg.timeout === 30 && cfg.useFastMode === true, cfg)

  // Contract mode (fast off): one eth_call to Disperse batchGetTokenBalance
  rpc.calls = []
  await saveSettings(page, { token: '', fast: false })
  await queryAndWait(page)
  rows = await tableRows(page)
  const cc = rpc.calls.flat().filter((c) => c.method === 'eth_call')
  record(`${L} contract mode uses Disperse`, cc.length === 1 && cc[0].params[0].to.toLowerCase() === DISPERSE, rpc.calls.flat().map((c) => c.method))
  record(`${L} contract mode values`, JSON.stringify(rows.map((r) => r[2])) === JSON.stringify(['0', '0.500000', '1.0000', '1.5000']), rows.map((r) => r[2]))

  // Settings validation
  await page.getByRole('button', { name: '查询设置' }).click()
  const sd = dlg(page, 'settings-dialog')
  await sd.getByLabel('Token 合约地址').fill('0x123')
  await sd.getByLabel('超时').fill('3')
  await sd.getByRole('button', { name: '保存设置' }).click()
  const st = await sd.innerText()
  record(`${L} settings validation`, st.includes('有效的 Token') && st.includes('5–300'), st.slice(0, 120))
  await shot(page, `${theme}-1440-dialog-settings`)
  await sd.getByRole('button', { name: '取消' }).click()

  // Network switch resets balances, remembered
  await page.getByTestId('chain-select').selectOption('1')
  rows = await tableRows(page)
  const chainStored = await page.evaluate(() => localStorage.getItem('nox-tools.chain_id'))
  record(`${L} network switch clears balances`, rows.every((r) => r[2] === '—') && chainStored === '1', { rows: rows.map((r) => r[2]), chainStored })
  record(`${L} no pageerror`, errors.length === 0, errors)
  await context.close()
}

async function t2Contract() {
  // NV-203 contract: a Robots `wallet_groups_session` group rebuilt here from its private keys is identical.
  const robots = [seedGroup({ id: '1700000000001', name: 'Robots 组 A', tag: 'A', count: 5 }), seedGroup({ id: '1700000000002', name: 'Robots 组 B', tag: 'B', count: 3 })]
  const { context, page, errors } = await open({})
  for (const g of robots) {
    // what a user copies out of the Robots Excel export: the 私钥 column, one per line
    await createImport(page, { name: g.name, tag: g.tag, keysText: g.wallets.map((w) => w.privateKey).join('\n') })
    await page.waitForFunction(([k, n]) => JSON.parse(localStorage.getItem(k) || '[]').some((x) => x.name === n), [STORE, g.name])
  }
  const mine = await store(page)
  const same = robots.every((g, i) => {
    const m = mine[i]
    return m.name === g.name && m.tag === g.tag && m.walletCount === g.walletCount && JSON.stringify(m.wallets) === JSON.stringify(g.wallets)
  })
  record('T2 wallet_groups_session import → identical wallets', same, mine.map((m) => m.wallets.length))
  record('T2 Robots key never read', (await page.evaluate(() => localStorage.getItem('wallet_groups_session'))) === null)
  record('T2 contract no pageerror', errors.length === 0, errors)
  await context.close()
}

async function t2Stale() {
  const g = seedGroup({ count: 2 })
  indexGroup(g)
  rpc.mode = 'ok'
  const { context, page, errors } = await open({ seed: [g], clock: true })
  await queryAndWait(page)
  await page.clock.fastForward('11:00')
  await page.waitForFunction(() => document.querySelector('[data-testid=balance-status] [data-stale="1"]'), null, { timeout: 5000 }).catch(() => {})
  const s = await page.getByTestId('balance-status').innerText()
  record('T2 stale after 10 min', s.includes('已过期'), s)
  await shot(page, 'dark-1440-balances-stale')
  record('T2 stale no pageerror', errors.length === 0, errors)
  await context.close()
}

async function t3Layout(theme) {
  const L = `T3 ${theme}`
  // Long content: long names/tags, 300 wallets, 12 groups
  const groups = Array.from({ length: 12 }, (_, i) =>
    seedGroup({
      id: String(1765000000000 + i),
      name: i === 0 ? '超长钱包组名称用于验证列表与标题不会撑破布局-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' : `钱包组 ${i + 1}`,
      tag: i === 0 ? '很长的标签文本用于检查截断效果很长很长' : '常规',
      count: i === 0 ? 300 : 2,
    }),
  )
  for (const width of [390, 1023, 1024, 1440]) {
    const { context, page, errors } = await open({ width, theme, seed: groups })
    const t = await text(page)
    if (width <= 1023) {
      record(`${L}@${width} direct /wallets shows notice only`, t.includes('请在桌面端操作') && !t.includes('钱包组') && !(await page.$('nox-product-rail')))
      const dom = await page.content()
      record(`${L}@${width} no wallet data in DOM`, !groups[0].wallets.some((w) => dom.includes(w.address)))
      await shot(page, `${theme}-${width}-wallets`)
    } else {
      const m = await page.evaluate(() => ({
        rail: document.querySelector('nox-product-rail')?.getBoundingClientRect().width,
        railCurrent: document.querySelector('nox-product-rail')?.getAttribute('current'),
        topbar: document.querySelector('[data-testid=topbar]')?.getBoundingClientRect().height,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        rows: document.querySelectorAll('[data-testid=wallet-table] tbody tr').length,
        navActive: document.querySelector('nav[aria-label="页面导航"] [aria-current=page]')?.textContent,
      }))
      record(`${L}@${width} rail 56 / topbar 48 / tools current`, near(m.rail, 56, 1) && near(m.topbar, 48, 1) && m.railCurrent === 'tools', m)
      record(`${L}@${width} long content no horizontal overflow`, !m.overflowX && m.rows === 300, m)
      record(`${L}@${width} top nav marks 钱包`, m.navActive === '钱包', m.navActive)
      await shot(page, `${theme}-${width}-wallets-long`)
      // focus ring (NV-080): tab to first group option
      await page.locator('[role=option]').first().focus()
      await page.keyboard.press('ArrowDown') // no-op, keeps focus-visible heuristics on keyboard
      await page.locator('[role=option]').first().focus()
      const f = await page.evaluate(() => {
        const s = getComputedStyle(document.activeElement)
        return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor, offset: s.outlineOffset }
      })
      record(`${L}@${width} focus ring 2px accent offset 2px`, f.style === 'solid' && f.width === '2px' && f.color === ACCENT[theme] && f.offset === '2px', f)
      if (width === 1024) {
        await page.setViewportSize({ width: 1023, height: 900 })
        await page.waitForFunction(() => document.body.innerText.includes('请在桌面端操作'))
        record(`${L} resize 1024→1023 unmounts tool`, !(await page.$('[data-testid=group-detail]')))
      }
    }
    record(`${L}@${width} no pageerror`, errors.length === 0, errors)
    await context.close()
  }
  // Robots path alias + home
  const { context, page } = await open({ theme, path: '/tools/importWallet' })
  record(`${L} /tools/importWallet → /wallets`, new URL(page.url()).pathname === '/wallets')
  await page.goto(origin + '/', { waitUntil: 'networkidle' })
  await shot(page, `${theme}-1440-home`)
  await page.getByTestId('tool-wallets').click()
  record(`${L} home → wallets link`, new URL(page.url()).pathname === '/wallets')
  await context.close()
}

async function main() {
  if (SHOT_DIR) await mkdir(SHOT_DIR, { recursive: true })
  const srv = await startServer()
  origin = srv.origin
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined })
  try {
    for (const theme of ['dark', 'light']) {
      await t1Lifecycle(theme)
      await t2Balances(theme)
      await t3Layout(theme)
    }
    await t2Contract()
    await t2Stale()
  } finally {
    await browser.close()
    srv.server.close()
  }

  // Key-leak scan over everything that left the page or was logged.
  const hay = haystack.join('\n').toLowerCase()
  const leaked = [...allKeys].filter((k) => hay.includes(k))
  record(`T1 key-leak scan: ${allKeys.size} keys vs ${haystack.length} request/console strings`, leaked.length === 0 && allKeys.size > 50, { leaked: leaked.length })
  record('T1 no unexpected external requests', unexpected.length === 0, unexpected.slice(0, 10))
}

main()
  .catch((err) => record('wallets run', false, String(err && err.stack ? err.stack : err)))
  .finally(finish)
