/* global Response */
// NV-251: the Sui coin modules give the same results as the source tool (CartelAI/adapt-sui-service
// source/sui-drop-static @ 0b2f673): checks, Move source, compiled bytecode, publish transaction, stored records.
//
// Expected values: e2e/sui-coin-golden.json, written by running the unmodified source modules and its compiler worker:
//   SUI_SRC=/path/to/sui-drop-static WRITE_GOLDEN=1 node e2e/parity-sui-coin.mjs
// With SUI_SRC but without WRITE_GOLDEN the source runs live and the golden file is checked against it too.
// Every transaction goes to the in-memory node in sui-node.mjs. Keys are derived there and never funded.
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { recorder } from './lib.mjs'
import { attempt, env, hash, inNode, loader, reset, sleep, until } from './sui-env.mjs'
import { PUBLISHED, createNode, describePublish, testKey } from './sui-node.mjs'

const GOLDEN = new URL('./sui-coin-golden.json', import.meta.url)
const SRC = process.env.SUI_SRC ? resolve(process.env.SUI_SRC) : ''
const { record, finish } = recorder()
const KEY = 'nox-tools.sui_coin_record'

const app = await loader()
const [meta, build, planMod, run, dispersePlan, disperseRun, submit] = await app.load(['coin/metadata.ts', 'coin/build.ts', 'coin/plan.ts', 'coin/run.ts', 'disperse/plan.ts', 'disperse/run.ts', 'submit.ts'].map((p) => `/src/lib/sui/${p}`))
env.limitMs = submit.WAIT_LIMIT_MS
const snapshots = JSON.parse(await readFile(new URL('../public/sui-compiler/coin-framework.json', import.meta.url), 'utf8'))
// The compiler takes seconds per contract: each side compiles a given source once.
const cached = (run) => {
  const done = new Map()
  return (text) => done.get(text) ?? done.set(text, run(text)).get(text)
}
let compiles = 0
const compileOnce = cached((text) => build.buildCoin(text, snapshots))
const compile = (text) => {
  compiles++
  return compileOnce(text)
}

// ---- source tool: engine.ts with its real compiler worker -----------------------------------------
let source = null
if (SRC) {
  const vs = await loader(SRC)
  const [coin, engine] = await vs.load(['/src/coin.ts', '/src/engine.ts'])
  // The worker file as it is, except that its absolute site path becomes the package's file path.
  const lite = join(SRC, 'node_modules/@zktx.io/sui-move-builder/dist/lite')
  const text = (await readFile(join(SRC, 'web/compiler-worker.js'), 'utf8')).replace("'/compiler/index.js'", JSON.stringify(pathToFileURL(join(lite, 'index.js')).href))
  const copy = new URL('./.source-worker.mjs', import.meta.url)
  const site = 'http://source.test'
  const files = { '/coin-framework.json': join(SRC, 'resources/coin-framework.json'), '/compiler/sui_move_wasm_bg.wasm': join(lite, 'sui_move_wasm_bg.wasm') }
  globalThis.self = { location: { origin: site } }
  await writeFile(copy, text)
  try {
    await import(copy.href)
  } finally {
    await rm(copy)
  }
  const onmessage = globalThis.self.onmessage
  const siteFetch = async (url) => new Response(await readFile(files[new URL(String(url), site).pathname]), { headers: { 'content-type': String(url).endsWith('.wasm') ? 'application/wasm' : 'application/json' } })
  const answer = cached(async (text) => {
    let reply
    globalThis.self.postMessage = (data) => (reply = data)
    const before = globalThis.fetch
    globalThis.fetch = siteFetch
    await onmessage({ data: { source: text } }).finally(() => (globalThis.fetch = before))
    return reply
  })
  globalThis.Worker = class {
    postMessage({ source }) {
      void answer(source).then((data) => this.onmessage({ data }))
    }
    terminate() {}
  }
  source = { validate: coin.validateMetadata, coinSource: coin.coinSource, api: engine.api, close: vs.close }
}

// ---- cases ----------------------------------------------------------------------------------------
const K = { ed: testKey(11), k1: testKey(12, 'Secp256k1') }
const base = { name: 'My Token', symbol: 'MYT', moduleName: 'token', typeName: 'TOKEN', decimals: '9', initialSupply: '1000000', description: '', iconUrl: '', freezeMetadata: true }
const long = (n, c = 'a') => c.repeat(n)
const metaCases = {
  basic: {},
  'spaces around': { name: '  My Token ', symbol: ' MYT ', initialSupply: ' 1 ', description: '  text\r\n more ' },
  'no optional fields': { moduleName: undefined, typeName: undefined, description: undefined, iconUrl: undefined },
  'keep metadata': { freezeMetadata: false },
  'freeze not chosen': { freezeMetadata: 'true' },
  'name empty': { name: ' ' },
  'name 128 bytes': { name: long(128) },
  'name 129 bytes': { name: long(129) },
  'name 43 Chinese characters': { name: long(43, '币') },
  'name with quotes, emoji and Move code': { name: '"; } fun x() { // 🚀 \\' },
  'name not text': { name: 5 },
  'symbol empty': { symbol: '' },
  'symbol lower case': { symbol: 'myt' },
  'symbol digit first': { symbol: '1MYT' },
  'symbol 16': { symbol: long(16, 'A') },
  'symbol 17': { symbol: long(17, 'A') },
  'symbol hyphen': { symbol: 'MY-T' },
  'symbol Chinese': { symbol: '币' },
  'module custom': { moduleName: 'my_coin2', typeName: 'MY_COIN2' },
  'module 64': { moduleName: long(64), typeName: long(64, 'A') },
  'module 65': { moduleName: long(65), typeName: long(65, 'A') },
  'module upper case': { moduleName: 'Token', typeName: 'TOKEN' },
  'module digit first': { moduleName: '1token', typeName: '1TOKEN' },
  'module underscore first': { moduleName: '_token', typeName: '_TOKEN' },
  'module empty': { moduleName: '' },
  'type differs': { typeName: 'OTHER' },
  'type lower case': { typeName: 'token' },
  ...Object.fromEntries('module script fun struct enum use public native friend const let mut if else loop while return abort break continue move copy true false as has acquires entry macro match type for spec invariant Self self vector coin sui init package'.split(' ').map((w) => [`module name ${w}`, { moduleName: w, typeName: w.toUpperCase() }])),
  ...Object.fromEntries(['0', '18', '19', '-1', '1.5', '', 'x', 6, null].map((d) => [`decimals ${JSON.stringify(d)}`, { decimals: d, initialSupply: '1' }])),
  ...Object.fromEntries(['0', '-1', '1.5', '0.000000001', '0.0000000001', '18446744073.709551615', '18446744073.709551616', '1,000', '1e3', '01', '', long(81, '1')].map((v) => [`supply ${v.slice(0, 24)}`, { initialSupply: v }])),
  'description 2048 bytes': { description: long(2048) },
  'description 2049 bytes': { description: long(2049) },
  'description Chinese, CRLF': { description: '第一行\r\n第二行' },
  ...Object.fromEntries(['https://example.com/a.png', 'ipfs://bafy/a.png', 'http://example.com/a.png', 'data:image/png;base64,AA', 'javascript:alert(1)', 'example.com/a.png', 'https://例子.测试/图.png', ' https://example.com/a.png ', `https://example.com/${long(2048)}`].map((u) => [`icon ${u.slice(0, 32)}`, { iconUrl: u }])),
}
const compileCases = ['basic', 'keep metadata', 'name with quotes, emoji and Move code', 'module custom', 'module 64', 'supply 18446744073.709551615', 'description Chinese, CRLF', 'icon ipfs://bafy/a.png', 'decimals "0"', 'decimals "18"', 'description 2048 bytes', 'module name coin', 'module name sui', 'module name init', 'module name package']
const form = { ...base, privateKey: K.ed.privateKey, network: 'testnet', rpcUrl: 'https://rpc.fixture.invalid/path' }
const prepareCases = {
  basic: {},
  'network unknown': { network: 'localnet' },
  'rpc http': { rpcUrl: 'http://rpc.fixture.invalid' },
  'rpc with query': { rpcUrl: 'https://rpc.fixture.invalid/?k=1' },
  'key empty': { privateKey: '' },
  'key invalid': { privateKey: 'suiprivkey1invalid-secret' },
  'network before key before name': { network: 'x', privateKey: '', name: '' },
  'key before name': { privateKey: '', name: '' },
  secp256k1: { privateKey: K.k1.privateKey },
  mainnet: { network: 'mainnet' },
}
const runCases = {
  success: {},
  'metadata kept, custom module, icon': { form: { freezeMetadata: false, moduleName: 'my_coin2', typeName: 'MY_COIN2', iconUrl: 'ipfs://bafy/a.png', decimals: '6', initialSupply: '12.5' } },
  'secp256k1 account': { form: { privateKey: K.k1.privateKey } },
  'fails on chain': { node: { execute: () => 'failed' } },
  'times out': { node: { execute: () => 'timeout' } },
  'connection lost': { node: { execute: () => 'drop' } },
  'cannot be built': { node: { simulate: () => 'failed' } },
  'node unreachable while building': { node: { simulate: () => 'drop' } },
  'no objects in the answer': { node: { execute: () => 'no-package' } },
}
const EXPECT = {
  success: 'success / 1',
  'metadata kept, custom module, icon': 'success / 1',
  'secp256k1 account': 'success / 1',
  'fails on chain': 'failed / 1',
  'times out': 'unknown / 1',
  'connection lost': 'unknown / 1',
  'cannot be built': 'failed / 0',
  'node unreachable while building': 'failed / 0',
  'no objects in the answer': 'success / 1',
}

// ---- runners --------------------------------------------------------------------------------------
const strip = (p) => p && { ...p, id: '', createdAt: '' }
/** `reason` (NV-275) is the only field the source does not have; it is checked on its own below. */
const withoutReason = ({ reason, ...record }) => (void reason, record)
const outcome = (node, final) => ({
  sent: node.executed.map((e) => ({ tx: hash(Buffer.from(e.bytes).toString('hex')), signature: hash(e.signature), digest: e.digest, url: e.baseUrl })),
  calls: node.calls.slice().sort().join(' '),
  writes: env.writes.map(([, v]) => JSON.parse(v)).map((r) => [r.status, r.digest ? 'digest' : '', r.coinType ?? '', r.error ?? ''].join('|')),
  final: strip(withoutReason(final)),
})
const asError = (p) => p.then((ok) => ({ ok }), (e) => ({ error: e.message }))

async function startNox(c) {
  reset()
  const node = createNode(c.node)
  const d = { ...form, ...c.form }
  const plan = await planMod.prepareCoin(d, compile)
  await inNode(node, async () => {
    await run.startPublish(plan, d.privateKey)
    await until(() => plan.record.status !== 'publishing' && !env.listeners.has('beforeunload'))
  })
  return { node, plan }
}
const noxSide = {
  validate: meta.validateMetadata,
  coinSource: meta.coinSource,
  prepare: (d) => asError(planMod.prepareCoin(d, compile).then((p) => strip(p.record))),
  run: async (c) => {
    const { node } = await startNox(c)
    // The network check (NV-254) is the only difference from the source: one GetServiceInfo before everything else.
    const [first, ...calls] = node.calls
    if (first !== 'GetServiceInfo') throw new Error(`the first request must be the network check, got ${first}`)
    return outcome({ ...node, calls }, JSON.parse(env.storage.get(KEY)))
  },
}
const sourceSide = source && {
  ...source,
  prepare: (d) => asError(source.api('/api/coin/prepare', d).then(strip)),
  run: async (c) => {
    reset()
    const node = createNode(c.node)
    const d = { ...form, ...c.form }
    const p = await source.api('/api/coin/prepare', d)
    await inNode(node, async () => {
      await source.api('/api/coin/publish', { id: p.id, privateKey: d.privateKey })
      await until(async () => (await source.api('/api/coin/plans/' + p.id)).status !== 'publishing')
      await sleep(5)
    })
    return outcome(node, JSON.parse(env.storage.get('sui-drop-public-records-v1')))
  },
}
async function collect(side) {
  const out = { metadata: {}, sources: {}, prepare: {}, runs: {} }
  for (const [name, patch] of Object.entries(metaCases)) {
    const r = attempt(() => side.validate({ ...base, ...patch }))
    out.metadata[name] = r
    if (r.ok) out.sources[name] = hash(side.coinSource(r.ok))
  }
  for (const [name, patch] of Object.entries(prepareCases)) out.prepare[name] = await side.prepare({ ...form, ...patch })
  for (const [name, c] of Object.entries(runCases)) out.runs[name] = await side.run(c)
  return out
}
/** Bytecode as the source worker posts it back, by hash. */
const compiled = async (side, compileText) => {
  const out = {}
  for (const name of compileCases) out[name] = await asError(compileText(side.coinSource(side.validate({ ...base, ...metaCases[name] }))).then((r) => ({ modules: r.modules.map(hash), dependencies: r.dependencies })))
  return out
}

if (source) {
  const viaWorker = (text) =>
    new Promise((ok, no) => {
      const w = new globalThis.Worker()
      w.onmessage = ({ data }) => (data.error ? no(new Error(data.error)) : ok(data))
      w.postMessage({ source: text })
    })
  const live = { ...(await collect(sourceSide)), bytecode: await compiled(source, viaWorker) }
  const text = JSON.stringify(live, null, 1) + '\n'
  if (process.env.WRITE_GOLDEN) await writeFile(GOLDEN, text)
  else record('golden file equals the live source tool 0b2f673', text === (await readFile(GOLDEN, 'utf8')))
  record('the packaged framework is the source file', (await readFile(join(SRC, 'resources/coin-framework.json'))).equals(await readFile(new URL('../public/sui-compiler/coin-framework.json', import.meta.url))))
  await source.close()
}

// ---- parity ---------------------------------------------------------------------------------------
const golden = JSON.parse(await readFile(GOLDEN, 'utf8'))
const nox = JSON.parse(JSON.stringify({ ...(await collect(noxSide)), bytecode: await compiled(noxSide, compile) }))
const LABEL = { metadata: 'field checks (values or message)', sources: 'Move source', prepare: 'preview record, order of checks', bytecode: 'compiled bytecode and dependencies' }
for (const [part, label] of Object.entries(LABEL)) {
  const keys = Object.keys(golden[part])
  const diff = keys.filter((k) => JSON.stringify(golden[part][k]) !== JSON.stringify(nox[part][k]))
  record(`${label}: ${keys.length} cases equal the source`, diff.length === 0 && keys.length === Object.keys(nox[part]).length, diff.slice(0, 5).map((k) => [k, golden[part][k], nox[part][k]]))
}
for (const [name, want] of Object.entries(golden.runs)) {
  const got = nox.runs[name]
  const diff = Object.keys(want).filter((k) => JSON.stringify(want[k]) !== JSON.stringify(got[k]))
  record(`run “${name}”: signed transaction, requests, stored states and record equal the source`, diff.length === 0, diff.map((k) => ({ k, want: want[k], got: got[k] })))
}
// Equal results prove nothing if both sides stop early: outcomes are also stated here.
{
  const got = Object.fromEntries(Object.entries(nox.runs).map(([k, r]) => [k, `${r.final.status} / ${r.sent.length}`]))
  record('runs reach the intended outcome (status / transactions sent)', JSON.stringify(got) === JSON.stringify(EXPECT), got)
  const ok = Object.values(nox.bytecode).filter((r) => r.ok?.modules.length === 1 && r.ok.dependencies.length > 0).length
  record('compile cases really compile', ok >= 11, Object.entries(nox.bytecode).map(([k, r]) => `${k}: ${r.error ?? 'ok'}`))
}
{
  const { node, plan } = await startNox({})
  const [tx] = await Promise.all(node.executed.map(describePublish))
  record('decoded transaction: the compiled module, UpgradeCap to the sender, signed by the sender', tx.commands === 'Publish,TransferObjects' && JSON.stringify([tx.modules, tx.dependencies.map(BigInt).join()]) === JSON.stringify([plan.compiled.modules, plan.compiled.dependencies.map(BigInt).join()]) && tx.upgradeCapTo === K.ed.address && tx.sender === K.ed.address && tx.signedBySender)
  const r = JSON.parse(env.storage.get(KEY))
  record('record: package, coin type, TreasuryCap, metadata, UpgradeCap', r.packageId === PUBLISHED.package && r.coinType === `${PUBLISHED.package}::token::TOKEN` && r.treasuryCap === PUBLISHED.treasury && r.metadataId === PUBLISHED.metadata && r.upgradeCap === PUBLISHED.upgrade, r)
  record('no stored value contains the key (suiprivkey, hex, base64)', env.writes.length > 0 && env.writes.every(([k, v]) => k === KEY && ![K.ed.privateKey, K.ed.privateKey.slice(12, 40), K.ed.hex, Buffer.from(K.ed.hex, 'hex').toString('base64')].some((s) => v.includes(s))))
  const n = node.executed.length
  record('the same plan cannot be published twice', /已执行/.test((await asError(run.startPublish(plan, K.ed.privateKey))).error) && node.executed.length === n)
}

// ---- refusals before anything is stored, signed or sent -------------------------------------------
const plan = await planMod.prepareCoin(form, compile)
const refused = async (name, want, { key = form.privateKey, node: options, setup = () => {}, calls = '' } = {}) => {
  reset()
  env.storage.set(KEY, '{"earlier":"record"}')
  setup()
  const node = createNode(options)
  const { error } = await inNode(node, () => asError(run.startPublish(plan, key)))
  record(`refused: ${name}; nothing sent, earlier record kept, plan still valid`, want.test(error ?? '') && node.executed.length === 0 && node.calls.join() === calls && env.storage.get(KEY) === '{"earlier":"record"}' && plan.record.status === 'ready' && !env.listeners.has('beforeunload'), [error, node.calls])
}
await refused('another key than previewed', /不一致/, { key: K.k1.privateKey })
await refused('another tab is disperse-sending', /另一个标签页/, { setup: () => (env.lockHeld = 'disperse') })
await refused('node on mainnet', /属于 Mainnet/, { node: { chain: 'mainnet' }, calls: 'GetServiceInfo' })
await refused('node unreachable', /无法确认/, { node: { chain: 'drop' }, calls: 'GetServiceInfo' })
await refused('storage refused', /无法保存/, { setup: () => (env.failSave = () => true), calls: 'GetServiceInfo' })
{
  const before = compiles
  const e = await asError(planMod.prepareCoin({ ...form, symbol: '' }, compile))
  record('invalid input never reaches the compiler', /符号/.test(e.error) && compiles === before)
  const remote = await asError(build.buildCoin(meta.coinSource(meta.validateMetadata(base)), { 'sui-framework': snapshots['sui-framework'] }))
  record('a missing framework package fails instead of being downloaded', /合约编译失败|未知依赖/.test(remote.error), remote)
}

// ---- wait limit, late answers, reasons (NV-275) ---------------------------------------------------
{
  const start = async (options, limitAfter = null) => {
    reset()
    env.limitAfter = limitAfter
    const node = createNode(options)
    const p = await planMod.prepareCoin(form, compile)
    await inNode(node, async () => {
      await run.startPublish(p, form.privateKey)
      await until(() => p.record.status !== 'publishing' && !env.listeners.has('beforeunload'))
    })
    return { node, r: JSON.parse(env.storage.get(KEY)) }
  }
  const late = async (node) => {
    const [n, saved] = [env.writes.length, env.storage.get(KEY)]
    await inNode(node, async () => {
      node.release()
      await sleep(60)
    })
    return env.writes.length === n && env.storage.get(KEY) === saved
  }
  {
    const { node, r } = await start({ simulate: () => 'held' }, 40)
    record('A1 limit while building: 发布失败, not sent, no digest', r.status === 'failed' && !r.digest && node.executed.length === 0 && /60 秒.*没有发送/.test(r.reason), r)
    record('A2 late answer to the build: not sent, nothing stored', (await late(node)) && node.executed.length === 0)
  }
  for (const answer of ['held', 'held-failed']) {
    const { node, r } = await start({ execute: () => answer }, 40)
    record(`A1 limit after sending (${answer}): unknown with digest, sent once`, r.status === 'unknown' && r.digest === node.executed[0].digest && node.executed.length === 1 && /60 秒/.test(r.reason), r)
    record(`A2 late answer after sending (${answer}): stays unknown`, (await late(node)) && node.executed.length === 1)
  }
  const reason = async (options) => (await start(options)).r.reason ?? ''
  record('A3 reasons: Gas, connection, on-chain failure; none on success', (await reason({ simulate: () => ({ failed: { description: 'Insufficient Gas.' } }) })).startsWith('SUI 不足以支付 Gas') && (await reason({ simulate: () => 'drop' })).includes('连不上 RPC 节点') && (await reason({ execute: () => 'failed' })).includes('链上返回：MoveAbort') && (await reason({})) === '')
}

// ---- one lock, two tools --------------------------------------------------------------------------
{
  const seed = { kind: 'coin', id: 'x', sender: K.ed.address, walletMode: 'custom', network: 'testnet', rpcUrl: form.rpcUrl, metadata: base, status: 'publishing', createdAt: '' }
  const look = async (lockHeld) => {
    reset()
    env.lockHeld = lockHeld
    env.storage.set(KEY, JSON.stringify(seed))
    run.coinRecords.show(null) // forget what this page wrote
    const { coinRecords } = run
    const off = coinRecords.subscribe(() => {})
    // A store that has written in this page keeps its own view; the storage event makes it read again.
    env.listeners.get('storage')({ key: KEY })
    await sleep(20)
    const view = coinRecords.getSnapshot()
    off()
    return `${view.place} ${view.record?.status}`
  }
  record('interrupted publication, no task running → 结果待核实', (await look(false)) === 'saved unknown')
  record('interrupted publication while another tab disperses → still 结果待核实, not “in progress”', (await look('disperse')) === 'saved unknown')
  record('another tab is publishing → shown as in progress there', (await look('coin')) === 'elsewhere publishing')

  // Dispersing in this page: the coin page still shows its last record, and publishing is refused.
  reset()
  env.storage.set(KEY, JSON.stringify({ ...seed, status: 'success' }))
  const node = createNode({ execute: () => 'hang' })
  const p = dispersePlan.preparePlan({ privateKey: form.privateKey, network: 'testnet', rpcUrl: form.rpcUrl, packageId: PUBLISHED.package, coinType: '0x2::sui::SUI', decimals: 9, batchSize: 1, batchIntervalSeconds: 1, csv: `address,amount\n${K.k1.address},1` })
  env.limitAfter = 1000 // the abandoned run must not keep this process waiting for the full limit
  await inNode(node, async () => {
    await disperseRun.startDisperse(p, form.privateKey)
    await until(() => node.executed.length === 1)
  })
  const off = run.coinRecords.subscribe(() => {})
  env.listeners.get('storage')({ key: KEY })
  await sleep(20)
  const { error } = await asError(run.startPublish(plan, form.privateKey))
  record('dispersing in this page: coin record still shown, publishing refused', run.coinRecords.getSnapshot().record?.status === 'success' && /已有任务/.test(error) && node.executed.length === 1, [run.coinRecords.getSnapshot(), error])
  off()
}
await app.close()
finish()
