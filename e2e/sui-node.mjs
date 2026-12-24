/* global Headers, Response, TextEncoder */
// Simulated Sui gRPC-web node for the Sui tools' tests (NV-250). In memory only: nothing is broadcast and no real node
// is contacted. It answers the calls the SDK makes to build a transaction and records every executed transaction.
import { createHash } from 'node:crypto'
import { GrpcTypes as G } from '@mysten/sui/grpc'
import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions'
import { verifyTransactionSignature } from '@mysten/sui/verify'
import { bcs } from '@mysten/sui/bcs'
import { toBase58, toBase64 } from '@mysten/sui/utils'
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'
import { Secp256k1Keypair } from '@mysten/sui/keypairs/secp256k1'
import { Secp256r1Keypair } from '@mysten/sui/keypairs/secp256r1'

/** Throwaway keys, derived here so that no suiprivkey string is stored in the repository. Never funded. */
export const testKey = (n, scheme = 'ED25519') => {
  const seed = new Uint8Array(createHash('sha256').update(`nox-tools sui fixture ${n}`).digest())
  const pair = { ED25519: Ed25519Keypair, Secp256k1: Secp256k1Keypair, Secp256r1: Secp256r1Keypair }[scheme].fromSecretKey(seed)
  return { privateKey: pair.getSecretKey(), address: pair.toSuiAddress(), hex: Buffer.from(seed).toString('hex') }
}

export const PACKAGE_ID = '0x' + 'a'.repeat(64)
export const SUI = '0x2::sui::SUI'
export const TOKEN = '0x' + 'b'.repeat(64) + '::test_coin::TEST_COIN'
export const addr = (n) => '0x' + n.toString(16).padStart(64, '0')
export const listCsv = (n, amount = '1', from = 1) => 'address,amount\n' + Array.from({ length: n }, (_, i) => `${addr(from + i)},${amount}`).join('\n')

/** Genesis checkpoint digests of the public networks (MystenLabs/sui, crates/sui-types/src/digests.rs). Devnet has no fixed one. */
export const CHAIN = {
  mainnet: '4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S',
  testnet: '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD',
  other: toBase58(new Uint8Array(32).fill(9)),
}

const digestOf = (n) => toBase58(new Uint8Array(32).fill(n))
const long = (type) => type.replace(/0x([0-9a-f]+)(?=::)/gi, (_, h) => '0x' + h.toLowerCase().padStart(64, '0'))

function frame(kind, payload) {
  const out = new Uint8Array(5 + payload.length)
  out[0] = kind
  new DataView(out.buffer).setUint32(1, payload.length)
  out.set(payload, 5)
  return out
}
const reply = (Type, message) => ({
  status: 200,
  headers: { 'content-type': 'application/grpc-web+proto' },
  body: Buffer.concat([frame(0, Type.toBinary(Type.create(message))), frame(128, new TextEncoder().encode('grpc-status: 0\r\n'))]),
})
const refuse = (code, message) => ({ status: 200, headers: { 'content-type': 'application/grpc-web+proto', 'grpc-status': String(code), 'grpc-message': encodeURIComponent(message) }, body: Buffer.alloc(0) })

export const PUBLISHED = { package: addr(0x9ac), treasury: addr(0x72ea), metadata: addr(0x3e7a), upgrade: addr(0x0b6), coins: addr(0xc01) }
/** Objects a coin publication creates; [] for any other transaction. */
function published(bytes, outcome) {
  const { commands } = Transaction.from(bytes).getData()
  const publish = commands.find((c) => c.Publish)
  if (!publish || outcome === 'no-package') return []
  const type = `${PUBLISHED.package}::${moduleName(publish.Publish.modules[0])}`
  const state = G.ChangedObject_OutputObjectState
  const created = (objectId, objectType, outputState = state.OBJECT_WRITE) => ({ objectId, objectType, outputState, idOperation: G.ChangedObject_IdOperation.CREATED, outputVersion: 8n, outputDigest: digestOf(5) })
  return [
    created(PUBLISHED.coins, `${long('0x2::coin::Coin')}<${type}>`),
    created(PUBLISHED.treasury, `${long('0x2::coin::TreasuryCap')}<${type}>`),
    created(PUBLISHED.metadata, `${long('0x2::coin::CoinMetadata')}<${type}>`),
    created(PUBLISHED.upgrade, long('0x2::package::UpgradeCap')),
    created(PUBLISHED.package, 'package', state.PACKAGE_WRITE),
  ]
}
/** module::TYPE of a compiled coin: the type is an upper-case identifier in the module's identifier table. */
function moduleName(module) {
  const text = Buffer.from(module, 'base64').toString('latin1')
  const upper = [...text.matchAll(/[A-Z][A-Z0-9_]*/g)].map((m) => m[0]).find((u) => text.includes(u.toLowerCase()))
  return `${upper?.toLowerCase()}::${upper}`
}

/**
 * options.execute(i): outcome of the i-th executed transaction (0-based):
 *   'ok' | 'failed' (on-chain failure) | 'no-package' (published, but the node lists no objects) | 'timeout' (DEADLINE_EXCEEDED) | 'drop' (connection lost) | 'hang' (never answers)
 *   | 'held' / 'held-failed' (answers 'ok' / 'failed' only after node.release()) | { code, message } (gRPC error) | { failed: ExecutionError } (on-chain failure with details)
 * options.simulate(i): 'ok' | 'failed' | 'drop' | 'hang' | 'held' | { code, message } | { failed: ExecutionError }
 * options.chain: the network the node belongs to (key of CHAIN), or 'none' (no identifier) | 'drop' | 'refused' | 'hang'
 * options.addressBalance: SUI held as address balance; options.coins: number of token coin objects
 */
export function createNode({ execute = () => 'ok', simulate = () => 'ok', chain = 'testnet', addressBalance = 0n, coins = 2, coinBalance = 1n << 62n } = {}) {
  const waiting = []
  const node = { calls: [], executed: [], simulated: 0, release: () => waiting.splice(0).forEach((go) => go()) }
  const held = () => new Promise((go) => waiting.push(go))
  const never = () => new Promise(() => {})

  async function handle(url, body) {
    const method = new URL(url).pathname.split('/').pop()
    // The SDK sends grpc-web-text: the frame (5-byte header, message) as base64.
    const raw = Buffer.from(body)
    const message = new Uint8Array(raw[0] === 0 ? raw : Buffer.from(raw.toString('latin1'), 'base64')).subarray(5)
    node.calls.push(method)
    switch (method) {
      case 'GetBalance': {
        const req = G.GetBalanceRequest.fromBinary(message)
        const sui = long(req.coinType) === long(SUI)
        const inCoins = coinBalance * BigInt(coins)
        const ab = sui ? addressBalance : 0n
        return reply(G.GetBalanceResponse, { balance: { coinType: req.coinType, balance: inCoins + ab, coinBalance: inCoins, addressBalance: ab } })
      }
      case 'ListOwnedObjects': {
        const req = G.ListOwnedObjectsRequest.fromBinary(message)
        return reply(G.ListOwnedObjectsResponse, {
          objects: Array.from({ length: coins }, (_, i) => ({ objectId: addr(0xc0000 + i), version: 7n, digest: digestOf(i + 1), objectType: req.objectType, balance: coinBalance, owner: { kind: 1, address: req.owner } })),
        })
      }
      case 'GetServiceInfo':
        if (chain === 'hang') return new Promise(() => {})
        if (chain === 'drop') return null
        if (chain === 'refused') return refuse(14, 'unavailable')
        return reply(G.GetServiceInfoResponse, { chainId: CHAIN[chain], epoch: 100n })
      case 'GetEpoch':
        return reply(G.GetEpochResponse, { epoch: { epoch: 100n, referenceGasPrice: 1000n } })
      case 'SimulateTransaction': {
        const outcome = simulate(node.simulated++)
        if (outcome === 'drop') return null
        if (outcome === 'hang') return never()
        if (outcome === 'held') await held()
        if (outcome.code) return refuse(outcome.code, outcome.message)
        const { transaction } = G.SimulateTransactionRequest.fromBinary(message)
        const failed = outcome === 'failed' ? { description: 'InsufficientCoinBalance' } : outcome.failed
        return reply(G.SimulateTransactionResponse, {
          transaction: {
            effects: { epoch: 100n, status: failed ? { success: false, error: failed } : { success: true } },
            transaction: {
              ...transaction,
              gasPayment: { objects: [{ objectId: addr(0xfee), version: 3n, digest: digestOf(8) }], owner: transaction.sender, price: 1000n, budget: 5_000_000n },
            },
          },
        })
      }
      case 'ExecuteTransaction': {
        const req = G.ExecuteTransactionRequest.fromBinary(message)
        const bytes = req.transaction.bcs.value
        const signature = toBase64(req.signatures[0].bcs.value)
        const digest = TransactionDataBuilder.getDigestFromBytes(bytes)
        const i = node.executed.length
        node.executed.push({ bytes, signature, digest, at: Date.now(), baseUrl: url.slice(0, url.lastIndexOf('/sui.rpc')) })
        const outcome = execute(i)
        if (outcome === 'hang') return never()
        if (outcome === 'held' || outcome === 'held-failed') await held()
        if (outcome.code) return refuse(outcome.code, outcome.message)
        if (outcome === 'drop') return null
        if (outcome === 'timeout') return refuse(4, 'deadline exceeded')
        const failed = outcome === 'failed' || outcome === 'held-failed' ? { description: 'MoveAbort' } : outcome.failed
        return reply(G.ExecuteTransactionResponse, {
          transaction: {
            digest,
            effects: { changedObjects: failed ? [] : published(bytes, outcome), epoch: 100n, transactionDigest: digest, status: failed ? { success: false, error: failed } : { success: true }, gasUsed: { computationCost: 1n, storageCost: 1n, storageRebate: 0n, nonRefundableStorageFee: 0n } },
          },
        })
      }
      default:
        node.unexpected = [...(node.unexpected ?? []), method]
        return refuse(12, `unexpected ${method}`)
    }
  }

  /** fetch() replacement for tests that run the modules in Node. */
  node.fetch = async (url, init) => {
    const res = await handle(String(url), init.body)
    if (!res) throw new TypeError('fetch failed')
    return new Response(res.body, { status: res.status, headers: new Headers(res.headers) })
  }
  node.handle = handle
  return node
}

/** What an executed transaction does, read back from its bytes. */
export async function describe({ bytes, signature }) {
  const data = Transaction.from(bytes).getData()
  const signer = await verifyTransactionSignature(bytes, signature)
  const call = data.commands.find((c) => c.MoveCall?.function === 'disperse_token')?.MoveCall
  const pure = (arg) => Buffer.from(data.inputs[arg.Input].Pure.bytes, 'base64')
  const split = data.commands.find((c) => c.SplitCoins)?.SplitCoins
  return {
    sender: data.sender,
    signedBySender: signer.toSuiAddress() === data.sender,
    target: `${call.package}::${call.module}::${call.function}`,
    typeArguments: call.typeArguments,
    recipients: bcs.vector(bcs.Address).parse(pure(call.arguments[1])),
    amounts: bcs.vector(bcs.u64()).parse(pure(call.arguments[2])),
    split: split ? bcs.u64().parse(pure(split.amounts[0])) : null,
  }
}

/** What an executed publication does, read back from its bytes. */
export async function describePublish({ bytes, signature }) {
  const data = Transaction.from(bytes).getData()
  const signer = await verifyTransactionSignature(bytes, signature)
  const { modules, dependencies } = data.commands[0].Publish
  const transfer = data.commands[1].TransferObjects
  const to = data.inputs[transfer.address.Input].Pure.bytes
  return {
    sender: data.sender,
    signedBySender: signer.toSuiAddress() === data.sender,
    commands: data.commands.map((c) => c.$kind).join(),
    modules,
    dependencies,
    upgradeCapTo: bcs.Address.parse(Buffer.from(to, 'base64')),
  }
}
