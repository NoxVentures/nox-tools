import type { Address, Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

/*
 * Private-key text → wallets (Robots batchtrade parseWallets, 71067c4). Same separators, 0x prefixing, 64-hex
 * check, lower-case addresses and de-duplication. Unlike Robots, nothing here logs the input: it is key material.
 */

export interface TradeWallet {
  address: Address
  privateKey: Hex
}

export interface ParsedWallets {
  added: TradeWallet[]
  duplicates: number
  /** Entries that are not a private key (addresses in "address key" lines included) */
  skipped: number
}

export function parseWallets(text: string, existing: readonly { address: string }[] = []): ParsedWallets {
  const added: TradeWallet[] = []
  const seen = new Set(existing.map((w) => w.address))
  let duplicates = 0
  let skipped = 0
  const entries = text
    .split(/[\n,\s]+/)
    .map((k) => k.trim())
    .filter((k) => k.length > 0)
  for (const entry of entries) {
    const key = (entry.startsWith('0x') ? entry : `0x${entry}`) as Hex
    if (!/^[0-9a-fA-F]{64}$/.test(key.slice(2))) {
      skipped += 1
      continue
    }
    try {
      const address = privateKeyToAccount(key).address.toLowerCase() as Address
      if (seen.has(address)) {
        duplicates += 1
        continue
      }
      seen.add(address)
      added.push({ address, privateKey: key })
    } catch {
      skipped += 1
    }
  }
  return { added, duplicates, skipped }
}
