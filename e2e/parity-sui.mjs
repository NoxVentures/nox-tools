/* global clearTimeout, setInterval, clearInterval */
// NV-250 T1: the Sui disperse modules give the same results as the source tool
// (CartelAI/adapt-sui-service source/sui-drop-static @ 0b2f673): CSV, amounts, batches, plans, signed transaction bytes,
// stop rules and stored records. Then the source's own scenarios (test/static.test.mjs) and the task lock rules.
//
// Expected values: e2e/sui-golden.json, written by running the unmodified source modules:
//   SUI_SRC=/path/to/sui-drop-static WRITE_GOLDEN=1 node e2e/parity-sui.mjs
// With SUI_SRC but without WRITE_GOLDEN the source runs live and the golden file is checked against it too.
// Every transaction goes to the in-memory node in sui-node.mjs. Keys are derived there and never funded.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { recorder } from './lib.mjs'
import { PACKAGE_ID, SUI, TOKEN, addr, createNode, describe, listCsv, testKey } from './sui-node.mjs'

const GOLDEN = new URL('./sui-golden.json', import.meta.url)
const SRC = process.env.SUI_SRC ? resolve(process.env.SUI_SRC) : ''
const { record, finish } = recorder()
const KEY = 'nox-tools.sui_disperse_record'

// ---- browser stand-ins ----------------------------------------------------------------------------
const real = { setTimeout: globalThis.setTimeout, fetch: globalThis.fetch }
const env = { storage: new Map(), writes: [], waits: [], failSave: null, lockHeld: false, listeners: new Map() }
const localStorage = {
  getItem: (k) => env.storage.get(k) ?? null,
  setItem: (k, v) => {
    env.writes.push([k, v])
    if (env.failSave?.(v)) throw new Error('QuotaExceededError')
    env.storage.set(k, v)
  },
}
globalThis.window = {
  localStorage,
  addEventListener: (t, f) => env.listeners.set(t, f),
  removeEventListener: (t) => env.listeners.delete(t),
  setTimeout: (...a) => globalThis.setTimeout(...a),
  clearTimeout: (t) => clearTimeout(t),
}
Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true })
let mine = false
const locks = {
  request: async (_name, _options, fn) => {
    if (env.lockHeld || mine) return fn(null)
    mine = true
    try {
      return await fn({})
    } finally {
      mine = false
    }
  },
  query: async () => ({ held: env.lockHeld ? [{ name: 'nox-tools.sui-send' }] : [] }),
}
Object.defineProperty(globalThis, 'navigator', { value: { locks }, configurable: true })
const reset = () => Object.assign(env, { storage: new Map(), writes: [], waits: [], failSave: null, lockHeld: false })
// Batch intervals (whole seconds) are recorded and skipped, only while a plan runs.
const skipWaits = (fn, ms, ...a) => {
  if (ms >= 1000 && ms % 1000 === 0 && ms <= 3600_000) {
    env.waits.push(ms)
    return real.setTimeout(fn, 0, ...a)
  }
  return real.setTimeout(fn, ms, ...a)
}

// ---- modules --------------------------------------------------------------------------------------
// watch: null — on Linux Vite's file watcher sets its own 1 s timers, which would be recorded as batch intervals.
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const [csv, units, planMod, run, wallet, chain] = await Promise.all(['disperse/csv.ts', 'units.ts', 'disperse/plan.ts', 'disperse/run.ts', 'wallet.ts', 'chain.ts'].map((p) => vite.ssrLoadModule(`/src/lib/sui/${p}`)))

let source = null
if (SRC) {
  const vs = await createServer({ configFile: false, root: SRC, server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
  const [c, engine] = await Promise.all(['/src/csv.ts', '/src/engine.ts'].map((p) => vs.ssrLoadModule(p)))
  source = { parse: c.parseAirdropCsv, chunk: c.chunkEntries, parseUnits: c.parseUnits, formatUnits: c.formatUnits, api: engine.api, close: () => vs.close() }
}

// ---- cases ----------------------------------------------------------------------------------------
const K = { ed: testKey(7), k1: testKey(8, 'Secp256k1'), r1: testKey(9, 'Secp256r1') }
const U64 = '18446744073709551615'
const attempt = (fn) => {
  try {
    return { ok: JSON.parse(JSON.stringify(fn(), (_, v) => (typeof v === 'bigint' ? `${v}n` : v))) }
  } catch (e) {
    return { error: e.message }
  }
}
const amounts = ['0', '1', '01', '1.', '.5', '1.5', ' 2 ', '-1', '+1', '1e3', '1,5', '', ' ', 'abc', '0.0', '0.000000001', '0.0000000001', '1.100', U64, '18446744073709551616', '18446744073.709551615', '18446744073.709551616', '１', '0x10', '1_000', 'NaN']
const decimalsList = [0, 1, 6, 9, 18, 19, -1, 1.5]
const csvCases = {
  basic: `address,amount\n${addr(1)},1\n${addr(2)},2.5`,
  'BOM and CRLF': `\uFEFFaddress,amount\r\n${addr(1)},1\r\n${addr(2)},2\r\n`,
  'header case, spaces and order': ` Amount , ADDRESS \n1.25, ${addr(1)} \n`,
  'extra columns': `address,amount,note\n${addr(1)},1,"a, b"\n`,
  'merge: full addresses, any case': `address,amount\n${addr(0xabc)},1\n${addr(5)},2\n0x${addr(0xabc).slice(2).toUpperCase()},0.5\n${addr(5)},3`,
  'short addresses': `address,amount\n${addr(10)},1\n0xA,2\n0x000a,0.5\n${addr(11)},1\n0xa,3`,
  'blank lines': `address,amount\n\n${addr(1)},1\n\n\n${addr(2)},1\n`,
  quoted: `address,amount\n"${addr(1)}","1"\n`,
  'wrong header': `addr,amount\n${addr(1)},1`,
  'no header': `${addr(1)},1\n${addr(2)},1`,
  'header only': 'address,amount\n',
  empty: '',
  'bad address': `address,amount\n${addr(1)},1\n0xzz,1`,
  'EVM address': `address,amount\n0x${'1'.repeat(40)},1`,
  'address too long': `address,amount\n0x${'1'.repeat(65)},1`,
  'no 0x': `address,amount\n${'1'.repeat(64)},1`,
  'empty address': 'address,amount\n,1',
  'empty amount': `address,amount\n${addr(1)},`,
  'missing column in a row': `address,amount\n${addr(1)}`,
  'too many columns in a row': `address,amount\n${addr(1)},1,2`,
  'zero amount': `address,amount\n${addr(1)},0`,
  'negative amount': `address,amount\n${addr(1)},-1`,
  'too many decimals': `address,amount\n${addr(1)},0.0000000001`,
  'thousands separator': `address,amount\n${addr(1)},"1,000"`,
  'u64 limit': `address,amount\n${addr(1)},18446744073.709551615`,
  'over u64': `address,amount\n${addr(1)},18446744073.709551616`,
  'merged over u64': `address,amount\n${addr(1)},18446744073.709551615\n${addr(1)},0.000000001`,
  'unclosed quote': `address,amount\n"${addr(1)},1`,
  'tab separated': `address\tamount\n${addr(1)}\t1`,
  'zero address': `address,amount\n0x0,1`,
}
const base = { privateKey: K.ed.privateKey, network: 'testnet', rpcUrl: 'https://rpc.fixture.invalid/path', packageId: PACKAGE_ID, coinType: SUI, decimals: '9', batchSize: '100', batchIntervalSeconds: '1', csv: listCsv(3) }
const planCases = {
  basic: {},
  'three batches': { csv: listCsv(201) },
  'batch size 1': { batchSize: '1' },
  'batch size 100': { batchSize: '100', csv: listCsv(100) },
  'batch size 0': { batchSize: '0' },
  'batch size 101': { batchSize: '101' },
  'batch size 1.5': { batchSize: '1.5' },
  'interval 3600': { batchIntervalSeconds: '3600' },
  'interval 0': { batchIntervalSeconds: '0' },
  'interval 3601': { batchIntervalSeconds: '3601' },
  'decimals 18': { decimals: '18' },
  'decimals 19': { decimals: '19' },
  'decimals -1': { decimals: '-1' },
  'decimals text': { decimals: 'x' },
  '20000 recipients': { csv: listCsv(20000) },
  '20001 recipients': { csv: listCsv(20001) },
  'batch over u64': { csv: `address,amount\n${addr(1)},18446744073\n${addr(2)},18446744073` },
  'over u64 in total, one per batch': { batchSize: '1', csv: `address,amount\n${addr(1)},18446744073\n${addr(2)},18446744073` },
  'network unknown': { network: 'localnet' },
  'network inherited name': { network: 'toString' },
  'rpc http': { rpcUrl: 'http://rpc.fixture.invalid' },
  'rpc not a URL': { rpcUrl: 'rpc' },
  'rpc with credentials': { rpcUrl: 'https://u:p@rpc.fixture.invalid' },
  'rpc with query': { rpcUrl: 'https://rpc.fixture.invalid/?k=1' },
  'rpc with fragment': { rpcUrl: 'https://rpc.fixture.invalid/#a' },
  'rpc normalised': { rpcUrl: 'HTTPS://RPC.fixture.invalid:443' },
  'package empty': { packageId: '' },
  'package short': { packageId: '0x2' },
  'package text': { packageId: 'package' },
  'coin type token': { coinType: TOKEN },
  'coin type generic': { coinType: `${PACKAGE_ID}::lp::LP<0x2::sui::SUI, ${TOKEN}>` },
  'coin type empty': { coinType: '' },
  'coin type two parts': { coinType: '0x2::sui' },
  'coin type spaces': { coinType: ` ${SUI}` },
  'key empty': { privateKey: ' ' },
  'key invalid': { privateKey: 'suiprivkey1invalid-secret' },
  'key hex': { privateKey: '0x' + K.ed.hex },
  'key with spaces around': { privateKey: `  ${K.ed.privateKey}\n` },
  secp256k1: { privateKey: K.k1.privateKey },
  secp256r1: { privateKey: K.r1.privateKey },
}
const TIMES = (kind, at) => (i) => (i === at ? kind : 'ok')
const runCases = {
  'SUI, 201 recipients': { form: { csv: listCsv(201, '1.000000001') } },
  'SUI from address balance': { form: {}, node: { addressBalance: 10n ** 15n } },
  'token, 2 coins merged': { form: { coinType: TOKEN, decimals: '6', csv: listCsv(3, '12.5') }, node: { coinBalance: 20_000_000n } },
  'token, exact balance': { form: { coinType: TOKEN, decimals: '6', csv: listCsv(4, '10') }, node: { coinBalance: 20_000_000n } },
  'secp256k1 sender': { form: { privateKey: K.k1.privateKey, batchSize: '2' } },
  // The SDK signs secp256r1 with fresh randomness off: deterministic like the others.
  'secp256r1 sender': { form: { privateKey: K.r1.privateKey } },
  'second batch fails on chain': { form: { batchSize: '1' }, node: { execute: TIMES('failed', 1) } },
  'second batch times out': { form: { batchSize: '1' }, node: { execute: TIMES('timeout', 1) } },
  'connection lost on the first batch': { form: { batchSize: '1' }, node: { execute: TIMES('drop', 0) } },
  'second batch cannot be built': { form: { batchSize: '1' }, node: { simulate: TIMES('failed', 1) } },
  'node unreachable while building': { form: {}, node: { simulate: TIMES('drop', 0) } },
  'not enough token balance': { form: { coinType: TOKEN, csv: listCsv(2, '5') }, node: { coinBalance: 1n } },
  'interval 3600': { form: { batchSize: '2', batchIntervalSeconds: '3600' } },
}

// ---- runners --------------------------------------------------------------------------------------
const hash = (x) => createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex')
const strip = (p) => p && { ...p, id: '' }
/** Stored writes in order, without ids and clock values; long lists are hashed. */
const trail = (raw) =>
  raw.map(([, v]) => {
    const r = JSON.parse(v)
    return [r.status, r.batches.map((b) => `${b.status}${b.digest ? '*' : ''}`).join(' '), r.nextBatchAt ? 'timer' : '', r.error ?? ''].join('|')
  })
const inNode = async (node, fn) => {
  globalThis.fetch = node.fetch
  globalThis.setTimeout = skipWaits
  try {
    return await fn()
  } finally {
    globalThis.fetch = real.fetch
    globalThis.setTimeout = real.setTimeout
  }
}
const until = async (ok) => {
  for (let i = 0; i < 3000 && !(await ok()); i++) await new Promise((r) => real.setTimeout(r, 2))
}
const outcome = (node, final) => ({
  sent: node.executed.map((e) => ({ tx: hash(Buffer.from(e.bytes).toString('hex')), signature: hash(e.signature), digest: e.digest, url: e.baseUrl })),
  calls: node.calls.slice().sort().join(' '),
  waits: env.waits.slice(),
  writes: trail(env.writes),
  final: hash(strip(final)),
  status: final.status,
  batches: final.batches.map((b) => b.status),
})

async function runNox({ form, node: options }) {
  reset()
  const node = createNode(options)
  const plan = planMod.preparePlan({ ...base, ...form })
  await inNode(node, async () => {
    await run.startDisperse(plan, { ...base, ...form }.privateKey)
    await until(() => plan.record.status !== 'running' && !env.listeners.has('beforeunload'))
  })
  // The network check (NV-254) is the only difference from the source: one GetServiceInfo before everything else.
  const [first, ...calls] = node.calls
  if (first !== 'GetServiceInfo') throw new Error(`the first request must be the network check, got ${first}`)
  return { result: outcome({ ...node, calls }, JSON.parse(env.storage.get(KEY))), node, plan }
}
async function runSource({ form, node: options }) {
  reset()
  const node = createNode(options)
  const d = { ...base, ...form }
  const p = await source.api('/api/preview', d)
  await inNode(node, async () => {
    await source.api('/api/execute', { id: p.id, privateKey: d.privateKey })
    await until(async () => (await source.api('/api/plans/' + p.id)).status !== 'running')
    await new Promise((r) => real.setTimeout(r, 5))
  })
  return outcome(node, JSON.parse(env.storage.get('sui-drop-public-records-v1')))
}

async function collect(side) {
  const out = { units: {}, format: {}, csv: {}, chunks: {}, plans: {}, runs: {} }
  for (const d of decimalsList) for (const a of amounts) out.units[`${a}|${d}`] = attempt(() => side.parseUnits(a, d))
  for (const d of [0, 1, 6, 9, 18]) for (const v of [0n, 1n, 10n, 123456789n, (1n << 64n) - 1n]) out.format[`${v}|${d}`] = side.formatUnits(v, d)
  for (const [name, text] of Object.entries(csvCases)) for (const d of [0, 9]) out.csv[`${name}|${d}`] = attempt(() => side.parse(text, d))
  for (const [n, size] of [[0, 1], [1, 100], [100, 100], [101, 100], [201, 100], [7, 3], [3, 0], [3, 1.5]]) out.chunks[`${n}/${size}`] = attempt(() => side.chunk(Array.from({ length: n }, (_, i) => ({ address: addr(i + 1), amount: 1n })), size).map((c) => c.length))
  for (const [name, patch] of Object.entries(planCases)) {
    const r = await side.plan({ ...base, ...patch })
    // Key errors must not echo the key; everything else is compared in full (long lists by hash).
    out.plans[name] = r.error ? r : { ok: { ...r, entries: hash(r.entries), batches: hash(r.batches), sizes: [r.entries.length, r.batches.length] } }
  }
  for (const [name, c] of Object.entries(runCases)) out.runs[name] = await side.run(c)
  return out
}
const noxSide = {
  parse: csv.parseDisperseCsv,
  chunk: csv.chunkEntries,
  parseUnits: units.parseUnits,
  formatUnits: units.formatUnits,
  plan: async (d) => {
    const r = attempt(() => planMod.preparePlan(d).record)
    return r.error ? r : strip(r.ok)
  },
  run: async (c) => (await runNox(c)).result,
}

if (source) {
  const live = await collect({ ...source, plan: async (d) => source.api('/api/preview', d).then(strip, (e) => ({ error: e.message })), run: runSource })
  if (process.env.WRITE_GOLDEN) await writeFile(GOLDEN, JSON.stringify(live, null, 1) + '\n')
  else record('golden file equals the live source tool 0b2f673', JSON.stringify(live) === JSON.stringify(JSON.parse(await readFile(GOLDEN, 'utf8'))))
  await source.close()
}

// ---- T1 parity ------------------------------------------------------------------------------------
const golden = JSON.parse(await readFile(GOLDEN, 'utf8'))
const nox = await collect(noxSide)
const LABEL = { units: 'amount → u64 (value or message)', format: 'u64 → amount', csv: 'CSV parsing and merging (entries or message)', chunks: 'batch split', plans: 'plan: checks, order of checks, sender, totals, batches' }
for (const [part, label] of Object.entries(LABEL)) {
  const keys = Object.keys(golden[part])
  const diff = keys.filter((k) => JSON.stringify(golden[part][k]) !== JSON.stringify(nox[part][k]))
  record(`T1 ${label}: ${keys.length} cases equal the source`, diff.length === 0 && keys.length === Object.keys(nox[part]).length, diff.slice(0, 5))
}
for (const [name, want] of Object.entries(golden.runs)) {
  const got = nox.runs[name]
  const diff = Object.keys(want).filter((k) => JSON.stringify(want[k]) !== JSON.stringify(got[k]))
  record(`T1 run “${name}”: ${want.sent.length} signed tx, digests, waits, stored states equal the source (${want.status})`, diff.length === 0, diff.map((k) => ({ k, want: want[k], got: got[k] })))
}
// Equal results prove nothing if both sides stop early: the outcome of every run is also stated here.
const EXPECT = {
  'SUI, 201 recipients': 'success success success / 3',
  'SUI from address balance': 'success / 1',
  'token, 2 coins merged': 'success / 1',
  'token, exact balance': 'success / 1',
  'secp256k1 sender': 'success success / 2',
  'secp256r1 sender': 'success / 1',
  'second batch fails on chain': 'success failed pending / 2',
  'second batch times out': 'success unknown pending / 2',
  'connection lost on the first batch': 'unknown pending pending / 1',
  'second batch cannot be built': 'success preparing pending / 1',
  'node unreachable while building': 'preparing / 0',
  'not enough token balance': 'preparing / 0',
  'interval 3600': 'success success / 2',
}
{
  const got = Object.fromEntries(Object.entries(nox.runs).map(([k, r]) => [k, `${r.batches.join(' ')} / ${r.sent.length}`]))
  record('T1 runs reach the intended outcome (batch states / transactions sent)', JSON.stringify(got) === JSON.stringify(EXPECT), got)
}
{
  const { node, result } = await runNox({ form: { csv: listCsv(201, '1.5') } })
  const txs = await Promise.all(node.executed.map(describe))
  const all = txs.flatMap((t) => t.recipients)
  record('T1 decoded transactions: 100/100/1, package::batch_airdrop::disperse_token<SUI>, every recipient once, amounts and split sum, signed by the sender',
    txs.map((t) => t.recipients.length).join() === '100,100,1' && all.every((a, i) => a === addr(i + 1)) && txs.every((t) => t.target === `${PACKAGE_ID}::batch_airdrop::disperse_token` && t.signedBySender && t.sender === K.ed.address && t.amounts.every((a) => a === '1500000000') && t.split === String(1500000000n * BigInt(t.amounts.length))) && result.status === 'success')
}
record('T1 merge case: 2 entries in first-seen order, sums exact', JSON.stringify(nox.csv['merge: full addresses, any case|9'].ok) === JSON.stringify([{ address: addr(0xabc), amount: '1500000000n' }, { address: addr(5), amount: '5000000000n' }]), nox.csv['merge: full addresses, any case|9'])
record('formText: any line ending → CRLF, as FormData does', csv.formText('a\nb\r\nc\rd') === 'a\r\nb\r\nc\r\nd')

// ---- source scenarios (test/static.test.mjs) ------------------------------------------------------
{
  const { result, plan, node } = await runNox({ form: { rpcUrl: 'https://rpc.example.test/path', csv: listCsv(201) } })
  const secret = K.ed.privateKey
  record('source test 1: 100/100/1, waits 1 s between batches, manual RPC', result.sent.length === 3 && result.waits.join() === '1000,1000' && node.executed.every((e) => e.baseUrl === 'https://rpc.example.test/path') && result.status === 'success', result.waits)
  record('source test 1: no stored value contains the key (suiprivkey, hex, base64)', env.writes.length > 0 && env.writes.every(([k, v]) => k === KEY && ![secret, secret.slice(12, 40), K.ed.hex, Buffer.from(K.ed.hex, 'hex').toString('base64')].some((s) => v.includes(s))))
  record('source test 1: the same plan cannot run twice', await run.startDisperse(plan, secret).then(() => false, (e) => /已执行/.test(e.message)))
}
{
  const { result } = await runNox({ form: { csv: listCsv(201) }, node: { execute: () => 'timeout' } })
  record('source test 2: timeout stops, unknown, no retry, no next batch', result.status === 'stopped' && result.batches.join() === 'unknown,pending,pending' && result.sent.length === 1)
}
{
  const err = (fn) => attempt(fn).error ?? ''
  record('source test 3: batch size 101 refused', /100/.test(err(() => planMod.preparePlan({ ...base, batchSize: 101 }))))
  record('source test 3: key error does not echo the input', !err(() => wallet.resolveSigner('invalid-secret')).includes('invalid-secret'))
  reset()
  const node = createNode()
  const plan = planMod.preparePlan(base)
  const refused = await inNode(node, () => run.startDisperse(plan, testKey(20).privateKey).then(() => '', (e) => e.message))
  record('source test 3: another key than previewed is refused, nothing sent or stored', /不一致/.test(refused) && node.calls.length === 0 && env.writes.length === 0)
}

// ---- lock and storage -----------------------------------------------------------------------------
{
  reset()
  env.lockHeld = true
  env.storage.set(KEY, '{"other":"tab"}')
  const node = createNode()
  const plan = planMod.preparePlan(base)
  const refused = await inNode(node, () => run.startDisperse(plan, base.privateKey).then(() => '', (e) => e.message))
  record('lock held by another tab: refused, its stored record is untouched, plan can be sent later', /另一个标签页/.test(refused) && env.writes.length === 0 && env.storage.get(KEY) === '{"other":"tab"}' && plan.record.status === 'preview' && node.calls.length === 0)
}
{
  reset()
  const node = createNode()
  const [a, b] = [planMod.preparePlan(base), planMod.preparePlan(base)]
  const results = await inNode(node, async () => {
    const r = await Promise.allSettled([run.startDisperse(a, base.privateKey), run.startDisperse(b, base.privateKey)])
    await until(() => a.record.status !== 'running')
    return r
  })
  record('two starts at once in one page: only the first runs', results[0].status === 'fulfilled' && /已有任务/.test(results[1].reason?.message) && node.executed.length === 1)
}
{
  reset()
  env.failSave = () => true
  const node = createNode()
  const plan = planMod.preparePlan(base)
  const refused = await inNode(node, () => run.startDisperse(plan, base.privateKey).then(() => '', (e) => e.message))
  record('storage refused before the start: nothing is sent', /无法保存/.test(refused) && node.calls.join() === 'GetServiceInfo' && node.executed.length === 0 && plan.record.status === 'preview')
}
{
  reset()
  env.failSave = (v) => JSON.parse(v).batches.some((b) => b.status === 'sending')
  const node = createNode()
  const plan = planMod.preparePlan(base)
  await inNode(node, async () => {
    await run.startDisperse(plan, base.privateKey)
    await until(() => plan.record.status !== 'running')
  })
  record('storage refused right before the send: not sent, stopped', node.executed.length === 0 && plan.record.status === 'stopped')
}

// ---- network check before sending (NV-254) --------------------------------------------------------
{
  const start = async (network, chain) => {
    reset()
    env.storage.set(KEY, '{"earlier":"record"}')
    const node = createNode({ chain })
    const plan = planMod.preparePlan({ ...base, network })
    const error = await inNode(node, async () => {
      const e = await run.startDisperse(plan, base.privateKey).then(() => null, (e) => e)
      if (!e) await until(() => plan.record.status !== 'running' && !env.listeners.has('beforeunload'))
      return e
    })
    return { error, node, plan }
  }
  const ALLOWED = ['testnet/testnet', 'mainnet/mainnet', 'devnet/other']
  const WHY = { mainnet: /属于 Mainnet/, testnet: /属于 Testnet/, other: /不属于所选的/ }
  for (const network of ['testnet', 'mainnet', 'devnet']) {
    for (const chain of ['testnet', 'mainnet', 'other', 'none', 'drop', 'refused']) {
      const { error, node, plan } = await start(network, chain)
      if (ALLOWED.includes(`${network}/${chain}`)) {
        record(`NV-254 ${network} selected, node on ${chain}: sent`, !error && node.executed.length === 1 && plan.record.status === 'success', error?.message)
        continue
      }
      const untouched = env.writes.length === 0 && env.storage.get(KEY) === '{"earlier":"record"}' && plan.record.status === 'preview'
      record(`NV-254 ${network} selected, node ${chain}: refused after 1 read-only request; nothing signed, sent or stored`, !!error && error.field === 'rpcUrl' && (WHY[chain] ?? /无法确认/).test(error.message) && node.calls.join() === 'GetServiceInfo' && node.executed.length === 0 && untouched && !env.listeners.has('beforeunload'), [error?.message, node.calls])
    }
  }
  const node = createNode({ chain: 'hang' })
  const t = Date.now()
  const alive = setInterval(() => {}, 1000) // Node does not wait for AbortSignal.timeout on its own
  const error = await inNode(node, () => chain.assertNodeNetwork({ network: 'testnet', rpcUrl: base.rpcUrl }, 100).then(() => null, (e) => e))
  clearInterval(alive)
  record('NV-254 silent node: refused at the time limit', /无法确认/.test(error?.message) && Date.now() - t < 2000, error?.message)
  // The same plan can be sent once the node answers.
  reset()
  const flaky = createNode({ chain: 'drop' })
  const plan = planMod.preparePlan(base)
  const refused = await inNode(flaky, () => run.startDisperse(plan, base.privateKey).then(() => null, (e) => e))
  const back = createNode()
  await inNode(back, async () => {
    await run.startDisperse(plan, base.privateKey)
    await until(() => plan.record.status !== 'running')
  })
  record('NV-254 after a refusal the same plan can be sent once', !!refused && flaky.executed.length === 0 && back.executed.length === 1 && plan.record.status === 'success')
}
await vite.close()
finish()
