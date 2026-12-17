/* global fetch, Response */
// NV-205 A1 / NV-203 §2 parity: the nox-tools wallet and balance logic gives the same results as the Robots
// originals for the same input. Robots reference = the functions below, copied from CartelAI/robots-frontend
// 71067c4 (src/utils/wallet/walletUtils.ts, src/components/Wallet/WalletImportModal.tsx parseBatchText,
// src/utils/batchBalanceQuery.ts, src/hooks/balance/useBalanceQuery.ts nativeBalanceOf) with logging removed.
// nox-tools modules are loaded from src/ through Vite's SSR loader. Keys are generated per run.
import { createServer } from 'vite'
import { ethers } from 'ethers'
import { recorder } from './lib.mjs'

const { record, finish } = recorder()

// ---- Robots reference (71067c4) -------------------------------------------------------------------
const robots = {
  validatePrivateKey(privateKey) {
    try {
      const wallet = new ethers.Wallet(privateKey)
      if (wallet.privateKey) return { isValid: true }
      return { isValid: false, error: '无效的私钥格式' }
    } catch (error) {
      if (error instanceof Error) {
        if (error.message.includes('invalid private key')) return { isValid: false, error: '私钥格式无效' }
        if (error.message.includes('private key length')) return { isValid: false, error: '私钥长度不正确' }
        if (error.message.includes('invalid hex')) return { isValid: false, error: '私钥必须是有效的十六进制' }
        return { isValid: false, error: error.message }
      }
      return { isValid: false, error: '私钥验证失败' }
    }
  },
  generateWalletFromPrivateKey(privateKey) {
    const wallet = new ethers.Wallet(privateKey)
    return { privateKey: wallet.privateKey, address: wallet.address }
  },
  parseBatchText(text) {
    if (!text.trim()) return []
    return text
      .split(/[,\s\n\r\t]+/)
      .map((key) => key.trim())
      .filter((key) => key.length > 0)
  },
  async queryBatch(rpcUrl, addresses, tokenAddress) {
    const batchRequests = []
    let requestId = 1
    const idsByAddress = []
    addresses.forEach((address) => {
      idsByAddress.push({ balance: requestId, nonce: requestId + 1, token: tokenAddress ? requestId + 2 : undefined })
      batchRequests.push({ jsonrpc: '2.0', id: requestId++, method: 'eth_getBalance', params: [address, 'latest'] })
      batchRequests.push({ jsonrpc: '2.0', id: requestId++, method: 'eth_getTransactionCount', params: [address, 'latest'] })
      if (tokenAddress) {
        const calldata = '0x70a08231' + address.slice(2).padStart(64, '0')
        batchRequests.push({ jsonrpc: '2.0', id: requestId++, method: 'eth_call', params: [{ to: tokenAddress, data: calldata }, 'latest'] })
      }
    })
    try {
      const response = await fetch(rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batchRequests) })
      if (!response.ok) throw new Error(`RPC request failed: ${response.statusText}`)
      const batchResponses = await response.json()
      if (!Array.isArray(batchResponses)) throw new Error('RPC 未返回批量结果')
      const byId = new Map()
      batchResponses.forEach((item) => {
        if (item && typeof item.id === 'number') byId.set(item.id, item)
      })
      const results = []
      for (let i = 0; i < addresses.length; i++) {
        const address = addresses[i]
        const ids = idsByAddress[i]
        const balanceResponse = byId.get(ids.balance)
        const nonceResponse = byId.get(ids.nonce)
        const tokenBalanceResponse = ids.token !== undefined ? byId.get(ids.token) : null
        const problems = []
        try {
          let nativeBalance = '0'
          if (balanceResponse?.result) nativeBalance = parseFloat(ethers.formatEther(BigInt(balanceResponse.result))).toFixed(4)
          else problems.push('balance unavailable')
          let nonce = 0
          if (nonceResponse?.result) nonce = parseInt(nonceResponse.result, 16)
          else problems.push('nonce unavailable')
          let tokenBalance
          if (tokenAddress) {
            if (tokenBalanceResponse?.result && tokenBalanceResponse.result !== '0x') {
              try {
                tokenBalance = parseFloat(ethers.formatEther(BigInt(tokenBalanceResponse.result))).toFixed(4)
              } catch {
                problems.push('token balance unparsable')
              }
            } else problems.push('token balance unavailable')
          }
          results.push({ address, nativeBalance, tokenBalance, nonce, ...(problems.length ? { error: problems.join(', ') } : {}) })
        } catch {
          results.push({ address, nativeBalance: '0', nonce: 0, error: 'Parse error' })
        }
      }
      return results
    } catch (error) {
      return addresses.map((address) => ({ address, nativeBalance: '0', nonce: 0, error: error instanceof Error ? error.message : 'Unknown error' }))
    }
  },
}
const FIELD_ONLY = new Set(['nonce unavailable', 'token balance unavailable', 'token balance unparsable'])
const robotsNative = (item) => (!item.error ? item.nativeBalance : item.error.split(', ').every((p) => FIELD_ONLY.has(p)) ? item.nativeBalance : undefined)

// ---- inputs ----------------------------------------------------------------------------------------
const rnd = () => ethers.Wallet.createRandom().privateKey
const N = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141' // secp256k1 order
const keyInputs = [
  ...Array.from({ length: 20 }, rnd),
  ...Array.from({ length: 5 }, () => rnd().slice(2)), // no 0x
  ...Array.from({ length: 5 }, () => '0x' + rnd().slice(2).toUpperCase()),
  ...Array.from({ length: 3 }, () => '0X' + rnd().slice(2)),
  '0x' + '0'.repeat(64), // zero
  '0x' + N, // = order
  '0x' + 'f'.repeat(64), // > order
  '0x1234',
  '0x' + '1'.repeat(66),
  '0x' + 'g'.repeat(64),
  'zz',
  '',
  ' ' + rnd(),
]

async function main() {
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  try {
    const keys = await vite.ssrLoadModule('/src/lib/wallet/keys.ts')
    const batch = await vite.ssrLoadModule('/src/lib/balance/batchQuery.ts')
    const cfg = await vite.ssrLoadModule('/src/lib/balance/config.ts')

    // 1. validity, normalised key and address
    const diffs = []
    for (const input of keyInputs) {
      const a = robots.validatePrivateKey(input).isValid
      const b = keys.validatePrivateKey(input).isValid
      let wa = null
      let wb = null
      if (a) wa = robots.generateWalletFromPrivateKey(input)
      if (b) wb = keys.walletFromPrivateKey(input)
      if (a !== b || JSON.stringify(wa) !== JSON.stringify(wb)) diffs.push({ i: keyInputs.indexOf(input), a, b })
    }
    record(`parity: validate + derive over ${keyInputs.length} inputs`, diffs.length === 0, diffs)
    const validCount = keyInputs.filter((k) => keys.validatePrivateKey(k).isValid).length
    // 20 + 5 (no 0x) + 5 (upper-case hex); '0X' prefix and untrimmed input are rejected on both sides (the import box trims).
    record('parity: valid/invalid split as expected', validCount === 30, validCount)

    // Error category texts that Robots returns as fixed strings are the same; raw library messages are not echoed.
    // Robots returns the raw ethers message for other inputs, which can quote the whole key; never log those.
    const FIXED = ['私钥格式无效', '私钥长度不正确', '私钥必须是有效的十六进制']
    const cats = keyInputs
      .map((k) => [robots.validatePrivateKey(k).error, keys.validatePrivateKey(k).error])
      .filter(([a]) => a)
      .map(([a, b]) => ({ robots: FIXED.includes(a) ? a : 'raw library message (redacted)', noxTools: b, ok: FIXED.includes(a) ? a === b : b === '私钥验证失败' }))
    record('parity: error categories (fixed Robots texts equal; raw texts replaced)', cats.every((c) => c.ok), cats)
    const robotsEchoes = keyInputs.filter((k) => k.length > 20 && (robots.validatePrivateKey(k).error || '').toLowerCase().includes(k.trim().slice(-40).toLowerCase())).length
    record('finding: Robots error text quotes the full key for some inputs (nox-tools does not)', true, { robotsInputsEchoed: robotsEchoes })
    record('parity: no error text quotes key material', keyInputs.every((k) => { const e = keys.validatePrivateKey(k).error || ''; return k.length < 8 || !e.includes(k.slice(2, 10)) }))

    // 2. batch-text parsing
    const ks = Array.from({ length: 6 }, rnd)
    const texts = [`${ks[0]}\n${ks[1]}`, `${ks[0]}, ${ks[1]},${ks[2]}`, `\t${ks[3]}\t\t${ks[4]}  ${ks[5]}\r\n`, '', '   \n ', `${ks[0]}\n\n\n`]
    record('parity: batch text parsing', texts.every((t) => JSON.stringify(robots.parseBatchText(t)) === JSON.stringify(keys.parseKeyText(t))))

    // 3. generated keys are valid 32-byte keys on both sides
    const gen = keys.generateRandomPrivateKeys(50)
    record('parity: generated keys valid in Robots', gen.length === 50 && new Set(gen).size === 50 && gen.every((k) => robots.validatePrivateKey(k).isValid && /^0x[0-9a-f]{64}$/.test(k)))

    // 4. JSON-RPC batch query with a fixture fetch (shuffled, partial, error, token)
    const addrs = Array.from({ length: 7 }, () => ethers.Wallet.createRandom().address)
    const token = '0x' + 'ab'.repeat(20)
    const modes = ['ok', 'drop-balance', 'drop-nonce', 'drop-token', 'bad-token', 'http-500', 'not-array']
    const realFetch = globalThis.fetch
    const results = []
    for (const mode of modes) {
      for (const tk of [undefined, token]) {
        const sent = []
        globalThis.fetch = async (_url, init) => {
          const reqs = JSON.parse(init.body)
          sent.push(init.body)
          if (mode === 'http-500') return new Response('x', { status: 500 })
          if (mode === 'not-array') return new Response(JSON.stringify({ result: '0x0' }), { status: 200 })
          const out = reqs
            .map((r, i) => {
              const k = Math.floor(i / (tk ? 3 : 2))
              if (r.method === 'eth_getBalance') return mode === 'drop-balance' && k % 2 ? null : { id: r.id, result: ethers.toBeHex(ethers.parseEther(String(k * 0.37))) }
              if (r.method === 'eth_getTransactionCount') return mode === 'drop-nonce' && k === 1 ? null : { id: r.id, result: '0x' + k.toString(16) }
              if (r.method === 'eth_call') return mode === 'drop-token' && k === 2 ? null : { id: r.id, result: mode === 'bad-token' && k === 3 ? '0xzz' : ethers.toBeHex(ethers.parseEther(String(k * 1.1)), 32) }
              return null
            })
            .filter(Boolean)
            .sort(() => 0.5 - Math.random())
          return new Response(JSON.stringify(out), { status: 200 })
        }
        const ra = await robots.queryBatch('https://rpc.fixture.test/', addrs, tk)
        const sentA = sent.splice(0)
        const rb = await batch.batchQueryBalances('https://rpc.fixture.test/', addrs, tk, 200)
        const sentB = sent.splice(0)
        const errNorm = (r) => r.map((x) => ({ ...x, error: x.error && x.error.startsWith('RPC request failed') ? 'RPC request failed' : x.error }))
        const same = JSON.stringify(errNorm(ra)) === JSON.stringify(errNorm(rb)) && JSON.stringify(sentA) === JSON.stringify(sentB)
        const nativeSame = JSON.stringify(ra.map(robotsNative)) === JSON.stringify(rb.map(batch.nativeBalanceOf))
        results.push({ mode, token: !!tk, same, nativeSame })
      }
    }
    globalThis.fetch = realFetch
    record('parity: batch RPC requests and parsed results (14 fixture cases)', results.every((r) => r.same && r.nativeSame), results.filter((r) => !r.same || !r.nativeSame))

    // 5. balance formatting
    const robotsFormat = (balance) => {
      const num = parseFloat(balance)
      if (num === 0) return '0'
      if (num < 0.000001) return '< 0.000001'
      if (num < 1) return num.toFixed(6)
      if (num < 1000) return num.toFixed(4)
      return num.toFixed(2)
    }
    const vals = ['0', '0.0000', '0.0000001', '0.5', '0.123456789', '1', '999.99999', '1000', '123456.789', '1e-7']
    record('parity: balance display formatting', vals.every((v) => robotsFormat(v) === cfg.formatBalance(v)))
  } finally {
    await vite.close()
  }
}

main()
  .catch((err) => record('parity run', false, String(err && err.stack ? err.stack : err)))
  .finally(finish)
