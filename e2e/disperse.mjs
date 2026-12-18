/* global MutationObserver */
// NV-206 disperse tool regression (T1–T3). Serves dist/ on 127.0.0.1 and drives /disperse in Chromium.
//
// - The browser wallet is a fixture (disperse-fixtures.mjs fakeWallet): transactions are recorded in the page,
//   never signed or sent. Reads go to a fixture JSON-RPC; every other non-local request is aborted.
// - Wallet-group private keys are generated at run time; the run checks that none of them appears in any
//   request, console message, page error or in the disperse page DOM, and that no write method reaches the
//   network.
// - SENT_OUT=file.json writes the decoded transactions of the fixed-input flows (compared with Robots).
//
// Run: pnpm run build && node e2e/disperse.mjs   (CHROME_PATH optional; SHOT_DIR=… saves screenshots)
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { Wallet } from 'ethers'
import { parseUnits } from 'viem'
import { recorder, startServer } from './lib.mjs'
import { ACCOUNT, CREATEX, DISPERSE, MAX, TOKEN, WRITE_METHODS, createRpc, decodeSent, fakeWallet, toJson } from './disperse-fixtures.mjs'

const SHOT_DIR = process.env.SHOT_DIR || ''
const SENT_OUT = process.env.SENT_OUT || ''
const STORE = 'nox-tools.wallet_groups'
const ACCENT = { dark: 'rgb(47, 212, 124)', light: 'rgb(8, 119, 71)' }
const contracts = await readFile(new URL('../src/lib/disperse/contracts.ts', import.meta.url), 'utf8')
const RUNTIME = contracts.match(/DISPERSE_RUNTIME =\s*'(0x[0-9a-f]+)'/)[1]
const SALT = contracts.match(/salt: '(0x[0-9a-f]+)'/)[1]
const INITCODE = contracts.match(/initcode:\s*'(0x[0-9a-f]+)'/)[1]
const DEPLOYED_CODE = RUNTIME + 'a264697066735822' + '00'.repeat(34) // runtime + (fake) metadata → prefix match

// Fixed recipients (addresses only) so Robots and nox-tools get identical input.
const R = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)
export const ETHER_TEXT = [`${R(0x11)} 3.141592`, `${R(0x22)},2.7182`, `${R(0x33)}=1.41421`, `${R(0x44)}:0.5`, `${R(0x45)};0.000000000000000001`, `${R(0x46)}\t2`, 'not an address 5', `${R(0x11).toUpperCase().replace('0X', '0x')} 1`].join('\n')
export const TOKEN_TEXT = [`${R(0x51)} 10`, `${R(0x52)} 0.123456`, `${R(0x53)} 250.5`].join('\n')

const { record, finish } = recorder()
const allKeys = new Set()
const freshKey = () => {
  const k = Wallet.createRandom().privateKey
  allKeys.add(k.slice(2).toLowerCase())
  return k
}
const haystack = []
const unexpected = []
const sentLog = {}

function makeGroups(n, size) {
  return Array.from({ length: n }, (_, gi) => {
    const wallets = Array.from({ length: size }, () => {
      const w = new Wallet(freshKey())
      return { privateKey: w.privateKey, address: w.address }
    })
    const now = new Date().toISOString()
    return { id: String(1700000000000 + gi), name: `分发组 ${gi + 1}`, tag: gi ? '' : 'airdrop', wallets, walletCount: wallets.length, createdAt: now, updatedAt: now }
  })
}

const { server, origin } = await startServer()
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true })
if (SHOT_DIR) await mkdir(SHOT_DIR, { recursive: true })
const shot = async (page, name) => SHOT_DIR && page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: true })

async function open({ theme = 'dark', width = 1440, height = 900, wallet = true, chainId = '0x38', code, delayGetCode = 0, reject = false, groups = null, path = '/disperse', rpcSetup, clock = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' })
  if (clock) await context.clock.install()
  const { rpc, handle } = createRpc()
  rpc.code = { [DISPERSE]: DEPLOYED_CODE, [CREATEX]: '0x60016000' }
  rpcSetup?.(rpc)
  await context.addInitScript(
    ({ theme, groups, store }) => {
      if (window.sessionStorage.getItem('__seeded')) return
      window.sessionStorage.setItem('__seeded', '1')
      localStorage.setItem('nox-tools.theme', theme)
      if (groups) localStorage.setItem(store, JSON.stringify(groups))
    },
    { theme, groups, store: STORE },
  )
  if (wallet) await context.addInitScript(fakeWallet, { chainId, account: ACCOUNT, code: code ?? { [DISPERSE]: DEPLOYED_CODE }, delayGetCode, reject })
  await context.route('**/*', async (route) => {
    const r = route.request()
    const url = new URL(r.url())
    if (url.origin === origin) return route.continue()
    haystack.push(r.url(), JSON.stringify(r.headers()), r.postData() || '')
    const body = r.postData() || ''
    if (r.method() === 'POST' && body.includes('"jsonrpc"')) return handle(route)
    unexpected.push(r.url())
    return route.abort()
  })
  const page = await context.newPage()
  page.on('console', (m) => haystack.push(m.text()))
  page.on('pageerror', (e) => haystack.push(String(e)))
  await page.goto(origin + path)
  return { context, page, rpc }
}

const sent = (page) => page.evaluate(() => window.__wallet.sent)
const walletCalls = (page) => page.evaluate(() => window.__wallet.calls.map((c) => c.method))
async function connect(page) {
  await page.getByTestId('connect-btn').click()
  await page.getByTestId('wallet-bar').waitFor()
}
const disabledStyle = (loc) => loc.evaluate((el) => ({ disabled: el.disabled, opacity: getComputedStyle(el).opacity, cursor: getComputedStyle(el).cursor }))
const noKeysInDom = async (page) => {
  const html = (await page.content()).toLowerCase()
  const vals = await page.evaluate(() => [...document.querySelectorAll('textarea,input')].map((e) => e.value.toLowerCase()).join('\n'))
  return [...allKeys].every((k) => !html.includes(k) && !vals.includes(k))
}

// ================================================================================================
// T1/T2 main flows (dark), plus light screenshots of the key states
for (const theme of ['dark', 'light']) {
  const tag = `${theme}`
  // ---- no browser wallet ----
  {
    const { context, page } = await open({ theme, wallet: false })
    await page.getByTestId('state-disconnected').waitFor()
    record(`[${tag}] no wallet: install hint`, await page.getByTestId('no-provider').isVisible())
    await shot(page, `after-${theme}-1440-no-wallet`)
    await context.close()
  }
  // ---- disconnected → connect → contract verified ----
  const groups = makeGroups(2, 5)
  const { context, page, rpc } = await open({ theme, groups, delayGetCode: 1200 })
  await page.getByTestId('state-disconnected').waitFor()
  record(`[${tag}] disconnected state shown, nothing else mounted`, (await page.getByTestId('summary').count()) === 0 && !(await page.getByTestId('no-provider').count()))
  await shot(page, `after-${theme}-1440-disconnected`)
  await page.getByTestId('connect-btn').click()
  await page.getByTestId('state-checking').waitFor()
  await shot(page, `after-${theme}-1440-checking`)
  await page.getByTestId('summary').waitFor()
  const calls = await walletCalls(page)
  record(`[${tag}] connect: eth_requestAccounts via wallet`, calls.includes('eth_requestAccounts'))
  record(`[${tag}] contract check: eth_getCode via the wallet provider (Robots)`, calls.filter((m) => m === 'eth_getCode').length >= 2)
  record(`[${tag}] verified legacy contract shown`, (await page.getByTestId('contract-address').textContent()).includes('legacy'))
  record(`[${tag}] wallet bar: account + BSC`, (await page.getByTestId('wallet-address').getAttribute('title')).toLowerCase() === ACCOUNT && (await page.getByTestId('network-select').inputValue()) === '56')
  record(`[${tag}] topbar 批量分发 active`, (await page.locator('header nav a[aria-current="page"]').textContent())?.includes('批量分发'))
  // empty summary
  record(`[${tag}] empty list: send area explains`, await page.getByTestId('sum-empty').isVisible())
  await page.getByTestId('native-balance').filter({ hasText: 'BNB' }).waitFor()
  record(`[${tag}] native balance from RPC`, (await page.getByTestId('native-balance').textContent()).includes('10 BNB'))
  await shot(page, `after-${theme}-1440-ready-empty`)

  // ---- ether: parse ----
  await page.getByTestId('recipients-input').fill(ETHER_TEXT)
  await page.getByTestId('preview').waitFor()
  const count = Number(await page.getByTestId('sum-count').textContent())
  record(`[${tag}] parse: 7 recipients (duplicate kept, junk line ignored)`, count === 7, count)
  record(`[${tag}] parse: ignored line number reported`, (await page.getByTestId('parse-ignored').textContent()).includes('7'))
  const expectedTotal = ['3.141592', '2.7182', '1.41421', '0.5', '0.000000000000000001', '2', '1'].reduce((s, v) => s + parseUnits(v, 18), 0n)
  record(`[${tag}] total = Σ parseUnits(…,18)`, (await page.getByTestId('sum-total').textContent()).startsWith('10.774002000000000001'), await page.getByTestId('sum-total').textContent())
  record(`[${tag}] left = balance − total`, (await page.getByTestId('sum-left').textContent()).startsWith('-0.774002000000000001'))
  record(`[${tag}] insufficient: message + button disabled`, (await page.getByTestId('sum-message').textContent()).includes('余额不足') && (await disabledStyle(page.getByTestId('tx-disperse-ether').locator('button'))).disabled)
  const ds = await disabledStyle(page.getByTestId('tx-disperse-ether').locator('button'))
  record(`[${tag}] NV-080 D3 disabled: opacity 0.5, cursor not-allowed`, ds.opacity === '0.5' && ds.cursor === 'not-allowed', ds)
  await shot(page, `after-${theme}-1440-insufficient`)
  rpc.native = 20n * 10n ** 18n
  await page.reload() // wagmi reconnects; the balance is read again
  await page.getByTestId('summary').waitFor()
  await page.getByTestId('native-balance').filter({ hasText: '20 BNB' }).waitFor()
  await page.getByTestId('recipients-input').fill(ETHER_TEXT)
  await page.getByTestId('preview').waitFor()
  record(`[${tag}] enough balance: no message, button enabled`, !(await page.getByTestId('sum-message').count()) && !(await disabledStyle(page.getByTestId('tx-disperse-ether').locator('button'))).disabled)
  await shot(page, `after-${theme}-1440-ether-ready`)
  await page.evaluate(() => {
    window.__checkingSeen = 0
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="state-checking"]')) window.__checkingSeen += 1
    }).observe(document.body, { childList: true, subtree: true })
  })
  await page.getByTestId('tx-disperse-ether').locator('button').click()
  await page.getByTestId('tx-disperse-ether-status').filter({ hasText: '交易成功' }).waitFor()
  {
    const s = (await sent(page)).map(decodeSent)
    const tx = s[0]
    const exp = ETHER_TEXT.split('\n')
      .filter((l) => l.startsWith('0x'))
      .map((l) => l.split(/[,\s=:;]+/))
    const ok =
      s.length === 1 &&
      tx.to === DISPERSE &&
      tx.functionName === 'disperseEther' &&
      tx.from === ACCOUNT &&
      tx.args[0].map((a) => a.toLowerCase()).join() === exp.map((e) => e[0].toLowerCase()).join() &&
      tx.args[1].join() === exp.map((e) => parseUnits(e[1], 18)).join() &&
      tx.value === expectedTotal
    record(`[${tag}] T2 disperseEther built for the fixture wallet only (to, args, value)`, ok, toJson(tx))
    if (theme === 'dark') sentLog.disperseEther = tx
  }
  const href = await page.getByTestId('tx-disperse-ether-hash').getAttribute('href')
  record(`[${tag}] tx hash links to bscscan`, href?.startsWith('https://bscscan.com/tx/0x'), href)
  await shot(page, `after-${theme}-1440-ether-sent`)
  record(`[${tag}] contract check never re-ran after the transaction`, (await page.evaluate(() => window.__checkingSeen)) === 0, await page.evaluate(() => window.__checkingSeen))

  // ---- wallet group import (addresses only) ----
  await page.getByTestId('recipients-input').fill('')
  await page.getByTestId('import-open').click()
  await page.getByTestId('import-dialog').waitFor()
  await page.getByTestId('import-group').selectOption(groups[0].id)
  await page.getByTestId('import-amount').fill('0')
  await page.getByRole('button', { name: '导入', exact: true }).click()
  record(`[${tag}] import: amount 0 rejected (Robots parseFloat ≤ 0)`, (await page.getByTestId('import-error').textContent()).includes('有效'))
  await page.getByTestId('import-amount').fill('0.25')
  record(`[${tag}] import: preview count`, (await page.getByTestId('import-preview').textContent()).includes('5'))
  await shot(page, `after-${theme}-1440-import-dialog`)
  await page.getByRole('button', { name: '导入', exact: true }).click()
  const imported = await page.getByTestId('recipients-input').inputValue()
  record(`[${tag}] import: one "address amount" line per wallet`, imported === groups[0].wallets.map((w) => `${w.address} 0.25`).join('\n'))
  await page.getByTestId('import-open').click()
  await page.getByTestId('import-group').selectOption(groups[1].id)
  await page.getByRole('button', { name: '导入', exact: true }).click()
  const appended = await page.getByTestId('recipients-input').inputValue()
  record(`[${tag}] import: appended to existing text`, appended.split('\n').length === 10 && appended.endsWith(`${groups[1].wallets[4].address} 1`))
  record(`[${tag}] import: 10 recipients parsed`, (await page.getByTestId('sum-count').textContent()) === '10')
  record(`[${tag}] no private key in DOM / fields`, await noKeysInDom(page))

  // ---- token ----
  await page.getByTestId('recipients-input').fill('')
  await page.getByTestId('asset-token').click()
  record(`[${tag}] token not loaded: list locked`, (await page.getByTestId('recipients-locked').isVisible()) && (await page.getByTestId('recipients-input').isDisabled()))
  record(`[${tag}] token not loaded: import disabled`, (await disabledStyle(page.getByTestId('import-open'))).disabled)
  await shot(page, `after-${theme}-1440-token-empty`)
  await page.getByTestId('token-input').fill('0x1234')
  await page.getByTestId('token-load').click()
  record(`[${tag}] token: invalid address error`, (await page.getByTestId('token-error').textContent()).includes('无效'))
  await page.getByTestId('token-input').fill(TOKEN)
  await page.getByTestId('token-load').click()
  await page.getByTestId('token-facts').waitFor()
  record(`[${tag}] token facts: symbol/decimals/balance/allowance`, (await page.getByTestId('token-balance').textContent()).includes('1000 TST') && (await page.getByTestId('token-allowance').textContent()).includes('0 TST'))
  await page.getByTestId('recipients-input').fill(TOKEN_TEXT)
  await page.getByTestId('preview').waitFor()
  record(`[${tag}] token amounts use decimals 6`, (await page.getByTestId('sum-total').textContent()).startsWith('260.623456 TST'))
  record(`[${tag}] needs allowance: message, disperse disabled`, (await page.getByTestId('sum-message').textContent()).includes('授权') && (await page.getByTestId('tx-disperse-token').locator('button').isDisabled()))
  await shot(page, `after-${theme}-1440-token-approve`)
  rpc.token.allowance = MAX // what the chain would report after approve; read again on confirmation
  await page.getByTestId('tx-approve').locator('button').click()
  await page.getByTestId('token-allowance').filter({ hasText: '无限' }).waitFor()
  await page.getByTestId('tx-disperse-token').locator('button:not([disabled])').waitFor()
  await page.getByTestId('tx-disperse-token').locator('button').click()
  await page.getByTestId('tx-disperse-token-status').filter({ hasText: '交易成功' }).waitFor()
  await shot(page, `after-${theme}-1440-token-sent`)
  rpc.token.allowance = 0n
  await page.getByTestId('tx-approve').locator('button', { hasText: '撤销授权' }).click()
  await page.getByTestId('token-allowance').filter({ hasText: '0 TST' }).waitFor()
  {
    const s = (await sent(page)).map(decodeSent)
    const [, approve, disperse, revoke] = s
    const okApprove = approve.to === TOKEN && approve.functionName === 'approve' && approve.args[0].toLowerCase() === DISPERSE && approve.args[1] === MAX
    const okDisperse =
      disperse.to === DISPERSE &&
      disperse.functionName === 'disperseToken' &&
      disperse.args[0].toLowerCase() === TOKEN &&
      disperse.args[2].join() === ['10', '0.123456', '250.5'].map((v) => parseUnits(v, 6)).join() &&
      disperse.value === 0n
    const okRevoke = revoke.to === TOKEN && revoke.functionName === 'approve' && revoke.args[1] === 0n
    record(`[${tag}] T2 approve(Disperse, MaxUint256)`, okApprove, toJson(approve))
    record(`[${tag}] T2 disperseToken(token, recipients, values)`, okDisperse, toJson(disperse))
    record(`[${tag}] T2 revoke = approve(Disperse, 0)`, okRevoke, toJson(revoke))
    if (theme === 'dark') Object.assign(sentLog, { approve, disperseToken: disperse, revoke })
  }
  {
    const fns = new Set(rpc.calls.filter((c) => c.to === TOKEN).map((c) => c.fn))
    const allow = rpc.calls.find((c) => c.fn === 'allowance')
    record(`[${tag}] token reads: name/symbol/decimals/balanceOf(account)/allowance`, ['name', 'symbol', 'decimals', 'balanceOf', 'allowance'].every((f) => fns.has(f)))
    record(`[${tag}] allowance(account, generated disperseAddress[56])`, allow && allow.args[0].toLowerCase() === ACCOUNT && allow.args[1].toLowerCase() === DISPERSE)
  }
  await context.close()
}

// ---- balance RPC failure: unknown, not 0 ----
{
  const { context, page } = await open({ rpcSetup: (rpc) => (rpc.mode = 'error') })
  await connect(page)
  await page.getByTestId('summary').waitFor()
  await page.getByTestId('native-balance').filter({ hasText: '查询失败' }).waitFor({ timeout: 20000 })
  await page.getByTestId('recipients-input').fill(ETHER_TEXT)
  const bal = await page.getByTestId('sum-balance').textContent()
  const left = await page.getByTestId('sum-left').textContent()
  record('balance error: shows 查询失败, never 0', bal.includes('查询失败') && !/^0\b/.test(bal), bal)
  record('balance error: remaining is —', left.trim() === '—', left)
  record('balance error: send disabled', await page.getByTestId('tx-disperse-ether').locator('button').isDisabled())
  await shot(page, 'after-dark-1440-balance-error')
  await context.close()
}

// ---- wallet rejects ----
{
  const { context, page } = await open({ reject: true })
  await connect(page)
  await page.getByTestId('recipients-input').fill(`${R(0x11)} 1`)
  await page.getByTestId('tx-disperse-ether').locator('button:not([disabled])').waitFor()
  await page.getByTestId('tx-disperse-ether').locator('button').click()
  await page.getByTestId('tx-disperse-ether-status').filter({ hasText: /reject|拒绝/i }).waitFor()
  record('wallet rejection shown; nothing recorded as sent', (await sent(page)).length === 0)
  await shot(page, 'after-dark-1440-rejected')
  await context.close()
}

// ---- unsupported network → switch ----
{
  const { context, page } = await open({ chainId: '0x89' })
  await connect(page)
  await page.getByTestId('state-unsupported').waitFor()
  record('unsupported network: switch prompt, tool not mounted', (await page.getByTestId('summary').count()) === 0)
  await shot(page, 'after-dark-1440-unsupported')
  await page.getByTestId('state-unsupported').getByRole('button', { name: 'BNB Smart Chain', exact: true }).click()
  await page.getByTestId('summary').waitFor()
  record('switch → wallet_switchEthereumChain, then ready', (await walletCalls(page)).includes('wallet_switchEthereumChain'))
  await context.close()
}

// ---- contract missing → deploy via CreateX ----
for (const theme of ['dark', 'light']) {
  const { context, page, rpc } = await open({ theme, code: {}, rpcSetup: (r) => (r.code = { [CREATEX]: '0x60016000' }) })
  await connect(page)
  await page.getByTestId('deploy-panel').waitFor()
  await page.getByTestId('deploy-btn').waitFor()
  await shot(page, `after-${theme}-1440-deploy`)
  await page.getByTestId('deploy-btn').click()
  await page.getByTestId('deploy-status').filter({ hasText: '部署成功' }).waitFor()
  const [tx] = (await sent(page)).map(decodeSent)
  record(`[${theme}] deploy: CreateX.deployCreate2(salt, initcode)`, tx.to === CREATEX && tx.functionName === 'deployCreate2' && tx.args[0] === SALT && tx.args[1] === INITCODE, { to: tx.to, fn: tx.functionName })
  if (theme === 'dark') sentLog.deploy = { to: tx.to, functionName: tx.functionName, salt: tx.args[0], initcodeLength: tx.args[1].length }
  await shot(page, `after-${theme}-1440-deployed`)
  // no CreateX on chain
  rpc.code = {}
  await context.close()
  const second = await open({ theme, code: {}, rpcSetup: (r) => (r.code = {}) })
  await connect(second.page)
  await second.page.getByTestId('deploy-no-createx').waitFor()
  record(`[${theme}] deploy: CreateX missing → explained, no deploy button`, (await second.page.getByTestId('deploy-btn').count()) === 0)
  await second.context.close()
}

// ---- stale balance (NV-080 D5) ----
{
  const { context, page } = await open({ clock: true })
  await connect(page)
  await page.getByTestId('native-balance').filter({ hasText: 'BNB' }).waitFor()
  await page.getByTestId('recipients-input').fill(`${R(0x11)} 1`)
  await page.clock.fastForward('11:00')
  await page.getByTestId('balance-stale').waitFor()
  record('stale: balance older than 10 min flagged', true)
  await shot(page, 'after-dark-1440-stale')
  await context.close()
}

// ================================================================================================
// T3 layout / routes
for (const theme of ['dark', 'light']) {
  for (const width of [390, 1023]) {
    const { context, page } = await open({ theme, width, groups: makeGroups(1, 2) })
    await page.waitForTimeout(300)
    const text = await page.locator('body').innerText()
    const mounted = await page.evaluate(() => !!document.querySelector('nox-product-rail, [data-testid="summary"], [data-testid="state-disconnected"]'))
    record(`[${theme}] ${width}px: only 请在桌面端操作, tool not mounted`, text.includes('请在桌面端操作') && !mounted)
    record(`[${theme}] ${width}px: wallet never touched`, (await walletCalls(page)).length === 0)
    await shot(page, `after-${theme}-${width}-gate`)
    await context.close()
  }
  for (const width of [1024, 1440]) {
    const many = Array.from({ length: 300 }, (_, i) => `${'0x' + (i + 1).toString(16).padStart(40, '0')} ${(i + 1) / 1000}`).join('\n')
    const { context, page } = await open({ theme, width, height: 800 })
    await connect(page)
    await page.getByTestId('recipients-input').fill(many + '\n' + 'x'.repeat(400))
    await page.getByTestId('preview').waitFor()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    record(`[${theme}] ${width}px long content: 300 rows, no horizontal overflow`, overflow <= 0 && (await page.getByTestId('sum-count').textContent()) === '300', overflow)
    const rail = await page.locator('nox-product-rail').evaluate((el) => ({ w: el.getBoundingClientRect().width, cur: el.getAttribute('current') }))
    const top = await page.getByTestId('topbar').evaluate((el) => el.getBoundingClientRect().height)
    record(`[${theme}] ${width}px: rail 56px current=tools, top bar 48px`, rail.w === 56 && rail.cur === 'tools' && top === 48, { rail, top })
    if (width === 1024) {
      await page.getByTestId('network-select').focus()
      const ring = await page.getByTestId('network-select').evaluate((el) => ({ w: getComputedStyle(el).outlineWidth, c: getComputedStyle(el).outlineColor, o: getComputedStyle(el).outlineOffset }))
      record(`[${theme}] focus ring 2px accent offset 2px`, ring.w === '2px' && ring.c === ACCENT[theme] && ring.o === '2px', ring)
      await page.setViewportSize({ width: 1023, height: 800 })
      await page.waitForTimeout(200)
      record(`[${theme}] 1024→1023 unmounts the tool`, (await page.getByTestId('summary').count()) === 0 && (await page.locator('body').innerText()).includes('请在桌面端操作'))
      await page.setViewportSize({ width: 1024, height: 800 })
    }
    await shot(page, `after-${theme}-${width}-long`)
    await context.close()
  }
}
{
  const { context, page } = await open({ path: '/tools/disperse' })
  await page.waitForURL((u) => u.pathname === '/disperse')
  record('/tools/disperse redirects to /disperse', new URL(page.url()).pathname === '/disperse')
  await page.goto(origin + '/')
  await page.getByTestId('tool-disperse').click()
  record('home: 批量分发 card opens the tool', new URL(page.url()).pathname === '/disperse')
  await context.close()
}
{
  // no wallet groups → import disabled with reason
  const { context, page } = await open({ groups: null })
  await connect(page)
  const st = await disabledStyle(page.getByTestId('import-open'))
  record('no wallet groups: import disabled (0.5, not-allowed)', st.disabled && st.opacity === '0.5' && st.cursor === 'not-allowed', st)
  await context.close()
}

// ================================================================================================
// Leak + write scans over the whole run
const hay = haystack.join('\n').toLowerCase()
const leaked = [...allKeys].filter((k) => hay.includes(k))
record(`key-leak scan: ${allKeys.size} keys vs every request/console/pageerror → 0 hits`, allKeys.size > 0 && leaked.length === 0, leaked.length)
const writes = haystack.filter((h) => WRITE_METHODS.some((m) => h.includes(`"${m}"`)))
record('no write JSON-RPC method ever reached the network', writes.length === 0, writes.length)
record('no unexpected external request', unexpected.length === 0, unexpected.slice(0, 5))

if (SENT_OUT) await writeFile(SENT_OUT, toJson(sentLog))
await browser.close()
server.close()
finish()
