/* global setTimeout */
// NV-207 fixtures shared by e2e/parity-batchtrade.mjs, e2e/batchtrade.mjs and the Robots-side run in the plan
// evidence: throwaway keys derived from a label, and an in-memory "chain" that answers JSON-RPC.
// It quotes V2 / V3 swaps, tracks nonces and allowances, and RECORDS eth_sendRawTransaction instead of
// broadcasting it. No real chain or RPC is ever contacted.
import { decodeFunctionData, encodeFunctionResult, keccak256, parseAbi, parseTransaction, recoverTransactionAddress, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

export const keyOf = (n, label = 'nox-tools batchtrade fixture') => keccak256(toHex(`${label} ${n}`))
export const walletOf = (n, label) => {
  const privateKey = keyOf(n, label)
  return { privateKey, address: privateKeyToAccount(privateKey).address }
}

export const TOKEN = '0x' + 'cd'.repeat(20)
export const USD = '0x' + 'ab'.repeat(20)
export const MAX = (1n << 256n) - 1n
export const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11'

export const ERC20 = parseAbi([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
])
export const V2 = parseAbi([
  'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[])',
  'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[])',
  'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[])',
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[])',
])
export const V3 = parseAbi([
  'struct Q { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }',
  'struct S { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }',
  'function quoteExactInputSingle(Q params) returns (uint256 amountOut, uint160 a, uint32 b, uint256 gasEstimate)',
  'function exactInputSingle(S params) payable returns (uint256)',
])
const MULTICALL = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[] returnData)',
  'function getEthBalance(address) view returns (uint256)',
])
const ALL = [...ERC20, ...V2, ...V3, ...MULTICALL]

export const decodeRaw = (raw) => {
  const tx = parseTransaction(raw)
  const { functionName, args } = decodeFunctionData({ abi: ALL, data: tx.data })
  return { to: tx.to.toLowerCase(), functionName, args, value: tx.value ?? 0n, gas: tx.gas, gasPrice: tx.gasPrice, nonce: tx.nonce ?? 0, type: tx.type, chainId: tx.chainId }
}

const hex = (n) => '0x' + BigInt(n).toString(16)
const low = (a) => String(a).toLowerCase()
// Stable pseudo-random per-mille rate for a pool.
const rate = (label) => 500n + (BigInt(keccak256(toHex(label))) % 400n)

export function createWorld(options = {}) {
  const w = {
    chainId: 56,
    tokens: { [TOKEN]: { symbol: 'TST', decimals: 18 }, [USD]: { symbol: 'USDX', decimals: 18 } },
    tokenBalance: 1234567890000000000000n,
    nativeBalance: 2500000000000000000n,
    v2: 1n, // multiplier of V2 quotes; 0n = no V2 pool
    v3: 1n, // same for V3
    allowance: 0n, // initial allowance of every owner/spender
    receipts: 'success', // success | revert | missing
    revertApprove: false,
    failBalanceOf: [], // owners whose token balance read fails
    nativeOf: {}, // native balance per owner (lower case), default nativeBalance
    failNative: [], // owners whose native balance read fails
    mode: 'ok', // ok | error
    sendError: () => null, // (decoded tx) → error message, transaction not accepted
    raw: [], // every signed transaction that reached the fixture: { raw, hash, from, tx }
    methods: {},
    delay: 0,
    hold: null, // a promise: replies wait for it, so a test can look at the loading state for as long as it needs
    ...options,
  }
  const allowances = new Map()
  const nonces = new Map()
  const txs = new Map()

  const call = (to, data) => {
    let d
    try {
      d = decodeFunctionData({ abi: ALL, data })
    } catch {
      return null
    }
    const { functionName: fn, args } = d
    const out = (abi, result) => encodeFunctionResult({ abi, functionName: fn, result })
    const t = w.tokens[low(to)]
    switch (fn) {
      case 'aggregate3':
        return out(MULTICALL, args[0].map((c) => {
          const r = call(c.target, c.callData)
          return { success: r !== null, returnData: r ?? '0x' }
        }))
      case 'getEthBalance':
        return out(MULTICALL, w.nativeBalance)
      case 'symbol':
      case 'decimals':
        return t ? out(ERC20, t[fn]) : null
      case 'balanceOf':
        return t && !w.failBalanceOf.includes(low(args[0])) ? out(ERC20, w.tokenBalance) : null
      case 'allowance':
        return t ? out(ERC20, allowances.get(low(to + args[0] + args[1])) ?? w.allowance) : null
      case 'getAmountsOut': {
        const path = args[1].map(low)
        const r = rate('v2' + path.join())
        if (!w.v2 || new Set(path).size !== path.length || r % 7n === 0n) return null // no pool on this path
        return out(V2, [...path.slice(1).map(() => args[0]), (args[0] * r * w.v2) / 1000n])
      }
      case 'quoteExactInputSingle': {
        const q = args[0]
        const r = rate('v3' + low(q.tokenIn + q.tokenOut) + q.fee)
        if (!w.v3 || r % 4n === 0n) return null
        return out(V3, [(q.amountIn * r * w.v3) / 1000n, 0n, 0, 100000n])
      }
      default:
        return null
    }
  }

  const answer = async ({ id, method, params }) => {
    w.methods[method] = (w.methods[method] ?? 0) + 1
    const ok = (result) => ({ jsonrpc: '2.0', id, result })
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
    switch (method) {
      case 'eth_chainId':
        return ok(hex(w.chainId))
      case 'eth_blockNumber':
        return ok('0x100')
      case 'eth_gasPrice':
      case 'eth_maxPriorityFeePerGas':
        return ok('0x3b9aca00')
      case 'eth_estimateGas':
        return ok('0xb71b')
      case 'eth_getBalance':
        return w.failNative.includes(low(params[0])) ? fail(-32000, 'fixture: balance unavailable') : ok(hex(w.nativeOf[low(params[0])] ?? w.nativeBalance))
      case 'eth_getTransactionCount':
        return ok(hex(nonces.get(low(params[0])) ?? 0))
      case 'eth_getBlockByNumber':
        return ok({ number: '0x100', baseFeePerGas: '0x5f5e100', gasLimit: '0x1c9c380', gasUsed: '0x0', timestamp: '0x1', transactions: [], hash: '0x' + 'b'.repeat(64) })
      case 'eth_call': {
        const r = call(params[0].to, params[0].data)
        return r === null ? fail(3, 'execution reverted') : ok(r)
      }
      case 'eth_sendRawTransaction': {
        const raw = params[0]
        const tx = decodeRaw(raw)
        const reason = w.sendError(tx)
        if (reason) return fail(-32000, reason)
        const from = low(await recoverTransactionAddress({ serializedTransaction: raw }))
        const hash = keccak256(raw)
        nonces.set(from, tx.nonce + 1)
        if (tx.functionName === 'approve' && !w.revertApprove) allowances.set(tx.to + from + low(tx.args[0]), tx.args[1])
        w.raw.push({ raw, hash, from, tx })
        txs.set(hash, { from, tx })
        return ok(hash)
      }
      case 'eth_getTransactionReceipt': {
        const t = txs.get(params[0])
        const approve = t?.tx.functionName === 'approve'
        if (!t || (w.receipts === 'missing' && !approve)) return ok(null)
        const good = approve ? !w.revertApprove : w.receipts === 'success'
        return ok({ blockHash: '0x' + 'b'.repeat(64), blockNumber: '0x100', contractAddress: null, cumulativeGasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', from: t.from, gasUsed: '0x5208', logs: [], logsBloom: '0x' + '0'.repeat(512), status: good ? '0x1' : '0x0', to: t.tx.to, transactionHash: params[0], transactionIndex: '0x0', type: '0x0' })
      }
      case 'eth_getTransactionByHash':
        return ok(null)
      default:
        return fail(-32601, 'fixture: unsupported ' + method)
    }
  }
  /** JSON-RPC body (single or batch) → { status, body } */
  const handle = async (body) => {
    if (w.mode === 'error') return { status: 500, body: { error: 'fixture error' } }
    if (w.hold) await w.hold
    if (w.delay) await new Promise((r) => setTimeout(r, w.delay))
    return { status: 200, body: Array.isArray(body) ? await Promise.all(body.map(answer)) : await answer(body) }
  }
  return { w, handle }
}

/** JSON-RPC methods that could change a chain or sign remotely. Only eth_sendRawTransaction may occur, and only at the fixture. */
export const SIGN_METHODS = ['eth_sendTransaction', 'eth_sign', 'personal_sign', 'eth_signTypedData_v4', 'eth_signTransaction', 'personal_importRawKey']
export const toJson = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 1)
