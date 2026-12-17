/** Per-group balance-query settings (Robots `balance-config-<groupId>` → `nox-tools.balance_config.<groupId>`). */
export interface BalanceConfig {
  timeout: number
  tokenAddress: string
  customRpcUrl?: string
  /** JSON-RPC batch ("急速模式"); default on, as in Robots. */
  useFastMode?: boolean
}

export const DEFAULT_BALANCE_CONFIG: BalanceConfig = { timeout: 30, tokenAddress: '', customRpcUrl: '', useFastMode: true }

export const balanceConfigKey = (groupId: string) => `nox-tools.balance_config.${groupId}`

export function loadBalanceConfig(groupId: string): BalanceConfig {
  try {
    const saved = window.localStorage.getItem(balanceConfigKey(groupId))
    if (saved) return { ...DEFAULT_BALANCE_CONFIG, ...(JSON.parse(saved) as Partial<BalanceConfig>) }
  } catch {
    // fall back to defaults
  }
  return { ...DEFAULT_BALANCE_CONFIG }
}

export function saveBalanceConfig(groupId: string, config: BalanceConfig): void {
  window.localStorage.setItem(balanceConfigKey(groupId), JSON.stringify(config))
}

export function removeBalanceConfig(groupId: string): void {
  try {
    window.localStorage.removeItem(balanceConfigKey(groupId))
  } catch {
    // ignore
  }
}

export const TOKEN_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/

export function validateBalanceConfig(config: BalanceConfig): Partial<Record<keyof BalanceConfig, string>> {
  const errors: Partial<Record<keyof BalanceConfig, string>> = {}
  if (!Number.isFinite(config.timeout) || config.timeout < 5 || config.timeout > 300) errors.timeout = '超时时间必须在 5–300 秒之间'
  if (config.tokenAddress && !TOKEN_ADDRESS_RE.test(config.tokenAddress)) errors.tokenAddress = '请输入有效的 Token 合约地址'
  if (config.customRpcUrl && !/^https?:\/\//i.test(config.customRpcUrl)) errors.customRpcUrl = 'RPC 地址需以 http:// 或 https:// 开头'
  return errors
}

/** Display formatting, unchanged from Robots TableColumns.formatBalance. */
export function formatBalance(balance: string): string {
  const num = parseFloat(balance)
  if (num === 0) return '0'
  if (num < 0.000001) return '< 0.000001'
  if (num < 1) return num.toFixed(6)
  if (num < 1000) return num.toFixed(4)
  return num.toFixed(2)
}
