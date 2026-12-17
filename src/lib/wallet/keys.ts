import { Wallet as EthersWallet } from 'ethers'
import type { Wallet } from './types'

/*
 * Private-key handling migrated from Robots `src/utils/wallet/walletUtils.ts` (CartelAI/robots-frontend 71067c4).
 * Parsing, normalisation and address derivation are unchanged (ethers 6 `Wallet`), so the same input yields the
 * same wallets on both sites (NV-203 §2; checked by e2e/parity.mjs).
 *
 * Key safety: nothing here logs, uploads or echoes a private key. Error texts are fixed strings; the raw library
 * message is never surfaced because it may quote the input.
 */

export type KeyError = '私钥格式无效' | '私钥长度不正确' | '私钥必须是有效的十六进制' | '私钥验证失败'

export function validatePrivateKey(privateKey: string): { isValid: boolean; error?: KeyError } {
  try {
    const wallet = new EthersWallet(privateKey)
    if (wallet.privateKey) return { isValid: true }
    return { isValid: false, error: '私钥格式无效' }
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.includes('invalid private key')) return { isValid: false, error: '私钥格式无效' }
    if (message.includes('private key length')) return { isValid: false, error: '私钥长度不正确' }
    if (message.includes('invalid hex')) return { isValid: false, error: '私钥必须是有效的十六进制' }
    return { isValid: false, error: '私钥验证失败' }
  }
}

export function walletFromPrivateKey(privateKey: string): Wallet {
  try {
    const wallet = new EthersWallet(privateKey)
    return { privateKey: wallet.privateKey, address: wallet.address }
  } catch {
    throw new Error('生成钱包失败：私钥无效')
  }
}

export interface KeyValidation {
  valid: string[]
  /** `index` is the 0-based position in the submitted list; the key itself is not kept. */
  invalid: { index: number; error: KeyError }[]
}

export function validatePrivateKeys(privateKeys: string[]): KeyValidation {
  const valid: string[] = []
  const invalid: KeyValidation['invalid'] = []
  privateKeys.forEach((key, index) => {
    const result = validatePrivateKey(key)
    if (result.isValid) valid.push(key)
    else invalid.push({ index, error: result.error ?? '私钥验证失败' })
  })
  return { valid, invalid }
}

export function generateRandomPrivateKeys(count: number): string[] {
  const keys: string[] = []
  for (let i = 0; i < count; i++) keys.push(EthersWallet.createRandom().privateKey)
  return keys
}

/** Batch text → keys. Same separators as Robots: newline, comma, space, tab. */
export function parseKeyText(text: string): string[] {
  if (!text.trim()) return []
  return text
    .split(/[,\s\n\r\t]+/)
    .map((key) => key.trim())
    .filter((key) => key.length > 0)
}

/** Short, non-sensitive label for an address (never used for keys). */
export function shortAddress(address: string): string {
  return address.length > 14 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address
}
