/* global Response */
// NV-207 T1/T2 parity: for the same wallets, settings, clock and random numbers, the nox-tools batch trade logic
// signs byte-identical transactions to Robots (CartelAI/robots-frontend 71067c4), in the same order per wallet.
//
// Expected values: e2e/batchtrade-golden.json, produced by running the UNMODIFIED Robots sources
// (useBatchTraderV2, DexSelector, Pancake V2/V3 traders, tokenApproval, useBatchTradeConfig) with Robots' own viem:
//   ROBOTS_SRC=/path/to/robots-frontend/src WRITE_GOLDEN=1 node e2e/parity-batchtrade.mjs
// With ROBOTS_SRC but without WRITE_GOLDEN, Robots runs live and the golden file is checked against it too.
// Transactions go to an in-memory chain (batchtrade-fixtures.mjs); fetch is replaced, so nothing leaves the process.
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import { formatUnits } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { recorder } from './lib.mjs'
import { TOKEN, USD, createWorld, keyOf, walletOf } from './batchtrade-fixtures.mjs'

const GOLDEN = new URL('./batchtrade-golden.json', import.meta.url)
const ROBOTS_SRC = process.env.ROBOTS_SRC ? resolve(process.env.ROBOTS_SRC) : ''
const { record, finish } = recorder()

// ---- deterministic environment ------------------------------------------------------------------
const NOW = 1_790_000_000_000
const realTimeout = globalThis.setTimeout
const realRandom = Math.random
const realNow = Date.now
const quiet = { log: console.log, error: console.error, warn: console.warn }
async function inWorld(options, fn) {
  const { w, handle } = createWorld(options)
  let n = 0
  // Fixed sequence for the random trade amounts only; viem also draws random client ids.
  Math.random = () => (/getRandomAmount|randomAmount/.test(new Error().stack) ? ((n++ * 7919 + 13) % 10007) / 10007 : realRandom())
  Date.now = () => NOW
  globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, ms === 30000 ? 300 : ms, ...a) // confirmation timeout
  globalThis.fetch = async (_url, init) => {
    const { status, body } = await handle(JSON.parse(init.body))
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  console.log = console.error = console.warn = () => {}
  try {
    return { w, out: await fn() }
  } finally {
    Math.random = realRandom
    Date.now = realNow
    globalThis.setTimeout = realTimeout
    Object.assign(console, quiet)
  }
}

// ---- scenarios ----------------------------------------------------------------------------------
const WETH = { 56: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', 1: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', 97: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd' }
const USDT = { 56: '0x55d398326f99059fF775485246999027B3197955', 1: '0xdAC17F958D2ee523a2206206994597C13D831ec7', 97: USD }
const base = { traderToken: TOKEN, baseToken: '', baseTokenType: 'native', sellReceiveToken: '', sellReceiveTokenType: 'base', tradeConfig: { slippage: '50', gasLimit: '300000', gasPrice: '0.5' }, batchDelay: 0, batchSize: 100, amountOrRange: { min: 0.005, max: 0.02 }, dexMode: 'auto' }
const scenarios = []
const add = (name, chainId, side, config, world = {}, wallets = 3) => scenarios.push({ name, chainId, side, config: { ...base, ...config }, world, wallets })

for (const chainId of [56, 1, 97])
  for (const side of ['buy', 'sell'])
    for (const [pairName, pair] of [
      ['native', {}],
      ['usdt', { baseTokenType: 'custom', baseToken: USDT[chainId] }],
      ['usdt-lowercase', { baseTokenType: 'custom', baseToken: USDT[chainId].toLowerCase() }],
      ['wrapped-native', { baseTokenType: 'custom', baseToken: WETH[chainId] }],
      ['native, receive usd', { sellReceiveTokenType: 'custom', sellReceiveToken: USD }],
      ['usdt, receive wrapped', { baseTokenType: 'custom', baseToken: USDT[chainId], sellReceiveTokenType: 'custom', sellReceiveToken: WETH[chainId] }],
    ])
      for (const [dex, dexMode, world] of [
        ['v2', 'v2', {}],
        ['v3', 'v3', {}],
        ['auto→v2', 'auto', { v2: 3n }],
        ['auto→v3', 'auto', { v3: 3n }],
      ])
        add(`${chainId} ${side} ${pairName} ${dex}`, chainId, side, { ...pair, dexMode }, world)

const usd = { baseTokenType: 'custom', baseToken: USD }
for (const slippage of ['0', '0.5', '0.29', '12.345', '99.99', '100']) for (const dexMode of ['v2', 'v3']) add(`slippage ${slippage} ${dexMode}`, 56, 'buy', { dexMode, tradeConfig: { ...base.tradeConfig, slippage } })
for (const [gasPrice, gasLimit] of [['0', '1'], ['1.123456789', '999999'], ['25', '']]) add(`gas ${gasPrice}/${gasLimit}`, 56, 'sell', { ...usd, dexMode: 'v2', tradeConfig: { slippage: '5', gasPrice, gasLimit } })
for (const amountOrRange of [1, 0.1, 0.000001, 1e-7, 123456.789, { min: 0.1, max: 0.2 }, { min: 1e-7, max: 3 }]) for (const side of ['buy', 'sell']) add(`amount ${JSON.stringify(amountOrRange)} ${side}`, 56, side, { ...usd, dexMode: 'v2', amountOrRange })
for (const [a, b] of [[18, 6], [6, 18], [9, 9], [0, 18]]) for (const side of ['buy', 'sell']) add(`decimals token ${a} / usd ${b} ${side}`, 56, side, { ...usd, dexMode: 'v3', amountOrRange: { min: 1, max: 5 } }, { dec: [a, b] })
add('allowance already enough', 56, 'sell', { dexMode: 'v2' }, { allowance: 10n ** 30n })
add('allowance too small', 56, 'sell', { dexMode: 'v3' }, { allowance: 1n })
add('approve reverts', 56, 'sell', { dexMode: 'v2' }, { revertApprove: true })
add('no pool at all (auto)', 56, 'buy', {}, { v2: 0n, v3: 0n })
add('no V3 pool in V3 mode', 56, 'buy', { dexMode: 'v3' }, { v3: 0n })
add('auto: V3 send fails → V2', 56, 'buy', {}, { v3: 3n, reject: ['exactInputSingle', 'execution aborted'] })
add('auto sell: V3 send fails → V2 (approves both)', 56, 'sell', {}, { v3: 3n, reject: ['exactInputSingle', 'execution aborted'] })
add('auto: V3 insufficient funds → no fallback', 56, 'buy', {}, { v3: 3n, reject: ['exactInputSingle', 'insufficient funds for gas * price + value'] })
add('V3 mode: send fails → no fallback', 56, 'buy', { dexMode: 'v3' }, { reject: ['exactInputSingle', 'execution aborted'] })
add('swap reverts on chain (auto V3): not repeated', 56, 'buy', {}, { v3: 3n, receipts: 'revert' })
add('swap not confirmed in time: not repeated', 56, 'buy', {}, { v3: 3n, receipts: 'missing' })
add('batches of 2', 56, 'buy', { dexMode: 'v2', batchSize: 2 }, {}, 5)
add('batch size as string (Robots form)', 56, 'sell', { dexMode: 'v2', batchSize: '3', batchDelay: 5 }, {}, 7)

const worldOf = (s) => {
  const { dec = [18, 18], reject, ...rest } = s.world
  const tokens = { [TOKEN]: { symbol: 'TST', decimals: dec[0] }, [USD]: { symbol: 'USDX', decimals: dec[1] } }
  tokens[WETH[s.chainId].toLowerCase()] = { symbol: 'WETH', decimals: 18 }
  if (!tokens[USDT[s.chainId].toLowerCase()]) tokens[USDT[s.chainId].toLowerCase()] = { symbol: 'USDT', decimals: s.chainId === 1 ? 6 : 18 }
  return { chainId: s.chainId, tokens, ...(reject ? { sendError: (tx) => (tx.functionName === reject[0] ? reject[1] : null) } : {}), ...rest }
}
const walletsOf = (s) => Array.from({ length: s.wallets }, (_, i) => ({ ...walletOf(i), address: walletOf(i).address.toLowerCase() }))

/** Comparable result: per wallet the hashes of the signed transactions (hash = keccak of the raw bytes) and the row. */
const summarize = (s, w, rows) =>
  walletsOf(s).map(({ address }) => {
    const mine = w.raw.filter((r) => r.from === address)
    const row = rows.find((r) => r.address === address)
    return { tx: mine.map((r) => `${r.tx.functionName} ${r.hash}`), status: row?.status ?? 'none', input: row?.input ?? '', minOut: row?.minOut ?? '' }
  })

// ---- nox-tools ----------------------------------------------------------------------------------
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const load = (p) => vite.ssrLoadModule(p)
const [run, dex, settings, walletsMod] = await Promise.all(['run', 'dex', 'settings', 'wallets'].map((m) => load(`/src/lib/batchtrade/${m}.ts`)))
const viem = await import('viem')
const chains = await import('viem/chains')
const CHAIN = { 56: chains.bsc, 1: chains.mainnet, 97: chains.bscTestnet }

async function runNox(s) {
  const selector = new dex.DexSelector()
  const select = selector.select.bind(selector)
  let sample
  selector.select = (...a) => {
    sample = a[5]
    return select(...a)
  }
  const { w, out } = await inWorld(worldOf(s), async () => {
    const rows = new Map()
    let error = ''
    try {
      await run.runBatchTrade(
        {
          publicClient: viem.createPublicClient({ chain: CHAIN[s.chainId], transport: viem.http(), batch: { multicall: true } }),
          transport: viem.http(),
          chainId: s.chainId,
          selector,
          shouldStop: () => false,
          onRow: (r) => rows.set(r.id, r),
        },
        walletsOf(s),
        s.side,
        s.config,
        'r',
      )
    } catch {
      error = 'batch failed'
    }
    return { rows: [...rows.values()], error }
  })
  const rows = out.rows.map((r) => ({ address: r.address, status: r.status, input: r.inputAmount, minOut: r.minOut === undefined ? '' : formatUnits(r.minOut, 18) }))
  return { error: out.error, wallets: summarize(s, w, rows), raw: w.raw, rows: out.rows, sample }
}

// ---- Robots (unmodified sources) ----------------------------------------------------------------
async function loadRobots() {
  const stubs = {
    react: 'export const useState=(v)=>{const s={v:typeof v==="function"?v():v};return [s.v,(n)=>{const x=typeof n==="function"?n(s.v):n;s.v=x;globalThis.__robots.set?.(x)}]};export const useCallback=(f)=>f;export const useMemo=(f)=>f();export const useRef=(v)=>({current:v});export const useEffect=()=>{};export default {}',
    wagmi: 'export const usePublicClient=()=>globalThis.__robots.client',
    '@arco-design/web-react': 'export const Message={info(){},success(){},warning(){},error(m){globalThis.__robots.error=m}}',
  }
  const server = await createServer({
    configFile: false,
    root: resolve(ROBOTS_SRC, '..'),
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    ssr: { noExternal: ['react', 'wagmi', '@arco-design/web-react'] }, // resolved by the stubs below
    appType: 'custom',
    logLevel: 'error',
    cacheDir: resolve('node_modules/.vite-robots'),
    optimizeDeps: { noDiscovery: true },
    css: { postcss: {} },
    plugins: [
      {
        name: 'robots-stubs',
        enforce: 'pre',
        resolveId(id, importer = '') {
          if (stubs[id]) return '\0stub:' + id
          if (importer.includes('useBatchTraderV2') && id.endsWith('useRealChainID')) return '\0stub:chain'
          if (importer.includes('useBatchTraderV2') && id.endsWith('useBatchTradeConfig')) return '\0stub:config'
          return null
        },
        load(id) {
          if (id === '\0stub:chain') return 'export default ()=>globalThis.__robots.chainId'
          if (id === '\0stub:config') return 'export const useBatchTradeConfig=()=>({config:globalThis.__robots.config})'
          return id.startsWith('\0stub:') ? stubs[id.slice(6)] : null
        },
      },
    ],
    resolve: { alias: { '@': ROBOTS_SRC } },
  })
  globalThis.localStorage ??= { getItem: () => null, setItem: () => {} }
  const req = createRequire(resolve(ROBOTS_SRC, '../package.json'))
  const esm = (id) => import(pathToFileURL(req.resolve(id)).href.replace('/_cjs/', '/_esm/'))
  const [rViem, rChains] = [await esm('viem'), await esm('viem/chains')]
  const hook = await server.ssrLoadModule(resolve(ROBOTS_SRC, 'hooks/trader/useBatchTraderV2.ts'))
  const { dexSelector } = await server.ssrLoadModule(resolve(ROBOTS_SRC, 'services/dex/DexSelector.ts'))
  return { server, rViem, rChain: { 56: rChains.bsc, 1: rChains.mainnet, 97: rChains.bscTestnet }, hook, dexSelector }
}

async function runRobots(R, s) {
  const { w, out } = await inWorld(worldOf(s), async () => {
    const c = s.config
    let results = []
    globalThis.__robots = {
      client: R.rViem.createPublicClient({ chain: R.rChain[s.chainId], transport: R.rViem.http(), batch: { multicall: true } }),
      chainId: s.chainId,
      config: c,
      set: (x) => {
        if (Array.isArray(x)) results = x
      },
    }
    R.dexSelector.clearBatchCache()
    const { executeBatchTrade } = R.hook.useBatchTraderV2(c.dexMode)
    // Robots pages/tools/batchtrade handleTraders: target and intermediate token
    let target
    let intermediate
    if (s.side === 'buy') {
      target = c.baseTokenType === 'custom' ? c.baseToken : undefined
      intermediate = target
    } else {
      target = c.sellReceiveTokenType === 'custom' ? c.sellReceiveToken : c.sellReceiveTokenType === 'base' ? (c.baseTokenType === 'custom' ? c.baseToken : undefined) : undefined
      intermediate = c.baseTokenType === 'custom' ? c.baseToken : undefined
    }
    await executeBatchTrade(walletsOf(s), s.side, c.traderToken, c.amountOrRange, c.tradeConfig, c.batchDelay, target, intermediate)
    return { results, error: globalThis.__robots.error ? 'batch failed' : '' }
  })
  const rows = out.results.map((r) => ({ address: r.walletAddress, status: r.status, input: r.inputAmount, minOut: r.outputAmount ?? '' }))
  return { error: out.error, wallets: summarize(s, w, rows) }
}

// ---- compare ------------------------------------------------------------------------------------
let golden
let robotsDefaults
if (ROBOTS_SRC) {
  const R = await loadRobots()
  const live = {}
  for (const s of scenarios) live[s.name] = await runRobots(R, s)
  const cfg = await R.server.ssrLoadModule(resolve(ROBOTS_SRC, 'hooks/useBatchTradeConfig.ts'))
  robotsDefaults = cfg.batchTradeConfigAtom.init
  await R.server.close()
  golden = { source: 'CartelAI/robots-frontend 71067c4', defaults: robotsDefaults, scenarios: live }
  if (process.env.WRITE_GOLDEN) await writeFile(GOLDEN, JSON.stringify(golden, null, 1) + '\n')
  record('golden file equals a live run of the Robots sources', JSON.stringify(JSON.parse(await readFile(GOLDEN, 'utf8'))) === JSON.stringify(golden))
}
golden ??= JSON.parse(await readFile(GOLDEN, 'utf8'))
record(`golden covers all ${scenarios.length} scenarios`, Object.keys(golden.scenarios).join('|') === scenarios.map((s) => s.name).join('|'))

// NV-245: Robots converts a sold amount with the decimals of the received token. Sells where the two differ are
// expected to deviate from Robots and are checked below against the sold token's own decimals instead.
const decimalsOf = (s, address) => worldOf(s).tokens[address.toLowerCase()].decimals
const received = (s) => (s.config.sellReceiveTokenType === 'custom' ? s.config.sellReceiveToken : s.config.baseTokenType === 'custom' ? s.config.baseToken : WETH[s.chainId])
const corrected = (s) => s.side === 'sell' && decimalsOf(s, TOKEN) !== decimalsOf(s, received(s))

let txCount = 0
let correctedTx = 0
const sellErrors = []
const unchanged = []
const diffs = []
const statusDiffs = []
for (const s of scenarios) {
  const nox = await runNox(s)
  const robots = golden.scenarios[s.name]
  if (s.side === 'sell' && !nox.error) {
    const d = decimalsOf(s, TOKEN)
    const a = s.config.amountOrRange
    if (nox.sample !== viem.parseUnits((typeof a === 'number' ? a : (a.min + a.max) / 2).toString(), d)) sellErrors.push({ name: s.name, sample: nox.sample })
    for (const { from, tx } of nox.raw.filter((r) => r.tx.functionName !== 'approve')) {
      const row = nox.rows.find((r) => r.address === from)
      const [amountIn, minOut] = tx.functionName === 'exactInputSingle' ? [tx.args[0].amountIn, tx.args[0].amountOutMinimum] : tx.args
      if (amountIn !== viem.parseUnits(row.inputAmount, d) || (row.minOut !== undefined && minOut !== row.minOut)) sellErrors.push({ name: s.name, amountIn, input: row.inputAmount })
    }
  }
  if (corrected(s)) {
    correctedTx += nox.raw.length
    // One smallest unit can be quoted as 0 (no trade possible), so such a wallet is left out.
    const d = decimalsOf(s, TOKEN)
    const calls = (x) => x.wallets.filter((r) => viem.parseUnits(r.input, d) > 1n).map((r) => [r.status, r.input, ...r.tx.map((t) => t.split(' ')[0])].join()).join('|')
    if (nox.error || robots.error || calls(nox) !== calls(robots)) sellErrors.push({ name: s.name, nox: calls(nox), robots: calls(robots) })
    if (nox.wallets.some((n, i) => n.tx.at(-1) === robots.wallets[i].tx.at(-1))) unchanged.push(s.name)
    continue
  }
  if (nox.error !== robots.error) diffs.push({ name: s.name, nox: nox.error, robots: robots.error })
  nox.wallets.forEach((n, i) => {
    const r = robots.wallets[i]
    txCount += n.tx.length
    if (JSON.stringify(n.tx) !== JSON.stringify(r.tx) || n.input !== r.input || n.minOut !== r.minOut) diffs.push({ name: s.name, i, nox: n, robots: r })
    if (n.status !== r.status) statusDiffs.push(`${s.name}: ${r.status} → ${n.status}`)
  })
}
const fixed = scenarios.filter(corrected).map((s) => s.name)
record(`T1 signed transactions, input and minimum output identical (${scenarios.length - fixed.length} scenarios, ${txCount} transactions)`, txCount > 400 && diffs.length === 0, diffs.slice(0, 5))
record('NV-245 every sell: swap amount and quote comparison use the decimals of the sold token', sellErrors.length === 0, sellErrors.slice(0, 5))
{
  const nox = await runNox({ chainId: 56, side: 'sell', config: { ...base, dexMode: 'v2' }, world: { tokens: {} }, wallets: 2 })
  record('NV-245 decimals of the sold token unreadable: batch does not start, nothing sent', nox.error === 'batch failed' && nox.raw.length === 0 && nox.rows.length === 0)
}
record(`NV-245 only sells between different decimals deviate from Robots (${fixed.length} scenarios, ${correctedTx} transactions); same calls, other amount`, fixed.length === 11 && correctedTx > 0 && unchanged.length === 0, { fixed, unchanged })
record('T1 only status difference: a swap reverted on chain is failed (Robots: pending, later "success")', new Set(statusDiffs).size === 1 && statusDiffs[0] === 'swap reverts on chain (auto V3): not repeated: pending → failed', [...new Set(statusDiffs)])

const kinds = new Set(Object.values(golden.scenarios).flatMap((s) => s.wallets.flatMap((w) => w.tx.map((t) => t.split(' ')[0]))))
record('coverage: approve, all three V2 swaps and the V3 swap', ['approve', 'swapExactETHForTokens', 'swapExactTokensForETH', 'swapExactTokensForTokens', 'exactInputSingle'].every((k) => kinds.has(k)), [...kinds])

// ---- T2 batch_trade_config ----------------------------------------------------------------------
record('T2 batch_trade_config defaults equal Robots', JSON.stringify(settings.DEFAULT_BATCH_TRADE) === JSON.stringify(golden.defaults), golden.defaults)
{
  const store = new Map()
  globalThis.window = { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } }
  store.set('nox-tools.batch_trade_config', JSON.stringify({ traderToken: TOKEN, batchSize: '7', dexMode: 'v3' }))
  const merged = settings.loadBatchTradeConfig()
  record('T2 saved settings merge over defaults (Robots loadConfig)', JSON.stringify(merged) === JSON.stringify({ ...golden.defaults, traderToken: TOKEN, batchSize: '7', dexMode: 'v3' }))
  settings.saveBatchTradeConfig(merged)
  record('T2 save → load round trip under nox-tools.batch_trade_config only', [...store.keys()].join() === 'nox-tools.batch_trade_config' && JSON.stringify(settings.loadBatchTradeConfig()) === JSON.stringify(merged))
  store.set('nox-tools.batch_trade_config', '{broken')
  record('T2 unreadable settings fall back to defaults', JSON.stringify(settings.loadBatchTradeConfig()) === JSON.stringify(settings.DEFAULT_BATCH_TRADE))
  delete globalThis.window
}
{
  const form = settings.toForm(settings.DEFAULT_BATCH_TRADE)
  record('T2 settings form round trip keeps the defaults', Object.keys(settings.validateForm(form)).length === 0 && JSON.stringify({ ...settings.DEFAULT_BATCH_TRADE, ...settings.fromForm(form) }) === JSON.stringify({ ...settings.DEFAULT_BATCH_TRADE, tradeConfig: settings.fromForm(form).tradeConfig }) && JSON.stringify(Object.entries(settings.fromForm(form).tradeConfig).sort()) === JSON.stringify(Object.entries(golden.defaults.tradeConfig).sort()))
  const bad = { fixedAmount: ['', '0', '-1', 'x', '0.0000001'], slippage: ['', '101', '-1', 'x'], gasPrice: ['', 'x'], gasLimit: ['', '0', '1.5'], batchSize: ['0', '', '1.5'], batchDelay: ['-1', 'x'] }
  const missed = Object.entries(bad).flatMap(([k, vs]) => vs.filter((v) => !settings.validateForm({ ...form, amountType: 'fixed', [k]: v })[k]).map((v) => `${k}=${v}`))
  record('settings form rejects unusable values', missed.length === 0, missed)
}

// ---- wallet parsing: Robots pages/tools/batchtrade parseWallets (copied, logging removed) ---------
const robotsParse = (textareaValue, wallets) => {
  const newWallets = []
  const privateKeys = textareaValue.split(/[\n,\s]+/).map((key) => key.trim()).filter((key) => key.length > 0)
  for (const privateKey of privateKeys) {
    try {
      const privateKeyWithPrefix = privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`
      const privateKeyHex = privateKeyWithPrefix.slice(2)
      if (!/^[0-9a-fA-F]{64}$/.test(privateKeyHex)) continue
      const address = privateKeyToAccount(privateKeyWithPrefix).address.toLowerCase()
      if (!wallets.find((w) => w.address === address) && !newWallets.find((w) => w.address === address)) newWallets.push({ address, privateKey: privateKeyWithPrefix })
    } catch {
      // ignored
    }
  }
  return newWallets
}
{
  const [a, b, c] = [keyOf(1), keyOf(2), keyOf(3)]
  const texts = [a, a.slice(2), `${a}\n${b}\r\n${c}`, `${a},${b} ,\t${c}`, `${walletOf(1).address} ${a}\n${walletOf(2).address} ${b}`, `${a} ${a.slice(2)} ${a.toUpperCase().replace('0X', '0x')}`, 'abc', '', `0X${a.slice(2)}`, '0x' + '0'.repeat(64), '0x' + 'f'.repeat(64), `${a}ff ${b}`]
  const existing = [{ address: walletOf(2).address.toLowerCase() }]
  const same = texts.every((t) => [[], existing].every((e) => JSON.stringify(walletsMod.parseWallets(t, e).added) === JSON.stringify(robotsParse(t, e))))
  record(`wallet parsing identical (${texts.length} inputs, with and without existing wallets)`, same)
}

await vite.close()
finish()
process.exit() // viem keeps polling the never-confirmed fixture swap
