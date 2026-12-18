import { isAddress, parseUnits } from 'viem'
import { DISPERSE_CREATEX, DISPERSE_LEGACY, DISPERSE_RUNTIME, MAX_UINT256, disperseAbi, disperseAddress, erc20Abi } from './contracts'

/*
 * Disperse logic from CartelAI/robots-frontend 71067c4, as pure functions (no logging):
 * - parseRecipients: DisperseToken.tsx parseAmounts (same regex, lower-cased address, parseUnits, bad amounts skipped)
 * - totals / disperseMessage: DisperseToken.tsx getTotalAmount / getLeftAmount / getDisperseMessage
 * - isDisperseContract: utils/wallet/contractVerify.ts (exact or prefix match against the runtime)
 * - candidateAddresses: the legacy → createx → custom order checked by DisperseToken.tsx
 * - buildCall: TransactionButton.tsx writeContract parameters for each action
 * e2e/parity-disperse.mjs compares every function with the Robots original.
 */

export type Hex = `0x${string}`
export type Asset = 'ether' | 'token'
export type TxAction = 'disperseEther' | 'disperseToken' | 'approve' | 'deny'

export interface Recipient {
  address: Hex
  value: bigint
}

export interface TokenInfo {
  address?: Hex
  name?: string
  symbol?: string
  decimals?: number
  balance?: bigint
  allowance?: bigint
}

const PATTERN = /(0x[0-9a-fA-F]{40})[,\s=:;]+([0-9]+(?:\.[0-9]+)?)/g

/** Robots parseAmounts: every `address <sep> amount` match in the text, in order; duplicates are kept. */
export function parseRecipients(text: string, decimals: number): Recipient[] {
  if (!text) return []
  const out: Recipient[] = []
  const pattern = new RegExp(PATTERN.source, 'g')
  let result: RegExpExecArray | null
  while ((result = pattern.exec(text)) !== null) {
    const address = result[1].toLowerCase()
    if (!isAddress(address)) continue
    try {
      out.push({ address: address as Hex, value: parseUnits(result[2], decimals) })
    } catch {
      // Robots skips amounts parseUnits rejects (e.g. more decimals than the token has).
    }
  }
  return out
}

/** UI hint only (does not change parsing): 1-based numbers of non-empty lines without a recognisable entry. */
export function unrecognizedLines(text: string, decimals: number): number[] {
  const lines = text.split(/\r?\n/)
  const out: number[] = []
  lines.forEach((line, i) => {
    if (line.trim() && parseRecipients(line, decimals).length === 0) out.push(i + 1)
  })
  return out
}

export function totalOf(recipients: Recipient[]): bigint {
  return recipients.reduce((total, r) => total + r.value, 0n)
}

/** Robots getDisperseMessage, with Robots' fallbacks (unknown balance and allowance count as 0). */
export function disperseMessage(asset: Asset, total: bigint, balance: bigint | undefined, allowance: bigint | undefined): 'needs allowance' | '余额不足' | undefined {
  if (asset === 'token' && (allowance ?? 0n) < total) return 'needs allowance'
  if ((balance ?? 0n) - total < 0n) return '余额不足'
  return undefined
}

export function isDisperseContract(bytecode: string | undefined): boolean {
  if (!bytecode || bytecode === '0x') return false
  const clean = bytecode.startsWith('0x') ? bytecode.substring(2) : bytecode
  const runtime = DISPERSE_RUNTIME.substring(2)
  return clean === runtime || clean.substring(0, runtime.length) === runtime
}

export function candidateAddresses(custom?: Hex): { address: Hex; label: string }[] {
  return [
    { address: DISPERSE_LEGACY.address, label: 'legacy' },
    { address: DISPERSE_CREATEX.address, label: 'createx' },
    ...(custom ? [{ address: custom, label: 'custom' }] : []),
  ]
}

/** Robots TokenLoader: the allowance is read for the per-chain address from generated.ts. */
export function allowanceSpender(chainId: number | undefined): Hex | undefined {
  if (!chainId) return undefined
  return (disperseAddress as Record<number, Hex | undefined>)[chainId]
}

export interface BuiltCall {
  address: Hex
  abi: typeof disperseAbi | typeof erc20Abi
  functionName: 'disperseEther' | 'disperseToken' | 'approve'
  args: readonly unknown[]
  value?: bigint
}

/** TransactionButton parameters. `contract` falls back to the legacy address, as in Robots. */
export function buildCall(action: TxAction, recipients: Recipient[], token: TokenInfo, contract?: Hex): BuiltCall | null {
  const contractAddress = contract || DISPERSE_LEGACY.address
  if (action === 'disperseEther') {
    return {
      address: contractAddress,
      abi: disperseAbi,
      functionName: 'disperseEther',
      args: [recipients.map((r) => r.address), recipients.map((r) => r.value)],
      value: recipients.reduce((sum, r) => BigInt(sum) + r.value, BigInt(0)),
    }
  }
  if (!token.address) return null
  if (action === 'disperseToken') {
    return {
      address: contractAddress,
      abi: disperseAbi,
      functionName: 'disperseToken',
      args: [token.address, recipients.map((r) => r.address), recipients.map((r) => r.value)],
    }
  }
  return {
    address: token.address,
    abi: erc20Abi,
    functionName: 'approve',
    args: [contractAddress, action === 'approve' ? MAX_UINT256 : 0n],
  }
}

/** Robots WalletImportButton (addressOnly): one `address amount` line per wallet, appended to existing text. */
export function walletGroupLines(addresses: string[], amount: string): string {
  return addresses.map((a) => `${a} ${amount}`).join('\n')
}

export function appendLines(current: string, lines: string): string {
  return current.trim() ? current + '\n' + lines : lines
}

/** Robots rejects the default amount when parseFloat gives NaN or ≤ 0. */
export function validDefaultAmount(amount: string): boolean {
  const n = parseFloat(amount)
  return !(isNaN(n) || n <= 0)
}
