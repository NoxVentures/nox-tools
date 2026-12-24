/* global setInterval, clearInterval */
// NV-250 T1: the Sui disperse modules give the same results as the source tool
// (CartelAI/adapt-sui-service source/sui-drop-static @ 0b2f673): CSV, amounts, batches, plans, signed transaction bytes,
// stop rules and stored records. Then the source's own scenarios (test/static.test.mjs) and the task lock rules.
//
// Expected values: e2e/sui-golden.json, written by running the unmodified source modules:
//   SUI_SRC=/path/to/sui-drop-static WRITE_GOLDEN=1 node e2e/parity-sui.mjs
// With SUI_SRC but without WRITE_GOLDEN the source runs live and the golden file is checked against it too.
// Every transaction goes to the in-memory node in sui-node.mjs. Keys are derived there and never funded.
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { recorder } from './lib.mjs'
import { attempt, env, hash, inNode, loader, reset, sleep, until } from './sui-env.mjs'
import { PACKAGE_ID, SUI, TOKEN, addr, createNode, describe, listCsv, testKey } from './sui-node.mjs'

const GOLDEN = new URL('./sui-golden.json', import.meta.url)
const SRC = process.env.SUI_SRC ? resolve(process.env.SUI_SRC) : ''
const { record, finish } = recorder()
const KEY = 'nox-tools.sui_disperse_record'

// ---- modules --------------------------------------------------------------------------------------
const app = await loader()
const [csv, units, planMod, run, wallet, chain, input, submit, reasons] = await app.load(['disperse/csv.ts', 'units.ts', 'disperse/plan.ts', 'disperse/run.ts', 'wallet.ts', 'chain.ts', 'input.ts', 'submit.ts', 'reason.ts'].map((p) => `/src/lib/sui/${p}`))
env.limitMs = submit.WAIT_LIMIT_MS

let source = null
if (SRC) {
  const vs = await loader(SRC)
  const [c, engine] = await vs.load(['/src/csv.ts', '/src/engine.ts'])
  source = { parse: c.parseAirdropCsv, chunk: c.chunkEntries, parseUnits: c.parseUnits, formatUnits: c.formatUnits, api: engine.api, close: vs.close }
}

// ---- cases ----------------------------------------------------------------------------------------
const K = { ed: testKey(7), k1: testKey(8, 'Secp256k1'), r1: testKey(9, 'Secp256r1') }
const U64 = '18446744073709551615'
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
const strip = (p) => p && { ...p, id: '' }
/** `reason` (NV-275) is the only field the source does not have; it is checked on its own below. */
const withoutReason = ({ reason, ...record }) => (void reason, record)
/** Stored writes in order, without ids and clock values; long lists are hashed. */
const trail = (raw) =>
  raw.map(([, v]) => {
    const r = JSON.parse(v)
    return [r.status, r.batches.map((b) => `${b.status}${b.digest ? '*' : ''}`).join(' '), r.nextBatchAt ? 'timer' : '', r.error ?? ''].join('|')
  })
const outcome = (node, final) => ({
  sent: node.executed.map((e) => ({ tx: hash(Buffer.from(e.bytes).toString('hex')), signature: hash(e.signature), digest: e.digest, url: e.baseUrl })),
  calls: node.calls.slice().sort().join(' '),
  waits: env.waits.slice(),
  writes: trail(env.writes),
  final: hash(strip(withoutReason(final))),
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
    await sleep(5)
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
record('formText: any line ending → CRLF, as FormData does', input.formText('a\nb\r\nc\rd') === 'a\r\nb\r\nc\r\nd')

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
  env.lockHeld = 'disperse'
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

// ---- wait limit, late answers, stop, reasons (NV-275) ---------------------------------------------
{
  const over = (p) => p.record.status !== 'running' && !env.listeners.has('beforeunload')
  const start = async (options, form = {}, act = async () => {}, limitAfter = 40) => {
    reset()
    env.limitAfter = limitAfter
    const node = createNode(options)
    const plan = planMod.preparePlan({ ...base, batchSize: '1', ...form })
    await inNode(node, async () => {
      await run.startDisperse(plan, base.privateKey)
      await act({ node, plan })
      await until(() => over(plan))
    })
    return { node, plan, saved: env.storage.get(KEY), stored: () => JSON.parse(env.storage.get(KEY)), states: plan.record.batches.map((b) => b.status).join() }
  }
  record('NV-275 the wait limit is 60 seconds', submit.WAIT_LIMIT_MS === 60_000)
  const late = async (r) => {
    const n = env.writes.length
    await inNode(r.node, async () => {
      r.node.release()
      await sleep(60)
    })
    return env.writes.length === n && env.storage.get(KEY) === r.saved
  }
  {
    const r = await start({ simulate: () => 'held' })
    record('A1 limit while building: stopped, not sent, no digest', r.states === 'preparing,pending,pending' && r.node.executed.length === 0 && !r.stored().batches[0].digest && /60 秒.*没有发送/.test(r.stored().reason), r.stored().reason)
    record('A2 late answer to the build: not signed, not sent, nothing stored', (await late(r)) && r.node.executed.length === 0)
  }
  for (const answer of ['held', 'held-failed']) {
    const r = await start({ execute: TIMES(answer, 1) })
    record(`A1 limit after sending (${answer}): unknown with digest, no next batch, no retry`, r.states === 'success,unknown,pending' && r.node.executed.length === 2 && r.stored().batches[1].digest === r.node.executed[1].digest && /发出后节点 60 秒/.test(r.stored().reason), [r.states, r.stored().reason])
    record(`A2 late answer after sending (${answer}): stays unknown, nothing stored or sent`, (await late(r)) && r.node.executed.length === 2)
  }
  {
    const r = await start({}, { batchIntervalSeconds: '3600' }, async ({ node }) => {
      globalThis.setTimeout = ((skip) => (fn, ms, ...a) => (ms === 3600_000 ? (env.waits.push(ms), 0) : skip(fn, ms, ...a)))(globalThis.setTimeout)
      await until(() => env.waits.length === 1)
      record('A4 (setup) in the interval after batch 1', node.executed.length === 1)
      run.stopDisperse()
    })
    record('A4 stop in the interval: at once, rest unsent, no error', r.states === 'success,pending,pending' && r.stored().status === 'stopped' && !r.stored().error && !r.stored().reason && r.stored().stopRequested && !r.stored().nextBatchAt, r.stored())
  }
  {
    const r = await start({ execute: TIMES('held', 1) }, {}, async ({ node }) => {
      await until(() => node.executed.length === 2)
      run.stopDisperse()
      run.stopDisperse()
      node.release()
    }, null)
    record('A4 stop while sending: the batch is settled, nothing follows', r.states === 'success,success,pending' && r.node.executed.length === 2 && r.stored().status === 'stopped', r.states)
  }
  {
    const r = await start({}, {}, async () => run.stopDisperse())
    record('A4 stop while the first batch is built: that batch is finished, the rest is not sent', r.states === 'success,pending,pending' && r.node.executed.length === 1)
    run.stopDisperse()
    record('A4 stop after the end does nothing', env.storage.get(KEY) === r.saved)
    const again = await start({})
    record('A4 the next run is not affected by an earlier stop', again.states === 'success,success,success' && !('stopRequested' in again.stored()))
  }
  {
    reset()
    env.failSave = (v) => JSON.parse(v).batches.some((b) => b.status === 'sending')
    const node = createNode()
    const plan = planMod.preparePlan(base)
    await inNode(node, async () => {
      await run.startDisperse(plan, base.privateKey)
      await until(() => over(plan))
    })
    record('storage refused right before the send: shown as unsent, not as open', plan.record.batches[0].status === 'preparing' && node.executed.length === 0, plan.record)
  }
  // Texts of @mysten/sui and of the node software (sui-types error.rs, execution_status.rs; sui-rpc-api simulate).
  const rpcUrl = 'https://abcdefghijkl0123.node.example/v1/s3cr3tT0ken%2Fx'
  const why = (message, code = 'INVALID_ARGUMENT', ctx = {}) => reasons.rejectionReason(new Error(message, { cause: Object.assign(new Error('x'), { code }) }), { rpcUrl, packageId: PACKAGE_ID, ...ctx })
  const table = [
    ['No valid gas coins found for the transaction.', 'SUI 不足以支付 Gas'],
    ['Balance of gas object 10 is lower than the needed amount: 100', 'SUI 不足以支付 Gas'],
    ['Gas object does not have enough balance to cover minimal gas spend', 'SUI 不足以支付 Gas'],
    ['Transaction fails in simulation: Insufficient Gas.', 'SUI 不足以支付 Gas'],
    [`Insufficient balance of ${addr(7)}::gas::GAS for owner ${K.ed.address}. Required: 5, Available: 1`, '代币余额不足'],
    ['Transaction fails in simulation: Insufficient coin balance for operation. in command 0', '余额不足'],
    [`object ${PACKAGE_ID} is not a package`, '请检查 Package ID'],
    [`Dependent package not found on-chain: ${PACKAGE_ID}`, '请检查 Package ID'],
    [`Object ${PACKAGE_ID} not found`, '请检查 Package ID'],
    [`unable to find function ${PACKAGE_ID}::batch_airdrop::disperse_token`, '请检查 Package ID'],
    ['Move Runtime Abort. Location: x, Abort Code: 3', '合约执行中止'],
  ]
  const wrong = table.filter(([m, want]) => !why(m).startsWith(want) && !why(m).split('（')[0].includes(want)).map(([m]) => why(m))
  record(`A3 ${table.length} node and SDK texts get their reason, original text attached`, wrong.length === 0 && table.every(([m]) => why(m).includes(m)), wrong)
  record('A3 connection lost, refused, rate limit, unknown text', why('Failed to fetch', 'INTERNAL').includes('连不上 RPC 节点') && why('nope', 'UNAUTHENTICATED').includes('拒绝访问') && why('slow down', 'RESOURCE_EXHAUSTED').includes('限制了请求次数') && why('something new').startsWith('节点返回错误（原始信息：something new'), why('something new'))
  const dirty = why(`see https://other.example/k?a=1 and ${rpcUrl} token s3cr3tT0ken/x or S3CR3TT0KEN%2Fx at abcdefghijkl0123 ${K.ed.privateKey} ${'z'.repeat(900)}`)
  record('A3 reasons contain no URL, token, host name or key, and are cut', !/https?:|s3cr3t|abcdefghijkl0123|suiprivkey|example/i.test(dirty) && dirty.length < 400, dirty)
  record('A3 percent-encoded and broken texts are readable', why('%E4%BD%99%E9%A2%9D').includes('余额') && why('100% wrong').includes('100% wrong'))
  record('A3 on-chain reasons', reasons.chainReason(undefined, { rpcUrl }) === '链上没有返回原因' && reasons.chainReason('Insufficient Gas.', { rpcUrl }).startsWith('SUI 不足以支付 Gas（链上返回：') && reasons.chainReason('odd', { rpcUrl }) === '链上执行失败（链上返回：odd）')
}
await app.close()
finish()
