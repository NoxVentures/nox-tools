/*
 * Readable reasons for a stopped Sui task (NV-275): what went wrong, followed by the original text of the node or the
 * chain. The texts matched here come from @mysten/sui and from the node software (MystenLabs/sui: sui-types error.rs and
 * execution_status.rs, sui-rpc-api simulate); a text that matches nothing is still shown as it is.
 */

/** Raised by submitTransaction when the node stays silent; the message is shown as is. */
export class WaitLimitError extends Error {}

interface Context {
  /** Removed from the text: its path or host name may contain an access token. */
  rpcUrl: string
  /** The contract the user entered, if any. */
  packageId?: string
}

const MAX_TEXT = 300

function decode(text: string): string {
  try {
    return decodeURIComponent(text) // grpc-message is percent-encoded
  } catch {
    return text
  }
}

/** Removes every URL, the parts of the RPC address and anything that looks like a private key. */
function redact(text: string, rpcUrl: string): string {
  let out = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, '[节点地址]').replace(/suiprivkey1[0-9a-z]*/gi, '[已隐藏]')
  let parts: string[] = []
  try {
    const { host, hostname, pathname } = new URL(rpcUrl)
    const segments = pathname.split('/').flatMap((s) => [s, decode(s)])
    // Short path segments (v1, sui) and host labels (com, rpc) are ordinary words, not tokens.
    parts = [host, hostname, ...segments.filter((s) => s.length >= 6), ...hostname.split('.').filter((s) => s.length >= 12)]
  } catch {
    // not a URL: nothing to remove
  }
  for (const part of parts.sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[已隐藏]')
  }
  out = out.replace(/\s+/g, ' ').trim()
  return out.length > MAX_TEXT ? `${out.slice(0, MAX_TEXT)}…` : out
}

const RULES: [RegExp, string][] = [
  [/^Insufficient balance of /i, '代币余额不足'],
  [/no valid gas coins|insufficient[\s_]*gas|gas object .*(lower than|enough balance)|sufficient gas|missing gas|gas payment missing/i, 'SUI 不足以支付 Gas'],
  [/insufficient[\s_]*(coin[\s_]*balance|balance|funds)/i, '余额不足'],
  [/move[\s_]*abort|move runtime abort/i, '合约执行中止'],
]
const NO_PACKAGE = /not a package|package (object )?[^.]*(not found|not exist)|unable to find function|function[\s_]*not[\s_]*found|unable to normalize package/i
const NO_CONNECTION = /failed to fetch|fetch failed|networkerror|load failed|network request failed|connection/i
const BY_CODE: Record<string, string> = {
  UNAVAILABLE: 'RPC 节点暂时不可用',
  DEADLINE_EXCEEDED: 'RPC 节点处理超时',
  RESOURCE_EXHAUSTED: 'RPC 节点限制了请求次数',
  UNAUTHENTICATED: 'RPC 节点拒绝访问',
  PERMISSION_DENIED: 'RPC 节点拒绝访问',
}

function summary(text: string, code: string | undefined, { packageId }: Context): string | undefined {
  const rule = RULES.find(([pattern]) => pattern.test(text))
  if (rule) return rule[1]
  const names = packageId && text.toLowerCase().includes(packageId.toLowerCase()) && /not found|not exist|could not find/i.test(text)
  if (names || NO_PACKAGE.test(text)) return packageId ? '节点找不到合约或函数，请检查 Package ID 和所选网络' : '节点找不到依赖的合约包，请检查所选网络'
  if (code === 'INTERNAL' && NO_CONNECTION.test(text)) return '连不上 RPC 节点或连接中断，请检查网络或更换节点'
  return code ? BY_CODE[code] : undefined
}

/** The gRPC status name, from the error itself or from the one the SDK wrapped. */
function rpcCode(error: unknown): string | undefined {
  for (let e = error, i = 0; e instanceof Error && i < 5; e = e.cause, i++) {
    const { code } = e as { code?: unknown }
    if (typeof code === 'string') return code
  }
}

/** Why a request or a local step was rejected. */
export function rejectionReason(error: unknown, context: Context): string {
  if (error instanceof WaitLimitError) return error.message
  if (!(error instanceof Error)) return '未知错误'
  if (error.name === 'QuotaExceededError') return '浏览器无法保存记录'
  const code = rpcCode(error)
  const text = decode(error.message)
  const original = redact(text, context.rpcUrl) || code || error.name
  return `${summary(text, code, context) ?? (code ? '节点返回错误' : '处理时出错')}（原始信息：${original}）`
}

/** Why an executed transaction failed on chain. */
export function chainReason(message: string | undefined, context: Context): string {
  if (!message) return '链上没有返回原因'
  return `${summary(message, undefined, context) ?? '链上执行失败'}（链上返回：${redact(message, context.rpcUrl)}）`
}
