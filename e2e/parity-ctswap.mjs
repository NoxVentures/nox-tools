/* global Response */
// NV-208 T2 parity: for the same wallets, ct-swap-config, clock and random numbers, the Pancake routes of nox-tools
// CT Swap sign byte-identical transactions to Robots (CartelAI/robots-frontend 71067c4; CT Swap unchanged up to 76db249).
//
// Expected values: e2e/ctswap-golden.json, produced by running the UNMODIFIED Robots page component
// (pages/tools/ctswap with useCTSwapConfig, useBatchTraderV2 and the DEX services): the script imports wallets,
// queries balances and clicks "开始交易" through the component's own handlers, on a minimal hooks runtime.
//   ROBOTS_SRC=/path/to/robots-frontend/src WRITE_GOLDEN=1 node e2e/parity-ctswap.mjs
// With ROBOTS_SRC but without WRITE_GOLDEN, Robots runs live and the golden file is checked against it too.
// Robots' OKX client and credentials are never loaded (stubbed). Transactions go to an in-memory chain; fetch is
// replaced, so nothing leaves the process.
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import { privateKeyToAccount } from 'viem/accounts'
import { recorder } from './lib.mjs'
import { TOKEN, createWorld, keyOf, walletOf } from './batchtrade-fixtures.mjs'

const GOLDEN = new URL('./ctswap-golden.json', import.meta.url)
const ROBOTS_SRC = process.env.ROBOTS_SRC ? resolve(process.env.ROBOTS_SRC) : ''
const { record, finish } = recorder()

// ---- deterministic environment (as in parity-batchtrade.mjs) --------------------------------------
const NOW = 1_790_000_000_000
const real = { timeout: globalThis.setTimeout, random: Math.random, now: Date.now }
const quiet = { log: console.log, error: console.error, warn: console.warn }
async function inWorld(options, fn) {
  const { w, handle } = createWorld(options)
  let n = 0
  Math.random = () => (/getRandomAmount|randomAmount/.test(new Error().stack) ? ((n++ * 7919 + 13) % 10007) / 10007 : real.random())
  Date.now = () => NOW
  globalThis.setTimeout = (f, ms, ...a) => real.timeout(f, ms === 30000 ? 300 : ms, ...a)
  globalThis.fetch = async (_url, init) => {
    const { status, body } = await handle(JSON.parse(init.body))
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  console.log = console.error = console.warn = () => {}
  try {
    return { w, out: await fn() }
  } finally {
    Math.random = real.random
    Date.now = real.now
    globalThis.setTimeout = real.timeout
    Object.assign(console, quiet)
  }
}

// ---- scenarios ----------------------------------------------------------------------------------
const NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'
const WETH = { 56: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', 1: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', 97: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd' }
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const base = { fromToken: NATIVE, toToken: TOKEN, dexType: 'pancake_v2', amountMode: 'fixed', fixedAmount: 0.01 }
const scenarios = []
const add = (name, config, { chainId = 56, world = {}, wallets = 3, batchSize = 100 } = {}) => scenarios.push({ name, chainId, config: { ...base, ...config }, world, wallets, batchSize })
const ROUTES = [['v2', 'pancake_v2', {}], ['v3', 'pancake_v3', {}], ['auto→v2', 'pancake_auto', { v2: 3n }], ['auto→v3', 'pancake_auto', { v3: 3n }]]

for (const chainId of [56, 1, 97])
  for (const [pair, p] of [['native → token', {}], ['usdt → token', { fromToken: USDT }], ['token → usdt', { fromToken: TOKEN, toToken: USDT }], ['native → usdt lower case', { toToken: USDT.toLowerCase() }]])
    for (const [label, dexType, world] of ROUTES) add(`${chainId} ${pair} ${label}`, { ...p, dexType }, { chainId, world })
for (const slippage of [0.1, 0.3, 1, 2.9, 3, 5, 12.3, 50]) for (const dexType of ['pancake_v2', 'pancake_v3']) add(`slippage ${slippage} ${dexType}`, { dexType, slippage })
for (const [gasPriceMode, gasPriceFixed] of [['auto', '0.1'], ['auto', '7'], ['auto', ''], ['fixed', '0.1'], ['fixed', '2.5'], ['fixed', '1000']])
  for (const [gasLimitMode, gasLimitFixed] of [['fixed', 300000], ['fixed', 21000], ['auto', 300000]]) add(`gas ${gasPriceMode} ${gasPriceFixed || '(empty)'} / ${gasLimitMode} ${gasLimitFixed}`, { gasPriceMode, gasPriceFixed, gasLimitMode, gasLimitFixed })
for (const fixedAmount of [1, 0.1, 0.000001, 123456.789]) add(`fixed ${fixedAmount}`, { fixedAmount })
for (const [a, b] of [[0.005, 0.02], [0, 1], [2, 2], [1, 250.5]]) for (const [label, dexType, world] of ROUTES) add(`random ${a}–${b} ${label}`, { amountMode: 'random', randomAmountMin: a, randomAmountMax: b, dexType }, { world, wallets: 5 })
add('wallets per batch 2 (batch trade settings)', { amountMode: 'random', randomAmountMin: 1, randomAmountMax: 2 }, { wallets: 5, batchSize: 2 })
add('loop count, threads, delay, order: ignored by Pancake', { loopCount: 3, threads: 2, randomDelay: true, delayMin: 5, delayMax: 9, walletExecutionOrder: 'random' })
add('no pool at all (auto)', { dexType: 'pancake_auto' }, { world: { v2: 0n, v3: 0n } })
add('auto: V3 send fails → V2', { dexType: 'pancake_auto' }, { world: { v3: 3n, reject: ['exactInputSingle', 'execution aborted'] } })
add('auto: insufficient funds → no fallback', { dexType: 'pancake_auto' }, { world: { v3: 3n, reject: ['exactInputSingle', 'insufficient funds for gas * price + value'] } })
add('swap reverts on chain', {}, { world: { receipts: 'revert' } })
add('swap not confirmed in time', {}, { world: { receipts: 'missing' } })
// refused by both
for (const amountMode of ['all', 'randomPercent', 'keepFixed']) add(`refused: amount mode ${amountMode}`, { amountMode })
add('refused: fixed amount missing', { fixedAmount: undefined })
add('refused: no target token', { toToken: '' })
add('refused: no source token', { fromToken: '' })
// refused by nox-tools only; Robots starts these. On a real chain no swap can succeed: 0xEeee… is not a contract
// (the fixture quotes it anyway) and a native → wrapped native path has no pool.
add('nox refuses: 0 – 0', { amountMode: 'random', randomAmountMin: 0, randomAmountMax: 0 })
add('nox refuses: target is the native coin', { toToken: NATIVE })
add('nox refuses: target is the wrapped native coin', { toToken: WETH[56] })

const worldOf = (s) => {
  const { reject, ...rest } = s.world
  const tokens = { [TOKEN]: { symbol: 'TST', decimals: 18 }, [USDT.toLowerCase()]: { symbol: 'USDT', decimals: 18 }, [WETH[s.chainId].toLowerCase()]: { symbol: 'WETH', decimals: 18 } }
  return { chainId: s.chainId, tokens, ...(reject ? { sendError: (tx) => (tx.functionName === reject[0] ? reject[1] : null) } : {}), ...rest }
}
const walletsOf = (s) => Array.from({ length: s.wallets }, (_, i) => walletOf(i))
/** Per wallet, in order: function and hash (keccak of the raw bytes) of every signed transaction. */
const summarize = (s, w) => walletsOf(s).map(({ address }) => w.raw.filter((r) => r.from === address.toLowerCase()).map((r) => `${r.tx.functionName} ${r.hash}`))

// ---- nox-tools ----------------------------------------------------------------------------------
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const load = (p) => vite.ssrLoadModule(p)
const [ct, run, dex, walletsMod] = await Promise.all(['/src/lib/ctswap/settings.ts', '/src/lib/batchtrade/run.ts', '/src/lib/batchtrade/dex.ts', '/src/lib/batchtrade/wallets.ts'].map(load))
const viem = await import('viem')
const chains = await import('viem/chains')
const CHAIN = { 56: chains.bsc, 1: chains.mainnet, 97: chains.bscTestnet }

async function runNox(s) {
  const c = { ...ct.DEFAULT_CT_SWAP, ...s.config }
  const problem = ct.pancakeProblem(c, s.chainId)
  if (problem) return { started: false, tx: summarize(s, { raw: [] }), raw: [], rows: [] }
  // Wallets go through the page's key import, so the addresses are the derived ones.
  const wallets = walletsMod.parseWallets(walletsOf(s).map((w) => w.privateKey).join('\n')).added
  const rows = new Map()
  const { w } = await inWorld(worldOf(s), () =>
    run.runBatchTrade(
      {
        publicClient: viem.createPublicClient({ chain: CHAIN[s.chainId], transport: viem.http(), batch: { multicall: true } }),
        transport: viem.http(),
        chainId: s.chainId,
        selector: new dex.DexSelector(),
        shouldStop: () => false,
        onRow: (r) => rows.set(r.id, r),
      },
      wallets,
      'buy',
      ct.toBatchTrade(c, s.batchSize),
      'r',
    ),
  )
  return { started: true, tx: summarize(s, w), raw: w.raw, rows: [...rows.values()] }
}

// ---- Robots (unmodified page component) ---------------------------------------------------------
const HOOKS = `
const R = () => globalThis.__robots
const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
const cell = (init) => { const r = R(); const i = r.i++; return (r.cells[i] ??= init()) }
export const useState = (v) => { const c = cell(() => { const c = { v: typeof v === 'function' ? v() : v }; c.set = (n) => { const x = typeof n === 'function' ? n(c.v) : n; if (!Object.is(x, c.v)) { c.v = x; R().dirty = true } }; return c }); return [c.v, c.set] }
export const useRef = (v) => cell(() => ({ current: v }))
export const useMemo = (f, d) => { const c = cell(() => ({})); if (!same(c.d, d)) { c.v = f(); c.d = d } return c.v }
export const useCallback = (f, d) => useMemo(() => f, d)
export const useEffect = (f, d) => { const c = cell(() => ({})); if (!same(c.d, d)) { c.d = d; R().effects.push(() => { c.off?.(); c.off = f() }); R().cleanups.add(c) } }
export const Fragment = 'Fragment'
export default {}
`
async function loadRobots() {
  const arco = ['Card', 'Input', 'Button', 'Space', 'Typography', 'InputNumber', 'Alert', 'Table', 'Modal', 'Radio', 'Tag', 'Tooltip', 'Drawer', 'Timeline', 'Avatar']
  const icons = ['Import', 'PlayArrow', 'Settings', 'Delete', 'Refresh', 'Check', 'Close', 'InfoCircle', 'History', 'Copy', 'Swap']
  const jsx = 'const j=(type,props)=>({type,props});export const jsx=j,jsxs=j,jsxDEV=j;export const Fragment="Fragment"'
  const stubs = {
    react: HOOKS,
    'react/jsx-runtime': jsx,
    'react/jsx-dev-runtime': jsx,
    wagmi: 'export const usePublicClient=()=>globalThis.__robots.client',
    '@arco-design/web-react': `${arco.map((n) => `export const ${n}=Object.assign(()=>null,{Title:"Title",Text:"Text",Search:"Search",Group:"Group",Item:"Item"})`).join(';')};export const Grid={Row:"Row",Col:"Col"};const say=(k)=>(m)=>globalThis.__robots.messages.push(k+": "+m);export const Message={info:say("info"),success:say("success"),warning:say("warning"),error:say("error")}`,
    '@arco-design/web-react/icon': icons.map((n) => `export const Icon${n}="Icon${n}"`).join(';'),
    '@/hooks/useWalletStorage': 'export const useWalletStorage=()=>({walletGroups:[]})',
    '@/hooks/wallet/useRealChainID': 'export default ()=>globalThis.__robots.chainId',
    '../wallet/useRealChainID': 'export default ()=>globalThis.__robots.chainId',
    '@/hooks/wallet/useCurrentChain': 'const c={rpcUrls:["https://rpc.fixture.invalid"],nativeCurrency:{symbol:"BNB"}};export default ()=>c',
    '../useBatchTradeConfig': 'export const useBatchTradeConfig=()=>({config:{batchSize:globalThis.__robots.batchSize}})',
    '@/components/Wallet/CTWalletImportModal': 'export default "ImportModal"',
    // ethers would open its own connection; the decimals only matter for display on the Pancake routes.
    '@/utils/tokenInfo': 'export const fetchTokenInfoWithCache=async(_,address)=>({symbol:"TST",name:"Test",address,decimals:18})',
    // Never load the OKX client: it contains Robots credentials.
    '@/api/okx/okxDexAPI': `export const okxDexAPI={};export const OKX_NATIVE_TOKEN="${NATIVE}"`,
  }
  const server = await createServer({
    configFile: false,
    root: resolve(ROBOTS_SRC, '..'),
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    ssr: { noExternal: ['react', 'wagmi', '@arco-design/web-react'] },
    appType: 'custom',
    logLevel: 'error',
    cacheDir: resolve('node_modules/.vite-robots-ct'),
    optimizeDeps: { noDiscovery: true },
    css: { postcss: {} },
    esbuild: { jsx: 'automatic' },
    plugins: [
      {
        name: 'robots-stubs',
        enforce: 'pre',
        // Vite applies the alias first, so "@/x" arrives here as an absolute path.
        resolveId: (id) => {
          const name = id.startsWith(ROBOTS_SRC) ? '@' + id.slice(ROBOTS_SRC.length) : id
          return stubs[name] ? '\0stub:' + name : null
        },
        load: (id) => (id.startsWith('\0stub:') ? stubs[id.slice(6)] : /\/api\/okx\//.test(id) ? Promise.reject(new Error('OKX client must not be loaded')) : null),
      },
    ],
    resolve: { alias: { '@': ROBOTS_SRC } },
  })
  const req = createRequire(resolve(ROBOTS_SRC, '../package.json'))
  const esm = (id) => import(pathToFileURL(req.resolve(id)).href.replace('/_cjs/', '/_esm/'))
  const [rViem, rChains] = [await esm('viem'), await esm('viem/chains')]
  const page = (await server.ssrLoadModule(resolve(ROBOTS_SRC, 'pages/tools/ctswap/index.tsx'))).default
  const { dexSelector } = await server.ssrLoadModule(resolve(ROBOTS_SRC, 'services/dex/DexSelector.ts'))
  return { server, rViem, rChain: { 56: rChains.bsc, 1: rChains.mainnet, 97: rChains.bscTestnet }, page, dexSelector }
}

/** First element (depth first through all props) that satisfies `test`. */
function findNode(node, test) {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findNode(n, test)
      if (hit) return hit
    }
    return null
  }
  if (!node || typeof node !== 'object' || !node.props) return null
  return test(node) ? node : findNode(Object.values(node.props), test)
}
const textOf = (n) => (Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf(n.props?.children) : typeof n === 'string' ? n : '')

async function runRobots(R, s) {
  const store = new Map([['ct-swap-config', JSON.stringify(s.config)]])
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
  const { w, out } = await inWorld(worldOf(s), async () => {
    const state = (globalThis.__robots = {
      client: R.rViem.createPublicClient({ chain: R.rChain[s.chainId], transport: R.rViem.http(), batch: { multicall: true } }),
      chainId: s.chainId,
      batchSize: s.batchSize,
      messages: [],
      cells: [],
      effects: [],
      cleanups: new Set(),
      i: 0,
      dirty: false,
    })
    R.dexSelector.clearBatchCache()
    let tree
    const settle = async () => {
      do {
        state.dirty = false
        state.i = 0
        tree = R.page()
        for (const f of state.effects.splice(0)) f()
        await new Promise((r) => real.timeout(r, 0))
      } while (state.dirty)
    }
    const click = async (label) => {
      await findNode(tree, (n) => n.props.onClick && textOf(n.props.children).trim() === label).props.onClick()
      await settle()
    }
    await settle()
    await findNode(tree, (n) => n.type === 'ImportModal').props.onImport(walletsOf(s))
    await settle()
    await click('查询余额')
    const before = state.messages.length
    await click('开始交易')
    const messages = state.messages.slice(before)
    const table = findNode(tree, (n) => Array.isArray(n.props.columns))
    const records = table.props.data.reduce((n, x) => n + (x.executionRecords?.length ?? 0), 0)
    for (const c of state.cleanups) c.off?.()
    return { started: messages.some((m) => m.includes('批量交易已完成')), records, saved: JSON.parse(store.get('ct-swap-config')) }
  })
  return { started: out.started, tx: summarize(s, w), records: out.records, saved: out.saved }
}

// ---- compare ------------------------------------------------------------------------------------
let golden
if (ROBOTS_SRC) {
  const R = await loadRobots()
  const live = {}
  for (const s of scenarios) {
    const { saved, ...rest } = await runRobots(R, s)
    void saved
    live[s.name] = rest
  }
  const defaults = (await runRobots(R, { ...scenarios[0], config: {}, wallets: 1 })).saved
  await R.server.close()
  golden = JSON.parse(JSON.stringify({ source: 'CartelAI/robots-frontend 71067c4 src/pages/tools/ctswap', defaults, scenarios: live }))
  if (process.env.WRITE_GOLDEN) await writeFile(GOLDEN, JSON.stringify(golden, null, 1) + '\n')
  record('golden file equals a live run of the Robots page', JSON.stringify(JSON.parse(await readFile(GOLDEN, 'utf8'))) === JSON.stringify(golden))
}
golden ??= JSON.parse(await readFile(GOLDEN, 'utf8'))
record(`golden covers all ${scenarios.length} scenarios`, Object.keys(golden.scenarios).join('|') === scenarios.map((s) => s.name).join('|'))

let txCount = 0
const diffs = []
const wrong = []
const only = []
for (const s of scenarios) {
  const nox = await runNox(s)
  const robots = golden.scenarios[s.name]
  if (s.name.startsWith('nox refuses')) {
    only.push({ name: s.name, ok: !nox.started && robots.started, robotsTx: robots.tx.flat().length })
    continue
  }
  txCount += nox.tx.flat().length
  if (nox.started !== robots.started || JSON.stringify(nox.tx) !== JSON.stringify(robots.tx)) diffs.push({ name: s.name, nox: { started: nox.started, tx: nox.tx }, robots })
  for (const { from, tx } of nox.raw) {
    const row = nox.rows.find((r) => r.address === from)
    const to = tx.functionName === 'exactInputSingle' ? tx.args[0].recipient : tx.args[2]
    if (tx.value !== viem.parseEther(row.inputAmount) || to.toLowerCase() !== from) wrong.push({ name: s.name, from, to, value: tx.value })
  }
}
record(`T2 signed transactions identical to Robots, byte for byte (${scenarios.length - only.length} scenarios, ${txCount} transactions)`, txCount > 250 && diffs.length === 0, diffs.slice(0, 3))
record('every swap: value = entered amount in the native coin, recipient = address of the signing key', wrong.length === 0, wrong.slice(0, 3))
record('refused by both: other amount modes, missing amount or token; nothing sent', scenarios.filter((s) => s.name.startsWith('refused')).every((s) => !golden.scenarios[s.name].started && golden.scenarios[s.name].tx.flat().length === 0))
record('refused by nox-tools only: zero amount, native or wrapped native as target', only.length === 3 && only.every((o) => o.ok), only)
const kinds = new Set(scenarios.filter((s) => !s.name.startsWith('nox refuses')).flatMap((s) => golden.scenarios[s.name].tx.flat().map((t) => t.split(' ')[0])))
record('coverage: V2 and V3 swap; Pancake never approves (always pays the native coin)', [...kinds].sort().join() === 'exactInputSingle,swapExactETHForTokens', [...kinds])
record('finding (Robots): the first Pancake run never reaches its result column (0 records for sent swaps)', Object.values(golden.scenarios).every((s) => s.records === 0) && txCount > 0)

// ---- ct-swap-config -----------------------------------------------------------------------------
record('T2 ct-swap-config defaults equal Robots', JSON.stringify(ct.DEFAULT_CT_SWAP) === JSON.stringify(golden.defaults), golden.defaults)
{
  const store = new Map()
  globalThis.window = { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } }
  const patch = { toToken: TOKEN, dexType: 'pancake_v3', loopCount: 7, customRpc: 'https://rpc.example' }
  store.set('nox-tools.ct_swap_config', JSON.stringify(patch))
  const merged = ct.loadCtSwapConfig()
  record('T2 saved settings merge over defaults', JSON.stringify(merged) === JSON.stringify({ ...golden.defaults, ...patch }))
  ct.saveCtSwapConfig(merged)
  record('T2 save → load round trip under nox-tools.ct_swap_config only', [...store.keys()].join() === 'nox-tools.ct_swap_config' && JSON.stringify(ct.loadCtSwapConfig()) === JSON.stringify(merged))
  store.set('nox-tools.ct_swap_config', '{broken')
  record('T2 unreadable settings fall back to defaults', JSON.stringify(ct.loadCtSwapConfig()) === JSON.stringify(ct.DEFAULT_CT_SWAP))
  delete globalThis.window
  const full = { ...ct.DEFAULT_CT_SWAP, amountMode: 'random', randomAmountMin: 0.5, randomAmountMax: 2, randomDelay: true, gasPriceMode: 'fixed', gasPriceFixed: '2.5' }
  const form = ct.toCtForm(full)
  record('T2 settings form round trip changes nothing', Object.keys(ct.validateCtForm(form)).length === 0 && JSON.stringify({ ...full, ...ct.fromCtForm(form) }) === JSON.stringify(full))
  const bad = { fixedAmount: ['', '0', '-1', 'x', '0.0000001'], slippage: ['', '0', '51', '1.25', 'x'], gasPriceFixed: ['', '0', '1001', '0.25'], gasLimitFixed: ['', '20999', '10000001', '1.5'], loopCount: ['0', '1001', ''], threads: ['0', '51', ''], delayMin: ['-1', '301'], delayMax: ['', '301'], customRpc: ['rpc.example', 'ftp://x', 'javascript:1'] }
  const missed = Object.entries(bad).flatMap(([k, vs]) => vs.filter((v) => !ct.validateCtForm({ ...form, amountMode: 'fixed', [k]: v })[k]).map((v) => `${k}=${v}`))
  record('settings form rejects values outside the Robots ranges', missed.length === 0, missed)
}

// ---- NV-248: address is derived from the key, never cut out of it ---------------------------------
{
  const keys = Array.from({ length: 50 }, (_, i) => keyOf(i, 'ctswap address'))
  const forms = [(k) => k, (k) => k.slice(2), (k) => `${privateKeyToAccount(k).address} ${k}`, (k) => `${k},${privateKeyToAccount(k).address}`]
  const bad = keys.flatMap((k) => forms.map((f) => walletsMod.parseWallets(f(k)).added)).filter((a) => a.length !== 1 || a[0].address !== privateKeyToAccount(a[0].privateKey).address.toLowerCase() || a[0].privateKey.includes(a[0].address.slice(2)))
  record('NV-248 pasted keys: address derived from the key in all four line formats (deliberate difference from Robots)', bad.length === 0)
}

await vite.close()
finish()
process.exit() // viem keeps polling the never-confirmed fixture swap
