// NV-206 T1 parity: the nox-tools disperse logic gives the same results as the Robots originals for the same
// input. Robots reference = the code below, copied from CartelAI/robots-frontend 71067c4 with logging removed:
// - src/pages/tools/DisperseToken.tsx: parseAmounts, getTotalAmount, getBalance, getLeftAmount, getDisperseMessage,
//   the approve/revoke choice and the disabled rules of the two disperse buttons
// - src/utils/wallet/contractVerify.ts: isDisperseContract
// - src/components/Tools/TransactionButton.tsx: writeContract parameters per action
// - src/components/Wallet/WalletImportButton.tsx (addressOnly): wallet-group lines
// - src/utils/wallet/deploy.ts, src/generated.ts, src/abi/erc20.ts: contract constants (sha256 of the Robots values)
// nox-tools modules are loaded from src/ through Vite's SSR loader. Calldata is encoded with each side's ABI.
import { createHash } from 'node:crypto'
import { createServer } from 'vite'
import { encodeFunctionData, isAddress, parseUnits } from 'viem'
import { recorder } from './lib.mjs'

const { record, finish } = recorder()
const sha = (s) => createHash('sha256').update(s).digest('hex')

// ---- Robots reference (71067c4) -------------------------------------------------------------------
const ROBOTS_CONST = {
  runtime: { length: 18864, sha256: '0bc0448066e4151bad591886a94d0c13e73665d40e6a0adf8a8eb3da5c41e9ed' },
  salt: { length: 66, sha256: '5c97b36b48e8d551b0285a24922acbea038d7f4461aab831ba276309636da728' },
  initcode: { length: 19226, sha256: '427301a832f8e53fda07ca1de1ef680fc09769251ff701c6cfe90cf48d546dc0' },
  legacy: '0x94ce0dd09C5D0bcd3Bfd0F4ADB8759E01451aCA5',
  createx: '0x94ce0dd09C5D0bcd3Bfd0F4ADB8759E01451aCA5',
  createXFactory: '0xba5Ed099633D3B313e4D5F7bdc1305d3c28ba5Ed',
}
const ROBOTS_DISPERSE_ABI = [
  { constant: false, payable: false, type: 'function', inputs: [{ name: 'token', type: 'address' }, { name: 'recipients', type: 'address[]' }, { name: 'values', type: 'uint256[]' }], name: 'disperseTokenSimple', outputs: [], stateMutability: 'nonpayable' },
  { constant: false, payable: false, type: 'function', inputs: [{ name: 'token', type: 'address' }, { name: 'recipients', type: 'address[]' }, { name: 'values', type: 'uint256[]' }], name: 'disperseToken', outputs: [], stateMutability: 'nonpayable' },
  { constant: false, payable: true, type: 'function', inputs: [{ name: 'recipients', type: 'address[]' }, { name: 'values', type: 'uint256[]' }], name: 'disperseEther', outputs: [], stateMutability: 'payable' },
]
const ROBOTS_APPROVE_ABI = [{ name: 'approve', type: 'function', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }] }]
const ROBOTS_CREATEX_DEPLOY = [{ type: 'function', inputs: [{ name: 'salt', internalType: 'bytes32', type: 'bytes32' }, { name: 'initCode', internalType: 'bytes', type: 'bytes' }], name: 'deployCreate2', outputs: [{ name: 'newContract', internalType: 'address', type: 'address' }], stateMutability: 'payable' }]

const robots = {
  parseAmounts(textareaValue, sending, token) {
    if (!textareaValue) return null // Robots returns early and keeps the previous list
    const pattern = /(0x[0-9a-fA-F]{40})[,\s=:;]+([0-9]+(?:\.[0-9]+)?)/g
    const newRecipients = []
    let result
    const decimals = sending === 'token' ? (token.decimals ?? 18) : 18
    try {
      while ((result = pattern.exec(textareaValue)) !== null) {
        const address = result[1].toLowerCase()
        if (isAddress(address)) {
          try {
            newRecipients.push({ address, value: parseUnits(result[2], decimals) })
          } catch {
            // skipped
          }
        }
      }
    } catch {
      // ignored
    }
    return newRecipients
  },
  getTotalAmount: (recipients) => recipients.reduce((total, recipient) => total + recipient.value, 0n),
  getBalance: (sending, token, balanceData) => (sending === 'token' ? (token.balance ?? 0n) : (balanceData?.value ?? 0n)),
  getDisperseMessage(sending, token, recipients, balanceData) {
    const total = robots.getTotalAmount(recipients)
    if (sending === 'token' && (token.allowance ?? 0n) < total) return 'needs allowance'
    if (robots.getBalance(sending, token, balanceData) - total < 0n) return '余额不足'
    return undefined
  },
  isDisperseContract(bytecode, runtime) {
    if (!bytecode || bytecode === '0x') return false
    const cleanBytecode = bytecode.startsWith('0x') ? bytecode.substring(2) : bytecode
    const cleanRuntime = runtime.startsWith('0x') ? runtime.substring(2) : runtime
    const startsWithRuntime = cleanBytecode.substring(0, cleanRuntime.length) === cleanRuntime
    return cleanBytecode === cleanRuntime || startsWithRuntime
  },
  txParams(action, recipients, token, customAddress) {
    const contractAddress = customAddress || ROBOTS_CONST.legacy
    if (action === 'disperseEther')
      return { address: contractAddress, abi: ROBOTS_DISPERSE_ABI, functionName: 'disperseEther', args: [recipients.map((r) => r.address), recipients.map((r) => r.value)], value: recipients.reduce((sum, r) => BigInt(sum) + r.value, BigInt(0)) }
    if (action === 'disperseToken' && token.address)
      return { address: contractAddress, abi: ROBOTS_DISPERSE_ABI, functionName: 'disperseToken', args: [token.address, recipients.map((r) => r.address), recipients.map((r) => r.value)] }
    if (action === 'approve' && token.address)
      return { address: token.address, abi: ROBOTS_APPROVE_ABI, functionName: 'approve', args: [contractAddress, BigInt('0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff')] }
    if (action === 'deny' && token.address) return { address: token.address, abi: ROBOTS_APPROVE_ABI, functionName: 'approve', args: [contractAddress, 0n] }
    return null
  },
  importText(addresses, defaultAmount, textareaValue) {
    const amount = parseFloat(defaultAmount)
    if (isNaN(amount) || amount <= 0) return { error: true }
    const walletText = addresses.map((a) => `${a} ${defaultAmount}`).join('\n')
    return { text: textareaValue.trim() ? textareaValue + '\n' + walletText : walletText }
  },
}

// ---- corpus -------------------------------------------------------------------------------------------
const A = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)
const texts = [
  `${A(0x11)} 3.141592\n${A(0x22)},2.7182\n${A(0x33)}=1.41421`,
  `${A(0x44)}:0.5\n${A(0x45)};1\n${A(0x46)}\t2\n${A(0x47)} , = 3`,
  `${A(0xab).toUpperCase().replace('0X', '0x')} 7\n${A(0xab)} 7`, // duplicate + upper-case
  `${A(0x11)} 1 ${A(0x22)} 2 ${A(0x33)} 3`, // several on one line
  `${A(0x11)} 0.000000000000000001\n${A(0x22)} 0.0000000000000000001\n${A(0x33)} 1.1234567`, // more decimals than 18 / 6
  `${A(0x11)} 1e18\n${A(0x22)} -5\n${A(0x33)} .5\n${A(0x44)} 5.\n${A(0x55)} 007`,
  `${A(0x11)} 115792089237316195423570985008687907853269984665640564039457584007913129639935`,
  `0x12345 1\n0xZZ${'1'.repeat(38)} 2\nhello\r\n${A(0x66)} 9\r\n`,
  `${A(0x11)}5\n${A(0x22)}  ,  6`,
  '',
  '   \n\n',
]
const tokens = [
  { sending: 'ether', token: {} },
  { sending: 'token', token: { address: '0x' + 'cd'.repeat(20), symbol: 'T6', decimals: 6, balance: 10n ** 9n, allowance: 0n } },
  { sending: 'token', token: { address: '0x' + 'cd'.repeat(20), symbol: 'T0', decimals: 0, balance: 5n, allowance: 10n ** 30n } },
  { sending: 'token', token: { address: '0x' + 'cd'.repeat(20), symbol: 'T18', decimals: 18, balance: 10n ** 20n, allowance: 3n * 10n ** 18n } },
]
const balances = [undefined, { value: 0n }, { value: 10n ** 18n }, { value: 10n ** 22n }]
const big = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() + 'n' : x))

async function main() {
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  try {
    const L = await vite.ssrLoadModule('/src/lib/disperse/logic.ts')
    const C = await vite.ssrLoadModule('/src/lib/disperse/contracts.ts')

    // 0. constants
    record('constants: runtime / salt / initcode identical to Robots (sha256)', ['runtime', 'salt', 'initcode'].every((k) => {
      const v = { runtime: C.DISPERSE_RUNTIME, salt: C.DISPERSE_CREATEX.salt, initcode: C.DISPERSE_CREATEX.initcode }[k]
      return v.length === ROBOTS_CONST[k].length && sha(v) === ROBOTS_CONST[k].sha256
    }))
    record('constants: legacy / createx / CreateX factory addresses', C.DISPERSE_LEGACY.address === ROBOTS_CONST.legacy && C.DISPERSE_CREATEX.address === ROBOTS_CONST.createx && C.CREATEX_ADDRESS === ROBOTS_CONST.createXFactory)
    record('constants: allowance spender map (generated disperseAddress) for the five networks', [1, 56, 8453].every((id) => L.allowanceSpender(id) === ROBOTS_CONST.legacy) && L.allowanceSpender(97) === undefined && L.allowanceSpender(59144) === undefined)
    record('constants: MaxUint256', C.MAX_UINT256 === 2n ** 256n - 1n)

    // 1. parsing
    const parseDiffs = []
    for (const text of texts)
      for (const t of tokens) {
        const a = robots.parseAmounts(text, t.sending, t.token) ?? []
        const b = L.parseRecipients(text, t.sending === 'token' ? (t.token.decimals ?? 18) : 18)
        if (big(a) !== big(b)) parseDiffs.push({ text: text.slice(0, 40), sending: t.sending, decimals: t.token.decimals, a: big(a), b: big(b) })
      }
    record(`parity: parse ${texts.length} texts × ${tokens.length} assets (address, value, order, duplicates)`, parseDiffs.length === 0, parseDiffs)

    // 2. totals, balance, left, message, button rules
    const ruleDiffs = []
    for (const text of texts)
      for (const t of tokens)
        for (const bal of balances) {
          const recipients = robots.parseAmounts(text, t.sending, t.token) ?? []
          if (!recipients.length) continue
          const total = robots.getTotalAmount(recipients)
          const left = robots.getBalance(t.sending, t.token, bal) - total
          const allowance = t.token.allowance ?? 0n
          const rob = {
            total,
            message: robots.getDisperseMessage(t.sending, t.token, recipients, bal),
            approveAction: allowance < total ? 'approve' : 'deny',
            etherDisabled: left < 0n,
            tokenDisabled: left < 0n || allowance < total,
          }
          const nbal = t.sending === 'token' ? t.token.balance : bal?.value
          const ntotal = L.totalOf(recipients)
          const nox = {
            total: ntotal,
            message: L.disperseMessage(t.sending, ntotal, nbal, t.token.allowance),
            approveAction: allowance < ntotal ? 'approve' : 'deny',
            // nox-tools additionally disables when the balance is unknown (Robots counted it as 0)
            etherDisabled: nbal === undefined || (nbal ?? 0n) - ntotal < 0n,
            tokenDisabled: nbal === undefined || (nbal ?? 0n) - ntotal < 0n || allowance < ntotal,
          }
          const unknownBalance = nbal === undefined
          const same =
            rob.total === nox.total &&
            rob.message === nox.message &&
            rob.approveAction === nox.approveAction &&
            (unknownBalance ? nox.etherDisabled && nox.tokenDisabled : rob.etherDisabled === nox.etherDisabled && rob.tokenDisabled === nox.tokenDisabled)
          if (!same) ruleDiffs.push({ text: text.slice(0, 30), sending: t.sending, bal: big(bal), rob: big(rob), nox: big(nox) })
        }
    record('parity: total, message, approve/revoke choice, disabled rules (unknown balance stays disabled)', ruleDiffs.length === 0, ruleDiffs)

    // 3. contract verification
    const runtime = C.DISPERSE_RUNTIME
    const codes = [undefined, '', '0x', runtime, runtime + 'a264697066735822', runtime.slice(2), runtime.slice(0, -2), '0x60806040', runtime.replace('6080', '6081'), runtime.toUpperCase()]
    record('parity: isDisperseContract over 10 bytecodes', codes.every((c) => robots.isDisperseContract(c, runtime) === L.isDisperseContract(c)), codes.map((c) => [robots.isDisperseContract(c, runtime), L.isDisperseContract(c)]))
    record('parity: candidate order legacy → createx → custom', big(L.candidateAddresses('0x' + 'ee'.repeat(20)).map((c) => c.label)) === big(['legacy', 'createx', 'custom']))

    // 4. transaction parameters and calldata
    const txDiffs = []
    let txCount = 0
    for (const text of texts.slice(0, 7))
      for (const t of tokens)
        for (const action of ['disperseEther', 'disperseToken', 'approve', 'deny'])
          for (const custom of [undefined, '0x' + 'ee'.repeat(20)]) {
            const recipients = robots.parseAmounts(text, t.sending, t.token) ?? []
            const a = robots.txParams(action, recipients, t.token, custom)
            const b = L.buildCall(action, recipients, t.token, custom)
            txCount++
            if (!a || !b) {
              if (!!a !== !!b) txDiffs.push({ action, a: !!a, b: !!b })
              continue
            }
            // Out-of-range amounts (> uint256) fail to encode on both sides: the wallet is never asked.
            const enc = (x) => {
              try {
                return encodeFunctionData({ abi: x.abi, functionName: x.functionName, args: x.args })
              } catch (e) {
                return 'encode error: ' + e.name
              }
            }
            const da = enc(a)
            const db = enc(b)
            if (da !== db || a.address !== b.address || (a.value ?? 0n) !== (b.value ?? 0n)) txDiffs.push({ action, sending: t.sending, text: text.slice(0, 30) })
          }
    record(`parity: to / calldata / value for ${txCount} (text × asset × action × contract) cases`, txDiffs.length === 0, txDiffs)
    const deployA = encodeFunctionData({ abi: ROBOTS_CREATEX_DEPLOY, functionName: 'deployCreate2', args: [C.DISPERSE_CREATEX.salt, C.DISPERSE_CREATEX.initcode] })
    const deployB = encodeFunctionData({ abi: C.createXDeployAbi, functionName: 'deployCreate2', args: [C.DISPERSE_CREATEX.salt, C.DISPERSE_CREATEX.initcode] })
    record('parity: CreateX deployCreate2(salt, initcode) calldata', deployA === deployB)

    // 5. wallet-group import
    const addrs = Array.from({ length: 5 }, (_, i) => A(0x70 + i).replace('0x7', '0x7'))
    const cases = [
      ['1', ''],
      ['0.25', ''],
      ['2', `${A(0x11)} 1`],
      ['3', '   '],
      ['0', ''],
      ['-1', ''],
      ['abc', ''],
      ['1abc', ''],
      ['.5', 'x'],
    ]
    const importDiffs = cases.filter(([amt, cur]) => {
      const a = robots.importText(addrs, amt, cur)
      const ok = L.validDefaultAmount(amt)
      if (a.error) return ok
      return !ok || a.text !== L.appendLines(cur, L.walletGroupLines(addrs, amt))
    })
    record(`parity: wallet-group import lines over ${cases.length} amount/text cases`, importDiffs.length === 0, importDiffs)
  } finally {
    await vite.close()
  }
}

main()
  .catch((err) => record('parity run', false, String(err && err.stack ? err.stack : err)))
  .finally(finish)
