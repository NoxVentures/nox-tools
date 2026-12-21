/** u64 amount rules shared by the Sui tools; copied from adapt-sui-service 0b2f673 src/csv.ts. */
export const U64_MAX = (1n << 64n) - 1n

export function parseUnits(value: string, decimals: number): bigint {
  const input = value.trim()
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error(`decimals 必须是 0-18 的整数，当前为 ${decimals}`)
  }
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(input)) {
    throw new Error(`金额格式无效: "${value}"`)
  }

  const [whole = '0', fraction = ''] = input.split('.')
  if (fraction.length > decimals) {
    throw new Error(`金额 ${value} 的小数位超过代币精度 ${decimals}`)
  }

  const base = 10n ** BigInt(decimals)
  const paddedFraction = fraction.padEnd(decimals, '0')
  const result = BigInt(whole) * base + BigInt(paddedFraction || '0')
  if (result <= 0n) throw new Error(`金额必须大于 0: ${value}`)
  if (result > U64_MAX) throw new Error(`金额超过 Sui u64 上限: ${value}`)
  return result
}

export function formatUnits(value: bigint, decimals: number): string {
  if (decimals === 0) return value.toString()
  const base = 10n ** BigInt(decimals)
  const whole = value / base
  const fraction = (value % base).toString().padStart(decimals, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole.toString()
}
