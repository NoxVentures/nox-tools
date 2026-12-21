import { parse } from 'csv-parse/browser/esm/sync'
import { isValidSuiAddress, normalizeSuiAddress } from '@mysten/sui/utils'
import { U64_MAX, parseUnits } from '../units'

/* Copied from adapt-sui-service 0b2f673 src/csv.ts; e2e/parity-sui.mjs compares both. */

export interface DisperseEntry {
  address: string
  amount: bigint
}

export const MAX_CSV_BYTES = 2_000_000

export const SAMPLE_CSV = `address,amount\n0x${'1'.repeat(64)},0.01\n0x${'2'.repeat(64)},0.02\n`

/** The source reads the list through FormData, which turns every line ending into CRLF. */
export const formText = (text: string) => text.replace(/\r\n?|\n/g, '\r\n')

export function parseDisperseCsv(content: string, decimals: number): DisperseEntry[] {
  const rows = parse(content.replace(/^\uFEFF/, ''), {
    columns: (headers: string[]) => headers.map((header) => header.trim().toLowerCase()),
    skip_empty_lines: true,
    trim: true,
  }) as Record<string, string>[]

  if (rows.length === 0) throw new Error('CSV 没有数据')
  const merged = new Map<string, bigint>()

  rows.forEach((row, index) => {
    const line = index + 2
    if (!('address' in row) || !('amount' in row)) {
      throw new Error('CSV 表头必须包含 address,amount')
    }
    const rawAddress = row.address?.trim() ?? ''
    if (!isValidSuiAddress(rawAddress)) {
      throw new Error(`第 ${line} 行 SUI 地址无效: ${rawAddress || '(空)'}`)
    }
    const address = normalizeSuiAddress(rawAddress)
    let amount: bigint
    try {
      amount = parseUnits(row.amount ?? '', decimals)
    } catch (error) {
      throw new Error(`第 ${line} 行: ${(error as Error).message}`)
    }
    const nextAmount = (merged.get(address) ?? 0n) + amount
    if (nextAmount > U64_MAX) {
      throw new Error(`地址 ${address} 合并后的金额超过 Sui u64 上限`)
    }
    merged.set(address, nextAmount)
  })

  return [...merged].map(([address, amount]) => ({ address, amount }))
}

export function chunkEntries(entries: DisperseEntry[], size: number): DisperseEntry[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('batch-size 必须是正整数')
  const chunks: DisperseEntry[][] = []
  for (let index = 0; index < entries.length; index += size) {
    chunks.push(entries.slice(index, index + size))
  }
  return chunks
}
