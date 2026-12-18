/* global setTimeout */
// NV-206 fixtures shared by e2e/disperse.mjs (and the Robots-side run kept in the plan evidence):
// - fakeWallet: an EIP-1193 provider injected as window.ethereum. It answers account / chain / getCode
//   requests from fixture state and RECORDS eth_sendTransaction instead of sending it (returns a fake hash).
//   It holds no private key; nothing is signed.
// - createRpc: a fixture JSON-RPC server for page.route. It answers the read calls the page makes
//   (balance, ERC20 name/symbol/decimals/balanceOf/allowance, getCode, receipts) and records every body.
// No real chain, RPC or wallet is ever contacted.
import { decodeFunctionData, encodeFunctionResult, parseAbi } from 'viem'

export const DISPERSE = '0x94ce0dd09c5d0bcd3bfd0f4adb8759e01451aca5'
export const CREATEX = '0xba5ed099633d3b313e4d5f7bdc1305d3c28ba5ed'
export const ACCOUNT = '0x' + 'a1'.repeat(20) // fixture account address (no key exists for it here)
export const TOKEN = '0x' + 'cd'.repeat(20)
export const MAX = (1n << 256n) - 1n

export const ERC20 = parseAbi([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
])
export const DISPERSE_ABI = parseAbi([
  'function disperseEther(address[] recipients, uint256[] values) payable',
  'function disperseToken(address token, address[] recipients, uint256[] values)',
  'function disperseTokenSimple(address token, address[] recipients, uint256[] values)',
])
export const CREATEX_ABI = parseAbi(['function deployCreate2(bytes32 salt, bytes initCode) payable returns (address)'])
// wagmi batches reads through Multicall3 (default `batch.multicall`, same in Robots).
export const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11'
const MULTICALL_ABI = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[] returnData)',
  'function getEthBalance(address addr) view returns (uint256 balance)',
])

/** Runs in the page (addInitScript). `cfg`: { chainId, account, code: {addr: hex}, delayGetCode, reject }. */
export function fakeWallet(cfg) {
  const state = { chainId: cfg.chainId, accounts: [cfg.account], code: cfg.code || {}, calls: [], sent: [], reject: !!cfg.reject, n: 0 }
  const listeners = {}
  const emit = (ev, ...a) => (listeners[ev] || []).forEach((f) => f(...a))
  const err = (code, message) => Object.assign(new Error(message), { code })
  window.__wallet = state
  window.ethereum = {
    isMetaMask: true,
    async request({ method, params }) {
      state.calls.push({ method, params: params ? JSON.parse(JSON.stringify(params)) : undefined })
      switch (method) {
        case 'eth_requestAccounts':
        case 'eth_accounts':
          return state.accounts
        case 'eth_chainId':
          return state.chainId
        case 'net_version':
          return String(parseInt(state.chainId, 16))
        case 'wallet_requestPermissions':
        case 'wallet_getPermissions':
          return [{ parentCapability: 'eth_accounts' }]
        case 'wallet_revokePermissions':
          return null
        case 'wallet_switchEthereumChain':
          state.chainId = params[0].chainId
          emit('chainChanged', state.chainId)
          return null
        case 'eth_getCode':
          if (cfg.delayGetCode) await new Promise((r) => setTimeout(r, cfg.delayGetCode))
          return state.code[String(params[0]).toLowerCase()] || '0x'
        case 'eth_blockNumber':
          return '0x100'
        case 'eth_estimateGas':
          return '0x5208'
        case 'eth_gasPrice':
          return '0x3b9aca00'
        case 'eth_maxPriorityFeePerGas':
          return '0x3b9aca00'
        case 'eth_sendTransaction': {
          if (state.reject) throw err(4001, 'User rejected the request.')
          state.sent.push(params[0])
          state.n += 1
          return '0x' + String(state.n).padStart(64, 'e')
        }
        default:
          throw err(4200, 'fixture wallet: unsupported method ' + method)
      }
    },
    on(ev, f) {
      ;(listeners[ev] = listeners[ev] || []).push(f)
    },
    removeListener(ev, f) {
      listeners[ev] = (listeners[ev] || []).filter((x) => x !== f)
    },
  }
}

const hex = (n) => '0x' + BigInt(n).toString(16)

/** Fixture JSON-RPC. Mutate `rpc` fields between steps (native, mode, token, code). */
export function createRpc() {
  const rpc = {
    chainId: 56,
    mode: 'ok', // ok | error | slow
    native: 10n * 10n ** 18n,
    token: { name: 'Fixture Token', symbol: 'TST', decimals: 6, balance: 1000n * 10n ** 6n, allowance: 0n },
    code: {}, // address → bytecode for eth_getCode via the transport
    bodies: [], // every JSON-RPC body that reached the fixture
    calls: [], // decoded contract reads (inner calls of multicall included)
    hosts: new Set(),
  }
  // One contract call → return data (or null = revert). Records each inner call for assertions.
  const call = (to, data) => {
    const target = String(to).toLowerCase()
    if (target === MULTICALL3) {
      const { functionName, args } = decodeFunctionData({ abi: MULTICALL_ABI, data })
      if (functionName === 'getEthBalance') {
        rpc.calls.push({ to: target, fn: 'getEthBalance', args })
        return encodeFunctionResult({ abi: MULTICALL_ABI, functionName, result: rpc.native })
      }
      const results = args[0].map((c) => {
        const r = call(c.target, c.callData)
        return { success: r !== null, returnData: r ?? '0x' }
      })
      return encodeFunctionResult({ abi: MULTICALL_ABI, functionName: 'aggregate3', result: results })
    }
    if (target !== TOKEN) return null
    const { functionName, args } = decodeFunctionData({ abi: ERC20, data })
    rpc.calls.push({ to: target, fn: functionName, args })
    const t = rpc.token
    const value = { name: t.name, symbol: t.symbol, decimals: t.decimals, balanceOf: t.balance, allowance: t.allowance }[functionName]
    return encodeFunctionResult({ abi: ERC20, functionName, result: value })
  }
  const answer = (req) => {
    const { id, method, params } = req
    const ok = (result) => ({ jsonrpc: '2.0', id, result })
    switch (method) {
      case 'eth_chainId':
        return ok(hex(rpc.chainId))
      case 'eth_blockNumber':
        return ok('0x100')
      case 'eth_getBalance':
        return ok(hex(rpc.native))
      case 'eth_getCode':
        return ok(rpc.code[String(params[0]).toLowerCase()] || '0x')
      case 'eth_call': {
        const { to, data } = params[0]
        const r = call(to, data)
        return r === null ? { jsonrpc: '2.0', id, error: { code: 3, message: 'execution reverted' } } : ok(r)
      }
      case 'eth_getTransactionReceipt':
        return ok({
          blockHash: '0x' + 'b'.repeat(64),
          blockNumber: '0x100',
          contractAddress: null,
          cumulativeGasUsed: '0x5208',
          effectiveGasPrice: '0x3b9aca00',
          from: ACCOUNT,
          gasUsed: '0x5208',
          logs: [],
          logsBloom: '0x' + '0'.repeat(512),
          status: '0x1',
          to: DISPERSE,
          transactionHash: params[0],
          transactionIndex: '0x0',
          type: '0x2',
        })
      case 'eth_getTransactionByHash':
        return ok(null)
      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: 'fixture: unsupported ' + method } }
    }
  }
  const handle = async (route) => {
    const body = JSON.parse(route.request().postData() || 'null')
    rpc.bodies.push(body)
    rpc.hosts.add(new URL(route.request().url()).host)
    if (rpc.mode === 'error') return route.fulfill({ status: 500, body: 'fixture error' })
    if (rpc.mode === 'slow') await new Promise((r) => setTimeout(r, 1500))
    const out = Array.isArray(body) ? body.map(answer) : answer(body)
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) })
  }
  return { rpc, handle }
}

/** JSON-RPC methods that would write to a chain. None may ever reach the network. */
export const WRITE_METHODS = ['eth_sendTransaction', 'eth_sendRawTransaction', 'eth_sign', 'personal_sign', 'eth_signTypedData_v4', 'eth_signTransaction']

export function decodeSent(tx) {
  const to = String(tx.to).toLowerCase()
  const abi = to === CREATEX ? CREATEX_ABI : to === DISPERSE ? DISPERSE_ABI : ERC20
  const { functionName, args } = decodeFunctionData({ abi, data: tx.data })
  return { to, functionName, args, value: tx.value ? BigInt(tx.value) : 0n, from: String(tx.from).toLowerCase() }
}

/** BigInt-safe JSON for evidence files. */
export const toJson = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2)
